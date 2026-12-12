/**
 * Client-side API — calls our own Next.js route handlers under /api/eikon/*,
 * which proxy to the EIKON backends. Same-origin, so no CORS; the api_key never
 * touches an external origin from the browser.
 */

import type {
  SearchResult,
  LocationContext,
  SimilarityResult,
  RemoteAssessmentStatus,
} from "./types";
import type { RawTrace } from "./chatFormat";

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? res.statusText);
  return data as T;
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? res.statusText);
  return data as T;
}

// ---- auth ----
export function login(email: string, password: string) {
  return postJson<{ apiKey: string; email: string }>("/api/eikon/auth", { email, password });
}

// ---- registration ----
export function registerUser(input: {
  firstName: string;
  lastName: string;
  email: string;
  password: string;
  accountType: string;
}) {
  return postJson<{ email: string }>("/api/eikon/register", input);
}

// ---- credits ----
export function getCredits(apiKey: string) {
  return postJson<{ balance: number | null }>("/api/eikon/credits", { apiKey });
}

// ---- change detection ----
/** A [from, to] pair of YYYY-MM-DD dates. */
export type DateWindow = [string, string];

/**
 * One location and the two periods to compare it across. The location is
 * given either as an H3 cell or as coordinates plus the resolution to read
 * them at — the endpoint takes one form or the other, not both.
 */
export interface ChangeDetectionInput {
  apiKey: string;
  cell?: string;
  lat?: number;
  lng?: number;
  resolution?: number;
  t0: DateWindow;
  t1: DateWindow;
}

/** One cell of the grid the location is divided into. */
export interface Quadrat {
  id: string;
  row: number;
  col: number;
  /** How much this quadrat changed between the two periods, 0 to 1. */
  score: number;
  /** The share of each period's imagery that was usable here. */
  validT0: number;
  validT1: number;
  /** Where this patch sits in the period images, in their own pixels. */
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface ChangeDetectionResult {
  /** The backend's own renders, each base64 or a data URL. */
  heatmap: string | null;
  /** The location as it looked in each period, which the heatmap scores. */
  t0Image: string | null;
  t1Image: string | null;
  quadrats: Quadrat[];
  /** Share of quadrats scoring above `threshold`, as the backend counts it. */
  percentAbove: number | null;
  threshold: number;
}

export function runChangeDetection(input: ChangeDetectionInput) {
  return postJson<ChangeDetectionResult>("/api/eikon/change-detection", input);
}

// ---- supported areas ----
/**
 * The area names a country's by-area runs may name. `supported: false` means
 * the backend covers no areas there, which the tabs read as "do not offer the
 * by-area option" rather than as an error.
 */
export function getSupportedAreas(apiKey: string, country: string) {
  return postJson<{ areas: string[]; supported: boolean }>("/api/eikon/areas", {
    apiKey,
    country,
  });
}

/**
 * The H3 cells covering a named area. Only for a tab that needs the count
 * before it runs — see the route.
 */
export function getAreaCells(apiKey: string, country: string, area: string) {
  return postJson<{ cells: string[] }>("/api/eikon/area-cells", { apiKey, country, area });
}

// ---- search ----
export function submitSearch(input: {
  prompt: string;
  apiKey: string;
  effort?: string;
  spatialResolution?: string;
  borough?: string | null;
  /**
   * Optional custom AOI as a GeoJSON FeatureCollection (CRS 4326), mirroring a
   * geopandas gdf[["unique_id","geometry"]].to_json(). Only sent by the
   * experimental Search tab's "Map selection" mode; production search omits it.
   */
  geodataframe?: unknown;
  /** Route to the rapid search pipeline instead of the standard one. */
  rapid?: boolean;
  /** "uk" or "hongkong". Sent with rapid searches. */
  country?: string;
}) {
  return postJson<{ jobId: string }>("/api/eikon/search/submit", input);
}

export function getSearchStatus(jobId: string, rapid = false, country?: string) {
  const q = new URLSearchParams({ jobId });
  if (rapid) q.set("rapid", "true");
  // Sent so the server can keep an OSM-pipeline job on its own status route.
  if (country) q.set("country", country);
  return getJson<{ status: string; results?: SearchResult[]; error?: string }>(
    `/api/eikon/search/status?${q.toString()}`,
  );
}

export interface SearchProgress {
  latestCkpt: string;
  jobComplete: boolean;
}

export function getSearchProgress(
  apiKey: string,
  jobId?: string,
  rapid = false,
  country?: string,
) {
  return postJson<SearchProgress>("/api/eikon/search/progress", {
    apiKey,
    ...(jobId ? { jobId } : {}),
    ...(rapid ? { rapid: true } : {}),
    ...(country ? { country } : {}),
  });
}

// ---- context ----
export function getContext(input: {
  lat: number;
  lon: number;
  resolution: string;
  apiKey: string;
  /** "uk" or "hongkong". Defaults to uk server-side. */
  country?: string;
}): Promise<LocationContext & { image: string | null }> {
  return postJson("/api/eikon/context", input);
}

// ---- similarity ----
export function getSimilarity(input: {
  location1: [number, number];
  location2: [number, number];
  resolution: string;
  apiKey: string;
  type?: "visual" | "descriptive" | "combined" | "all";
}) {
  return postJson<SimilarityResult>("/api/eikon/similarity", input);
}

// ---- object detection ----
export interface DetectionResponse {
  objects: unknown;
  annotatedImage: string | null;
  resolution: string;
  lat?: number;
  lon?: number;
  locationId?: string;
}

export function detectObjects(input: {
  lat?: number;
  lon?: number;
  locationId?: string;
  resolution: string;
  apiKey: string;
  withImage?: boolean;
}) {
  return postJson<DetectionResponse>("/api/eikon/object-detection", input);
}

// ---- chat ----
export function submitChat(input: {
  message: string;
  modelCotHistory: string[];
  conversationHistory: string[];
  apiKey: string;
  /** What the tab behind the chat is showing, already rendered to text. */
  pageContext?: string;
}) {
  return postJson<{ jobId: string }>("/api/eikon/chat/submit", input);
}

export function getChatStatus(jobId: string) {
  return getJson<{
    status: string;
    result?: {
      in_conversation_information?: string;
      model_response?: string;
      map_bytes?: string[];
    };
    error?: string;
  }>(`/api/eikon/chat/status?jobId=${encodeURIComponent(jobId)}`);
}

// ---- drone corridor ----
export function assessCorridor(input: {
  apiKey: string;
  criteria: string[];
  h3Cells: string[];
  /** "uk" or "hongkong" — selects the backend's reference data. */
  country: string;
}) {
  return postJson<{ assessment: Record<string, unknown>[] }>("/api/eikon/drone/assess", input);
}

/**
 * Risk assessment over an area of interest — the corridor assessment without
 * the corridor. The country is resolved server-side from the AOI geometry;
 * `country` is only a fallback for when that lookup comes back empty.
 */
export function assessArea(input: {
  apiKey: string;
  criteria: string[];
  h3Cells: string[];
  /** The AOI's geometry, or omitted when `area` names it instead. */
  geodataframe?: unknown;
  /** A supported area name, sent in place of geometry. */
  area?: string;
  country?: string;
}) {
  return postJson<{ assessment: Record<string, unknown>[]; country: string }>(
    "/api/eikon/risk-assessment",
    input,
  );
}

export interface SiteSelectionResponse {
  /** The net-desired table, narrowed to the user's own columns. */
  rows: Record<string, unknown>[];
  /** Which column of `rows` holds the H3 index. */
  cellColumn: string;
  /** Columns the map can be coloured by: the combined score, then criteria. */
  scoreColumns: { key: string; label: string }[];
  /** Criteria the returned table carried no column for. */
  unmatchedCriteria: string[];
}

/**
 * Site selection — desired criteria scored against undesired ones over an
 * area of interest, returned as the net-desired table.
 *
 * The weightings are optional and omitted when the user set none, which
 * leaves the backend to apply its own.
 */
export function runSiteSelection(input: {
  apiKey: string;
  desiredCriteria: string[];
  undesiredCriteria: string[];
  /** Only for a drawn or uploaded AOI. */
  h3Cells?: string[];
  /** "UK - all", "UK - area", "Map selection", "GeoJSON upload". */
  spatialResolution?: string;
  selectedArea?: string | null;
  /** Which country's areas the named scopes are resolved against. */
  country?: string;
  desiredWeighting?: number[];
  undesiredWeighting?: number[];
  /** True to score each criterion over its catchment rather than the cell. */
  catchment?: boolean;
  /** Catchment radii in H3 rings, one per criterion, for a catchment run. */
  desiredKrings?: number[];
  undesiredKrings?: number[];
}) {
  return postJson<SiteSelectionResponse>("/api/eikon/site-selection", input);
}

export function findSafestRoutes(input: {
  apiKey: string;
  originHex: string;
  destHex: string;
  assessment: Record<string, unknown>[];
  kring: number;
}) {
  return postJson<{ routesGdf: string }>("/api/eikon/drone/pathfinder", input);
}

export function getChatTraces(apiKey: string, sinceIndex: number) {
  return postJson<{
    traces: RawTrace[];
    latest_index: number;
    is_complete: boolean;
  }>("/api/eikon/chat/traces", { apiKey, sinceIndex });
}

// ---- portfolio ----
export interface PortfolioPair {
  orig: string;
  dest: string;
  origLat: number;
  origLon: number;
  destLat: number;
  destLon: number;
}

export interface PortfolioResult {
  orig: string;
  dest: string;
  similarity: number | null;
}

export function runPortfolio(input: {
  pairs: PortfolioPair[];
  resolution: string;
  similarityType: string;
  apiKey: string;
  /** "uk" or "hongkong". Omitted when the caller has no country context. */
  country?: string;
}) {
  return postJson<{ results: PortfolioResult[] }>("/api/eikon/portfolio", input);
}

// ---- history ----
export interface PreviousSearch {
  columns: string[];
  rows: Record<string, unknown>[];
}

export function getHistory(apiKey: string, numSearches = 3) {
  return postJson<{ searches: PreviousSearch[] }>("/api/eikon/history", { apiKey, numSearches });
}

// ---- memory ----
export interface MemorySnippet {
  id: string;
  type: string;
  content: string;
  created_at: string;
}

export interface MemoryData {
  reflection: { content: string; created_at: string; version: number } | null;
  snippets: MemorySnippet[];
  snippetCountSinceReflection: number;
}

export function getMemory(apiKey: string) {
  return getJson<MemoryData>(`/api/eikon/memory?apiKey=${encodeURIComponent(apiKey)}`);
}

export function reflectMemory(apiKey: string) {
  return postJson<{ reflection: unknown }>("/api/eikon/memory", { apiKey });
}

export async function deleteSnippet(apiKey: string, snippetId: string) {
  const res = await fetch("/api/eikon/memory", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ apiKey, snippetId }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? res.statusText);
  return data as { ok: boolean };
}

export type VoiceName = "Peach" | "Heart" | "Fable";

function normalizeTtsText(raw: string): string {
  return raw
    .replace(/[•·▪◦–—―]/g, " ")
    .replace(/[""]/g, '"')
    .replace(/['']/g, "'")
    .replace(/…/g, "...")
    .replace(/&/g, " and ")
    .replace(/[/\\]/g, " ")
    .replace(/\n|\r|\t/g, " ")
    .replace(/[^A-Za-z0-9\s.,!?'"]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Synthesize speech via the TTS proxy. Returns a revocable blob URL. */
export async function synthesizeSpeech(text: string, voice: VoiceName = "Heart"): Promise<string> {
  const res = await fetch("/api/eikon/tts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: normalizeTtsText(text), voice }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? "TTS failed");
  const { audioBase64 } = data as { audioBase64: string };
  const bytes = Uint8Array.from(atob(audioBase64), (c) => c.charCodeAt(0));
  const blob = new Blob([bytes], { type: "audio/wav" });
  return URL.createObjectURL(blob);
}

// ---- remote location assessment ----
export interface RemoteAssessmentSubmitInput {
  apiKey: string;
  /** A single object class (e.g. "solar_panels") or "all". */
  inspection: string;
  executionMode: "fast" | "standard";
  /** A supported area name — used when no polygon is drawn. */
  area?: string | null;
  /** The country that area belongs to. Required alongside `area`. */
  country?: string;
  /** GeoJSON FeatureCollection (CRS 4326) with a unique_id property — drawn AOI. */
  geodataframe?: unknown;
}

export function submitRemoteAssessment(input: RemoteAssessmentSubmitInput) {
  return postJson<{ jobId: string }>("/api/eikon/remote-assessment/submit", input);
}

export function getRemoteAssessmentStatus(apiKey: string, jobId: string) {
  return postJson<RemoteAssessmentStatus>("/api/eikon/remote-assessment/status", { apiKey, jobId });
}
