"use client";

import { useEffect, useMemo, useState } from "react";
import { cellToLatLng, getResolution, isValidCell, latLngToCell } from "h3-js";
import { useChangeDetection } from "@/hooks/useChangeDetection";
import { usePublishPageContext } from "@/hooks/usePageContext";
import type { DateWindow, Quadrat } from "@/lib/api";

/**
 * Change Detection — did this place change, and where.
 *
 * The backend sends three renders and a scored grid. The panel reads as an
 * answer narrowing down: how much changed, then where it changed, then the
 * two images that show it. The grid map sits directly under the verdict
 * because it is the same finding at the next level of detail — the verdict
 * says 7%, the map says which 7% — while the before and after are the raw
 * evidence anyone can check it against. The grid's own numbers — the patch
 * counts, the scores, the threshold — are the workings, and they sit behind
 * a disclosure rather than leading the page.
 *
 * There is no basemap here. The comparison is made on imagery of this cell
 * that the browser never receives; a road map with a dot on it would sit
 * beside the analysis without illustrating any part of it.
 */

/** The resolutions the endpoint's coordinate form is used at. */
const RESOLUTIONS = [7, 8, 9];

/** How far back the earlier window sits by default, in years. */
const DEFAULT_GAP_YEARS = 2;

/**
 * How much of the area has to have changed before it is called something.
 *
 * These cut-points are a presentation choice, not the backend's: the only
 * figure it defines is the per-quadrat threshold that decides whether a patch
 * of ground counts as changed at all. Retune them here.
 */
const CHANGE_BANDS: { upTo: number; label: string; tone: string }[] = [
  { upTo: 0, label: "No noticeable change", tone: "bg-gray-100 text-gray-700" },
  { upTo: 5, label: "Minor change", tone: "bg-green-50 text-green-800" },
  { upTo: 20, label: "Moderate change", tone: "bg-amber-50 text-amber-800" },
  { upTo: Infinity, label: "Major change", tone: "bg-red-50 text-red-800" },
];

function bandFor(percent: number) {
  return CHANGE_BANDS.find((b) => percent <= b.upTo) ?? CHANGE_BANDS[CHANGE_BANDS.length - 1];
}

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function pad(n: number) {
  return String(n).padStart(2, "0");
}

/** The whole of the calendar month `monthsBack` before this one, as [from, to]. */
function monthWindow(monthsBack: number): DateWindow {
  const now = new Date();
  const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsBack, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0));
  const fmt = (d: Date) =>
    `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  return [fmt(first), fmt(last)];
}

/**
 * The later window is the last complete month — imagery for the month in
 * progress is patchy — and the earlier one is the same month some years
 * before, so the two are seasonally comparable rather than one summer against
 * one winter.
 */
const DEFAULT_T1 = monthWindow(1);
const DEFAULT_T0 = monthWindow(1 + 12 * DEFAULT_GAP_YEARS);

/**
 * A window as a person would say it: "November 2024" when it covers a whole
 * calendar month, which the defaults always do, and the two dates otherwise.
 */
function describeWindow([from, to]: DateWindow): string {
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  const lastDay = new Date(Date.UTC(ty, tm, 0)).getUTCDate();
  if (fy === ty && fm === tm && fd === 1 && td === lastDay) {
    return `${MONTHS[fm - 1]} ${fy}`;
  }
  return `${fd} ${MONTHS[fm - 1].slice(0, 3)} ${fy} to ${td} ${MONTHS[tm - 1].slice(0, 3)} ${ty}`;
}

const INPUT_MODES = ["Coordinates", "H3 hex"] as const;
type InputMode = (typeof INPUT_MODES)[number];

/** The renders arrive as bare base64 unless the backend labels them itself. */
function imageSrc(value: string): string {
  return value.startsWith("data:image/") ? value : `data:image/png;base64,${value}`;
}

/**
 * One of the backend's renders under its own heading.
 *
 * Sized at its own natural width, shrinking to fit a narrow column and capped
 * at 600px. The heatmap arrives at 600px, so it fills that on its own.
 */
const RENDER_MAX_WIDTH = "min(100%, 600px)";

/**
 * What the two period images are drawn at, whatever they arrive as.
 *
 * Their pixel size falls with the cell: a resolution 7 cell comes back around
 * 256px across, and the finer levels cover less ground in fewer pixels, which
 * at natural size shrinks the picture until there is nothing to see. The
 * comparison is between the two images, not between two cells, so they are
 * drawn at one width throughout and the number of pixels behind it is left to
 * the imagery. Both periods cover the same cell and share an aspect ratio, so
 * fixing the width keeps them the same shape as each other too.
 */
const PERIOD_DISPLAY_WIDTH = "min(100%, 360px)";

/** What marks a changed patch on the imagery. */
const OUTLINE_COLOR = "darkorange";

/** The pixel frame the patch bounds are measured in. */
interface Extent {
  width: number;
  height: number;
}

function Render({
  title,
  caption,
  src,
  outlines,
  extent,
  width,
}: {
  title: string;
  caption?: string;
  src: string;
  /** Patches to outline on this image, in the image's own pixels. */
  outlines?: Quadrat[];
  extent?: Extent;
  /** How wide to draw it, as a CSS width. Defaults to its natural size. */
  width?: string;
}) {
  // An image asked to be a size other than its own may be drawn above its own
  // resolution, so it is resampled nearest-neighbour: pixels it has rather
  // than invented detail between them. One left at its natural size is not
  // resampled at all and keeps the browser's default.
  const drawWidth = width ?? RENDER_MAX_WIDTH;
  // The outlines are positioned as percentages of the image, so they follow it
  // at whatever size it is drawn. That only holds while the bounds are
  // measured in the same frame as the image itself, so the image says whether
  // it is: if its natural size is not the frame the bounds use, the overlay is
  // dropped rather than drawn somewhere wrong.
  const [aligned, setAligned] = useState(false);
  const canOutline = !!outlines?.length && !!extent;

  return (
    // The width is set here, on the block the caption and the image share,
    // rather than on the image alone. Inside a flex row an item is sized by
    // its content, so an image asking for a percentage of a width that is
    // itself being worked out from that image gets its natural size back —
    // which is how a fine-resolution chip stayed a thumbnail.
    <div className="min-w-0" style={{ width: drawWidth }}>
      <h3 className="mb-1 text-sm font-semibold text-eikon-midnight">{title}</h3>
      <div className="relative" style={{ width: "100%" }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={imageSrc(src)}
          alt={title}
          className="block rounded-lg border"
          style={{
            width: "100%",
            height: "auto",
            imageRendering: width ? "pixelated" : undefined,
          }}
          onLoad={(e) =>
            setAligned(
              !!extent &&
                e.currentTarget.naturalWidth === extent.width &&
                e.currentTarget.naturalHeight === extent.height,
            )
          }
        />
        {canOutline &&
          aligned &&
          outlines!.map((q) => (
            <div
              key={q.id}
              className="pointer-events-none absolute border-2"
              style={{
                borderColor: OUTLINE_COLOR,
                left: `${(q.left / extent!.width) * 100}%`,
                top: `${(q.top / extent!.height) * 100}%`,
                width: `${((q.right - q.left) / extent!.width) * 100}%`,
                height: `${((q.bottom - q.top) / extent!.height) * 100}%`,
              }}
            />
          ))}
      </div>
      {caption && (
        <p className="mt-1 text-xs text-eikon-muted">
          {caption}
        </p>
      )}
    </div>
  );
}

export function ChangeDetectionTab() {
  // Coordinates first, as the Context tab does: a lat/lon is something a user
  // already has, where a cell index is something they have to get from
  // somewhere else.
  const [inputMode, setInputMode] = useState<InputMode>("Coordinates");
  const [cellId, setCellId] = useState("");
  const [lat, setLat] = useState("52.1158");
  const [lng, setLng] = useState("-1.8514");
  const [resolution, setResolution] = useState(7);
  const [t0From, setT0From] = useState(DEFAULT_T0[0]);
  const [t0To, setT0To] = useState(DEFAULT_T0[1]);
  const [t1From, setT1From] = useState(DEFAULT_T1[0]);
  const [t1To, setT1To] = useState(DEFAULT_T1[1]);

  const run = useChangeDetection();

  const isHexMode = inputMode === "H3 hex";
  const cellTrimmed = cellId.trim();
  const cellValid = isHexMode && cellTrimmed.length > 0 && isValidCell(cellTrimmed);
  const latN = parseFloat(lat);
  const lngN = parseFloat(lng);
  const coordsValid = !isHexMode && Number.isFinite(latN) && Number.isFinite(lngN);

  // The cell the request will be about, either given directly or derived from
  // the coordinates at the chosen resolution — the same cell the endpoint
  // resolves them to.
  const cell = cellValid ? cellTrimmed : coordsValid ? latLngToCell(latN, lngN, resolution) : null;
  const centre = cell ? cellToLatLng(cell) : null;
  const effectiveResolution = cellValid ? getResolution(cellTrimmed) : resolution;

  const periodsValid = t0From <= t0To && t1From <= t1To;
  const canSubmit = (cellValid || coordsValid) && periodsValid && !run.isPending;

  // A result is only ever shown for the inputs currently on screen.
  const { reset } = run;
  useEffect(() => {
    reset();
  }, [inputMode, cellId, lat, lng, resolution, t0From, t0To, t1From, t1To, reset]);

  const requested = run.variables ?? null;
  const result = run.data ?? null;

  const summary = useMemo(() => {
    if (!result || !requested) return null;
    const scores = result.quadrats.map((q) => q.score);
    const changed = result.quadrats.filter((q) => q.score > result.threshold);
    // The grid is always a hundred patches, whatever the resolution, so the
    // backend's share and this count are the same number by construction.
    // The count is only a fallback for a response that omits the share.
    const percent =
      result.percentAbove ??
      Math.round((changed.length / result.quadrats.length) * 100);
    return {
      percent,
      band: bandFor(percent),
      // The patch bounds cover the whole image, so their furthest edges are
      // its size — which is how the overlay checks it is drawing on the frame
      // those bounds were measured in.
      extent: {
        width: Math.max(...result.quadrats.map((q) => q.right)),
        height: Math.max(...result.quadrats.map((q) => q.bottom)),
      },
      before: describeWindow(requested.t0),
      after: describeWindow(requested.t1),
      changed,
      max: Math.max(...scores),
      min: Math.min(...scores),
    };
  }, [result, requested]);

  // What the Eikon AI panel is told: the finding in the same words the page
  // uses, not the grid behind it.
  usePublishPageContext(
    useMemo(() => {
      if (!result || !requested || !summary) return null;
      return {
        tab: "Change Detection",
        params: {
          "H3 cell": requested.cell ?? cell ?? undefined,
          Latitude: requested.lat,
          Longitude: requested.lng,
          Before: summary.before,
          After: summary.after,
        },
        stats: {
          Verdict: summary.band.label,
          "Area changed": `${summary.percent}%`,
        },
        notes: [
          `${summary.band.label}: about ${summary.percent}% of this location changed between ${summary.before} and ${summary.after}.`,
        ],
      };
    }, [result, requested, summary, cell]),
  );

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    run.mutate(
      cellValid
        ? { cell: cellTrimmed, t0: [t0From, t0To], t1: [t1From, t1To] }
        : { lat: latN, lng: lngN, resolution, t0: [t0From, t0To], t1: [t1From, t1To] },
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-eikon-midnight">Change Detection</h1>
        <p className="text-sm text-eikon-muted">See what changed at a location over time</p>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_2fr]">
        {/* ---- Left: location and the two periods ---- */}
        <form onSubmit={onSubmit} className="space-y-3 rounded-lg border p-4">
          <h2 className="text-sm font-semibold text-eikon-midnight">Location</h2>
          <label className="block text-sm">
            <span className="mb-1 block text-eikon-muted">Input type</span>
            <select
              value={inputMode}
              onChange={(e) => setInputMode(e.target.value as InputMode)}
              className="w-full rounded border px-2 py-1.5"
            >
              {INPUT_MODES.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </label>

          {isHexMode ? (
            <label className="block text-sm">
              <span className="mb-1 block text-eikon-muted">H3 cell</span>
              <input
                value={cellId}
                onChange={(e) => setCellId(e.target.value)}
                placeholder="e.g. 87195c2ceffffff"
                spellCheck={false}
                className="w-full rounded border px-2 py-1.5 font-mono"
              />
              {cellTrimmed.length > 0 && (
                <span
                  className={`mt-1 block text-xs ${cellValid ? "text-green-700" : "text-red-700"}`}
                >
                  {cellValid
                    ? `Resolution ${getResolution(cellTrimmed)} — ${centre![0].toFixed(6)}, ${centre![1].toFixed(6)}`
                    : "Not a valid H3 cell index."}
                </span>
              )}
            </label>
          ) : (
            <>
              <label className="block text-sm">
                <span className="mb-1 block text-eikon-muted">Latitude</span>
                <input
                  value={lat}
                  onChange={(e) => setLat(e.target.value)}
                  className="w-full rounded border px-2 py-1.5"
                />
              </label>
              <label className="block text-sm">
                <span className="mb-1 block text-eikon-muted">Longitude</span>
                <input
                  value={lng}
                  onChange={(e) => setLng(e.target.value)}
                  className="w-full rounded border px-2 py-1.5"
                />
              </label>
            </>
          )}

          <label className="block text-sm">
            <span className="mb-1 block text-eikon-muted">Resolution</span>
            <select
              value={effectiveResolution}
              onChange={(e) => setResolution(Number(e.target.value))}
              disabled={isHexMode}
              className="w-full rounded border px-2 py-1.5 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-eikon-muted"
            >
              {RESOLUTIONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
            {isHexMode && (
              <span className="mt-1 block text-xs text-eikon-muted">Set automatically</span>
            )}
          </label>

          <h2 className="pt-1 text-sm font-semibold text-eikon-midnight">Compare</h2>
          <div className="grid grid-cols-2 gap-2 text-sm">
            <label className="block">
              <span className="mb-1 block text-eikon-muted">Before, from</span>
              <input
                type="date"
                value={t0From}
                onChange={(e) => setT0From(e.target.value)}
                className="w-full rounded border px-2 py-1.5"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-eikon-muted">Before, to</span>
              <input
                type="date"
                value={t0To}
                onChange={(e) => setT0To(e.target.value)}
                className="w-full rounded border px-2 py-1.5"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-eikon-muted">After, from</span>
              <input
                type="date"
                value={t1From}
                onChange={(e) => setT1From(e.target.value)}
                className="w-full rounded border px-2 py-1.5"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-eikon-muted">After, to</span>
              <input
                type="date"
                value={t1To}
                onChange={(e) => setT1To(e.target.value)}
                className="w-full rounded border px-2 py-1.5"
              />
            </label>
          </div>
          {!periodsValid && (
            <p className="text-xs text-red-700">A period cannot end before it starts.</p>
          )}

          <button
            type="submit"
            disabled={!canSubmit}
            className="w-full rounded bg-eikon-accent px-4 py-2 text-white disabled:opacity-50"
          >
            {run.isPending ? "Comparing…" : "Detect change"}
          </button>
        </form>

        {/* ---- Right: the finding ---- */}
        <div className="min-w-0">
          {run.error && (
            <p className="rounded bg-red-50 px-3 py-2 text-sm text-red-700">
              {run.error instanceof Error ? run.error.message : "Change detection failed"}
            </p>
          )}

          {result && requested && summary ? (
            <div className="space-y-5">
              {/* The answer, before any of the evidence for it. */}
              <div className="flex flex-wrap items-stretch gap-3">
                {/* The figure sits in its own card beside the verdict, carrying
                    the same band colour: the number and the word it earned are
                    the one finding, so they are not coloured as two things. */}
                <div
                  className={`flex min-w-[8rem] flex-col justify-center rounded-lg px-4 py-3 text-center ${summary.band.tone}`}
                >
                  <div className="text-xs uppercase tracking-wide opacity-70">
                    Area changed
                  </div>
                  <div className="mt-1 text-2xl font-bold">{summary.percent}%</div>
                </div>
                <div
                  className={`flex min-w-[16rem] flex-1 flex-col justify-center rounded-lg px-4 py-3 ${summary.band.tone}`}
                >
                  <p className="text-xl font-bold">{summary.band.label}</p>
                  <p className="mt-0.5 text-sm">
                    {summary.percent === 0
                      ? `Nothing here looks different between ${summary.before} and ${summary.after}.`
                      : `Comparing ${summary.before} with ${summary.after}.`}
                  </p>
                </div>
              </div>

              {result.heatmap && (
                <Render
                  title="Where it changed"
                  caption="Darker patches changed more. Outlined patches are the ones counted as changed."
                  src={result.heatmap}
                />
              )}

              {/* Side by side and touching, wrapping only when the column is
                  too narrow for both: a before/after the eye has to travel
                  between is not a comparison. */}
              {(result.t0Image || result.t1Image) && (
                <div className="flex flex-wrap items-start gap-4">
                  {result.t0Image && (
                    <Render
                      title="Before"
                      caption={
                        summary.changed.length
                          ? `${summary.before} — outlined areas are the ones that changed`
                          : summary.before
                      }
                      src={result.t0Image}
                      outlines={summary.changed}
                      extent={summary.extent}
                      width={PERIOD_DISPLAY_WIDTH}
                    />
                  )}
                  {result.t1Image && (
                    <Render
                      title="After"
                      caption={
                        summary.changed.length
                          ? `${summary.after} — outlined areas are the ones that changed`
                          : summary.after
                      }
                      src={result.t1Image}
                      outlines={summary.changed}
                      extent={summary.extent}
                      width={PERIOD_DISPLAY_WIDTH}
                    />
                  )}
                </div>
              )}

              {/* The workings, for whoever wants them. */}
              <details className="rounded border text-sm">
                <summary className="cursor-pointer px-3 py-2 font-medium text-eikon-midnight">
                  Measurements
                </summary>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-1 px-3 pb-3 text-xs">
                  <dt className="text-eikon-muted">Location</dt>
                  <dd className="font-mono text-eikon-midnight">{requested.cell ?? cell}</dd>
                  <dt className="text-eikon-muted">Patches changed</dt>
                  <dd className="text-eikon-midnight">
                    {summary.changed.length} of {result.quadrats.length}
                  </dd>
                  <dt className="text-eikon-muted">Change score range</dt>
                  <dd className="text-eikon-midnight">
                    {summary.min.toFixed(3)} to {summary.max.toFixed(3)}
                  </dd>
                </dl>
              </details>
            </div>
          ) : (
            !run.error && (
              <div className="flex min-h-[300px] items-center justify-center rounded-lg border border-dashed text-sm text-eikon-muted">
                {run.isPending ? "Comparing…" : ""}
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );
}
