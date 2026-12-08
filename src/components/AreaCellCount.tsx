"use client";

import { useAreaCells } from "@/hooks/useAreaCells";

/**
 * How many H3 cells a named area covers, shown next to the area picker.
 *
 * The size of a named area is not something the name tells you, and the
 * areas vary enormously: CityofLondon is 30 cells, Paphos is 11,319. Every
 * tab that can be pointed at an area is therefore pointed at a job whose
 * size it cannot otherwise show, so all four show this and show it the same
 * way — which is what this component is for. Four copies of the same block
 * is how they would stop agreeing.
 *
 * Only risk assessment and site selection act on the number: one sends these
 * cells, the other checks them against its limit. Both already hold the same
 * query, and React Query serves one cache entry per country and area, so
 * rendering this beside them costs no extra lookup. On search and remote
 * assessment, where the backend resolves the area name itself, the number is
 * there to be read before committing to a long run.
 */
export default function AreaCellCount({
  country,
  area,
}: {
  country: string | null | undefined;
  area: string | null | undefined;
}) {
  const cells = useAreaCells(country, area);

  if (!area) return null;
  if (cells.isPending) {
    return <p className="text-xs text-eikon-muted">Looking up that area…</p>;
  }
  if (cells.error) {
    return (
      <p className="text-xs text-red-600">
        {cells.error instanceof Error ? cells.error.message : "Couldn't look up that area."}
      </p>
    );
  }
  const count = cells.data?.cells.length ?? 0;
  if (count === 0) return null;
  return <p className="text-xs text-green-700">{count.toLocaleString()} cells</p>;
}
