/**
 * SERVER-ONLY: the H3 cells covering a named area.
 *
 * The site selection endpoint takes `h3_cells` and nothing else — no area
 * name, no scope (probed 2026-11-27). The UK district geometry lives on the
 * backend, so resolving a name to cells is a backend question, and
 * /get_h3_cells_for_area is the answer to it. A by-area run is therefore two
 * upstream calls: resolve, then score.
 *
 * It resolves named areas only. A whole country is not a supported area name,
 * so a "- all" scope has no answer here and is refused by the route before it
 * gets this far.
 *
 * The area name is only unique within a country, so the country travels with
 * it. The endpoint defaults a missing one to the UK, which is how a Cypriot
 * area without it comes back as an unknown UK district rather than as cells.
 *
 * Kept apart from the site selection module because it is a general
 * area → cells lookup: anything else that needs the cells for a named area
 * should call this rather than grow its own copy.
 */
import { callBackend } from "@/lib/server/backend";

/** A lookup, not a scoring job — it should answer quickly. */
const AREA_CELLS_TIMEOUT_MS = 120_000;

/**
 * Resolved areas, kept for the life of the server process.
 *
 * An area's extent does not change, and the same area is now looked up twice
 * for one run: once by the browser, which shows the cell count and the
 * footprint before anything is started, and once by the route that scores it.
 * Caching makes the second free rather than paying twice for the same answer.
 *
 * Bounded, because a session spent browsing areas would otherwise accumulate
 * every one visited, and a large area is 11,000-odd strings. The oldest goes
 * when the cap is reached; a cache miss costs one lookup, which is what it
 * cost before this existed.
 *
 * Expiring, because a name can survive a re-cut while its extent changes
 * underneath it. "Milano" was a comune of roughly 345 cells and is now a
 * province of 14,878 — the same key, forty times the area. An entry held
 * across that would quietly assess the wrong ground, which is worse than
 * repeating a lookup that takes 100ms.
 */
const MAX_CACHED_AREAS = 64;
const CACHE_TTL_MS = 60 * 60 * 1000;
const cache = new Map<string, { cells: string[]; at: number }>();

function remember(key: string, cells: string[]) {
  if (cache.size >= MAX_CACHED_AREAS) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { cells, at: Date.now() });
}

/**
 * Request fields, confirmed against the endpoint on 2026-11-27 and re-checked
 * on 2026-12-08, when `country` was added.
 *
 * `area_name` and `country` — not `selected_area`, which is what the search
 * submit route calls the same thing, and not `area`. Anything else is
 * ignored. The name must be one the backend recognises for that country; it
 * answers an unknown one with 400 and points at /list_supported_areas, which
 * is where fetchSupportedAreas gets the valid set.
 */
function requestFor(input: { apiKey: string; area: string; country: string }) {
  return {
    api_key: input.apiKey,
    area_name: input.area,
    country: input.country,
  };
}

/** Response fields that could plausibly carry the list, best first. */
const CELL_KEYS = ["h3_cells", "cells", "h3_cell_list", "h3_index_9", "hexes"];

export async function fetchAreaCells(input: {
  apiKey: string;
  /** A supported area name, as the backend spells it ("CityofLondon"). */
  area: string;
  /** The country the name belongs to — see above, it is not optional. */
  country: string;
}): Promise<string[]> {
  const key = `${input.country.toLowerCase()}/${input.area}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.cells;

  const data = await callBackend<unknown>("areaCells", {
    json: requestFor(input),
    timeoutMs: AREA_CELLS_TIMEOUT_MS,
  });
  const cells = cellsFrom(data);
  // An empty answer is not cached: it is the caller's error to report, and
  // the area may simply have been misspelled.
  if (cells.length > 0) remember(key, cells);
  return cells;
}

/**
 * The cell list out of whatever shape the response arrived in: a bare array,
 * a named field, or either of those JSON-encoded as a string — the encoding
 * the assessment endpoints use for their tables.
 *
 * Anything that is not a string is dropped rather than coerced: a cell id is
 * a string, and a number here would mean the response is something other than
 * what this expects.
 */
export function cellsFrom(payload: unknown): string[] {
  const asList = (value: unknown): string[] | null => {
    let parsed = value;
    if (typeof parsed === "string") {
      try {
        parsed = JSON.parse(parsed);
      } catch {
        return null;
      }
    }
    if (!Array.isArray(parsed)) return null;
    const cells = parsed.filter((c): c is string => typeof c === "string");
    return cells.length > 0 ? cells : null;
  };

  const direct = asList(payload);
  if (direct) return direct;
  if (!payload || typeof payload !== "object") return [];

  const body = payload as Record<string, unknown>;
  const ordered = [
    ...CELL_KEYS.filter((k) => k in body),
    ...Object.keys(body).filter((k) => !CELL_KEYS.includes(k)),
  ];
  for (const key of ordered) {
    const cells = asList(body[key]);
    if (cells) return cells;
  }
  return [];
}
