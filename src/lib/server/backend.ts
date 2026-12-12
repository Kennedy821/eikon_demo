/**
 * SERVER-ONLY backend bridge for the EIKON APIs.
 *
 * The Streamlit app talked to two different backends:
 *   - NGROK    (https://slugai.eikon.ngrok.app) — app-level endpoints
 *     (credits, search submit/status, object detection, chat queue, TTS).
 *   - PAGEKITE (https://slugai.pagekite.me)      — the eikonsai SDK endpoints
 *     (auth, location description/image, similarity).
 *
 * Endpoint names + payload shapes below are taken verbatim from
 * eikon_demo_app_beta.py and the installed `eikonsai` package source, so the
 * migrated client is byte-for-byte compatible with the live backend.
 *
 * This module must never be imported into a Client Component — it is used only
 * by route handlers under src/app/api/eikon/*. That keeps the api_key and the
 * upstream URLs off the browser and sidesteps CORS entirely.
 */

// NOTE: only import this from route handlers (src/app/api/**), which always run
// on the server. Never import it into a Client Component.

export const NGROK_BASE =
  process.env.EIKON_NGROK_BASE_URL ?? "https://slugai.eikon.ngrok.app";
export const PAGEKITE_BASE =
  process.env.EIKON_PAGEKITE_BASE_URL ?? "https://slugai.pagekite.me";
export const GILGAMESH_BASE =
  process.env.EIKON_GILGAMESH_BASE_URL ?? "https://slugai.gilgamesh.ngrok.app";

export interface BackendCall {
  base: string;
  path: string;
  method?: "GET" | "POST";
}

/** Endpoint registry — single source of truth for upstream routes. */
export const BACKEND = {
  // ---- auth (pagekite, via eikonsai.utils.get_api_key_from_credentials) ----
  auth: { base: NGROK_BASE, path: "/eikon_get_api_key_for_user", method: "POST" },

  // ---- registration (ngrok) — the two endpoints the Streamlit sign-up form
  //      used (eikon_registration_form.py): one checks whether the email is
  //      already an EIKON account, the other writes the new user row and seeds
  //      their credit balance. The api_key is minted server-side by the backend.
  checkUserEmail: { base: NGROK_BASE, path: "/check_user_email_eikon_user", method: "POST" },
  addNewUser: { base: NGROK_BASE, path: "/add_new_eikon_user", method: "POST" },

  // ---- credits (ngrok) ----
  credits: { base: NGROK_BASE, path: "/check_eikon_api_credits", method: "POST" },

  // ---- search (ngrok, submit + poll) ----
  searchSubmit: { base: NGROK_BASE, path: "/eikon_search_agent_api_uk_submit", method: "POST" },
  searchStatus: { base: NGROK_BASE, path: "/eikon_search_agent_api_uk_status", method: "GET" },
  checkJobComplete: {
    base: NGROK_BASE,
    path: "/check_if_eikon_search_agent_api_job_complete_web",
    method: "POST",
  },

  // ---- rapid search (ngrok) — a separate pipeline with its own submit,
  //      status and progress endpoints. Selected by the "rapid" effort level.
  rapidSearchSubmit: {
    base: NGROK_BASE,
    path: "/eikon_search_agent_api_uk_rapid_search_submit",
    method: "POST",
  },
  rapidSearchStatus: {
    base: NGROK_BASE,
    path: "/eikon_search_agent_api_uk_rapid_search_status",
    method: "GET",
  },
  rapidCheckJobComplete: {
    base: NGROK_BASE,
    path: "/check_if_eikon_search_agent_api_uk_rapid_search_job_complete_web",
    method: "POST",
  },

  // ---- OSM search (ngrok) — the any-country rapid pipeline, serving the
  //      countries described from OSM data rather than the UK/Hong Kong
  //      imagery stack. Same payloads and response shapes as the rapid trio
  //      above; only the paths differ.
  //
  //      One behavioural difference: the status route answers an unrecognised
  //      job with HTTP 404 rather than a 200 carrying an `error` field, so the
  //      status handler has to treat that as a dead job instead of a transient
  //      poll failure.
  rapidSearchSubmitOsm: {
    base: NGROK_BASE,
    path: "/eikon_search_agent_api_any_country_rapid_search_osm_submit",
    method: "POST",
  },
  rapidSearchStatusOsm: {
    base: NGROK_BASE,
    path: "/eikon_search_agent_api_any_country_rapid_search_osm_status",
    method: "GET",
  },
  rapidCheckJobCompleteOsm: {
    base: NGROK_BASE,
    path: "/check_if_eikon_search_agent_api_any_country_rapid_search_osm_job_complete_web",
    method: "POST",
  },

  // ---- context (pagekite, via eikonsai.context) ----
  locationDescription: { base: NGROK_BASE, path: "/get_location_description", method: "POST" },
  locationImage: { base: NGROK_BASE, path: "/get_location_image", method: "POST" },
  // v2 — country-aware. Same payload as v1 plus `country`.
  locationDescriptionV2: {
    base: NGROK_BASE,
    path: "/get_location_description_v2",
    method: "POST",
  },
  locationImageV2: { base: NGROK_BASE, path: "/get_location_image_v2", method: "POST" },

  // ---- similarity (unified endpoint; similarity_type in the payload selects
  //      visual / descriptive / combined / latent / holistic / mm) ----
  abstractedSimilarity: { base: NGROK_BASE, path: "/abstracted_similarity_comparison", method: "POST" },
  // Country-aware variant: same payload plus origin_country/dest_country,
  // which are resolved per location via `locationCountry` first.
  abstractedSimilarityAnyCountry: {
    base: NGROK_BASE,
    path: "/abstracted_similarity_comparison_any_country",
    method: "POST",
  },
  // Resolves a [lat, lon] to the country that serves it.
  locationCountry: { base: NGROK_BASE, path: "/get_location_country", method: "POST" },

  // ---- object detection (ngrok) ----
  objectsDetected: { base: NGROK_BASE, path: "/get_objects_detected_in_location", method: "POST" },
  yoloDetection: { base: NGROK_BASE, path: "/yolo_object_detection_on_image", method: "POST" },

  // ---- chat (ngrok, queue + poll + reasoning traces) ----
  chatSubmit: { base: NGROK_BASE, path: "/eikon_ai_chat_queue", method: "POST" },
  chatStatus: { base: NGROK_BASE, path: "/eikon_ai_chat_queue_status", method: "GET" },
  chatTraces: { base: NGROK_BASE, path: "/eikon_ai_chat_reasoning_traces", method: "POST" },

  // ---- portfolio (ngrok) ----
  // NB: the SDK's eikon_portfolio_comparison_uk() function POSTs to
  // /eikon_portfolio_comparison_uk_dnn — the function name and route differ.
  // This is the variant that works; payload + response shape are identical.
  portfolio: { base: NGROK_BASE, path: "/eikon_portfolio_comparison_uk_dnn", method: "POST" },

  // ---- history (ngrok, via eikonsai.utils.get_previous_search_api_results) ----
  previousSearches: {
    base: NGROK_BASE,
    path: "/get_latest_results_for_eikon_search_agent_api_job_web_many",
    method: "POST",
  },

  // ---- drone corridor (ngrok) ----
  workerAwake: { base: NGROK_BASE, path: "/eikon_search_worker_awake", method: "POST" },
  corridorAssessment: {
    base: NGROK_BASE,
    path: "/run_assessment_custom_polygon_cuda",
    method: "POST",
  },
  safestRoute: { base: NGROK_BASE, path: "/eikon_safest_route_pathfinder", method: "POST" },

  // ---- site selection (ngrok) ----
  // Scores desired criteria against undesired ones over a set of H3 cells and
  // returns the net-desired table in one call. Required fields, in the order
  // the endpoint validates them: api_key, desired_criteria,
  // undesired_criteria, h3_cells — plus the parallel
  // desired_criteria_weighting / undesired_criteria_weighting lists. Both
  // criteria lists must be non-empty.
  siteSelection: { base: NGROK_BASE, path: "/eikon_site_selection", method: "POST" },

  // Resolves a named area to the H3 cells covering it, so a by-area scope can
  // be turned into the `h3_cells` the site selection endpoint requires without
  // shipping the district geometry to the browser. Takes `country` alongside
  // `area_name` and defaults it to the UK, so a non-UK area without one is
  // rejected as an unknown UK district rather than resolved.
  areaCells: { base: NGROK_BASE, path: "/get_h3_cells_for_area", method: "POST" },

  // The area names a country accepts, which is what areaCells and the search
  // pipeline both validate against. Takes `country`; answers 400 for one it
  // covers no areas for, naming the set it does.
  supportedAreas: { base: NGROK_BASE, path: "/list_supported_areas", method: "POST" },

  // ---- remote location assessment (ngrok, via eikonsai.jobs.get_location_verification) ----
  // One long-blocking POST kicks the job off; a separate endpoint reports the
  // latest checkpoint and (on completion) the full result. "fast" execution
  // uses the _v2 route and only covers a subset of very large areas; "standard"
  // covers every cell.
  //
  // The _any_country pair takes `country` ("uk" or "hongkong") and serves a
  // custom AOI anywhere. They reject `area_list` — on those routes an
  // aoi_type of "standard" means the whole country — so a named UK area still
  // goes to the original pair, which is the only one that accepts it.
  remoteVerificationStandard: {
    base: NGROK_BASE,
    path: "/get_eikon_remote_location_verification",
    method: "POST",
  },
  remoteVerificationFast: {
    base: NGROK_BASE,
    path: "/get_eikon_remote_location_verification_v2",
    method: "POST",
  },
  remoteVerificationStandardAnyCountry: {
    base: NGROK_BASE,
    path: "/get_eikon_remote_location_verification_any_country",
    method: "POST",
  },
  remoteVerificationFastAnyCountry: {
    base: NGROK_BASE,
    path: "/get_eikon_remote_location_verification_v2_any_country",
    method: "POST",
  },
  remoteVerificationStatus: {
    base: NGROK_BASE,
    path: "/check_if_eikon_remote_location_verification_job_complete",
    method: "POST",
  },

  // ---- voice ----
  // ---- change detection (ngrok) ----
  // Compares one location between two date windows. Takes the location as
  // either `h3_cell` or `lat`/`lng` plus `resolution`, and each window as a
  // [from, to] pair of YYYY-MM-DD dates.
  changeDetection: { base: NGROK_BASE, path: "/eikon_change_detection", method: "POST" },

  tts: { base: NGROK_BASE, path: "/eikon_tts", method: "POST" },
  kokoroTts: { base: GILGAMESH_BASE, path: "/kokoro_tts", method: "POST" },
} as const satisfies Record<string, BackendCall>;

export type BackendKey = keyof typeof BACKEND;

export class BackendError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "BackendError";
    this.status = status;
  }
}

interface CallOptions {
  /** JSON body for POST. */
  json?: Record<string, unknown>;
  /** Query params for GET. */
  query?: Record<string, string | number | undefined>;
  /** Per-call timeout (ms). Matches the generous timeouts in the Python app. */
  timeoutMs?: number;
}

interface FetchOptions extends CallOptions {
  method?: "GET" | "POST" | "PUT" | "DELETE";
}

/**
 * Low-level upstream fetch. Use this directly when the path is dynamic
 * (e.g. the memory endpoints embed the api_key: /memory/{api_key}).
 */
export async function backendFetch<T = unknown>(
  base: string,
  path: string,
  opts: FetchOptions = {},
): Promise<T> {
  const { json, query, timeoutMs = 120_000, method = json ? "POST" : "GET" } = opts;

  const url = new URL(path, base);
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined) url.searchParams.set(k, String(v));
    }
  }

  const headers: Record<string, string> = {};
  if (json) headers["Content-Type"] = "application/json";
  // ngrok's free tier injects a browser-warning interstitial without this.
  if (base === NGROK_BASE) headers["ngrok-skip-browser-warning"] = "true";

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url.toString(), {
      method,
      headers,
      body: json ? JSON.stringify(json) : undefined,
      signal: controller.signal,
      cache: "no-store",
    });

    if (!res.ok) {
      const text = await res.text().catch(() => res.statusText);
      throw new BackendError(res.status, text.slice(0, 300));
    }

    const contentType = res.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      return (await res.json()) as T;
    }
    return (await res.text()) as unknown as T;
  } catch (err) {
    if (err instanceof BackendError) throw err;
    const message = err instanceof Error ? err.message : "Unknown backend error";
    throw new BackendError(502, message);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Call a registered upstream EIKON endpoint and return parsed JSON.
 * Mirrors the requests.get/post calls in the Streamlit app.
 */
export function callBackend<T = unknown>(key: BackendKey, opts: CallOptions = {}): Promise<T> {
  const { base, path, method } = BACKEND[key];
  return backendFetch<T>(base, path, { ...opts, method });
}
