"use client";

import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import type { Feature, Polygon } from "geojson";
import { useSearchExperimentalJob } from "@/hooks/useSearchExperimentalJob";
import { usePublishPageContext } from "@/hooks/usePageContext";
import { LocationCards } from "./LocationCards";
import { SearchSummary } from "./SearchSummary";
import type { SearchResult } from "@/lib/types";
import { Envelope } from "@/components/layout/Envelope";
import { useCollapseOnResult } from "@/hooks/useCollapseOnResult";
import { useSupportedAreas } from "@/hooks/useSupportedAreas";
import AreaCellCount from "@/components/AreaCellCount";

import {
  COUNTRIES as SHARED_COUNTRIES,
  countriesByRegion,
  type CountryValue,
} from "@/lib/countries";

// deck.gl / maplibre touch `window` — load client-only. Experimental fork of
// the results map: renders "More like this" matches teal with match tooltips.
const ResultsMap = dynamic(() => import("./ResultsMap"), {
  ssr: false,
  loading: () => <div className="h-[480px] w-full animate-pulse bg-eikon-panel" />,
});

// AOI drawing map (maplibre + terra-draw) — client-only.
const PolygonDrawMap = dynamic(() => import("@/components/map/PolygonDrawMap"), {
  ssr: false,
  loading: () => <div className="h-[380px] w-full animate-pulse rounded-lg bg-eikon-panel" />,
});

// Every search goes to the newer pipeline, which has its own submit, status
// and progress endpoints and is the country-aware one. The effort level is
// independent of that choice: all of these are sent to it verbatim as
// effort_selection.
const EFFORT_LEVELS = ["rapid", "test", "quick", "moderate", "exhaustive"];
const MAP_SELECTION = "Map selection";

/**
 * A resolution is held as a mode rather than a literal string, because the
 * value the backend wants ("UK - all", "hongkong - all") is country-specific.
 * Both the option label and the submitted value are derived from the country,
 * so a new country needs only a COUNTRIES entry.
 */
const RESOLUTION_MODES = ["all", "area", "map"] as const;
type ResolutionMode = (typeof RESOLUTION_MODES)[number];

/**
 * Everything that varies by country lives here, so adding a country is one
 * entry rather than a new conditional in each control.
 *
 * The geography — label, region and map framing — comes from the shared
 * COUNTRY table; only what is specific to searching is set here.
 * `searchPrefix` is the prefix of the spatial_resolution_for_search value sent
 * to the backend and `shortLabel` is the user-facing one, both of which match
 * the country's own value and label for every country except the UK.
 *
 * Which countries can be searched by area is not set here: it is whichever
 * ones /list_supported_areas answers with names, asked at runtime. A table
 * would be a second copy of something the backend already knows and would go
 * stale the next time it gains a country.
 *
 * Everything other than the UK and Hong Kong runs on the OSM pipeline (see
 * searchPipeline), which takes the country's own name as the prefix, as Spain
 * already did.
 */
const SEARCH_OVERRIDES: Partial<
  Record<CountryValue, { shortLabel?: string; searchPrefix?: string }>
> = {
  uk: { shortLabel: "UK", searchPrefix: "UK" },
};

const COUNTRIES = SHARED_COUNTRIES.map((c) => {
  const override = SEARCH_OVERRIDES[c.value] ?? {};
  return {
    ...c,
    shortLabel: override.shortLabel ?? c.label,
    searchPrefix: override.searchPrefix ?? c.value,
  };
});

const COUNTRY_GROUPS = countriesByRegion(COUNTRIES);

function countryDef(value: CountryValue) {
  return COUNTRIES.find((c) => c.value === value) ?? COUNTRIES[0];
}

/** The spatial_resolution_for_search value sent to the backend. */
function resolutionValue(mode: ResolutionMode, country: CountryValue): string {
  if (mode === "map") return MAP_SELECTION;
  return `${countryDef(country).searchPrefix} - ${mode}`;
}

function resolutionLabel(mode: ResolutionMode, country: CountryValue): string {
  if (mode === "map") return MAP_SELECTION;
  return `${countryDef(country).shortLabel} - ${mode}`;
}

/**
 * By-area is offered once the backend has confirmed it has areas for this
 * country, and not before: an option that is present and then rejected is
 * worse than one that appears a moment late. Hong Kong is the country that
 * has none today.
 */
function resolutionsFor(hasAreas: boolean): ResolutionMode[] {
  return hasAreas ? [...RESOLUTION_MODES] : RESOLUTION_MODES.filter((m) => m !== "area");
}

/** Build the geodataframe payload — a GeoJSON FeatureCollection with a
 *  unique_id column, mirroring geopandas gdf[["unique_id","geometry"]].to_json()
 *  at CRS 4326. */
function toGeodataframe(feature: Feature<Polygon>) {
  return {
    type: "FeatureCollection" as const,
    features: [
      {
        type: "Feature" as const,
        properties: { unique_id: "aoi_1" },
        geometry: feature.geometry,
      },
    ],
  };
}
const RESULT_VIEWS = ["Map View", "Location Profile", "Data Table"] as const;
type ResultView = (typeof RESULT_VIEWS)[number];

export function SearchExperimentalTab() {
  const [country, setCountry] = useState<CountryValue>("uk");

  function onCountryChange(next: CountryValue) {
    setCountry(next);
    // The area names are per-country, so one country's choice means nothing in
    // the next. Cleared rather than carried over, which would leave a Spanish
    // comarca in the field after a switch to Italy.
    setBorough("");
  }
  const [prompt, setPrompt] = useState("");
  const [effort, setEffort] = useState("test");
  const [resolutionMode, setResolutionMode] = useState<ResolutionMode>("all");
  const [borough, setBorough] = useState("");
  const [view, setView] = useState<ResultView>("Map View");
  const [selectedProfileIndex, setSelectedProfileIndex] = useState(0);
  const [aoi, setAoi] = useState<Feature<Polygon> | null>(null);

  const areas = useSupportedAreas(country);
  const hasAreas = !!areas.data?.supported;
  const resolutions = resolutionsFor(hasAreas);
  // A country switch can land on a country with no areas while "area" is the
  // selected mode, which would submit a resolution the backend cannot serve.
  useEffect(() => {
    if (resolutionMode === "area" && areas.data && !areas.data.supported) {
      setResolutionMode("all");
    }
  }, [resolutionMode, areas.data]);
  const {
    submit,
    reset,
    addResults,
    jobCountry,
    isRunning,
    isComplete,
    results,
    stage,
    error,
  } = useSearchExperimentalJob();

  // The drawing map folds away once there are results to read.
  const [mapOpen, setMapOpen] = useCollapseOnResult(results.length > 0);

  const isMapSelection = resolutionMode === "map";
  // When drawing a custom AOI, an area must be drawn before searching; by
  // area, one must be chosen. The field starts on no area rather than on
  // whichever name sorts first, so this is what stops a by-area search
  // submitting without a deliberate choice.
  const canSubmit =
    prompt.trim().length > 0 &&
    !isRunning &&
    (!isMapSelection || !!aoi) &&
    (resolutionMode !== "area" || !!borough);

  // Offer the finished results to the Eikon AI panel. Everything the model
  // needs to interpret a hit is a column: the relevance and AI scores, the
  // rationale behind them, what was detected on the ground and the written
  // description — none of which a screenshot of the map would carry.
  usePublishPageContext(
    useMemo(() => {
      if (!isComplete || results.length === 0) return null;
      const scored = results.filter((r) => typeof r.relevance === "number");
      const recommended = results.filter(
        (r) => (r.aiModelEvaluation ?? 0) >= 0.5 || r.aiEvaluation === 1,
      );
      return {
        tab: "Search",
        params: {
          Country: jobCountry,
          "Search query": prompt,
          "Search effort": effort,
          "Spatial resolution": resolutionValue(resolutionMode, country),
          Area: resolutionMode === "area" ? borough : undefined,
          "Area of interest": isMapSelection ? "a polygon drawn on the map" : undefined,
        },
        stats: {
          Locations: results.length,
          "AI recommended": recommended.length,
          "Relevance range": scored.length
            ? `${Math.min(...scored.map((r) => r.relevance as number)).toFixed(3)} to ${Math.max(
                ...scored.map((r) => r.relevance as number),
              ).toFixed(3)}`
            : undefined,
        },
        table: {
          columns: [
            "h3_cell",
            "lat",
            "lon",
            "relevance",
            "ai_score",
            "objects_detected",
            "description",
            "ai_rationale",
          ],
          rows: results.map((r) => [
            r.locationId,
            r.lat,
            r.lon,
            r.relevance,
            r.aiModelEvaluation ?? r.aiEvaluation,
            (r.objectsDetected ?? [])
              .map((o) => (o.coverage === undefined ? o.name : `${o.name} ${o.coverage}`))
              .join("; "),
            r.description,
            r.aiModelRationale ?? r.aiRationale,
          ]),
        },
      };
    }, [
      isComplete,
      results,
      jobCountry,
      prompt,
      effort,
      resolutionMode,
      country,
      borough,
      isMapSelection,
    ]),
  );

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    submit({
      prompt,
      effort,
      // Every effort level, "rapid" included, goes to the newer pipeline.
      rapid: true,
      country,
      spatialResolution: resolutionValue(resolutionMode, country),
      borough: resolutionMode === "area" ? borough : null,
      geodataframe: isMapSelection && aoi ? toGeodataframe(aoi) : undefined,
    });
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-eikon-midnight">Location Search</h1>
        <p className="text-sm text-eikon-muted">
          Search for locations.
        </p>
      </div>

      {/* Two-column layout mirrors st.columns([1, 2]): params left, results right. */}
      <div className="grid gap-6 lg:grid-cols-[1fr_2fr]">
        {/* ---- Left: search parameters + progress + summary ---- */}
        <div className="space-y-4">
          <form onSubmit={onSubmit} className="space-y-3 rounded-lg border p-4">
            <h2 className="text-sm font-semibold text-eikon-midnight">Search parameters</h2>

            <label className="block text-sm">
              <span className="mb-1 block text-eikon-muted">Country</span>
              <select
                value={country}
                onChange={(e) => onCountryChange(e.target.value as CountryValue)}
                className="w-full rounded border px-2 py-1.5"
              >
                {COUNTRY_GROUPS.map((group) => (
                  <optgroup key={group.region} label={group.region}>
                    {group.countries.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>

            <label className="block text-sm">
              <span className="mb-1 block text-eikon-muted">Spatial resolution</span>
              <select
                value={resolutionMode}
                onChange={(e) => setResolutionMode(e.target.value as ResolutionMode)}
                className="w-full rounded border px-2 py-1.5"
              >
                {resolutions.map((m) => (
                  <option key={m} value={m}>
                    {resolutionLabel(m, country)}
                  </option>
                ))}
              </select>
            </label>

            {resolutionMode === "area" && (
              <div className="space-y-2">
                <label className="block text-sm">
                  <span className="mb-1 block text-eikon-muted">Area</span>
                  <select
                    value={borough}
                    onChange={(e) => setBorough(e.target.value)}
                    disabled={areas.isPending}
                    className="w-full rounded border px-2 py-1.5"
                  >
                    <option value="">Choose an area</option>
                    {(areas.data?.areas ?? []).map((a) => (
                      <option key={a}>{a}</option>
                    ))}
                  </select>
                </label>
                <AreaCellCount country={country} area={borough} />
              </div>
            )}

            {isMapSelection && (
              <Envelope
                title="Draw area of interest"
                open={mapOpen}
                onOpenChange={setMapOpen}
              >
                <PolygonDrawMap
                  key={country}
                  onChange={setAoi}
                  initialView={countryDef(country).mapView}
                />
                <p className={`text-xs ${aoi ? "text-green-700" : "text-eikon-muted"}`}>
                  {aoi
                    ? "✓ Area captured — this polygon will scope the search."
                    : "Navigate the map, pick a tool (Polygon, Rectangle, or Circle), and draw an area to search within."}
                </p>
              </Envelope>
            )}

            <label className="block text-sm">
              <span className="mb-1 block text-eikon-muted">Search query</span>
              <textarea
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="e.g., I'm looking for an airport"
                rows={4}
                className="w-full rounded border px-3 py-2"
              />
            </label>

            <label className="block text-sm">
              <span className="mb-1 block text-eikon-muted">Search effort</span>
              <select
                value={effort}
                onChange={(e) => setEffort(e.target.value)}
                className="w-full rounded border px-2 py-1.5"
              >
                {EFFORT_LEVELS.map((l) => (
                  <option key={l}>{l}</option>
                ))}
              </select>
            </label>

            <div className="flex gap-2">
              <button
                type="submit"
                disabled={!canSubmit}
                className="flex-1 rounded bg-eikon-accent px-4 py-2 text-white disabled:opacity-50"
              >
                {isRunning ? "Searching…" : "Search"}
              </button>
              {(isComplete || error) && (
                <button
                  type="button"
                  onClick={reset}
                  className="rounded border px-4 py-2 text-eikon-midnight"
                >
                  Reset
                </button>
              )}
            </div>

            {/* Escape hatch for a stranded search — mirrors the drone tab's
                "Reset assessment lock". Without it, a job that never completes
                leaves the form locked (jobId persists across reloads). */}
            {isRunning && (
              <>
                <button
                  type="button"
                  onClick={reset}
                  className="w-full rounded border px-4 py-2 text-sm text-eikon-midnight"
                >
                  Reset search lock
                </button>
                <p className="text-xs text-eikon-muted">
                  A search is already running. If you believe it has stalled or crashed, reset it
                  to start a new one.
                </p>
              </>
            )}
          </form>

          {isRunning && (
            <div className="space-y-2 rounded-lg border p-4">
              <div className="flex justify-between text-sm">
                <span className={stage.level === "success" ? "text-green-700" : "text-eikon-midnight"}>
                  {stage.status}
                </span>
                <span className="text-eikon-muted">{stage.progress}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded bg-eikon-panel">
                <div
                  className="h-full bg-eikon-accent transition-all duration-500"
                  style={{ width: `${stage.progress}%` }}
                />
              </div>
              <p className="text-xs text-eikon-muted">{stage.detail}</p>
            </div>
          )}

          {isComplete && <SearchSummary results={results} />}
        </div>

        {/* ---- Right: results ---- */}
        <div className="min-w-0">
          {error && (
            <p className="rounded bg-red-50 px-3 py-2 text-sm text-red-700">
              {error instanceof Error ? error.message : "Search failed"}
            </p>
          )}

          {isComplete ? (
            <div className="space-y-4">
              <div className="flex gap-2 border-b">
                {RESULT_VIEWS.map((v) => (
                  <button
                    key={v}
                    onClick={() => setView(v)}
                    className={`border-b-2 px-3 py-2 text-sm font-medium ${
                      view === v
                        ? "border-eikon-navy text-eikon-navy font-bold"
                        : "border-transparent text-eikon-muted hover:text-eikon-navy"
                    }`}
                  >
                    {v}
                  </button>
                ))}
              </div>

              {view === "Map View" && (
                <ResultsMap
                  results={results}
                  onClickResult={(i) => {
                    setSelectedProfileIndex(i);
                    setView("Location Profile");
                  }}
                />
              )}
              {view === "Location Profile" && (
                <LocationCards
                  results={results}
                  initialIndex={selectedProfileIndex}
                  onAddResults={addResults}
                  country={jobCountry}
                />
              )}
              {view === "Data Table" && <DataTable results={results} />}
            </div>
          ) : (
            !error && (
              <div className="flex h-full min-h-[300px] items-center justify-center rounded-lg border border-dashed text-sm text-eikon-muted">
                {isRunning
                  ? "Searching — results will appear here."
                  : "Enter a search query and click Search to find locations."}
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );
}

const HIDDEN_COLUMNS = new Set(["objects_detected", "ai_rationale", "description"]);

function DataTable({ results }: { results: SearchResult[] }) {
  if (results.length === 0) return <p className="text-sm text-eikon-muted">No locations returned.</p>;

  // Union of raw columns minus the heavy text columns (matches Streamlit).
  const columns = Array.from(
    results.reduce((set, r) => {
      Object.keys(r.raw).forEach((k) => set.add(k));
      return set;
    }, new Set<string>()),
  ).filter((c) => !HIDDEN_COLUMNS.has(c));

  function fmt(col: string, row: SearchResult): string {
    const v = row.raw[col];
    if (col === "search_results" && typeof v === "number") return `${(v * 100).toFixed(1)}%`;
    return v === null || v === undefined ? "" : String(v);
  }

  // The CSV carries every raw column the backend returned, including the heavy
  // text columns the table itself hides (description, AI rationale, detected
  // objects) — the table hides them for readability, not from the export.
  function downloadCsv() {
    const cols = Array.from(
      results.reduce((set, r) => {
        Object.keys(r.raw).forEach((k) => set.add(k));
        return set;
      }, new Set<string>()),
    );
    const esc = (v: unknown) => {
      const s = v === null || v === undefined ? "" : String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = results.map((r) => cols.map((c) => esc(r.raw[c])).join(","));
    const csv = [cols.join(","), ...lines].join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "eikon_search_results.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-3">
      <button onClick={downloadCsv} className="rounded border px-4 py-2 text-sm text-eikon-midnight">
        Download Full Results (CSV)
      </button>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-eikon-panel text-left text-eikon-midnight">
            <tr>
              {columns.map((c) => (
                <th key={c} className="whitespace-nowrap px-3 py-2">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {results.map((r, i) => (
              <tr key={i} className="border-t">
                {columns.map((c) => (
                  <td key={c} className="whitespace-nowrap px-3 py-2">
                    {fmt(c, r)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
