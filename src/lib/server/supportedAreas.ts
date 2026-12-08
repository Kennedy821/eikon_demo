/**
 * SERVER-ONLY: the area names the backend will accept for a country.
 *
 * /list_supported_areas is the authority on this, and the only authority.
 * src/content/uk_areas.json is a static copy of its UK answer and has already
 * drifted — 404 names against the backend's 406 — which is the argument for
 * asking rather than bundling. (The remote assessment tab still reads that
 * file; the search, risk assessment and site selection tabs ask here.)
 *
 * Read live, not cached. These lists are re-cut on the backend — Italy went
 * from 8,091 names to 110, and Romania from 2,610 to 42, in a single
 * afternoon — and a cached copy offers names that the next call will reject,
 * which is a worse failure than the call itself: the user picks a valid-
 * looking area and the run refuses it. The endpoint answers in well under a
 * second and no longer debits the key, so there is nothing left to buy by
 * holding on to an answer that may already be wrong.
 */
import { callBackend, BackendError } from "@/lib/server/backend";

/** A listing, not a job. */
const AREAS_TIMEOUT_MS = 30_000;

/**
 * What the endpoint returns for a country it does not cover.
 *
 * Hong Kong is the one such country today: it answers 400 and names the set
 * it does cover. That is a real answer rather than a failure, so it is
 * reported as an empty list rather than thrown.
 */
export interface SupportedAreas {
  /** The names, as the backend spells them ("CityofLondon"). Empty if unsupported. */
  areas: string[];
  /** False when the backend covers no areas for this country. */
  supported: boolean;
}

/**
 * The backend defaults a missing country to the UK. It is always sent
 * explicitly instead: a tab that forgets to pass one should not silently get
 * UK districts for Spain.
 */
export async function fetchSupportedAreas(input: {
  apiKey: string;
  country: string;
}): Promise<SupportedAreas> {
  const country = input.country.toLowerCase();
  try {
    const data = await callBackend<{ supported_area_names?: unknown }>("supportedAreas", {
      json: { api_key: input.apiKey, country },
      timeoutMs: AREAS_TIMEOUT_MS,
    });
    const names = Array.isArray(data?.supported_area_names)
      ? data.supported_area_names.filter((n): n is string => typeof n === "string")
      : [];
    return { areas: names, supported: names.length > 0 };
  } catch (err) {
    // A 400 is the endpoint's way of saying "no areas for this country".
    // Anything else — a timeout, a 500, a rejected key — says nothing about
    // the country and must not be reported as one having no areas.
    if (err instanceof BackendError && err.status === 400) {
      return { areas: [], supported: false };
    }
    throw err;
  }
}

/**
 * Whether a name is one the backend will accept for this country.
 *
 * The routes check this before spending anything on a run: an unrecognised
 * area is rejected by /get_h3_cells_for_area anyway, but one that has been
 * misspelled in the browser is better answered here than three calls later.
 */
export async function isSupportedArea(input: {
  apiKey: string;
  country: string;
  area: string;
}): Promise<boolean> {
  const { areas } = await fetchSupportedAreas(input);
  return areas.includes(input.area);
}
