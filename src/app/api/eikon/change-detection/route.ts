import { NextRequest, NextResponse } from "next/server";
import { callBackend } from "@/lib/server/backend";
import { backendErrorResponse } from "@/lib/server/safeError";

/**
 * POST /api/eikon/change-detection
 *   { apiKey, cell?, lat?, lng?, resolution?, t0: [from, to], t1: [from, to] }
 *   -> { heatmap, t0Image, t1Image, quadrats, percentAbove, threshold }
 *
 * Compares one location between two date windows. The endpoint takes the
 * location either way round, and the two forms are mutually exclusive:
 *
 *   { api_key, h3_cell, t0, t1 }
 *   { api_key, lat, lng, resolution, t0, t1 }
 *
 * It answers with the cell divided into a grid of quadrats, each scored for
 * how much it changed between the two periods:
 *
 *   { change_detection_heatmap: "<base64 PNG>",
 *     change_detection_t0_image: "<base64 PNG>",
 *     change_detection_t1_image: "<base64 PNG>",
 *     change_detection_result: "<column-oriented DataFrame as JSON>",
 *     percentage_of_quadrats_above_detection_threshold: 7 }
 *
 * All three images are the backend's own renders and are passed straight
 * through. The two period images are the evidence the comparison was made
 * from and the heatmap is its summary, so the browser gets both rather than
 * a score with nothing behind it.
 *
 * The table is still read, for the figures beside the image rather than for
 * the picture. It is narrowed here rather than in the browser, and three of
 * its columns are dropped, measured against a real response:
 *   - diff_sq is alignment_value x 100 to nine significant figures, so it is
 *     the same number twice.
 *   - num_comp_hexs was 100 for every quadrat; a column with one value
 *     throughout tells the reader nothing.
 * left/top/right/bottom are kept: they are pixel bounds into the period
 * images, whose 256x277 size matches those columns' 0..256 and 0..277 ranges
 * exactly, which is what lets the panel outline the changed patches on the
 * "after" image.
 */

/** Dates travel as YYYY-MM-DD, which is what the endpoint's examples use. */
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The score above which a quadrat counts as changed.
 *
 * Not ours to choose — it has to be whatever the backend marks its heatmap
 * with, or the outlines here disagree with the picture beside them. It was
 * lowered to 0.16 there on 2026-12-12, and the response field no longer
 * carries the figure in its name, so this has to be changed by hand whenever
 * the backend's does.
 *
 * It travels to the browser so the panel marks the same quadrats without
 * hard-coding it a second time.
 */
const CHANGE_THRESHOLD = 0.16;

/** A window is [from, to], and `to` may equal `from` for a single day. */
function invalidWindow(window: unknown, label: string): string | null {
  if (!Array.isArray(window) || window.length !== 2) {
    return `${label} needs a start and an end date.`;
  }
  const [from, to] = window;
  if (typeof from !== "string" || typeof to !== "string" || !DATE.test(from) || !DATE.test(to)) {
    return `${label} dates must be in YYYY-MM-DD form.`;
  }
  if (from > to) return `${label} starts after it ends.`;
  return null;
}

/** Convert a column-oriented dict ({col: {idx: val}}) into row records. */
function columnsToRows(parsed: Record<string, Record<string, unknown>>) {
  const columns = Object.keys(parsed);
  if (columns.length === 0) return [];
  const indices = Object.keys(parsed[columns[0]] ?? {});
  return indices.map((idx) => {
    const row: Record<string, unknown> = {};
    for (const col of columns) row[col] = parsed[col]?.[idx];
    return row;
  });
}

function toNumber(v: unknown): number {
  const n = typeof v === "number" ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : 0;
}

export async function POST(req: NextRequest) {
  try {
    const {
      apiKey,
      cell,
      lat,
      lng,
      resolution,
      t0,
      t1,
    } = (await req.json()) as {
      apiKey?: string;
      cell?: string;
      lat?: number;
      lng?: number;
      resolution?: number;
      t0?: unknown;
      t1?: unknown;
    };

    if (!apiKey) {
      return NextResponse.json({ error: "apiKey is required" }, { status: 400 });
    }

    const byCell = typeof cell === "string" && cell.trim().length > 0;
    const byCoords = Number.isFinite(lat) && Number.isFinite(lng);
    if (!byCell && !byCoords) {
      return NextResponse.json(
        { error: "Give either an H3 cell or a latitude and longitude." },
        { status: 400 },
      );
    }
    // A cell already fixes the resolution, so a coordinate pair is the only
    // form that needs one, and without it the endpoint would pick its own.
    if (!byCell && !Number.isInteger(resolution)) {
      return NextResponse.json({ error: "Coordinates need a resolution." }, { status: 400 });
    }

    for (const [window, label] of [
      [t0, "The first period"],
      [t1, "The second period"],
    ] as const) {
      const problem = invalidWindow(window, label);
      if (problem) return NextResponse.json({ error: problem }, { status: 400 });
    }

    const data = await callBackend<{
      change_detection_heatmap?: string;
      change_detection_t0_image?: string;
      change_detection_t1_image?: string;
      change_detection_result?: string;
      percentage_of_quadrats_above_detection_threshold?: number;
    }>("changeDetection", {
      json: byCell
        ? { api_key: apiKey, h3_cell: cell!.trim(), t0, t1 }
        : { api_key: apiKey, lat, lng, resolution, t0, t1 },
      // Two imagery windows to find and compare, so the generous end of the
      // timeouts this app uses rather than the 120s default.
      timeoutMs: 300_000,
    });

    if (!data?.change_detection_result) {
      return NextResponse.json(
        { error: "Change detection returned no comparison for that location." },
        { status: 502 },
      );
    }

    const table = columnsToRows(
      JSON.parse(data.change_detection_result) as Record<string, Record<string, unknown>>,
    );
    const quadrats = table.map((row) => ({
      id: String(row.orig ?? ""),
      row: toNumber(row.row),
      col: toNumber(row.col),
      score: toNumber(row.alignment_value),
      validT0: toNumber(row.valid_fraction_t0),
      validT1: toNumber(row.valid_fraction_t1),
      left: toNumber(row.left),
      top: toNumber(row.top),
      right: toNumber(row.right),
      bottom: toNumber(row.bottom),
    }));

    if (quadrats.length === 0) {
      return NextResponse.json(
        { error: "Change detection returned an empty comparison." },
        { status: 502 },
      );
    }

    return NextResponse.json({
      heatmap: data.change_detection_heatmap ?? null,
      t0Image: data.change_detection_t0_image ?? null,
      t1Image: data.change_detection_t1_image ?? null,
      quadrats,
      percentAbove: data.percentage_of_quadrats_above_detection_threshold ?? null,
      threshold: CHANGE_THRESHOLD,
    });
  } catch (err) {
    return backendErrorResponse(err, "Change detection failed");
  }
}
