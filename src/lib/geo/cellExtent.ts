/**
 * The extent of a set of H3 cells, as the corner points fitView wants.
 *
 * A drawn or uploaded AOI has geometry in the browser, and its outline is what
 * frames the result map. A by-area run has none — the area was chosen by name
 * — so without this the map opens on the whole country, which is the entire UK
 * for a run over one district.
 *
 * The cells are themselves the extent, so the box is taken from their centres.
 * Centres rather than boundaries: a cell spans a few hundred metres against an
 * area of tens of kilometres, and fitView already leaves a margin.
 *
 * Shared because two tabs reach the same problem from different directions —
 * site selection from the scored table it got back, risk assessment from the
 * cell list it looked up before running.
 */
import { cellToLatLng, isValidCell } from "h3-js";

export function cellExtent(cells: Iterable<string>): [number, number][] {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;

  for (const cell of cells) {
    if (!cell || !isValidCell(cell)) continue;
    const [lat, lon] = cellToLatLng(cell);
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
  }

  if (!Number.isFinite(minLat)) return [];
  return [
    [minLon, minLat],
    [maxLon, maxLat],
  ];
}
