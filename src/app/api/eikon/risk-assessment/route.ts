import { NextRequest, NextResponse } from "next/server";
import { BackendError } from "@/lib/server/backend";
import { backendErrorResponse } from "@/lib/server/safeError";
import { fetchAssessment, workerAwakeCheck } from "@/lib/server/assessment";
import { countryForAoi } from "@/lib/server/aoiCountry";

/**
 * POST /api/eikon/risk-assessment
 *   { apiKey, criteria[], h3Cells[], geodataframe?, area?, country? }  ->
 *   { assessment: AssessmentCell[], country }
 *
 * The risk half of the drone corridor pipeline, run against any area of
 * interest instead of a corridor between two points.
 *
 * The area of interest arrives one of two ways, and the country is settled
 * differently for each:
 *
 *   - A drawn or uploaded AOI sends `geodataframe`, and the country is
 *     resolved from that geometry rather than from the UI, so an AOI placed
 *     anywhere is assessed against the right reference data. `country` is
 *     then only a fallback for when the lookup cannot place it at all.
 *   - A named area sends `area` and `country`. There is no geometry to look a
 *     country up from — the name was chosen from that country's own list, so
 *     the country is already known, and asking the geometry service to
 *     rediscover it would be a call to confirm what the caller just said.
 *
 * Either way no country list is enforced here: whichever country is settled
 * on is passed straight through, and the backend is the authority on what it
 * covers.
 */
export async function POST(req: NextRequest) {
  try {
    const { apiKey, criteria, h3Cells, geodataframe, area, country } = (await req.json()) as {
      apiKey?: string;
      criteria?: string[];
      h3Cells?: string[];
      geodataframe?: unknown;
      /** A supported area name, when the AOI is a named area. */
      area?: string;
      country?: string;
    };

    if (!apiKey || !criteria?.length || !h3Cells?.length) {
      return NextResponse.json(
        { error: "apiKey, criteria and h3Cells are required" },
        { status: 400 },
      );
    }
    // A named area stands in for the geometry: its cells were resolved from
    // the name by /api/eikon/area-cells, so there is nothing to draw.
    const named = !!area;
    if (!geodataframe && !named) {
      return NextResponse.json(
        { error: "An area of interest (geodataframe) is required" },
        { status: 400 },
      );
    }
    if (named && !country) {
      return NextResponse.json(
        { error: "An area needs the country it belongs to." },
        { status: 400 },
      );
    }

    const resolved = named
      ? country!.toLowerCase()
      : ((await countryForAoi(geodataframe, apiKey)) ?? country?.toLowerCase() ?? null);
    if (!resolved) {
      return NextResponse.json(
        {
          error:
            "Couldn't tell which country that area is in. Eikon covers land in the countries it has imagery for — check the area sits over one of them.",
        },
        { status: 422 },
      );
    }

    const gate = await workerAwakeCheck();
    if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });

    const assessment = await fetchAssessment({
      apiKey,
      criteria,
      h3Cells,
      country: resolved,
    });
    return NextResponse.json({ assessment, country: resolved });
  } catch (err) {
    return backendErrorResponse(err, "Risk assessment failed");
  }
}
