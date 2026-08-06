# Address Geocoding Service

An HTTP service that parses, validates, normalizes, and geocodes US postal addresses supplied as a single value, as a JSON batch, or as an uploaded CSV file.

It runs every address through the same four-stage pipeline — parse, validate, normalize, geocode — and returns one JSON document describing what each stage produced, or a structured error explaining why a stage could not. Here is a complete exchange, executed against a locally running service:

```bash
curl -s -i -X POST http://localhost:8000/api/address \
  -H 'Content-Type: application/json' \
  -d '{"address":"2763 Bell Rd ,Mansfield,OH, 44904-9759"}'
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
Content-Length: 408

{"row_index":null,"raw_value":"2763 Bell Rd ,Mansfield,OH, 44904-9759","parsed":{"street":"2763 Bell Rd","city":"Mansfield","state":"OH","zip":"44904-9759"},"normalized":{"street_norm":"2763 BELL RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"9759"},"geocode":{"latitude":40.712957218126,"longitude":-82.613242271636,"provider":"census","confidence":null,"match_type":null},"errors":[]}
```

The service has no graphical interface. All interaction is programmatic, over the five HTTP endpoints documented below.

`Source: server.js:1-20 (module header)` · `Source: Technical Specification §7.2.3 (all interaction is programmatic)`

## Table of Contents

- [Overview](#overview)
- [Architecture at a Glance](#architecture-at-a-glance)
- [Prerequisites](#prerequisites)
- [Setup Instructions](#setup-instructions)
- [Quick Start](#quick-start)
- [API Documentation](#api-documentation)
- [Data Contract](#data-contract)
- [Code Walkthrough](#code-walkthrough)
- [Configuration Reference](#configuration-reference)
- [Deployment](#deployment)
- [Observability and Health](#observability-and-health)
- [Performance Characteristics](#performance-characteristics)
- [Troubleshooting](#troubleshooting)
- [Generating API Documentation](#generating-api-documentation)
- [Project Structure](#project-structure)
- [Limitations and Out of Scope](#limitations-and-out-of-scope)
- [References](#references)

## Overview

The service implements eight features. Each one is traceable to a specification feature identifier and to the functions in `server.js` that carry it out.

| Feature | Capability | Implemented by |
|---|---|---|
| F-001 | CSV file upload and RFC-4180 compliant parsing | `handlePostUpload`, `readAddresses`, `parseCsv` |
| F-002 | Single address processing over JSON | `handlePostAddress` |
| F-003 | Batch address processing, up to 1000 addresses per request | `handlePostAddresses` |
| F-004 | Address parsing into street, city, state, and ZIP components | `parseAddress` |
| F-005 | Address validation against four rules | `validateAddress` |
| F-006 | Data normalization, including the ZIP+4 split | `normalizeAddress` |
| F-007 | Geocoding through four interchangeable providers with a fallback chain | `geocodeAddress`, `selectProvider`, `geocodeWithCensus`, `geocodeWithNominatim`, `geocodeWithGoogle`, `geocodeWithSmartyStreets`, `withRetry` |
| F-008 | Structured error reporting with a seven-token vocabulary | `createError` |

`Source: Technical Specification §2.1.1 (Feature Catalog F-001..F-008)`

Two design properties are worth stating up front, because they shape every response:

- **Responses are always JSON.** Every response body in the service is written by one function, `sendJson`, which sets `Content-Type: application/json` unconditionally. No endpoint can answer with HTML or plain text. `Source: server.js:1239-1246`
- **The service holds no state and stores nothing.** There is no database, no cache, and no session. Each request is processed on its own and the result is returned; nothing is retained afterwards.

## Architecture at a Glance

```mermaid
flowchart TB
    subgraph Clients["Clients"]
        C1["HTTP client<br/>curl, application, script"]
        C2["Orchestrator<br/>liveness and readiness probes"]
    end

    subgraph Endpoints["HTTP boundary — server.js"]
        E1["POST /api/address<br/>application/json"]
        E2["POST /api/addresses<br/>application/json"]
        E3["POST /api/upload<br/>multipart/form-data"]
        E4["GET /health"]
        E5["GET /ready"]
    end

    R["routeRequest()<br/>method and path dispatch"]
    PIPE["Processing pipeline<br/>parse, validate, normalize, geocode"]

    subgraph Providers["External geocoding providers"]
        P1["census<br/>US Census, no credential"]
        P2["nominatim<br/>OpenStreetMap, User-Agent"]
        P3["google<br/>GOOGLE_MAPS_API_KEY"]
        P4["smartystreets<br/>SMARTYSTREETS_AUTH_ID + SMARTYSTREETS_AUTH_TOKEN"]
    end

    DATA["geoaddress-50-csv.csv<br/>reference dataset, 50 records"]

    C1 --> E1
    C1 --> E2
    C1 --> E3
    C2 --> E4
    C2 --> E5

    E1 --> R
    E2 --> R
    E3 --> R
    E4 --> R
    E5 --> R

    R --> PIPE
    PIPE --> P1
    PIPE --> P2
    PIPE --> P3
    PIPE --> P4
    E3 -.->|"uploaded file"| DATA
    E5 -.->|"readability check"| DATA

    PIPE --> OUT["JSON response<br/>via sendJson()"]
```

`Source: Technical Specification §7.2.1 (interaction boundary)` · `Source: Technical Specification §6.3.1.1 (integration architecture)`

## Prerequisites

| Requirement | Version | Why |
|---|---|---|
| Node.js | **24.19.0** (Active LTS, "Krypton") | The runtime the service is developed and verified against. `package.json` declares `engines.node` as `>=24.0.0`. |
| npm | **11.17.0** | Bundled with Node.js 24.19.0. Installs the single development dependency. |

Check what you have before going further:

```bash
node --version
npm --version
```

Expected output on a correctly provisioned machine:

```text
v24.19.0
11.17.0
```

If `node --version` reports a lower major version than 24, install Node.js 24.19.0 before continuing. The service uses `AbortSignal.timeout` and the global `fetch`, both of which require a recent runtime, and `npm install` will warn about the unmet `engines.node` constraint.

There are **no runtime dependencies**. `server.js` is built on Node core alone — `node:http` and `node:fs` plus the global `fetch`. The only package the project installs is `jsdoc`, and it is a development dependency used to render the API reference.

`Source: package.json:7-16` · `Source: server.js:24-25 (the only two imports)`

## Setup Instructions

Five steps take you from a clone to a verified response.

### Step 1 — Clone the repository

```bash
git clone <repository-url>
cd <repository-directory>
```

### Step 2 — Install dependencies

```bash
npm install
```

This installs `jsdoc` 4.0.5 and nothing else. Nothing is required for the service itself to run.

`Source: package.json:14-16`

### Step 3 — Create your environment file

```bash
cp .env.example .env
```

On Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

`.env.example` documents all five configuration options with empty placeholder values and holds no credentials. Fill in only the values your selected provider needs; every option may be left unset.

| Option | Purpose | Required when |
|---|---|---|
| `PORT` | TCP port the service binds. Defaults to 8000 when unset. | Never — the default applies. |
| `GEOCODING_PROVIDER` | Which provider to use. Valid values: `census`, `nominatim`, `google`, `smartystreets`, `fallback`. | Never — unset behaves as `fallback`. |
| `GOOGLE_MAPS_API_KEY` | Google Maps credential. | `GEOCODING_PROVIDER` is `google`. |
| `SMARTYSTREETS_AUTH_ID` | SmartyStreets identifier. | `GEOCODING_PROVIDER` is `smartystreets`. |
| `SMARTYSTREETS_AUTH_TOKEN` | SmartyStreets token. | `GEOCODING_PROVIDER` is `smartystreets`. |

The full reference for these options, including the provider matrix, is in [Configuration Reference](#configuration-reference).

`Source: .env.example:1-23` · `Source: Technical Specification §6.3.4.3`

### Step 4 — Start the service

```bash
npm start
```

That runs `node server.js`. The service binds `PORT`, or 8000 when `PORT` is unset, and writes nothing to standard output — a silent start is a successful start.

`Source: package.json:11` · `Source: server.js:1487-1493`

### Step 5 — Verify it works

Run this against the started service:

```bash
curl -s -i http://localhost:8000/health
```

The real response:

```http
HTTP/1.1 200 OK
Content-Type: application/json
Content-Length: 15
Connection: keep-alive
Keep-Alive: timeout=5

{"status":"ok"}
```

Then confirm the service can do useful work, which additionally checks that the dataset is readable and that the selected provider has the credentials it needs:

```bash
curl -s -i http://localhost:8000/ready
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
Content-Length: 38

{"status":"ready","provider":"census"}
```

The `provider` value names the provider that will be attempted first. With `GEOCODING_PROVIDER` unset, that is `census`, the first link in the fallback chain.

## Quick Start

Send one address and read the result. This exchange was executed against a running service and both the status line and the body below are its real output:

```bash
curl -s -i -X POST http://localhost:8000/api/address \
  -H 'Content-Type: application/json' \
  -d '{"address":"2763 Bell Rd ,Mansfield,OH, 44904-9759"}'
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
Content-Length: 408

{"row_index":null,"raw_value":"2763 Bell Rd ,Mansfield,OH, 44904-9759","parsed":{"street":"2763 Bell Rd","city":"Mansfield","state":"OH","zip":"44904-9759"},"normalized":{"street_norm":"2763 BELL RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"9759"},"geocode":{"latitude":40.712957218126,"longitude":-82.613242271636,"provider":"census","confidence":null,"match_type":null},"errors":[]}
```

Reading that response:

| Field | Meaning in this response |
|---|---|
| `raw_value` | The input, reproduced unchanged so you can correlate a result with what you sent. |
| `parsed` | The four components recovered from the input, each trimmed. |
| `normalized` | The F-006 output schema. Note that `zip4` is `9759` — the input's ZIP+4 add-on has been split away from `zip5`. |
| `geocode` | Coordinates plus the provider that supplied them. `confidence` and `match_type` are `null` because the Census geocoder publishes neither. |
| `errors` | Empty, so all four stages completed. |
| `row_index` | `null`, because a single-address request has no row position. |

The address used above is the first record of the dataset shipped with this repository. `Source: geoaddress-50-csv.csv:L2`

## API Documentation

Five endpoints make up the whole interface surface. Every response is JSON, whatever the status code.

| Endpoint | Method | `Content-Type` | Purpose |
|---|---|---|---|
| `/api/address` | POST | `application/json` | Single address processing |
| `/api/addresses` | POST | `application/json` | Batch processing, 1000 addresses maximum |
| `/api/upload` | POST | `multipart/form-data` | CSV file upload processing |
| `/health` | GET | not applicable | Liveness probe |
| `/ready` | GET | not applicable | Readiness probe |

`Source: Technical Specification §7.2.2 (endpoint surface, stated identically at §6.3.2.2)` · `Source: server.js:1402-1438 (routeRequest dispatch)`

Any other method-and-path combination — an unknown path, or one of these paths with the wrong method — is answered `404` with the same JSON error envelope, so a routing mistake is parsed by the same client code as any other error:

```bash
curl -s -i http://localhost:8000/api/unknown
```

```http
HTTP/1.1 404 Not Found
Content-Type: application/json
Content-Length: 154

{"errors":[{"row_index":null,"raw_value":"GET /api/unknown","error_type":"parse_error","message":"No route matches GET /api/unknown.","stage":"parsing"}]}
```

Note that `raw_value` carries the method and path that failed to match. `404` sits outside the five status codes the specification maps, because it reports that no endpoint was addressed rather than an outcome from one. `Source: server.js:1428-1438`

The query string is discarded before matching, so `/health?probe=1` routes exactly as `/health` does — which matters because orchestrators routinely append cache-busting parameters to probe URLs. `Source: server.js:1387-1389`

### Request lifecycle

```mermaid
sequenceDiagram
    autonumber
    participant Client
    participant routeRequest
    participant processAddress
    participant Provider as Geocoding provider
    participant sendJson

    Client->>routeRequest: POST /api/address {"address": "..."}
    routeRequest->>routeRequest: readJsonBody() — enforce Content-Type and size
    routeRequest->>processAddress: processAddress(rawValue, null)
    processAddress->>processAddress: parseAddress() — stage parsing
    processAddress->>processAddress: validateAddress() — stage validation
    processAddress->>processAddress: normalizeAddress() — stage normalization
    processAddress->>Provider: geocodeAddress() — stage geocoding
    Provider-->>processAddress: latitude, longitude, confidence, match_type
    processAddress-->>routeRequest: AddressResult
    routeRequest->>sendJson: sendJson(res, 200, result)
    sendJson-->>Client: HTTP/1.1 200 OK, Content-Type: application/json
```

`Source: Technical Specification §7.2.3` · `Source: server.js:1518-1557`

### Batch lifecycle

```mermaid
stateDiagram-v2
    [*] --> Received: POST /api/addresses
    Received --> SizeValidation: body parsed as JSON
    Received --> Rejected400: body is not an object with an "addresses" array
    SizeValidation --> Rejected413: length > 1000
    SizeValidation --> Processing: length <= 1000
    Processing --> PerItem: for each address, in order
    PerItem --> Succeeded: all four stages completed
    PerItem --> Failed: a stage produced a ProcessingError
    Succeeded --> Aggregation
    Failed --> Aggregation
    Aggregation --> PerItem: more addresses remain
    Aggregation --> Completed: every address dispositioned
    Completed --> [*]: 200 with count and results
    Rejected400 --> [*]: 400 with errors
    Rejected413 --> [*]: 413 with errors
```

One unusable address never fails the batch. It carries its own `errors` array and the surrounding results are unaffected, which is what makes the endpoint usable for bulk work. `Source: server.js:1635-1640` · `Source: Technical Specification §6.3.3.3`

### POST /api/address

Processes one address.

| Element | Value |
|---|---|
| Method | `POST` |
| Path | `/api/address` |
| `Content-Type` | `application/json` |

**Request schema**

| Property | Type | Required | Description |
|---|---|---|---|
| `address` | string | Yes | One raw address value with four comma-separated components. |

The property is named `address` because that is the name of the single column in the reference dataset, so one vocabulary covers both the JSON and the CSV entry points. `Source: geoaddress-50-csv.csv:L1` · `Source: server.js:1499-1500`

**Success response** — `200`, body is an `AddressResult`.

**Error responses**

| Status | Condition | `error_type` |
|---|---|---|
| `400` | Body is empty, is not valid JSON, or lacks a string `address` property | `parse_error`, `missing_component` |
| `413` | Body exceeds 1,024,000 bytes | `parse_error` |
| `415` | `Content-Type` is not `application/json` | `parse_error` |
| `500` | An unexpected error escaped the handler | `geocoding_error` |

A request whose address is unusable still returns `200`; see [Status codes](#status-codes).

**Executed example**

```bash
curl -s -i -X POST http://localhost:8000/api/address \
  -H 'Content-Type: application/json' \
  -d '{"address":"2763 Bell Rd ,Mansfield,OH, 44904-9759"}'
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
Content-Length: 408

{"row_index":null,"raw_value":"2763 Bell Rd ,Mansfield,OH, 44904-9759","parsed":{"street":"2763 Bell Rd","city":"Mansfield","state":"OH","zip":"44904-9759"},"normalized":{"street_norm":"2763 BELL RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"9759"},"geocode":{"latitude":40.712957218126,"longitude":-82.613242271636,"provider":"census","confidence":null,"match_type":null},"errors":[]}
```

**Executed example — `415` without the header.** `curl -d` sends `application/x-www-form-urlencoded` unless told otherwise, which makes this the most common first-attempt failure:

```bash
curl -s -i -X POST http://localhost:8000/api/address \
  -H 'Content-Type: text/plain' \
  -d '{"address":"2763 Bell Rd ,Mansfield,OH, 44904-9759"}'
```

```http
HTTP/1.1 415 Unsupported Media Type
Content-Type: application/json
Content-Length: 142

{"errors":[{"row_index":null,"raw_value":"","error_type":"parse_error","message":"Content-Type must be application/json.","stage":"parsing"}]}
```

**Executed example — `400` with a missing property.** The body parsed as JSON but carried no `address` string:

```bash
curl -s -i -X POST http://localhost:8000/api/address \
  -H 'Content-Type: application/json' \
  -d '{}'
```

```http
HTTP/1.1 400 Bad Request
Content-Type: application/json
Content-Length: 183

{"errors":[{"row_index":null,"raw_value":"","error_type":"missing_component","message":"Request body must be a JSON object with a string \"address\" property.","stage":"validation"}]}
```

**Executed example — `400` with malformed JSON:**

```bash
curl -s -i -X POST http://localhost:8000/api/address \
  -H 'Content-Type: application/json' \
  -d '{not json'
```

```http
HTTP/1.1 400 Bad Request
Content-Type: application/json
Content-Length: 205

{"errors":[{"row_index":null,"raw_value":"","error_type":"parse_error","message":"Request body is not valid JSON: Expected property name or '}' in JSON at position 1 (line 1 column 2)","stage":"parsing"}]}
```

The text following the `Request body is not valid JSON:` prefix is produced by the runtime's own JSON parser, so its exact wording depends on the Node.js version. The `error_type`, `stage`, and status code do not vary. `Source: server.js:1300`

**Executed example — `200` with `parse_error`.** The request was well-formed, so the status is `200`; the *address* inside it was not, so the pipeline reports it:

```bash
curl -s -i -X POST http://localhost:8000/api/address \
  -H 'Content-Type: application/json' \
  -d '{"address":"2763 Bell Rd ,Mansfield,OH"}'
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
Content-Length: 282

{"row_index":null,"raw_value":"2763 Bell Rd ,Mansfield,OH","parsed":null,"normalized":null,"geocode":null,"errors":[{"row_index":null,"raw_value":"2763 Bell Rd ,Mansfield,OH","error_type":"parse_error","message":"Expected 4 comma-separated components, found 3.","stage":"parsing"}]}
```

Contrast the two `400` responses above with this `200`: the distinction is whether the *request* was usable, not whether the *address* was. See [Status codes](#status-codes).

### POST /api/addresses

Processes a batch of addresses, in the order supplied.

| Element | Value |
|---|---|
| Method | `POST` |
| Path | `/api/addresses` |
| `Content-Type` | `application/json` |

**Request schema**

| Property | Type | Required | Description |
|---|---|---|---|
| `addresses` | string[] | Yes | Up to 1000 raw address values. |

**Success response** — `200`, body is `{ "count": <number>, "results": [ <AddressResult>, ... ] }`. Each element carries its own zero-based `row_index`, which lines up with the position of the address in the request.

**Error responses**

| Status | Condition | `error_type` |
|---|---|---|
| `400` | Body is not a JSON object with an `addresses` array, or is not valid JSON | `parse_error`, `missing_component` |
| `413` | More than 1000 addresses, or a body exceeding 1,024,000 bytes | `parse_error` |
| `415` | `Content-Type` is not `application/json` | `parse_error` |
| `500` | An unexpected error escaped the handler | `geocoding_error` |

**Executed example**

The second address below is the ALL-CAPS, five-digit-ZIP record from the dataset, included to show `zip4` coming back empty.

```bash
curl -s -i -X POST http://localhost:8000/api/addresses \
  -H 'Content-Type: application/json' \
  -d '{"addresses":["2763 Bell Rd ,Mansfield,OH, 44904-9759","97 STATE ST ,MANSFIELD,OH, 44907"]}'
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
Content-Length: 818

{"count":2,"results":[{"row_index":0,"raw_value":"2763 Bell Rd ,Mansfield,OH, 44904-9759","parsed":{"street":"2763 Bell Rd","city":"Mansfield","state":"OH","zip":"44904-9759"},"normalized":{"street_norm":"2763 BELL RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"9759"},"geocode":{"latitude":40.712957218126,"longitude":-82.613242271636,"provider":"census","confidence":null,"match_type":null},"errors":[]},{"row_index":1,"raw_value":"97 STATE ST ,MANSFIELD,OH, 44907","parsed":{"street":"97 STATE ST","city":"MANSFIELD","state":"OH","zip":"44907"},"normalized":{"street_norm":"97 STATE ST","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44907","zip4":""},"geocode":{"latitude":40.744012382624,"longitude":-82.513814989927,"provider":"census","confidence":null,"match_type":null},"errors":[]}]}
```

`Source: geoaddress-50-csv.csv:L2` and `Source: geoaddress-50-csv.csv:L22`

**Exceeding the limit** — a batch of 1001 addresses is refused whole rather than trimmed to the first 1000. Build an oversize body and post it:

```bash
node -e "const a=new Array(1001).fill('2763 Bell Rd ,Mansfield,OH, 44904-9759');require('node:fs').writeFileSync('batch-1001.json',JSON.stringify({addresses:a}));"

curl -s -i -X POST http://localhost:8000/api/addresses \
  -H 'Content-Type: application/json' \
  --data-binary @batch-1001.json
```

```http
HTTP/1.1 413 Payload Too Large
Content-Type: application/json
Content-Length: 153

{"errors":[{"row_index":null,"raw_value":"","error_type":"parse_error","message":"Batch contains 1001 addresses; the limit is 1000.","stage":"parsing"}]}
```

Truncating instead would return `200` with a plausible-looking body, and you would have no way to notice that the tail of the batch was discarded. `413` states what happened and leaves you in control of how to split the work. `Source: server.js:1613-1633`

### POST /api/upload

Processes an uploaded CSV file.

| Element | Value |
|---|---|
| Method | `POST` |
| Path | `/api/upload` |
| `Content-Type` | `multipart/form-data` |

**Request schema**

| Part | Type | Required | Description |
|---|---|---|---|
| any part carrying a `filename` | file | Yes | A single-column CSV. The header row is discarded and each remaining row's first column is processed as one address. At most 1000 data rows. |

**Success response** — `200`, body is `{ "count": <number>, "results": [ <AddressResult>, ... ] }`, the same envelope the batch endpoint returns, so one client code path consumes both.

**Error responses**

| Status | Condition | `error_type` |
|---|---|---|
| `400` | No file part is present in the body, or the CSV cannot be tokenized | `parse_error` |
| `413` | More than 1000 data rows, or a body exceeding 1,024,000 bytes | `parse_error` |
| `415` | `Content-Type` is not `multipart/form-data`, or it declares no boundary | `parse_error` |
| `500` | An unexpected error escaped the handler | `geocoding_error` |

**Executed example**

```bash
curl -s -i -X POST http://localhost:8000/api/upload \
  -F 'file=@geoaddress-50-csv.csv'
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
Content-Length: 20855

{"count":50,"results":[{"row_index":0,"raw_value":"2763 Bell Rd ,Mansfield,OH, 44904-9759","parsed":{"street":"2763 Bell Rd","city":"Mansfield","state":"OH","zip":"44904-9759"},"normalized":{"street_norm":"2763 BELL RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"9759"},"geocode":{"latitude":40.712957218126,"longitude":-82.613242271636,"provider":"census","confidence":null,"match_type":null},"errors":[]}, … 49 further results elided for length … ]}
```

The response above is 20,855 bytes in full. Of the 50 results, 49 completed all four stages and one reported `geocoding_no_match`. That one is shown verbatim in [Troubleshooting](#troubleshooting).

**Wrong media type**

```bash
curl -s -i -X POST http://localhost:8000/api/upload \
  -H 'Content-Type: application/json' \
  -d '{}'
```

```http
HTTP/1.1 415 Unsupported Media Type
Content-Type: application/json
Content-Length: 145

{"errors":[{"row_index":null,"raw_value":"","error_type":"parse_error","message":"Content-Type must be multipart/form-data.","stage":"parsing"}]}
```

### GET /health

Liveness probe.

| Element | Value |
|---|---|
| Method | `GET` |
| Path | `/health` |
| `Content-Type` | not applicable — the request carries no body |

**Request schema** — none. The endpoint takes no parameters and ignores any query string.

**Success response** — `200`, body `{"status":"ok"}`. It succeeds whenever the process is running and able to serve a request, and checks nothing else.

**Error responses** — none by design. This endpoint has no failure path: if the process cannot answer, there is no response at all, which is exactly the signal a liveness probe is looking for. A `404` is returned only if the path is requested with a method other than `GET`.

**Executed example**

```bash
curl -s -i http://localhost:8000/health
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
Content-Length: 15

{"status":"ok"}
```

### GET /ready

Readiness probe.

| Element | Value |
|---|---|
| Method | `GET` |
| Path | `/ready` |
| `Content-Type` | not applicable — the request carries no body |

**Request schema** — none.

**Success response** — `200`, body `{"status":"ready","provider":"<first provider to be attempted>"}`. Reported when the dataset is readable and the selected provider has the credentials it needs.

**Error responses**

| Status | Condition | `error_type` |
|---|---|---|
| `500` | The dataset is unreadable, or the selected provider is missing a credential | `parse_error`, `geocoding_error` |

**Executed example — ready**

```bash
curl -s -i http://localhost:8000/ready
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
Content-Length: 38

{"status":"ready","provider":"census"}
```

**Executed example — not ready.** This was produced by starting the service with `GEOCODING_PROVIDER=google` and no `GOOGLE_MAPS_API_KEY`:

```bash
curl -s -i http://localhost:8000/ready
```

```http
HTTP/1.1 500 Internal Server Error
Content-Type: application/json
Content-Length: 201

{"status":"not_ready","errors":[{"row_index":null,"raw_value":"google","error_type":"geocoding_error","message":"GEOCODING_PROVIDER is google but GOOGLE_MAPS_API_KEY is not set.","stage":"geocoding"}]}
```

A provider selection that cannot possibly succeed is reported here rather than discovered one failed request at a time. `Source: server.js:1774-1824`

### Response schemas

Every property name below is a wire key and appears in responses exactly as written, in `snake_case`.

**Normalized address — F-006**

| Key | Type | Description |
|---|---|---|
| `street_norm` | string | Street with internal whitespace collapsed and casing standardized to upper case. |
| `city_norm` | string | City with internal whitespace collapsed and casing standardized to upper case. |
| `state_norm` | string | Two-letter state code, upper-cased. |
| `zip5` | string | The five-digit portion of the ZIP. Always present. |
| `zip4` | string | The ZIP+4 add-on, or the empty string when the input carried none. |

`Source: Technical Specification §2.1 F-006 Output Schema` · `Source: server.js:284-291`

**Geocoding result — F-007**

| Key | Type | Description |
|---|---|---|
| `latitude` | number \| null | Latitude in decimal degrees, or `null` when unavailable. |
| `longitude` | number \| null | Longitude in decimal degrees, or `null` when unavailable. |
| `provider` | string | The provider that produced the result: `census`, `nominatim`, `google`, or `smartystreets`. |
| `confidence` | number \| null | Provider-supplied confidence score, or `null` when the provider publishes none. |
| `match_type` | string \| null | Provider-supplied match classification, or `null` when the provider publishes none. |

`confidence` and `match_type` are `null` rather than a fabricated score whenever the provider publishes no comparable field, so "the provider did not say" stays distinguishable from "the provider said zero".

`Source: Technical Specification §2.1 F-007 Output Schema` · `Source: Technical Specification §6.3.4.5 (common provider contract)` · `Source: server.js:302-310`

**Processing error — F-008**

| Key | Type | Description |
|---|---|---|
| `row_index` | number \| null | Zero-based index of the offending row within its batch or CSV, or `null` for a single-address request. |
| `raw_value` | string | The unmodified input value that failed, reproduced so you can correlate it. |
| `error_type` | string | One of the seven error tokens below. |
| `message` | string | Human-readable explanation of the failure. |
| `stage` | string | The pipeline stage that produced the error: `parsing`, `validation`, `normalization`, or `geocoding`. |

`Source: Technical Specification §2.1 F-008 Error Schema` · `Source: server.js:320-327`

**Composed result — `AddressResult`**

Returned by `/api/address`, and as each element of the `results` array from `/api/addresses` and `/api/upload`.

| Key | Type | Description |
|---|---|---|
| `row_index` | number \| null | Zero-based index within the batch or CSV, or `null` for a single-address request. |
| `raw_value` | string | The unmodified input value. |
| `parsed` | object \| null | The four parsed components, or `null` when parsing failed. |
| `normalized` | object \| null | The normalized address, or `null` when that stage did not run or failed. |
| `geocode` | object \| null | The geocoding result, or `null` when that stage did not run or failed. |
| `errors` | array | Every error raised while processing this value; empty on full success. |

A stage that did not run leaves its container `null` rather than an empty object, so "did not run" and "ran and found nothing" stay distinguishable. `Source: server.js:329-347`

### Error types

Seven tokens make up the complete error vocabulary. No other value ever appears in `error_type`.

| `error_type` | `stage` | Meaning |
|---|---|---|
| `parse_error` | `parsing` | The value could not be split into exactly four components, or the request itself could not be read. |
| `invalid_state` | `validation` | The state component is not a two-letter alpha code. |
| `invalid_zip` | `validation` | The ZIP component does not match `^\d{5}(-\d{4})?$`. |
| `missing_component` | `validation` | A required component is absent or empty after trimming. |
| `normalization_error` | `normalization` | Normalization could not be applied to the parsed components. |
| `geocoding_error` | `geocoding` | Every provider in the resolved order failed for a reason other than a definitive non-match. |
| `geocoding_no_match` | `geocoding` | A provider answered successfully and reported no match for the address. |

`Source: Technical Specification §2.1 F-008 Error Types` · `Source: server.js:239-247`

Each token is mapped to a cause and a resolution in [Troubleshooting](#troubleshooting).

### Validation rules

Four rules are applied to every parsed address. All four are evaluated on every call, so a response reports every problem at once instead of stopping at the first.

| Rule | Requirement | Token on failure |
|---|---|---|
| 1 | All four components — street, city, state, ZIP — are present | `missing_component` |
| 2 | Each component is non-empty after trimming | `missing_component` |
| 3 | The state is a two-letter alpha code | `invalid_state` |
| 4 | The ZIP matches `^\d{5}(-\d{4})?$` | `invalid_zip` |

`Source: Technical Specification §2.1 F-005 Validation Rules` · `Source: server.js:552-604`

Rule 3 accepts either case, because validation runs on the parsed value before normalization has upper-cased it. `Source: server.js:112-123`

**Executed example — two rules failing together**

```bash
curl -s -i -X POST http://localhost:8000/api/address \
  -H 'Content-Type: application/json' \
  -d '{"address":"2763 Bell Rd ,Mansfield,OHIO, 4490"}'
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
Content-Length: 552

{"row_index":null,"raw_value":"2763 Bell Rd ,Mansfield,OHIO, 4490","parsed":{"street":"2763 Bell Rd","city":"Mansfield","state":"OHIO","zip":"4490"},"normalized":null,"geocode":null,"errors":[{"row_index":null,"raw_value":"2763 Bell Rd ,Mansfield,OHIO, 4490","error_type":"invalid_state","message":"State \"OHIO\" is not a two-letter alpha state code.","stage":"validation"},{"row_index":null,"raw_value":"2763 Bell Rd ,Mansfield,OHIO, 4490","error_type":"invalid_zip","message":"ZIP \"4490\" does not match ^\\d{5}(-\\d{4})?$.","stage":"validation"}]}
```

Both `invalid_state` and `invalid_zip` are reported, and `normalized` and `geocode` are `null` because validation failed and the remaining stages were skipped.

### Status codes

| Status | When |
|---|---|
| `200` | The request was received, understood, and processed end to end — including when the address inside it turned out to be unusable. |
| `400` | The request itself was malformed: an empty body, invalid JSON, or a missing required property. |
| `413` | The request exceeded a documented limit: more than 1000 addresses, more than 1000 CSV data rows, or a body over 1,024,000 bytes. |
| `415` | The `Content-Type` did not match what the endpoint requires. |
| `500` | An unexpected error escaped a handler, or `/ready` found an unmet dependency. |

`Source: Technical Specification §6.3.3.4`

**Why a bad address still returns `200`.** The status code answers one question — did the HTTP exchange work — and the `errors` array answers a different one — was the data any good. Conflating them would make a malformed ZIP indistinguishable from a malformed request, and you could no longer tell a retry-worthy failure from a permanently bad input. So a request that was received, understood, and processed is `200` even when every address in it failed validation, and the `errors` array is where you look for the domain outcome. `Source: server.js:1548-1556`

The corollary matters for client code: **check `errors`, not only the status code.** A `200` with a non-empty `errors` array is a normal, expected response.

### Request limits

| Limit | Value | Behaviour when exceeded |
|---|---|---|
| Batch size | 1000 addresses | `413`, batch refused whole |
| CSV data rows | 1000 rows | `413`, upload refused whole |
| Request body | 1,024,000 bytes | `413`, rejected while still arriving |
| Request timeout | 30 seconds | The connection is closed by the server |

`Source: Technical Specification §6.3.2.5` · `Source: server.js:50-87`

The body ceiling is derived rather than quoted: the specification states element counts but no byte limit, so 1,024,000 bytes is 1000 records at 1 KiB each. For scale, the longest record in the reference dataset is 57 bytes. `Source: server.js:73-87`

## Data Contract

The repository ships one data file, `geoaddress-50-csv.csv`. It is the reference dataset the service was designed against, and the shape described here is the shape `/api/upload` expects.

### Measured profile

Every figure below was measured from the file, not assumed.

| Property | Value |
|---|---|
| Size | 2,250 bytes |
| Content lines | 51 |
| Line terminators | CRLF (`\r\n`), 51 occurrences, no bare LF; the file ends with a terminator |
| Header | the single lowercase token `address` |
| Records | 50, each a double-quoted composite value |
| Components per record | exactly 4, in all 50 records |
| State | `OH`, in all 50 records |
| ZIP formats | 48 ZIP+4, 2 five-digit |
| SHA256 | `567f4fcdad09066b8a0ebc43b3082fa938edb1427fe82e8269b5c45574e4f92a` |

`Source: geoaddress-50-csv.csv:L1-L51`

City distribution, compared case-insensitively:

| City | Records |
|---|---|
| Mansfield | 25 |
| Butler | 15 |
| Lexington | 3 |
| Bellville | 3 |
| Ashland | 2 |
| Perrysville | 1 |
| Shiloh | 1 |

The checksum is recorded so that a change to the dataset is detectable rather than silent. Documentation describing the old shape would otherwise stay plausible while being wrong. Verify it with:

```bash
sha256sum geoaddress-50-csv.csv
```

On Windows PowerShell:

```powershell
Get-FileHash geoaddress-50-csv.csv -Algorithm SHA256
```

### Value shape

Each record is a single double-quoted field holding four comma-separated components:

```text
"<street> ,<city>,<state>, <zip>"
```

Note the asymmetry: there is a space **before** the street/city comma and a space **after** the state/ZIP comma, and none around the city/state comma. The canonical example, the first record in the file:

```text
"2763 Bell Rd ,Mansfield,OH, 44904-9759"
```

`Source: geoaddress-50-csv.csv:L2`

### Data-quality characteristics

Four characteristics of this dataset shape how the pipeline behaves. Each is a real property of the file, with the lines that exhibit it.

| # | Characteristic | Evidence | Consequence |
|---|---|---|---|
| 1 | Inconsistent casing — a mixed-case majority with two fully capitalized records | `geoaddress-50-csv.csv:L9`, `geoaddress-50-csv.csv:L22` | `normalizeAddress` upper-cases street, city, and state, so `MANSFIELD` and `Mansfield` denote one city rather than two. |
| 2 | Whitespace variation around the commas | `geoaddress-50-csv.csv:L2` | `parseAddress` trims every component after splitting. Without it `street` keeps a trailing space and `zip` keeps a leading one. |
| 3 | Mixed ZIP formats — five-digit and ZIP+4 in the same column | `geoaddress-50-csv.csv:L9`, `geoaddress-50-csv.csv:L22` (the only two five-digit records) | `normalizeAddress` splits one input field into `zip5` and `zip4`, making `zip5` uniformly present and confining the variability to `zip4`. |
| 4 | Commas embedded inside quoted values | `geoaddress-50-csv.csv:L2-L51` (all 50 records) | The file requires RFC-4180 compliant parsing. Splitting on commas corrupts every record — worked through below. |

`Source: Technical Specification §1.1.2`

The two ALL-CAPS records are also the two five-digit-ZIP records, so one pair of lines illustrates characteristics 1 and 3 at once:

```text
L9:  "2960 LEXINGTON STEAM CORNERS RD ,LEXINGTON,OH, 44904"
L22: "97 STATE ST ,MANSFIELD,OH, 44907"
```

### Worked example — correct RFC-4180 parse

Take the raw line `"2763 Bell Rd ,Mansfield,OH, 44904-9759"`. A conforming parser consumes the surrounding quotes as framing, returns the inner text as one field, and only then splits that field into components and trims each:

| Component | Value | Matches its rule |
|---|---|---|
| street | `2763 Bell Rd` | non-empty |
| city | `Mansfield` | non-empty |
| state | `OH` | two-letter alpha |
| zip | `44904-9759` | matches `^\d{5}(-\d{4})?$` |

`Source: geoaddress-50-csv.csv:L2` · `Source: server.js:377-448 (parseCsv)`

### Worked example — the naive-split failure

Now split the same raw line on commas without honouring the quoting. Four fields come back, and every one of them is wrong:

| Field | Value returned | Defect |
|---|---|---|
| 1 | `"2763 Bell Rd ` | Retains the opening double quote and a trailing space |
| 2 | `Mansfield` | Correct by luck — it sits between two commas |
| 3 | `OH` | Correct by luck |
| 4 | ` 44904-9759"` | Retains a leading space and the closing double quote |

The street therefore begins with `"`, the ZIP ends with `"`, and the ZIP fails `^\d{5}(-\d{4})?$`. This is not an edge case affecting a few rows: running the naive split across the file, **the ZIP fails validation for all 50 of 50 records** — and it fails silently, because the split still produces four fields and so looks like it worked.

This is the single most consequential thing to know about consuming the dataset. It is why `parseCsv` is a character-by-character tokenizer rather than a call to `split(',')`.

`Source: geoaddress-50-csv.csv:L2` · `Source: server.js:377-448`

### The dataset is read-only

`geoaddress-50-csv.csv` is never modified by this project — no reformatting, no re-casing, no line-ending normalization, no renaming, and no added records. Tests, fixtures, and sample pipelines depend on this exact set of 50 records, and the recorded checksum exists to detect any change. `/api/upload` reads the file you post to it; the service never writes to the copy in the repository. The `/ready` probe opens it for reading only. `Source: server.js:1778 (read-access check)`

## Code Walkthrough

`server.js` is one file of 1,857 lines organized into six function groups. Every function carries a JSDoc block, and the non-obvious behaviours carry inline `//` comments explaining *why* the code does what it does rather than restating what it does.

Two views of the same source are useful alongside this section, and both are produced by `npm run docs` (see [Generating API Documentation](#generating-api-documentation)):

- [`docs/api/module-server.html`](docs/api/module-server.html) — the rendered API reference for all 24 functions and all 6 type definitions.
- [`docs/api/server.js.html`](docs/api/server.js.html) — the linked source view, which carries the inline `//` explanations verbatim.

### The pipeline

```mermaid
flowchart LR
    RAW["Raw address value<br/>from request or CSV row"]
    P["parseAddress()<br/>stage: parsing<br/>F-004"]
    V["validateAddress()<br/>stage: validation<br/>F-005"]
    N["normalizeAddress()<br/>stage: normalization<br/>F-006"]
    G["geocodeAddress()<br/>stage: geocoding<br/>F-007"]
    OUT["JSON response<br/>via sendJson()"]
    ERR["createError()<br/>ProcessingError<br/>F-008"]

    RAW --> P
    P -->|ParsedAddress| V
    V -->|ValidationResult valid| N
    N -->|NormalizedAddress| G
    G -->|GeocodeResult| OUT

    P -.->|parse_error| ERR
    V -.->|invalid_state / invalid_zip / missing_component| ERR
    N -.->|normalization_error| ERR
    G -.->|geocoding_error / geocoding_no_match| ERR
    ERR --> OUT
```

`Source: Technical Specification §6.3.3.2`

### Type definitions

Six `@typedef` blocks state the data shapes once so that every function can reference them instead of restating them. They use `@property`, and the wire keys inside them are reproduced in `snake_case` exactly as the interface declares them.

| Type | Properties | Location |
|---|---|---|
| `ParsedAddress` | `street`, `city`, `state`, `zip` | `server.js:256-262` |
| `ValidationResult` | `valid`, `errors` | `server.js:271-275` |
| `NormalizedAddress` | `street_norm`, `city_norm`, `state_norm`, `zip5`, `zip4` | `server.js:284-291` |
| `GeocodeResult` | `latitude`, `longitude`, `provider`, `confidence`, `match_type` | `server.js:302-310` |
| `ProcessingError` | `row_index`, `raw_value`, `error_type`, `message`, `stage` | `server.js:320-327` |
| `AddressResult` | `row_index`, `raw_value`, `parsed`, `normalized`, `geocode`, `errors` | `server.js:339-347` |

A seventh block, the `@callback RetryableOperation` at `server.js:357-359`, documents the contract `withRetry` expects and records that the callback is invoked asynchronously.

### Group 1 — Bootstrap and HTTP plumbing

| Function | Responsibility | Location |
|---|---|---|
| `startServer` | Creates the `node:http` server, applies the 30-second request timeout, binds the port | `server.js:1487` |
| `routeRequest` | Dispatches by method and path across the five endpoints; answers `404` for anything unmatched | `server.js:1402` |
| `sendJson` | Serializes every response as JSON with the correct status and `Content-Type` | `server.js:1239` |
| `readJsonBody` | Accumulates the request body, enforces the payload limit, parses JSON | `server.js:1269` |
| `parseMultipartCsv` | Extracts the CSV part from a `multipart/form-data` upload | `server.js:1328` |

`startServer` sets `server.requestTimeout` to 30000 ms, which is how the specification's 30-second request timeout is honoured with no WSGI server or reverse proxy in the picture. `Source: server.js:1490`

`sendJson` is the only function in the file that writes a response body. That is what makes the JSON-only response contract structural rather than a convention — there is no other code path an endpoint could use to answer with HTML. `Source: server.js:1239-1246`

`readJsonBody` checks the running byte total as each chunk arrives, so an oversize payload is rejected while it is still arriving rather than after all of it has been buffered. `Source: server.js:1280-1288`

`parseMultipartCsv` carries an inline explanation of a detail with a silent failure mode: the CRLF immediately before the next boundary delimiter belongs to the multipart framing, not to the uploaded file. Leaving it attached would append a spurious blank line to every upload. `Source: server.js:1368-1371`

`routeRequest` discards the query string before matching, because orchestrators routinely append cache-busting parameters to probe URLs, and it wraps every handler invocation so an unexpected throw becomes a `500` with a JSON body rather than a socket that hangs until the request timeout fires. `Source: server.js:1387-1392`, `Source: server.js:1439-1458`

### Group 2 — Route handlers

One handler per endpoint.

| Function | Endpoint | Feature | Location |
|---|---|---|---|
| `handlePostAddress` | `POST /api/address` | F-002 | `server.js:1518` |
| `handlePostAddresses` | `POST /api/addresses` | F-003 | `server.js:1585` |
| `handlePostUpload` | `POST /api/upload` | F-001 | `server.js:1667` |
| `handleGetHealth` | `GET /health` | Liveness probe | `server.js:1741` |
| `handleGetReady` | `GET /ready` | Readiness probe | `server.js:1774` |

`handlePostAddress` carries the inline explanation of the `200`-with-domain-error convention, reproduced in [Status codes](#status-codes). `Source: server.js:1548-1556`

`handlePostAddresses` carries the inline explanation of why an oversize batch returns `413` instead of being truncated to the first 1000 entries. `Source: server.js:1614-1620`

`handleGetHealth` is one line, and its narrowness is the point: a liveness probe that consulted the dataset or a geocoding provider would report the process as dead during an outage it had no part in, and an orchestrator would restart a healthy container to no effect. Dependency checking belongs to `handleGetReady`. `Source: server.js:1720-1727`

`handleGetReady` makes no network call. It verifies that credentials are present, not that they are valid, because contacting a rate-limited external provider on every readiness check would itself become the outage. `Source: server.js:1755-1757`

### Group 3 — Processing pipeline

| Function | Stage | Emits | Location |
|---|---|---|---|
| `parseAddress` | `parsing` | `ParsedAddress` | `server.js:502` |
| `validateAddress` | `validation` | `ValidationResult` | `server.js:552` |
| `normalizeAddress` | `normalization` | `NormalizedAddress` | `server.js:624` |
| `geocodeAddress` | `geocoding` | `GeocodeResult` | `server.js:1111` |
| `processAddress` | orchestrator | `AddressResult` | `server.js:1168` |

`parseAddress` carries the inline explanation of the asymmetric whitespace in the source data and why each component is trimmed after the split: without trimming, `street` keeps a trailing space and `zip` keeps a leading one, and the leading space alone is enough to fail `^\d{5}(-\d{4})?$`. `Source: server.js:507-514`

`validateAddress` evaluates all four rules on every call rather than returning at the first failure, so a caller sees every problem at once. `Source: server.js:557-603`

`normalizeAddress` carries three of the nine inline explanations, one per group of operations:

1. Collapsing runs of internal whitespace, because two records naming the same street can otherwise differ only in spacing and never compare equal downstream. `Source: server.js:634-638`
2. Upper-casing street, city, and state, because casing in the source data is inconsistent — upper case is the USPS convention for standardized addresses and it also makes the two-letter state code canonical. `Source: server.js:640-650`
3. Splitting one input field into `zip5` and `zip4`, because ZIP format is inconsistent in the source. `zip4` is left as the empty string rather than padded or guessed, because inventing an add-on would fabricate postal data. `Source: server.js:652-663`

`processAddress` runs the stages strictly in order and short-circuits on failure: a value that will not parse is never validated, and a value that fails validation is never normalized or geocoded, because sending a known-bad address to a rate-limited external provider spends a request that cannot succeed. It never rejects — every failure becomes a `ProcessingError` in the returned `errors` array, which is what allows a batch to report per-row outcomes instead of failing wholesale. `Source: server.js:1141-1153`

### Group 4 — CSV handling

| Function | Responsibility | Location |
|---|---|---|
| `readAddresses` | Reads the dataset from disk and returns the raw address values | `server.js:467` |
| `parseCsv` | RFC-4180 tokenizer handling quoted fields with embedded commas and CRLF terminators | `server.js:377` |

`parseCsv` holds the most important inline explanation in the file, and the [naive-split worked example](#worked-example--the-naive-split-failure) above is its practical demonstration. The tokenizer walks the text character by character, tracking whether it is inside a quoted field, so a comma inside quotes is data and a comma outside quotes is a delimiter. A doubled quote inside a quoted field denotes one literal quote character. Both CRLF and LF row terminators are accepted. `Source: server.js:361-448`

`readAddresses` discards the header row and filters blank rows, so a file that ends with a terminator does not yield a phantom empty address. `Source: server.js:479-483`

### Group 5 — Geocoding providers

The specification enumerates exactly five valid values of `GEOCODING_PROVIDER`, so all four provider adapters plus the selector are implemented. A subset would leave a documented configuration value unhandled.

| Function | Provider | Credential | Timeout / retries | Location |
|---|---|---|---|---|
| `selectProvider` | resolves the configured value into an attempt order | not applicable | not applicable | `server.js:693` |
| `geocodeWithCensus` | US Census | none | 10 s / 1 | `server.js:728` |
| `geocodeWithNominatim` | Nominatim | User-Agent identification | 10 s / 1 | `server.js:790` |
| `geocodeWithGoogle` | Google Maps | `GOOGLE_MAPS_API_KEY` | 5 s / 2 | `server.js:853` |
| `geocodeWithSmartyStreets` | SmartyStreets | `SMARTYSTREETS_AUTH_ID` + `SMARTYSTREETS_AUTH_TOKEN` | 5 s / 2 | `server.js:926` |

`Source: Technical Specification §6.3.4.1` · `Source: Technical Specification §6.3.5.1`

`selectProvider` carries the inline explanation of the chain's ordering: the two credential-free providers are attempted before the commercial one, which is the specification's order and is also the order that spends nothing until it has to, since a request either of the first two can answer never consumes paid quota. `Source: server.js:700-707`

`geocodeWithGoogle` and `geocodeWithSmartyStreets` refuse locally when a credential is absent rather than sending a request that cannot succeed, so a missing credential fails immediately instead of consuming a request and a retry. `Source: server.js:854-860`, `Source: server.js:927-936`

`geocodeAddress` attempts each provider in the resolved order and the first success wins. A definitive non-match ends the whole attempt rather than moving to the next provider, because asking a second provider about an address the first could not find is a different question from retrying a failed request. When every provider fails for any other reason, the terminal condition is `geocoding_error`. `Source: server.js:1094-1098`, `Source: server.js:1122-1138`

### Group 6 — Support

| Function | Responsibility | Location |
|---|---|---|
| `withRetry` | Applies a per-provider retry count with exponential backoff | `server.js:1001` |
| `createError` | Constructs the structured `ProcessingError` | `server.js:1069` |

`withRetry` carries the inline explanation of why retry counts differ per provider rather than being uniform: the budget follows the cost of being wrong. The two credential-free providers get 1 retry because they are rate limited and free, so repeated attempts buy nothing and risk a block; the two commercial providers get 2 because a paid request that failed on transport is worth re-attempting before the chain gives up. Doubling the delay keeps a struggling provider from being retried faster than it can recover, and the 1000 ms base is sized so that even the first retry cannot breach Nominatim's limit of 1 request per second. `Source: server.js:1021-1032`

The arithmetic: the operation is attempted once and then up to `retries` more times, so total attempts are `retries + 1`. The delay before attempt *n* is `baseDelayMs * 2 ** (n - 2)`, giving 1000 ms then 2000 ms. The rejection from the final attempt is the one that propagates, so the caller sees the most recent failure rather than the first. A `geocoding_no_match` rejection is never retried. `Source: server.js:977-1041`

`createError` rejects an unknown `error_type` or `stage` with a `TypeError` rather than silently serializing it, so a token outside the seven can never reach a consumer. It assembles the five properties in the order the specification declares them, because that order is part of the serialized response shape. `Source: server.js:1069-1084`

## Configuration Reference

The service reads five environment variables. All five are optional; every one has a defined behaviour when unset.

| Variable | Valid values | Default when unset | Purpose |
|---|---|---|---|
| `PORT` | any bindable TCP port | `8000` | Port the HTTP server binds. |
| `GEOCODING_PROVIDER` | `census`, `nominatim`, `google`, `smartystreets`, `fallback` | behaves as `fallback` | Selects the geocoding provider or the fallback chain. |
| `GOOGLE_MAPS_API_KEY` | a Google Maps API key | unset | Credential for the `google` provider. |
| `SMARTYSTREETS_AUTH_ID` | a SmartyStreets auth identifier | unset | First of two credentials for the `smartystreets` provider. |
| `SMARTYSTREETS_AUTH_TOKEN` | a SmartyStreets auth token | unset | Second of two credentials for the `smartystreets` provider. |

`Source: Technical Specification §6.3.4.3` · `Source: Technical Specification §8.1.2.3 (the localhost:8000 development target that fixes the port default)` · `Source: .env.example:1-23`

The template at `.env.example` documents all five with empty placeholder values and contains no credentials. Copy it to `.env` and fill in only what your provider needs.

`PORT` defaulting to 8000 is the only default the service supplies for a configuration value, and it exists because the specification names the local development target explicitly. `Source: server.js:27-38`

### How `GEOCODING_PROVIDER` resolves

| Value | Providers attempted, in order |
|---|---|
| `census` | `census` |
| `nominatim` | `nominatim` |
| `google` | `google` |
| `smartystreets` | `smartystreets` |
| `fallback` | `census`, then `nominatim`, then `google` |
| unset, or any value outside the enumeration | `census`, then `nominatim`, then `google` |

The last row is an inference, stated here rather than left implicit: the specification does not name a default provider, and the chain is the only option that needs no credential and so cannot fail for want of configuration. `Source: server.js:676-680`

### Provider matrix

| Provider | Credential required | Timeout | Retries | `confidence` | `match_type` | Notes |
|---|---|---|---|---|---|---|
| `census` | none | 10 s | 1 | always `null` | always `null` | Free US government geocoder. Publishes neither a confidence score nor a match classification. Leads the fallback chain. |
| `nominatim` | none, but a descriptive User-Agent is required | 10 s | 1 | from `importance` | from `type` | OpenStreetMap-backed. The public instance enforces a limit of 1 request per second. |
| `google` | `GOOGLE_MAPS_API_KEY` | 5 s | 2 | always `null` | from `location_type` | Billed per request with per-project quota, which is why it sits last in the chain. |
| `smartystreets` | `SMARTYSTREETS_AUTH_ID` **and** `SMARTYSTREETS_AUTH_TOKEN` | 5 s | 2 | always `null` | from `metadata.precision` | Both credentials are required; either one alone is refused locally. |

`Source: Technical Specification §6.3.4.1` · `Source: Technical Specification §6.3.5.1` · `Source: server.js:203-208`

Nominatim's User-Agent is held as a module constant rather than as a sixth environment variable, deliberately: the specification enumerates exactly four geocoding environment variables, and inventing a fifth would extend a frozen configuration surface. `Source: server.js:134-148`

### Provider fallback

```mermaid
sequenceDiagram
    autonumber
    participant geocodeAddress
    participant census as census (10s, 1 retry)
    participant nominatim as nominatim (10s, 1 retry)
    participant google as google (5s, 2 retries)

    geocodeAddress->>census: geocodeWithCensus(normalized)
    alt Census succeeds
        census-->>geocodeAddress: GeocodeResult — first success wins, chain stops
    else Census fails
        census-->>geocodeAddress: failure recorded
        geocodeAddress->>nominatim: geocodeWithNominatim(normalized)
        alt Nominatim succeeds
            nominatim-->>geocodeAddress: GeocodeResult — chain stops
        else Nominatim fails
            nominatim-->>geocodeAddress: failure recorded
            geocodeAddress->>google: geocodeWithGoogle(normalized)
            alt Google succeeds
                google-->>geocodeAddress: GeocodeResult — chain stops
            else Google fails
                google-->>geocodeAddress: failure recorded
                geocodeAddress-->>geocodeAddress: throw geocoding_error — all providers failed
            end
        end
    end
    Note over geocodeAddress: A definitive geocoding_no_match from any provider<br/>ends the whole attempt immediately and is never retried
```

`Source: Technical Specification §6.3.4.2` · `Source: server.js:1111-1139`

## Deployment

### Local operation

```bash
npm install
npm start
```

The service binds `PORT`, or 8000 when unset, and logs nothing. Confirm it is up with the two probes:

```bash
curl -s http://localhost:8000/health
curl -s http://localhost:8000/ready
```

To run on a different port:

```bash
PORT=3000 npm start
```

On Windows PowerShell:

```powershell
$env:PORT = '3000'; npm start
```

### Container build

The listing below is **documentation, not a file in this repository**. This project ships no `Dockerfile`; the container recipe is documented here so you can create one in your own deployment repository if you need it.

```dockerfile
# Documentation only — this repository contains no Dockerfile.
FROM node:24.19.0-alpine

WORKDIR /usr/src/app

# Copy the manifest first so the dependency layer is cached independently of
# source changes. There are no runtime dependencies, so --omit=dev installs
# nothing and the layer stays empty.
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

# The service and the reference dataset. /ready checks the dataset is readable,
# so it must be present in the image.
COPY server.js ./
COPY geoaddress-50-csv.csv ./

ENV PORT=8000
EXPOSE 8000

# Run as an unprivileged user; the base image provides the "node" account.
USER node

CMD ["node", "server.js"]
```

Build and run it:

```bash
docker build -t address-geocoding-service:1.0.0 .
docker run --rm -p 8000:8000 \
  -e GEOCODING_PROVIDER=census \
  address-geocoding-service:1.0.0
```

Two properties of this project keep the image small: there are no runtime dependencies, and the whole service is one file. `Source: package.json:14-16` · `Source: Technical Specification §8.3.2.1`

### Image naming and tagging

Publish to a registry path of this form:

```text
${REGION}-docker.pkg.dev/${PROJECT_ID}/${REPOSITORY}/${IMAGE_NAME}:${TAG}
```

`Source: Technical Specification §8.3.3.1`

| Placeholder | Meaning |
|---|---|
| `${REGION}` | Registry region, matching the deployment region to avoid cross-region pulls. |
| `${PROJECT_ID}` | Cloud project that owns the registry. |
| `${REPOSITORY}` | Artifact repository name. |
| `${IMAGE_NAME}` | Image name; `address-geocoding-service` matches the `name` field in `package.json`. |
| `${TAG}` | Immutable version tag. |

Tag with the release version rather than only `latest`, so a rollback can name the exact image it wants:

```bash
docker tag address-geocoding-service:1.0.0 \
  "${REGION}-docker.pkg.dev/${PROJECT_ID}/${REPOSITORY}/address-geocoding-service:1.0.0"
docker push \
  "${REGION}-docker.pkg.dev/${PROJECT_ID}/${REPOSITORY}/address-geocoding-service:1.0.0"
```

### Managed-platform deployment

The documented target is Cloud Run in `us-east1`. `Source: Technical Specification §8.1.1.1`

```bash
gcloud run deploy address-geocoding-service \
  --image "${REGION}-docker.pkg.dev/${PROJECT_ID}/${REPOSITORY}/address-geocoding-service:1.0.0" \
  --region us-east1 \
  --port 8000 \
  --set-env-vars GEOCODING_PROVIDER=census \
  --allow-unauthenticated
```

Set credentials through your platform's secret mechanism rather than `--set-env-vars`, so that `GOOGLE_MAPS_API_KEY`, `SMARTYSTREETS_AUTH_ID`, and `SMARTYSTREETS_AUTH_TOKEN` never appear in a deployment command or a shell history.

The service reads `PORT` from the environment, which is what managed platforms set to tell a container where to listen, so no additional adaptation is needed. `Source: server.js:1488`

### TLS termination

The service speaks plain HTTP and terminates no TLS itself. Terminate TLS at the edge — a managed platform does this for you; behind your own Nginx, the reverse-proxy configuration is:

```nginx
server {
    listen 443 ssl;
    server_name geocoding.example.com;

    ssl_certificate     /etc/ssl/certs/geocoding.example.com.crt;
    ssl_certificate_key /etc/ssl/private/geocoding.example.com.key;

    location / {
        proxy_pass http://127.0.0.1:8000;
        proxy_set_header Host              $host;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # Match the service's own 30 second request timeout so the proxy does
        # not give up before the service does, or hold a connection after it has.
        proxy_read_timeout    30s;
        proxy_send_timeout    30s;
        proxy_connect_timeout 30s;

        # A 50-record upload is ~2 KB, and the service's own ceiling is
        # 1,024,000 bytes. Keep the proxy limit at or above that so the service
        # returns its own 413 with a JSON body rather than the proxy returning HTML.
        client_max_body_size 1m;
    }
}
```

Aligning the proxy's body limit with the service's own matters for clients: the service answers an oversize body with `413` and a JSON error envelope, whereas a proxy rejecting it first returns an HTML error page that no JSON client can parse.

### Health-probe configuration

| Probe | Path | Success | Recommended interval | Recommended timeout | Failure threshold |
|---|---|---|---|---|---|
| Liveness | `/health` | `200` | 10 s | 1 s | 3 |
| Readiness | `/ready` | `200` | 15 s | 5 s | 3 |

`/health` performs constant work, so a short interval and a 1-second timeout are ample. `/ready` opens the dataset for reading and inspects credentials, so it warrants a longer timeout and a longer interval — it makes no network call, but it does touch the filesystem. Restart on liveness failure; remove from load-balancer rotation on readiness failure. `Source: Technical Specification §6.3.5.3` · `Source: server.js:1728-1729`

### Resource envelope

| Resource | Recommendation | Rationale |
|---|---|---|
| CPU | 1 vCPU | Processing is I/O-bound on the geocoding provider, not CPU-bound. |
| Memory | 512 MiB | The largest request the service accepts is 1,024,000 bytes and the largest measured response is 20,855 bytes; the remainder is runtime overhead and headroom. |
| Concurrency | 80 requests per instance | Requests spend most of their time awaiting a provider, so an instance can carry many at once. |
| Minimum instances | 1 | Avoids a cold start on the first request after idle. |
| Request timeout | 30 s or greater | Must be at or above the service's own 30-second timeout so the platform does not cut a request short. |

`Source: Technical Specification §8.1.1.1` · measured figures from the upload example in [POST /api/upload](#post-apiupload)

Scale horizontally rather than vertically. The service holds no state between requests, so any instance can serve any request and adding instances needs no coordination.

### Recovery expectations

| Failure | Expected behaviour | Action |
|---|---|---|
| Process exits | The liveness probe stops answering and the orchestrator restarts the container. No state is lost, because none is held. | None; recovery is automatic. |
| A geocoding provider is unavailable | With the fallback chain, the next provider is attempted. With a single provider selected, affected addresses report `geocoding_error` while parsing, validation, and normalization still succeed. | Consider `GEOCODING_PROVIDER=fallback` for resilience. |
| A credential is missing or revoked | `/ready` returns `500` and names the variable. Requests return `200` with `geocoding_error`. | Restore the credential; no redeploy of the image is needed if it is supplied through the environment. |
| The dataset is missing from the image | `/ready` returns `500` with `parse_error`. `/api/upload` is unaffected, because it reads the posted file. | Add `geoaddress-50-csv.csv` to the image. |
| A request exceeds 30 seconds | The server closes the connection. | Split large batches into smaller requests. |

Because the service is stateless, recovery is restart-based throughout: there is no data to repair, no migration to replay, and no cache to warm.

## Observability and Health

Two endpoints, answering deliberately different questions.

| | `/health` | `/ready` |
|---|---|---|
| Question answered | Is the process alive and able to serve a request? | Can the service do useful work right now? |
| Checks | nothing beyond the process responding | dataset is readable; selected provider has its credentials |
| Network calls | none | none |
| Success body | `{"status":"ok"}` | `{"status":"ready","provider":"census"}` |
| Failure status | no response at all | `500` with `{"status":"not_ready","errors":[...]}` |
| Orchestrator action on failure | restart the container | remove from rotation, do not restart |

`Source: Technical Specification §6.3.5.3` · `Source: server.js:1741-1743`, `server.js:1774-1824`

The separation is what keeps the two signals useful. If `/health` consulted the geocoding provider, a provider outage would present as a dead process and the orchestrator would restart healthy containers to no effect. If `/ready` made a network call on every probe, the probe traffic against a rate-limited provider would itself become the outage. `Source: server.js:1721-1727`, `server.js:1755-1757`

### What the service logs

Nothing. `server.js` contains no `console.log` and produces no log lines, so a silent process is a healthy process. Observability comes from the HTTP surface: status codes, the `errors` array, and the two probes. Every failure a request encounters is reported in that request's own response, attributed to a `stage` and an `error_type`, so a client always has the diagnostic rather than needing to correlate against server-side logs.

## Performance Characteristics

Per-stage cost, and where the time actually goes:

| Stage | Work | Relative cost |
|---|---|---|
| `parsing` | one string split and four trims | negligible, in-process |
| `validation` | four rule checks, two of them regular expressions | negligible, in-process |
| `normalization` | whitespace collapse, upper-casing, one ZIP split | negligible, in-process |
| `geocoding` | one HTTPS round trip to an external provider, plus retries | dominant — effectively all of the elapsed time |

`Source: Technical Specification §6.3.7.1`

Measured on the reference dataset, uploading all 50 records through `POST /api/upload` with `census` as the provider:

| Measure | Value |
|---|---|
| Records processed | 50 |
| Wall-clock time | 7.5 s |
| Average per address | ~150 ms, including the external provider round trip |
| Response size | 20,855 bytes, ~417 bytes per result |

Three consequences follow for anyone sizing a batch:

- **Addresses are processed sequentially**, in the order supplied, so batch time scales linearly. At the measured rate a full 1000-address batch would take on the order of 150 seconds — well beyond the 30-second request timeout. Size batches to the timeout, not to the 1000-address limit; the two are independent constraints and the timeout binds first. `Source: server.js:1636-1638`
- **The first three stages are effectively free.** A batch of addresses that all fail validation returns almost immediately, because no provider is contacted.
- **Retries are the tail risk.** A failing provider adds 1000 ms and then 2000 ms of backoff per address before the chain moves on, so a provider outage lengthens a batch substantially rather than failing it fast.

The per-provider timeouts bound the worst case per attempt: 10 seconds for `census` and `nominatim`, 5 seconds for `google` and `smartystreets`. `Source: server.js:203-208`

## Troubleshooting

### Error classification

```mermaid
flowchart TB
    subgraph Sources["Error sources — the four pipeline stages"]
        S1["parsing<br/>parseAddress, parseCsv,<br/>readJsonBody, parseMultipartCsv"]
        S2["validation<br/>validateAddress"]
        S3["normalization<br/>normalizeAddress"]
        S4["geocoding<br/>geocodeAddress + providers"]
    end

    subgraph Tokens["The seven error_type tokens"]
        T1["parse_error"]
        T2["missing_component"]
        T3["invalid_state"]
        T4["invalid_zip"]
        T5["normalization_error"]
        T6["geocoding_error"]
        T7["geocoding_no_match"]
    end

    subgraph Codes["HTTP status mapping"]
        H200["200<br/>request processed;<br/>domain errors in errors[]"]
        H400["400<br/>malformed request"]
        H413["413<br/>limit exceeded"]
        H415["415<br/>wrong Content-Type"]
        H500["500<br/>unmet dependency or<br/>unhandled failure"]
    end

    S1 --> T1
    S2 --> T2
    S2 --> T3
    S2 --> T4
    S3 --> T5
    S4 --> T6
    S4 --> T7

    T1 --> H400
    T1 --> H413
    T1 --> H415
    T1 --> H200
    T2 --> H200
    T2 --> H400
    T3 --> H200
    T4 --> H200
    T5 --> H200
    T6 --> H200
    T6 --> H500
    T7 --> H200
```

`Source: Technical Specification §6.3.3.4`

One token can map to more than one status code, and that is the `200`-with-domain-error convention at work: a `parse_error` raised while reading the *request* is a `400`, `413`, or `415`, whereas the same token raised while parsing an *address inside* an accepted request is a `200` with the error in `errors`.

### Error token reference

| `error_type` | `stage` | Cause | Resolution |
|---|---|---|---|
| `parse_error` | `parsing` | The address value did not contain exactly four comma-separated components; or the request body was empty, not valid JSON, not `multipart/form-data`, over a limit, or contained no file part. | For an address: supply all four components as `street, city, state, zip`. For a request: check `Content-Type`, that the JSON is well-formed, and that you are inside the documented limits. |
| `invalid_state` | `validation` | The state component is not exactly two alphabetic characters — for example `OHIO` instead of `OH`. | Use the two-letter USPS state abbreviation. Either case is accepted. |
| `invalid_zip` | `validation` | The ZIP does not match `^\d{5}(-\d{4})?$` — too few digits, stray characters, or leftover quoting from a naive CSV split. | Supply five digits, optionally followed by a hyphen and four more. If every record fails, suspect naive comma-splitting; see [the naive-split failure](#worked-example--the-naive-split-failure). |
| `missing_component` | `validation` | A component is absent or empty after trimming; or the JSON body lacked a string `address` property, or an `addresses` array. | Ensure no component is blank, and that the request body carries the property the endpoint requires. |
| `normalization_error` | `normalization` | Normalization could not be applied because a component was not a string. | This token is defensive: reaching it through an HTTP endpoint is not possible, because validation guarantees four non-empty strings before normalization runs. It guards direct programmatic use of `normalizeAddress`. Pass a `ParsedAddress` whose four properties are all strings. |
| `geocoding_error` | `geocoding` | Every provider in the resolved order failed — a missing credential, a transport failure, a provider HTTP error, or a timeout. | Read the `message`, which names each provider's failure. Check the credential for your selected provider, confirm outbound network access, or set `GEOCODING_PROVIDER=fallback` so an alternative is attempted. |
| `geocoding_no_match` | `geocoding` | A provider answered successfully and reported no match for the address. The address parsed, validated, and normalized correctly; the provider does not have it. | Confirm the address exists and is deliverable. Try a different provider — coverage differs between them. This is an answer, not a fault, so it is never retried. |

`Source: Technical Specification §2.1 F-008 Error Types`

**A real `geocoding_no_match`.** This came back from uploading the reference dataset — 49 of the 50 records geocoded and this one did not:

```json
{"row_index":28,"raw_value":"6072 Possum Run Rd ,Bellville,OH, 44813-9196","parsed":{"street":"6072 Possum Run Rd","city":"Bellville","state":"OH","zip":"44813-9196"},"normalized":{"street_norm":"6072 POSSUM RUN RD","city_norm":"BELLVILLE","state_norm":"OH","zip5":"44813","zip4":"9196"},"geocode":null,"errors":[{"row_index":28,"raw_value":"6072 Possum Run Rd ,Bellville,OH, 44813-9196","error_type":"geocoding_no_match","message":"Census geocoder returned no address matches.","stage":"geocoding"}]}
```

Note that `parsed` and `normalized` are both populated and only `geocode` is `null`. The first three stages succeeded; the provider had no match for the address. `Source: geoaddress-50-csv.csv:L30`

**A real `geocoding_error`.** Produced with `GEOCODING_PROVIDER=google` and no `GOOGLE_MAPS_API_KEY`:

```json
{"row_index":null,"raw_value":"2763 Bell Rd ,Mansfield,OH, 44904-9759","parsed":{"street":"2763 Bell Rd","city":"Mansfield","state":"OH","zip":"44904-9759"},"normalized":{"street_norm":"2763 BELL RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"9759"},"geocode":null,"errors":[{"row_index":null,"raw_value":"2763 Bell Rd ,Mansfield,OH, 44904-9759","error_type":"geocoding_error","message":"All geocoding providers failed (google: GOOGLE_MAPS_API_KEY is not set; the google provider cannot be used.).","stage":"geocoding"}]}
```

### Operational symptoms

| Symptom | Cause | Resolution |
|---|---|---|
| `npm install` warns about an unsupported engine | The installed Node.js is older than 24.0.0. | Install Node.js 24.19.0. See [Prerequisites](#prerequisites). |
| `npm start` exits immediately with `EADDRINUSE` | Another process holds the port. | Stop the other process, or set `PORT` to a free port. |
| `curl` reports a connection refused on port 8000 | The service is not running, or it bound a different port because `PORT` is set. | Start the service, and check the value of `PORT`. |
| `404` on a path you expected to work | The method does not match the route — for example `GET /api/address`, which is a `POST` endpoint. | Check the method column in [API Documentation](#api-documentation). |
| `415` although the body is valid JSON | The `Content-Type` header was not sent. `curl -d` defaults to `application/x-www-form-urlencoded`. | Add `-H 'Content-Type: application/json'`. |
| Every record reports `invalid_zip` | The CSV was split on commas without honouring quoting, so the ZIP retains a trailing `"`. | Use an RFC-4180 parser. See [the naive-split failure](#worked-example--the-naive-split-failure). |
| `/ready` returns `500` naming a credential | The selected provider has no credential configured. | Set the named variable, or select a provider that needs none. |
| Every address reports `geocoding_error` with a timeout | No outbound network access to the provider. | Confirm egress from the host or container. |
| A large batch never returns | The batch exceeds the 30-second request timeout. | Split it. See [Performance Characteristics](#performance-characteristics). |
| `npm run docs` fails with `ENOENT` on `README.md` | `jsdoc.json` sets `opts.readme` to `README.md`, so the build requires that file to exist. | Run the command from the repository root. |

## Generating API Documentation

The JSDoc annotations in `server.js` render to a browsable HTML reference:

```bash
npm run docs
```

That expands to `jsdoc -c jsdoc.json` and writes to `docs/api/`:

| File | Contents |
|---|---|
| `docs/api/index.html` | This README, rendered as the site's home page. |
| `docs/api/module-server.html` | The API reference: all 24 functions and all 6 type definitions. |
| `docs/api/server.js.html` | The linked source view, carrying the inline `//` explanations verbatim. |

View it by opening the entry point in a browser:

```bash
open docs/api/index.html
```

Or serve the directory. The static server below is a convenience invoked through `npx` and is **not** a project dependency:

```bash
npx --yes http-server docs/api -p 8080
```

Three things about this build are worth knowing:

- **`README.md` is part of the build input.** `jsdoc.json` sets `opts.readme` to `README.md`, so this document becomes `docs/api/index.html`. The build fails with `ENOENT` if the file is absent, and re-running it is required after editing *either* this file or `server.js`. `Source: jsdoc.json:14`
- **The API page is `module-server.html`, not `global.html`.** `server.js` declares a file-level `@module server`, which relocates every symbol onto the module page. `Source: server.js:19`
- **A malformed tag fails the build.** `jsdoc.json` sets `allowUnknownTags` to `false`, so a non-standard or misspelled tag is a build error rather than a silent omission. That is what keeps the annotations honest over time. `Source: jsdoc.json:3`

`docs/api/` is generated output and is excluded from version control. `Source: .gitignore:5-6`

## Project Structure

```text
.
├── README.md                    # this document — setup, API reference, deployment, code walkthrough
├── server.js                    # the service: 24 JSDoc-annotated functions + 6 type definitions
├── package.json                 # engines.node, the start and docs scripts, one devDependency
├── jsdoc.json                   # documentation generator configuration
├── .env.example                 # template documenting all five configuration options
├── .gitignore                   # excludes node_modules/ and docs/api/
├── geoaddress-50-csv.csv        # reference dataset, 50 records — read-only
└── docs/
    └── api/                     # generated by `npm run docs`; not committed
        ├── index.html           # this README, rendered
        ├── module-server.html   # API reference for all 24 functions and 6 type definitions
        └── server.js.html       # linked source view with the inline explanations
```

The whole service is one file. Responsibilities are separated by function group rather than by module, and the grouping is documented in [Code Walkthrough](#code-walkthrough).

## Limitations and Out of Scope

The following are **not** capabilities of this service. They are listed so that nothing here is mistaken for something the service does.

| Not supported | Note |
|---|---|
| Address autocomplete | No partial-input suggestion endpoint exists. |
| Reverse geocoding | Coordinates cannot be converted back to an address; the pipeline runs in one direction only. |
| Address history and versioning | Nothing is retained between requests, so there is no history to query. |
| User authentication | Every endpoint is unauthenticated. Put an authenticating proxy in front if you need access control. |
| Rate limiting | The service imposes no per-client limit. The documented limits are per request, not per client. |
| Caching | Identical addresses submitted twice cause two provider requests. |
| Persistent storage | No database and no filesystem writes. The dataset is read, never written. |
| USPS standardization | Normalization collapses whitespace, upper-cases, and splits the ZIP. It does not apply USPS CASS standardization or correct misspellings. |
| Message queues | Processing is synchronous within the request. There is no asynchronous submission or job-status endpoint. |
| International addresses | Validation requires a two-letter US state code and a US ZIP, so non-US addresses fail validation. |
| PO Box addresses | Not handled as a distinct form; a PO Box value is treated as an ordinary street component. |
| APO/FPO addresses | Not handled as a distinct form, for the same reason. |

`Source: Technical Specification §1.3.2`

Two further constraints are worth stating plainly, because they are properties of this implementation rather than omissions from the specification:

- **Batch processing is sequential**, so a large batch can exceed the 30-second request timeout well before it reaches the 1000-address limit. See [Performance Characteristics](#performance-characteristics).
- **`normalization_error` is unreachable through the HTTP surface.** Validation guarantees four non-empty string components before normalization runs, so the token exists to guard direct programmatic use of `normalizeAddress` rather than to describe any endpoint's behaviour. It is documented for completeness of the seven-token vocabulary.

## References

### Specification sections

| Section | What it fixes |
|---|---|
| §1.1.2 | The four data-quality characteristics of the reference dataset |
| §1.3.2 | The exclusion list mirrored in [Limitations and Out of Scope](#limitations-and-out-of-scope) |
| §2.1.1 | Feature catalog F-001 through F-008 |
| §2.1 F-004 | Expected data elements for parsing |
| §2.1 F-005 | The four validation rules and the ZIP pattern `^\d{5}(-\d{4})?$` |
| §2.1 F-006 | Normalization output schema — `street_norm`, `city_norm`, `state_norm`, `zip5`, `zip4` |
| §2.1 F-007 | Geocoding output schema — `latitude`, `longitude`, `provider`, `confidence`, `match_type` |
| §2.1 F-008 | Error schema — `row_index`, `raw_value`, `error_type`, `message`, `stage` — and the seven error tokens |
| §6.3.2.2 | The endpoint table, stated identically to §7.2.2 |
| §6.3.2.3 | Nominatim User-Agent identification |
| §6.3.2.5 | Request limits — 1000 addresses, 1000 CSV rows, 30-second timeout |
| §6.3.3.2 | The pipeline stage model |
| §6.3.3.3 | The batch lifecycle |
| §6.3.3.4 | HTTP status mapping — 200, 400, 413, 415, 500 |
| §6.3.4.1 | Provider configuration matrix — timeouts and credentials |
| §6.3.4.2 | Fallback order — `census`, `nominatim`, `google` |
| §6.3.4.3 | Environment variables and the five `GEOCODING_PROVIDER` values |
| §6.3.4.5 | The common provider contract |
| §6.3.5.1 | Retry configuration |
| §6.3.5.3 | Health and readiness probe criteria |
| §6.3.7.1 | Per-stage performance budget |
| §7.2.1 | The interaction boundary |
| §7.2.2 | The authoritative endpoint surface |
| §7.2.3 | Confirmation that all interaction is programmatic, with no graphical interface |
| §8.1.1.1 | Deployment platform, region, and resource envelope |
| §8.1.2.3 | The `localhost:8000` development target that fixes the default port |
| §8.3.2.1 | Base image strategy and build optimizations |
| §8.3.3.1 | Image naming convention and tagging strategy |

### Repository artifacts

| Artifact | Role |
|---|---|
| `server.js` | The service. Every claim in [Code Walkthrough](#code-walkthrough) cites a line range in this file. |
| `geoaddress-50-csv.csv` | The reference dataset and the authoritative source for [Data Contract](#data-contract). Read-only. |
| `package.json` | Fixes the runtime floor and the three commands this document uses: `npm install`, `npm start`, `npm run docs`. |
| `jsdoc.json` | Configures the documentation build, including the `opts.readme` coupling that renders this document as the generated home page. |
| `.env.example` | The configuration template behind [Configuration Reference](#configuration-reference). |
| `.gitignore` | Excludes `node_modules/` and the generated `docs/api/`. |

### External provider documentation

| Provider | Endpoint used |
|---|---|
| `census` | `https://geocoding.geo.census.gov/geocoder/locations/address` |
| `nominatim` | `https://nominatim.openstreetmap.org/search` |
| `google` | `https://maps.googleapis.com/maps/api/geocode/json` |
| `smartystreets` | `https://us-street.api.smarty.com/street-address` |

`Source: server.js:737`, `server.js:799`, `server.js:867`, `server.js:947`
