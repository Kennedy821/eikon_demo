# Eikon API

Eikon is a geospatial AI platform that turns satellite imagery into location intelligence. With the API you can search a whole country, or one area of it, for places matching a plain-English description of what is visible from above, such as "large warehouses near motorways". You can also describe and inspect a single location, detect change at a location between two dates, compare locations and areas, and score and rank H3 cells against your own criteria. Search covers the UK, Hong Kong and 29 European countries.

## Authentication

Every request needs an API key, apart from `GET /health` and the `GET` job-status endpoints.

**Getting a key.** Create an account at [https://app.slugai.uk/register](https://app.slugai.uk/register). Then exchange your email address and password for your key with [`POST /eikon_get_api_key_for_user`](#get-your-api-key).

**Sending the key.** Put it in the JSON body as `api_key`. You can send it in an `X-API-Key` header instead, but that only works on `POST` requests that have a JSON body.

The examples below read the key from an environment variable:

```bash
export EIKON_API_KEY="your-api-key"

curl -s -X POST https://slugai.eikon.ngrok.app/check_eikon_api_credits \
  -H "Content-Type: application/json" \
  -d @- <<EOF
{"api_key": "$EIKON_API_KEY"}
EOF
```

## Conventions

- **Base URL:** `https://slugai.eikon.ngrok.app`. Every request with a body is JSON, so send `Content-Type: application/json`.
- **Coordinates:** WGS84 (EPSG:4326) latitude and longitude in decimal degrees, **latitude first** wherever the two are paired. The field names differ between endpoints (`location: [lat, lon]`, `lat`/`lon`, `lat`/`lng`, `origin_lat_list`/`origin_lon_list`), so check each endpoint's table.
- **H3 resolutions:** locations are [H3](https://h3geo.org) cells at resolution 7, 8 or 9. Most endpoints take `resolution` as a word: `"low"` = 7, `"medium"` = 8, `"high"` = 9. Change detection takes the number (7, 8 or 9) instead. Area cells, assessment and site selection work on resolution 9 cells.
- **Async jobs:** search is asynchronous.
  - Submitting a search returns `202` with a `job_id`. You then poll its status endpoint until `status` is `"completed"`.
  - The statuses are `"queued"` (waiting to start), `"processing"` (running) and `"completed"` (the results are in the response).
  - An unknown `job_id` returns `404`.
  - A search usually takes a few minutes and can take up to about 20. Poll every 15 to 30 seconds.
  - If a search still hasn't completed after 30 minutes, stop polling and contact Eikon with its `job_id`.
- **Credits:** credits are in GBP (1 credit = £1).
  - Each endpoint below says whether it is free or paid.
  - A paid request needs a balance above zero. If your balance is zero or below, it returns `400` with `insufficient_credit_balance`.
  - The amount charged varies by request, and is taken when the result is returned.
  - Check your balance with [`/check_eikon_api_credits`](#check-your-credit-balance).
- **Result tables:** several endpoints return a table as a **JSON string inside the JSON response**, laid out column by column: `{"column": {"row": value, ...}, ...}`. Parse the string a second time to get the table, e.g. `json.loads(response["assessment_result"])` in Python.

## Endpoints

### Get your API key

Exchanges your account's email address and password for your API key.

`POST /eikon_get_api_key_for_user` · Credits: free

| Parameter | Type | Required | Notes |
|---|---|---|---|
| `email_address` | string | Yes | Case doesn't matter. |
| `password` | string | Yes | |

**Request**
```bash
curl -s -X POST https://slugai.eikon.ngrok.app/eikon_get_api_key_for_user \
  -H "Content-Type: application/json" \
  -d @- <<EOF
{"email_address": "you@example.com", "password": "$EIKON_PASSWORD"}
EOF
```

**Response**
```json
{"api_key": "your-api-key"}
```

### Check your credit balance

Returns your remaining credit balance in GBP, rounded to 2 decimal places.

`POST /check_eikon_api_credits` · Credits: free

| Parameter | Type | Required | Notes |
|---|---|---|---|
| `api_key` | string | Yes | |

**Request**
```bash
curl -s -X POST https://slugai.eikon.ngrok.app/check_eikon_api_credits \
  -H "Content-Type: application/json" \
  -d @- <<EOF
{"api_key": "$EIKON_API_KEY"}
EOF
```

**Response**
```json
{"current_api_credit_balance": 42.17}
```

### Health check

Tells you whether the API is up. No key needed.

`GET /health` · Credits: free

**Request**
```bash
curl -s https://slugai.eikon.ngrok.app/health
```

**Response**
```json
{"status": "up"}
```

### List the areas in a country

Returns every area name Eikon supports for a country. Use these names with [Get the H3 cells in an area](#get-the-h3-cells-in-an-area) and [Compare two areas](#compare-two-areas), or to limit a search to one area.

`POST /list_supported_areas` · Credits: free

| Parameter | Type | Required | Notes |
|---|---|---|---|
| `api_key` | string | Yes | |
| `country` | string | No | Lowercase, e.g. `"uk"`, `"spain"`. Defaults to `"uk"`. |

UK area names are written without spaces: `"TowerHamlets"`, `"NewcastleuponTyne"`.

**Request**
```bash
curl -s -X POST https://slugai.eikon.ngrok.app/list_supported_areas \
  -H "Content-Type: application/json" \
  -d @- <<EOF
{"api_key": "$EIKON_API_KEY", "country": "uk"}
EOF
```

**Response** (shortened: the UK has 406 areas)
```json
{"supported_area_names": ["Adur", "Allerdale", "Amber Valley", "...", "York"]}
```

### Get the H3 cells in an area

Returns every resolution 9 H3 cell in a named area. Use them as the `h3_cells` of [Run an assessment](#run-an-assessment) or [Site selection](#site-selection), or to build a map selection for a search.

`POST /get_h3_cells_for_area` · Credits: paid

| Parameter | Type | Required | Notes |
|---|---|---|---|
| `api_key` | string | Yes | |
| `area_name` | string | Yes | A name from [`/list_supported_areas`](#list-the-areas-in-a-country) for the same country. |
| `country` | string | No | Lowercase. Defaults to `"uk"`. |

Areas vary a lot in size: a London borough has a few hundred cells, while the largest rural areas have hundreds of thousands.

**Request**
```bash
curl -s -X POST https://slugai.eikon.ngrok.app/get_h3_cells_for_area \
  -H "Content-Type: application/json" \
  -d @- <<EOF
{"api_key": "$EIKON_API_KEY", "area_name": "Camden", "country": "uk"}
EOF
```

**Response** (shortened)
```json
{
  "area_name": "Camden",
  "h3_resolution": 9,
  "num_h3_cells": 242,
  "h3_cells": ["89194ad324bffff", "89194ad3253ffff", "89194ad325bffff", "..."]
}
```

### Convert coordinates to an H3 cell

Returns the H3 cell that contains a coordinate.

`POST /geocode_coords_to_h3` · Credits: free

| Parameter | Type | Required | Notes |
|---|---|---|---|
| `api_key` | string | Yes | |
| `lat` | number | Yes | |
| `lon` | number | Yes | |
| `resolution` | string | Yes | `"low"`, `"medium"` or `"high"`. |

**Request**
```bash
curl -s -X POST https://slugai.eikon.ngrok.app/geocode_coords_to_h3 \
  -H "Content-Type: application/json" \
  -d @- <<EOF
{"api_key": "$EIKON_API_KEY", "lat": 51.531143, "lon": -0.159893, "resolution": "high"}
EOF
```

**Response**
```json
{"location_id": "89195da488bffff"}
```

### Convert an H3 cell to coordinates

Returns the coordinate of an H3 cell's centre.

`POST /reverse_geocode_h3_to_coords` · Credits: free

| Parameter | Type | Required | Notes |
|---|---|---|---|
| `api_key` | string | Yes | |
| `location_id` | string | Yes | Any valid H3 cell ID. |

**Request**
```bash
curl -s -X POST https://slugai.eikon.ngrok.app/reverse_geocode_h3_to_coords \
  -H "Content-Type: application/json" \
  -d @- <<EOF
{"api_key": "$EIKON_API_KEY", "location_id": "89195da488bffff"}
EOF
```

**Response**
```json
{"location_id": "89195da488bffff", "lat": 51.5313, "lon": -0.1597}
```

### Start a search (UK and Hong Kong)

Starts a search of the UK or Hong Kong for locations matching a description. For the European countries, use [Start a search (Europe)](#start-a-search-europe) instead.

`POST /eikon_search_agent_api_uk_rapid_search_submit` · Credits: paid, charged when the search finishes

| Parameter | Type | Required | Notes |
|---|---|---|---|
| `api_key` | string | Yes | |
| `prompt` | string | Yes | Describe what is visible from above, e.g. `"solar panel farms"`. |
| `country` | string | Yes | `"uk"` or `"hongkong"`. |
| `spatial_resolution_for_search` | string | Yes | `"<country> - all"` (e.g. `"uk - all"`) to search the whole country, or `"Map selection"` to search inside your own polygon. |
| `effort_selection` | string | Yes | Roughly how many results: `"test"` 3, `"quick"` 10, `"moderate"` 30, `"exhaustive"` 50. Start with `"test"`. |
| `geodataframe` | object | With `"Map selection"` | A GeoJSON `FeatureCollection` of `Polygon` or `MultiPolygon` features. |
| `crs` | string | With `"Map selection"` | The polygon's CRS, e.g. `"EPSG:4326"`. |
| `selected_area` | string | No | A name for your map selection, e.g. the area name. |

To search a single area, get its cells from [`/get_h3_cells_for_area`](#get-the-h3-cells-in-an-area), merge them into one outline, and send that outline as a `"Map selection"`.

**Request**
```bash
curl -s -X POST https://slugai.eikon.ngrok.app/eikon_search_agent_api_uk_rapid_search_submit \
  -H "Content-Type: application/json" \
  -d @- <<EOF
{
  "api_key": "$EIKON_API_KEY",
  "prompt": "large warehouses near motorways with loading bays",
  "country": "uk",
  "spatial_resolution_for_search": "uk - all",
  "effort_selection": "test"
}
EOF
```

**Response** (`202`)
```json
{"job_id": "14_12_26_10_31_07_5d0f6a2e_8c1b_4f3e_9a7d_2b6c4e8f1a90", "status": "queued"}
```

### Get a search's status and results (UK and Hong Kong)

Tells you whether a UK or Hong Kong search is queued, processing or completed, and returns the results once it has completed.

`GET /eikon_search_agent_api_uk_rapid_search_status?job_id=<job_id>` · Credits: free

| Parameter | Type | Required | Notes |
|---|---|---|---|
| `job_id` | string (query string) | Yes | From the submit response. No API key needed. |

`result` is a [result table](#conventions) with one row per location. The columns you'll use are:

- `location_id`: the H3 cell.
- `description`: what the location contains.
- `ai_model_evaluation`: `1` means a match, `0` means not a match.
- `ai_model_confidence`

The table has other columns too.

**Request**
```bash
curl -s "https://slugai.eikon.ngrok.app/eikon_search_agent_api_uk_rapid_search_status?job_id=14_12_26_10_31_07_5d0f6a2e_8c1b_4f3e_9a7d_2b6c4e8f1a90"
```

**Response** while running
```json
{"status": "processing"}
```

**Response** once completed (one row shown, values shortened)
```json
{
  "status": "completed",
  "result": "{\"location_id\":{\"0\":\"89195d36063ffff\"},\"description\":{\"0\":\"The location contains large warehouse buildings with loading bays ...\"},\"ai_model_evaluation\":{\"0\":1.0},\"ai_model_confidence\":{\"0\":0.91},...}"
}
```

### Get a search's progress (UK and Hong Kong)

Tells you which stage a UK or Hong Kong search has reached, for showing progress. Get the results from the [status endpoint](#get-a-searchs-status-and-results-uk-and-hong-kong).

`POST /check_if_eikon_search_agent_api_uk_rapid_search_job_complete_web` · Credits: free

| Parameter | Type | Required | Notes |
|---|---|---|---|
| `api_key` | string | Yes | The key the search was submitted with. |
| `job_id` | string | Yes | |

A search runs in 6 stages. While it runs, `latest_ckpt` is `"No checkpoints yet"` or names the last stage it finished, starting `stage_1` to `stage_5`. When it finishes, `job_complete` is `true`.

**Request**
```bash
curl -s -X POST https://slugai.eikon.ngrok.app/check_if_eikon_search_agent_api_uk_rapid_search_job_complete_web \
  -H "Content-Type: application/json" \
  -d @- <<EOF
{"api_key": "$EIKON_API_KEY", "job_id": "14_12_26_10_31_07_5d0f6a2e_8c1b_4f3e_9a7d_2b6c4e8f1a90"}
EOF
```

**Response**
```json
{"job_complete": false, "latest_ckpt": "stage_2_complete_initial_screening.txt"}
```

### Start a search (Europe)

Starts a search of one European country for locations matching a description. It works the same way as the [UK and Hong Kong search](#start-a-search-uk-and-hong-kong), but has its own status and progress endpoints.

`POST /eikon_search_agent_api_any_country_rapid_search_osm_submit` · Credits: paid, charged when the search finishes

| Parameter | Type | Required | Notes |
|---|---|---|---|
| `api_key` | string | Yes | |
| `prompt` | string | Yes | |
| `country` | string | Yes | Lowercase: `austria`, `belgium`, `bulgaria`, `croatia`, `cyprus`, `czechia`, `denmark`, `estonia`, `finland`, `france`, `germany`, `greece`, `hungary`, `ireland`, `italy`, `latvia`, `lithuania`, `luxembourg`, `malta`, `netherlands`, `norway`, `poland`, `portugal`, `romania`, `slovakia`, `slovenia`, `spain`, `sweden`, `switzerland`. |
| `spatial_resolution_for_search` | string | Yes | `"<country> - all"` (e.g. `"spain - all"`) or `"Map selection"`. |
| `effort_selection` | string | Yes | `"test"`, `"quick"`, `"moderate"` or `"exhaustive"`. |
| `geodataframe`, `crs`, `selected_area` | | With `"Map selection"` | As for the [UK and Hong Kong search](#start-a-search-uk-and-hong-kong). |

**Request**
```bash
curl -s -X POST https://slugai.eikon.ngrok.app/eikon_search_agent_api_any_country_rapid_search_osm_submit \
  -H "Content-Type: application/json" \
  -d @- <<EOF
{
  "api_key": "$EIKON_API_KEY",
  "prompt": "vineyards on hillsides",
  "country": "spain",
  "spatial_resolution_for_search": "spain - all",
  "effort_selection": "test"
}
EOF
```

**Response** (`202`)
```json
{"job_id": "14_12_26_10_40_12_9b2e7d14_0a3c_4d61_b8f2_6e1d7c9a3b05", "status": "queued"}
```

### Get a search's status and results (Europe)

Same as the [UK and Hong Kong status endpoint](#get-a-searchs-status-and-results-uk-and-hong-kong), for European searches. It also accepts `POST` with `{"job_id": ...}` in the body.

`GET /eikon_search_agent_api_any_country_rapid_search_osm_status?job_id=<job_id>` · Credits: free

| Parameter | Type | Required | Notes |
|---|---|---|---|
| `job_id` | string (query string) | Yes | No API key needed. |

**Request**
```bash
curl -s "https://slugai.eikon.ngrok.app/eikon_search_agent_api_any_country_rapid_search_osm_status?job_id=14_12_26_10_40_12_9b2e7d14_0a3c_4d61_b8f2_6e1d7c9a3b05"
```

**Response**
```json
{"status": "queued"}
```
Once completed, `result` has the same columns as the UK and Hong Kong results.

### Get a search's progress (Europe)

Same as the [UK and Hong Kong progress endpoint](#get-a-searchs-progress-uk-and-hong-kong), for European searches.

`POST /check_if_eikon_search_agent_api_any_country_rapid_search_osm_job_complete_web` · Credits: free

| Parameter | Type | Required | Notes |
|---|---|---|---|
| `api_key` | string | Yes | |
| `job_id` | string | Yes | |

**Request**
```bash
curl -s -X POST https://slugai.eikon.ngrok.app/check_if_eikon_search_agent_api_any_country_rapid_search_osm_job_complete_web \
  -H "Content-Type: application/json" \
  -d @- <<EOF
{"api_key": "$EIKON_API_KEY", "job_id": "14_12_26_10_40_12_9b2e7d14_0a3c_4d61_b8f2_6e1d7c9a3b05"}
EOF
```

**Response**
```json
{"job_complete": false, "latest_ckpt": "No checkpoints yet"}
```

### Get your previous searches

Returns the results of your most recent completed searches from any country, newest first, without re-running them.

`POST /get_latest_results_for_eikon_search_agent_api_job_web_many` · Credits: free

| Parameter | Type | Required | Notes |
|---|---|---|---|
| `api_key` | string | Yes | |
| `num_searches` | integer | Yes | How many searches to return. |

`latest_search_results` is one string: a [result table](#conventions) per search, joined with `|`. Split on `|`, then parse each part. Each table has the search's result columns plus `user_search_query`.

**Request**
```bash
curl -s -X POST https://slugai.eikon.ngrok.app/get_latest_results_for_eikon_search_agent_api_job_web_many \
  -H "Content-Type: application/json" \
  -d @- <<EOF
{"api_key": "$EIKON_API_KEY", "num_searches": 3}
EOF
```

**Response** (shortened)
```json
{"latest_search_results": "{\"location_id\":{\"0\":\"89195d36063ffff\"},...,\"user_search_query\":{\"0\":\"large warehouses near motorways\"}}|{...}"}
```

### Describe a location

Returns a text description of what is visible at a coordinate.

`POST /get_location_description_v2` · Credits: paid

| Parameter | Type | Required | Notes |
|---|---|---|---|
| `api_key` | string | Yes | |
| `location` | [lat, lon] | Yes | |
| `resolution` | string | Yes | `"low"`, `"medium"` or `"high"`. |
| `country` | string | No | Lowercase: `"uk"` (default), `"hongkong"`, or one of the European search countries. Pass it for anywhere outside the UK. |

Requests for the European countries take longer than for the UK and Hong Kong. If there is no description for the location, `location_description` is `"No description found for this location."`

**Request**
```bash
curl -s -X POST https://slugai.eikon.ngrok.app/get_location_description_v2 \
  -H "Content-Type: application/json" \
  -d @- <<EOF
{"api_key": "$EIKON_API_KEY", "location": [51.531143, -0.159893], "resolution": "medium"}
EOF
```

**Response**
```json
{"location_description": "The location contains a large park with open grass, tree-lined paths and a boating lake ..."}
```

### Get a satellite image of a location

Returns a satellite image of a location as a base64-encoded PNG.

`POST /get_location_image_v2` · Credits: free

| Parameter | Type | Required | Notes |
|---|---|---|---|
| `api_key` | string | Yes | |
| `location` | [lat, lon] | Yes | |
| `resolution` | string | Yes | `"low"` (wide view), `"medium"` or `"high"` (site detail). |
| `country` | string | No | Lowercase. Defaults to `"uk"`. |

**Request**
```bash
curl -s -X POST https://slugai.eikon.ngrok.app/get_location_image_v2 \
  -H "Content-Type: application/json" \
  -d @- <<EOF
{"api_key": "$EIKON_API_KEY", "location": [51.531143, -0.159893], "resolution": "high"}
EOF
```

**Response** (shortened)
```json
{"location_image": "iVBORw0KGgoAAAANSUhEUgAA..."}
```

### Check a location against a description

Asks whether one location matches a description, or a yes/no question about what is physically there, and returns a verdict and the evidence behind it. Use this to check a single place. Use search to find places.

`POST /eikon_validate_location_against_query` · Credits: paid

| Parameter | Type | Required | Notes |
|---|---|---|---|
| `api_key` | string | Yes | |
| `location_id` | string | Yes | An H3 cell at resolution 7, 8 or 9. |
| `prompt` | string | Yes | E.g. `"is there a lake here?"`, `"large warehouse with a big yard for lorries"`. |
| `provide_rationale` | 0 or 1 | No | `1` to get an explanation of the verdict. Default `0`. |
| `inspection_class` | string | No | A kind of feature to look for in the imagery as extra evidence: `industrial_buildings`, `motorway`, `lake`, `parking_lot`, `agricultural_land`, `tree_canopy`, `residential_buildings`, or `none` to skip it. Leave it out to let Eikon choose. |

`is_match` is the verdict. `eval_binary_response` is `1` for a match and `0` for no match, and a value in between means the evidence was mixed. `eval_rationale` is `"rationale not requested"` unless you set `provide_rationale` to `1`.

**Request**
```bash
curl -s -X POST https://slugai.eikon.ngrok.app/eikon_validate_location_against_query \
  -H "Content-Type: application/json" \
  -d @- <<EOF
{"api_key": "$EIKON_API_KEY", "location_id": "89195da488bffff", "prompt": "is there a lake here?", "provide_rationale": 1}
EOF
```

**Response** (values shortened)
```json
{
  "location_id": "89195da488bffff",
  "prompt": "is there a lake here?",
  "is_match": true,
  "eval_binary_response": 1,
  "eval_rationale": "...",
  "eval_confidence": 0.9,
  ...
}
```

### Detect change at a location

Compares a location in a "before" date window with an "after" window, and shows where within it things have changed, such as new construction, demolition or cleared land. It can take several minutes.

`POST /eikon_change_detection` · Credits: paid, charged only when a result is returned

| Parameter | Type | Required | Notes |
|---|---|---|---|
| `api_key` | string | Yes | |
| `t0` | [start, end] | Yes | The "before" window as ISO dates (`YYYY-MM-DD`). It must end before `t1` starts. Give each window a few weeks or more. Imagery is available from 2017 onwards. |
| `t1` | [start, end] | Yes | The "after" window. |
| `h3_cell` | string | Either this or `lat`/`lng` | An H3 cell at resolution 7, 8 or 9. |
| `lat`, `lng` | number | Either these or `h3_cell` | Note `lng`, not `lon`. |
| `resolution` | integer | No | With `lat`/`lng` only: `7` (default), `8` or `9`. |

The location is split into a 10 × 10 grid of squares, and squares outside the hexagon are left out.
- `change_detection_result` is a [result table](#conventions) with one row per square: its `row` and `col`, its change score `alignment_value` (higher means more change), and how much of the square had usable imagery in each window (`valid_fraction_t0`, `valid_fraction_t1`).
- `percentage_of_quadrats_above_0_2` is the percentage of squares where change was detected.
- `change_detection_heatmap`, `change_detection_t0_image` and `change_detection_t1_image` are base64 PNGs.

**Request**
```bash
curl -s -X POST https://slugai.eikon.ngrok.app/eikon_change_detection \
  -H "Content-Type: application/json" \
  -d @- <<EOF
{"api_key": "$EIKON_API_KEY", "h3_cell": "89195da488bffff", "t0": ["2019-05-01", "2019-07-31"], "t1": ["2024-05-01", "2024-07-31"]}
EOF
```

**Response** (shortened, other columns omitted)
```json
{
  "change_detection_result": "{\"row\":{\"0\":3},\"col\":{\"0\":4},\"alignment_value\":{\"0\":0.08},\"valid_fraction_t0\":{\"0\":1.0},\"valid_fraction_t1\":{\"0\":1.0},...}",
  "percentage_of_quadrats_above_0_2": 12.5,
  "change_detection_heatmap": "iVBORw0KGgo...",
  "change_detection_t0_image": "iVBORw0KGgo...",
  "change_detection_t1_image": "iVBORw0KGgo..."
}
```

### Compare two locations

Returns a similarity score between two coordinates in the UK or Hong Kong. The two can be in different countries. To score many locations against many others, use [portfolio comparison](#compare-two-portfolios-of-locations).

`POST /abstracted_similarity_comparison_any_country` · Credits: paid

| Parameter | Type | Required | Notes |
|---|---|---|---|
| `api_key` | string | Yes | |
| `location_1_lat_lon_list` | [lat, lon] | Yes | |
| `origin_country` | string | Yes | The country location 1 is in: `"uk"` or `"hongkong"`. |
| `location_2_lat_lon_list` | [lat, lon] | Yes | |
| `dest_country` | string | Yes | The country location 2 is in: `"uk"` or `"hongkong"`. |
| `similarity_type` | string | Yes | `"visual"` (how alike they look), `"descriptive"` (how alike they are as described) or `"combined"`. |
| `resolution` | string | Yes | `"low"`, `"medium"` or `"high"`. |

`location_pair_similarity_value` is a number from 0 (completely different) to 1 (identical), sent **as a string**.

**Request**
```bash
curl -s -X POST https://slugai.eikon.ngrok.app/abstracted_similarity_comparison_any_country \
  -H "Content-Type: application/json" \
  -d @- <<EOF
{
  "api_key": "$EIKON_API_KEY",
  "location_1_lat_lon_list": [51.531143, -0.159893],
  "origin_country": "uk",
  "location_2_lat_lon_list": [51.433727, -0.214443],
  "dest_country": "uk",
  "similarity_type": "combined",
  "resolution": "medium"
}
EOF
```

**Response**
```json
{"location_pair_similarity_value": "0.6421874"}
```

### Compare two areas

Returns a similarity score between two named UK areas.

`POST /get_area_similarity` · Credits: paid

| Parameter | Type | Required | Notes |
|---|---|---|---|
| `api_key` | string | Yes | |
| `area_1` | string | Yes | A UK name from [`/list_supported_areas`](#list-the-areas-in-a-country). |
| `area_2` | string | Yes | |
| `similarity_type` | string | Yes | `"visual"`, `"descriptive"` or `"combined"`. |

`area_similarity_result` is a [result table](#conventions) with `orig`, `dest` and `similarity_score`. With `"combined"`, it also has `visual_similarity_score` and `descriptive_similarity_score`.

**Request**
```bash
curl -s -X POST https://slugai.eikon.ngrok.app/get_area_similarity \
  -H "Content-Type: application/json" \
  -d @- <<EOF
{"api_key": "$EIKON_API_KEY", "area_1": "Camden", "area_2": "Hackney", "similarity_type": "combined"}
EOF
```

**Response**
```json
{"area_similarity_result": "{\"orig\":{\"0\":\"Camden\"},\"dest\":{\"0\":\"Hackney\"},\"visual_similarity_score\":{\"0\":0.84},\"descriptive_similarity_score\":{\"0\":0.79},\"similarity_score\":{\"0\":0.815}}"}
```

### Compare two portfolios of locations

Scores every origin location against every destination location. Use it to find the closest matches to your sites in a list of candidates. At `"high"` resolution it works for locations in any country Eikon covers: the UK, Hong Kong and the 29 European search countries.

`POST /eikon_portfolio_comparison_uk_dnn` · Credits: paid. A request that would cost more than your balance is refused with `400`.

| Parameter | Type | Required | Notes |
|---|---|---|---|
| `api_key` | string | Yes | |
| `origin_uniq_id` | [string] | Yes | Your own label for each origin. |
| `origin_lat_list` | [number] | Yes | Same length and order as `origin_uniq_id`. |
| `origin_lon_list` | [number] | Yes | |
| `destination_uniq_id` | [string] | Yes | |
| `destination_lat_list` | [number] | Yes | |
| `destination_lon_list` | [number] | Yes | |
| `similarity_type` | string | No | `"visual"` (default), `"descriptive"` or `"combined"`. |
| `resolution` | string | No | `"low"`, `"medium"` (default) or `"high"`. |

`portfolio_comparison_result` is a [result table](#conventions) with `orig`, `dest` and `similarity` (0 to 1).

**Request**
```bash
curl -s -X POST https://slugai.eikon.ngrok.app/eikon_portfolio_comparison_uk_dnn \
  -H "Content-Type: application/json" \
  -d @- <<EOF
{
  "api_key": "$EIKON_API_KEY",
  "origin_uniq_id": ["regents_park"],
  "origin_lat_list": [51.531143],
  "origin_lon_list": [-0.159893],
  "destination_uniq_id": ["wimbledon", "heathrow"],
  "destination_lat_list": [51.433727, 51.4700],
  "destination_lon_list": [-0.214443, -0.4543],
  "similarity_type": "combined",
  "resolution": "medium"
}
EOF
```

**Response**
```json
{"portfolio_comparison_result": "{\"orig\":{\"0\":\"regents_park\",\"1\":\"regents_park\"},\"dest\":{\"0\":\"wimbledon\",\"1\":\"heathrow\"},\"similarity\":{\"0\":0.71,\"1\":0.12}}"}
```

### Run an assessment

Scores a set of resolution 9 H3 cells against plain-English criteria. Eikon works out which country the cells are in. For "want X but not Y" questions, use [Site selection](#site-selection).

`POST /run_assessment_custom_polygon_cuda` · Credits: paid

| Parameter | Type | Required | Notes |
|---|---|---|---|
| `api_key` | string | Yes | |
| `h3_cells` | [string] | Yes | Resolution 9 cells, all in one country, e.g. from [`/get_h3_cells_for_area`](#get-the-h3-cells-in-an-area) or search results. |
| `assessment_criteria` | [string] | Yes | E.g. `["proximity to motorway junction", "large flat roof area"]`. |
| `assessment_criteria_weighting` | [number] | No | One weight per criterion, in the same order. Equal weights by default. |
| `country` | string | No | Only used if Eikon can't work out the country from the cells. |

`assessment_result` is a [result table](#conventions) with `h3_index_9`, `cum_score` and one score column per criterion. Rows aren't sorted: rank cells by `cum_score`, where higher is a better match.

**Request**
```bash
curl -s -X POST https://slugai.eikon.ngrok.app/run_assessment_custom_polygon_cuda \
  -H "Content-Type: application/json" \
  -d @- <<EOF
{
  "api_key": "$EIKON_API_KEY",
  "h3_cells": ["89194ad324bffff", "89194ad3253ffff", "89194ad325bffff"],
  "assessment_criteria": ["large flat roof area", "low tree cover"]
}
EOF
```

**Response** (values shortened)
```json
{
  "assessment_result": "{\"h3_index_9\":{\"0\":\"89194ad324bffff\",\"1\":\"89194ad3253ffff\",\"2\":\"89194ad325bffff\"},\"cum_score\":{\"0\":0.62,\"1\":0.41,\"2\":0.55},...}",
  "num_criteria": 2,
  "num_h3_cells_provided": 3,
  "num_h9_cells_assessed": 3
}
```

### Site selection

Ranks resolution 9 H3 cells as candidate sites by how well they match what you want there, and how little they show of what you don't want.

`POST /eikon_site_selection` · Credits: paid

| Parameter | Type | Required | Notes |
|---|---|---|---|
| `api_key` | string | Yes | |
| `h3_cells` | [string] | Yes | Resolution 9 cells, all in one country. |
| `desired_criteria` | [string] | Yes | E.g. `["near motorway junction", "large flat roof area"]`. |
| `undesired_criteria` | [string] | Yes | E.g. `["residential buildings"]`. |
| `desired_criteria_weighting` | [number] | No | One positive weight per desired criterion. Equal by default. |
| `undesired_criteria_weighting` | [number] | No | One positive weight per undesired criterion. Equal by default. |
| `catchment_mode` | 0 or 1 | No | `1` also scores each cell on what is around it, not just on the cell itself. Default `0`. |
| `desired_criteria_krings`, `undesired_criteria_krings` | [integer] | No | Catchment mode only. One per criterion: how many rings of neighbouring cells to look at (`0` = the cell alone, `1` = the cell and its 6 neighbours). Default `1`. |
| `country` | string | No | Only used if Eikon can't work out the country from the cells. |

`site_selection_result` is a [result table](#conventions) with one row per cell. Rows aren't sorted: rank by `cum_score`, or by `site_selection_catchment_score` in catchment mode, with higher being better.

**Request**
```bash
curl -s -X POST https://slugai.eikon.ngrok.app/eikon_site_selection \
  -H "Content-Type: application/json" \
  -d @- <<EOF
{
  "api_key": "$EIKON_API_KEY",
  "h3_cells": ["89194ad324bffff", "89194ad3253ffff", "89194ad325bffff"],
  "desired_criteria": ["large flat roof area"],
  "undesired_criteria": ["residential buildings"]
}
EOF
```

**Response** (values shortened)
```json
{
  "site_selection_result": "{\"h3_index_9\":{\"0\":\"89194ad324bffff\",...},\"cum_score\":{\"0\":0.48,...},...}",
  "num_desired_criteria": 1,
  "num_undesired_criteria": 1,
  "num_h3_cells_provided": 3,
  "num_h9_cells_assessed": 3
}
```

### Get your previous site selections

Returns your most recent site selection results, newest first, without re-running them.

`POST /get_latest_results_for_eikon_site_selection` · Credits: free

| Parameter | Type | Required | Notes |
|---|---|---|---|
| `api_key` | string | Yes | |
| `num_site_selections` | integer | No | How many to return. Default `1`. |

`latest_site_selection_results` is one string: a [result table](#conventions) per site selection, joined with `|`. Each table has the result columns plus `datetime` and `site_selection_request` (the request that produced it). If you have none, it is `""`.

**Request**
```bash
curl -s -X POST https://slugai.eikon.ngrok.app/get_latest_results_for_eikon_site_selection \
  -H "Content-Type: application/json" \
  -d @- <<EOF
{"api_key": "$EIKON_API_KEY", "num_site_selections": 2}
EOF
```

**Response** (shortened)
```json
{"latest_site_selection_results": "{\"h3_index_9\":{\"0\":\"89194ad324bffff\"},\"cum_score\":{\"0\":0.48},...,\"site_selection_request\":{\"0\":\"...\"}}|{...}"}
```

## Errors

Errors come back as `{"error": "<message>"}`. Running out of credit is the exception: it returns `{"insufficient_credit_balance": "<message>"}`.

| Status | Meaning | What to do |
|---|---|---|
| 400 | A parameter is missing or invalid, the API key is unknown, or you have no credit left (`insufficient_credit_balance`). | Read the message and fix the request, or top up your credits. |
| 402 | The request couldn't be billed. | Try again later. |
| 404 | Unknown `job_id`, or no description exists for a location being checked. | Check the `job_id` or the location. |
| 429 | Rate limit exceeded. Limits are 120 requests a minute, 5,000 an hour and 30,000 a day per API key (per IP address for requests without a key). The body has `retry_after_seconds`. | Wait that long, then retry. |
| 500 | Server error. | Retry. If it keeps happening, contact Eikon. |
| 502 | [Check a location against a description](#check-a-location-against-a-description) couldn't reach a verdict. | Retry. |

## Full reference

The OpenAPI 3.1 spec for these endpoints is in [openapi.yaml](openapi.yaml).
