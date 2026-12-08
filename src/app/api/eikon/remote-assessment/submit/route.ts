import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { BACKEND, BackendError, callBackend, type BackendCall } from "@/lib/server/backend";
import {
  backendErrorResponse,
  safeUpstreamMessage,
  ASSESSMENT_FAILED_MESSAGE,
} from "@/lib/server/safeError";
import {
  jobCache,
  pruneJobCache,
  parseVerificationResult,
  fireBlockingPost,
} from "@/lib/server/remoteAssessmentJobs";
import { countryForAoi } from "@/lib/server/aoiCountry";
import { isSupportedArea } from "@/lib/server/supportedAreas";

/**
 * POST /api/eikon/remote-assessment/submit
 *   { apiKey, inspection, executionMode, area? | geodataframe? }  ->  { jobId }
 *
 * Mirrors eikonsai.jobs.get_location_verification's submit step. The upstream
 * POST blocks until the job completes, so we fire it without awaiting and
 * return the job_id straight away; the status route then polls the
 * completion endpoint (and checks the cached outcome of this POST).
 *
 *   aoi_type "standard": { api_key, aoi_type, inspection_list, area_list, job_id }
 *   aoi_type "custom":   { api_key, aoi_type, geodataframe, crs, inspection_list,
 *                          job_id, unique_id }
 * inspection_list is a single object class (e.g. "solar_panels") or "all".
 *
 * A drawn or uploaded AOI can sit anywhere, so it goes to the _any_country
 * pair with the `country` resolved from its own geometry and forwarded as it
 * comes back. A named area stays on the original pair: the country-aware
 * routes reject `area_list`, since an aoi_type of "standard" means the whole
 * country to them. Execution mode picks between fast and standard within
 * whichever pair is used.
 *
 * A named area now carries its `country` too, since the area lists are
 * per-country and a name is only unique within one. It is added to the
 * standard-coverage payload rather than switching pairs, which leaves a UK
 * run byte-for-byte as it was if the field is ignored upstream. Whether
 * these two endpoints read it is unconfirmed: unlike /list_supported_areas
 * and /get_h3_cells_for_area, they cannot be probed, because the POST starts
 * the job rather than validating and returning.
 */

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      apiKey?: string;
      inspection?: string;
      executionMode?: "fast" | "standard";
      area?: string | null;
      country?: string;
      geodataframe?: unknown;
    };
    const { apiKey, inspection, executionMode = "fast", area, country, geodataframe } = body;

    if (!apiKey || !inspection) {
      return NextResponse.json({ error: "apiKey and inspection are required" }, { status: 400 });
    }
    if (!area && !geodataframe) {
      return NextResponse.json(
        { error: "Either an area name or a drawn polygon (geodataframe) is required" },
        { status: 400 },
      );
    }
    if (area && !geodataframe && !country) {
      return NextResponse.json(
        { error: "An area needs the country it belongs to." },
        { status: 400 },
      );
    }
    // Checked against the country's own list before the job is started, not
    // after. These runs block for their whole life upstream, so an area name
    // that was never going to be accepted is worth catching in the one free
    // call it takes to rule out.
    if (area && !geodataframe) {
      const known = await isSupportedArea({
        apiKey,
        country: country!.toLowerCase(),
        area,
      });
      if (!known) {
        return NextResponse.json(
          { error: `"${area}" isn't an area Eikon covers in that country.` },
          { status: 400 },
        );
      }
    }

    const jobId = `job_${randomBytes(6).toString("hex")}`;

    const payload: Record<string, unknown> = geodataframe
      ? {
          api_key: apiKey,
          aoi_type: "custom",
          geodataframe,
          crs: "EPSG:4326",
          inspection_list: inspection,
          job_id: jobId,
          unique_id: "unique_id",
        }
      : {
          api_key: apiKey,
          aoi_type: "standard",
          inspection_list: inspection,
          area_list: area,
          country: country!.toLowerCase(),
          job_id: jobId,
        };

    const isStandardCoverage = executionMode === "standard";
    let endpoint: BackendCall = isStandardCoverage
      ? BACKEND.remoteVerificationStandard
      : BACKEND.remoteVerificationFast;

    // Only a custom AOI needs the country resolving — a named area was
    // chosen from one country's list and already carries it, and the
    // country-aware routes do not accept `area_list`.
    //
    // Whatever /get_location_country answers is passed straight through. This
    // route holds no list of its own: the backend is the authority on which
    // countries it has reference data for, and it answers that when the AOI
    // is sent. It previously rejected anything but the UK and Hong Kong here,
    // which meant a country the backend had since added was refused before it
    // ever saw the request.
    if (geodataframe) {
      const country = await countryForAoi(geodataframe, apiKey);

      if (!country) {
        return NextResponse.json(
          { error: "Couldn't tell which country that area is in. Draw it over land." },
          { status: 422 },
        );
      }

      endpoint = isStandardCoverage
        ? BACKEND.remoteVerificationStandardAnyCountry
        : BACKEND.remoteVerificationFastAnyCountry;
      payload.country = country;
      payload.spatial_resolution_for_search = "map selection";
    }

    pruneJobCache();
    const cache = jobCache();
    cache.set(jobId, { startedAt: Date.now() });

    // Fire-and-forget: the upstream call blocks for the life of the job, so it
    // goes through a raw http request with no response-headers timeout.
    void fireBlockingPost(endpoint.base, endpoint.path, payload)
      .then(({ status, body }) => {
        const entry = cache.get(jobId) ?? { startedAt: Date.now() };
        if (status >= 200 && status < 300) {
          const data = body as { eikon_remote_location_verification_result?: unknown } | null;
          entry.rows = parseVerificationResult(data?.eikon_remote_location_verification_result);
        } else {
          // A 4xx, or a 500 from the application itself, means the request was
          // rejected and the poll will never complete — fail fast.
          // A 502/503/504 is the gateway, not the app: the job may still be
          // running server-side, so leave it to the poll to rescue.
          const text = typeof body === "string" ? body : JSON.stringify(body ?? "");
          const gatewayError = status === 502 || status === 503 || status === 504;
          entry.error = {
            // The body is logged, not stored: this message is read back by the
            // status route and shown to the user, and a raw backend body is
            // not something to put in front of them.
            message: safeUpstreamMessage(
              `Backend returned ${status}: ${text.slice(0, 200)}`,
              ASSESSMENT_FAILED_MESSAGE,
            ),
            fatal: status >= 400 && !gatewayError,
          };
        }
        cache.set(jobId, entry);
      })
      .catch((err: unknown) => {
        const entry = cache.get(jobId) ?? { startedAt: Date.now() };
        entry.error = {
          message: safeUpstreamMessage(err, ASSESSMENT_FAILED_MESSAGE),
          fatal: false,
        };
        cache.set(jobId, entry);
      });

    return NextResponse.json({ jobId });
  } catch (err) {
    return backendErrorResponse(err, "Assessment submit failed");
  }
}
