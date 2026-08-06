<a id="address-geocoding-service"></a>

# Address Geocoding Service

An HTTP service that turns messy US postal address strings into validated, normalized, geocoded records — one at a time, in batches of up to 1000, or as an uploaded CSV file.

It runs on Node.js with **zero runtime dependencies**: the whole service is one annotated file, [`server.js`](server.js), built on Node core modules and the global `fetch`.

```bash
curl -s -X POST http://localhost:8000/api/address \
  -H 'Content-Type: application/json' \
  -d '{"address":"2763 Bell Rd ,Mansfield,OH, 44904-9759"}'
```

```json
{"row_index":0,"raw_value":"2763 Bell Rd ,Mansfield,OH, 44904-9759","parsed":{"street":"2763 Bell Rd","city":"Mansfield","state":"OH","zip":"44904-9759"},"normalized":{"street_norm":"2763 BELL RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"9759"},"geocode":{"latitude":40.712957218126,"longitude":-82.613242271636,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]}
```

---

<a id="table-of-contents"></a>

## Table of Contents

1. [Address Geocoding Service](#address-geocoding-service)
2. [Table of Contents](#table-of-contents)
3. [Overview](#overview)
4. [Architecture at a Glance](#architecture-at-a-glance)
5. [Prerequisites](#prerequisites)
6. [Setup Instructions](#setup-instructions)
7. [Quick Start](#quick-start)
8. [API Documentation](#api-documentation)
9. [Data Contract](#data-contract)
10. [Code Walkthrough](#code-walkthrough)
11. [Configuration Reference](#configuration-reference)
12. [Deployment](#deployment)
13. [Observability and Health](#observability-and-health)
14. [Performance Characteristics](#performance-characteristics)
15. [Troubleshooting](#troubleshooting)
16. [Generating API Documentation](#generating-api-documentation)
17. [Project Structure](#project-structure)
18. [Limitations and Out of Scope](#limitations-and-out-of-scope)
19. [References](#references)

---

<a id="overview"></a>

## Overview

Address data arrives inconsistent: casing varies, whitespace drifts around separators, ZIP codes appear in both five-digit and ZIP+4 form, and commas hide inside quoted values. This service takes that input and produces a record a downstream system can index, join, and map.

Every address travels the same four-stage pipeline — parse, validate, normalize, geocode — and every failure is reported as a structured error rather than an exception, so one bad row never costs you the other 999.

| Feature | Capability | Where it lives |
|---------|------------|----------------|
| F-001 | CSV file upload and RFC 4180 parsing, limited to 1000 data rows | `handlePostUpload`, `parseMultipartCsv`, `parseCsv`, `readAddresses` |
| F-002 | Single-address processing over JSON | `handlePostAddress` |
| F-003 | Batch processing of up to 1000 addresses over JSON | `handlePostAddresses` |
| F-004 | Address parsing into street, city, state, and ZIP | `parseAddress` |
| F-005 | Validation: four required components, two-letter state, ZIP pattern | `validateAddress` |
| F-006 | Normalization: whitespace, casing, and the `zip5` / `zip4` split | `normalizeAddress` |
| F-007 | Geocoding through four interchangeable providers with retries and fallback | `geocodeAddress`, `selectProvider`, `geocodeWithCensus`, `geocodeWithNominatim`, `geocodeWithGoogle`, `geocodeWithSmartyStreets`, `withRetry` |
| F-008 | Structured error reporting with stage attribution | `createError` |

*Source: Technical Specification §2.1.1 (Feature Catalog F-001 through F-008).*

---

<a id="architecture-at-a-glance"></a>

## Architecture at a Glance

Five endpoints in front, one pipeline in the middle, four interchangeable providers behind. There is no database, no cache, and no queue — a request is answered from the data it carries plus one upstream geocoding call. The absence of a cache is worth noting rather than glossing: it means repeat traffic reaches the providers, which matters for the metered ones and is an explicit obligation for [`nominatim`](#running-the-nominatim-provider).

```mermaid
flowchart TB
    subgraph Clients["Clients"]
        C1["HTTP client<br/>curl, service, job"]
        C2["Orchestrator<br/>liveness and readiness probes"]
    end

    subgraph Endpoints["HTTP surface (server.js)"]
        E1["POST /api/address<br/>application/json"]
        E2["POST /api/addresses<br/>application/json"]
        E3["POST /api/upload<br/>multipart/form-data"]
        E4["GET /health"]
        E5["GET /ready"]
    end

    subgraph Pipeline["Processing pipeline"]
        P1["parseAddress<br/>F-004"]
        P2["validateAddress<br/>F-005"]
        P3["normalizeAddress<br/>F-006"]
        P4["geocodeAddress<br/>F-007"]
    end

    SEL{"selectProvider<br/>resolves GEOCODING_PROVIDER<br/>to a chain"}

    subgraph Providers["Geocoding providers"]
        G1["US Census<br/>no credential"]
        G2["Nominatim<br/>User-Agent"]
        G3["Google Maps<br/>GOOGLE_MAPS_API_KEY"]
        G4["SmartyStreets<br/>SMARTYSTREETS_AUTH_ID<br/>SMARTYSTREETS_AUTH_TOKEN"]
    end

    DS["geoaddress-50-csv.csv<br/>50 sample records, read-only"]

    C1 --> E1
    C1 --> E2
    C1 --> E3
    C2 --> E4
    C2 --> E5

    E1 --> P1
    E2 --> P1
    E3 --> P1
    P1 --> P2 --> P3 --> P4

    P4 --> SEL
    SEL -->|"census"| G1
    SEL -->|"nominatim"| G2
    SEL -->|"google"| G3
    SEL -->|"smartystreets"| G4
    SEL -.->|"fallback: census, then nominatim, then google<br/>tried in order, first match wins"| G1

    DS -.->|"readability and row count, for the readiness probe"| E5
    SEL -.->|"resolved chain, credentials, and endpoint reachability<br/>for the readiness probe"| E5
```

**One provider is called per address, not four.** `geocodeAddress` does not fan out: `selectProvider` resolves `GEOCODING_PROVIDER` to a chain of one — or, for `fallback`, to Census then Nominatim then Google — and the chain is walked in order until one answers. The four edges above are the five configurable outcomes, not four concurrent calls. `/ready` is drawn against both of the things it actually checks, the dataset and the resolved provider chain; see [`GET /ready`](#api-documentation) for what that verdict does and does not cover.

*Source: Technical Specification §7.2.1 (programmatic interaction boundary), §6.3.1.1 (integration architecture), §6.3.4.2 (provider fallback order), §6.3.4.3 (provider selection).*

---

<a id="prerequisites"></a>

## Prerequisites

| Requirement | Version | Why this version |
|-------------|---------|------------------|
| Node.js | **24.19.0 LTS ("Krypton")** or newer | `package.json` declares `"engines": { "node": ">=24.0.0" }`. The service uses the global `fetch` and `AbortSignal.timeout`, both of which need a modern runtime. |
| npm | **11.17.0** | Ships with Node.js 24.19.0. Installs the one development dependency. |

Check what you have before going further:

```bash
node --version   # v24.19.0
npm --version    # 11.17.0
```

An older Node.js line prints an `EBADENGINE` warning during `npm install` and may fail at runtime. There is nothing else to install — no database, no message broker, no Python toolchain.

Network access is needed only for geocoding. The parse, validate, and normalize stages are entirely local.

---

<a id="setup-instructions"></a>

## Setup Instructions

### 1. Get the code

`<repository-url>` and `<repository-directory>` are placeholders — substitute the URL you clone from and the directory it creates. Everything after this step is literal and runs as written.

```bash
git clone <repository-url>
cd <repository-directory>
```

### 2. Install dependencies

```bash
npm install
```

This installs one **direct** dependency, `jsdoc@4.0.5`, together with the transitive tree JSDoc itself requires — 30 packages in total, which `npm install` reports as `added 30 packages` and `npm ls --all --parseable` lists as 31 lines including the project root. Only the direct entry appears in `package.json`; the rest are JSDoc's own dependencies and are not this project's choices.

It is a development dependency used to render the API reference; **the service itself has no runtime dependencies**, so a production install can use `npm install --omit=dev` and get an empty `node_modules`.

### 3. Configure the environment

```bash
cp .env.example .env
```

`.env.example` documents all five options with empty values. Fill in `GEOCODING_PROVIDER`, then whatever that choice requires:

| Variable | Required | Default | Purpose |
|----------|----------|---------|---------|
| `PORT` | No | `8000` | TCP port the service binds. |
| `GEOCODING_PROVIDER` | **Yes** | none | One of `census`, `nominatim`, `google`, `smartystreets`, `fallback`. |
| `GOOGLE_MAPS_API_KEY` | Only when the provider is `google` | none | Google Maps Geocoding API key. |
| `SMARTYSTREETS_AUTH_ID` | Only when the provider is `smartystreets` | none | SmartyStreets auth identifier. |
| `SMARTYSTREETS_AUTH_TOKEN` | Only when the provider is `smartystreets` | none | SmartyStreets auth token. |

Those five are the entire configuration surface. Provider endpoints are module constants in `server.js`, not settings — see [Configuration Reference](#configuration-reference).
Source: `.env.example`; Technical Specification §6.3.4.3

**`GEOCODING_PROVIDER` has no default and must be set.** Leaving it blank is a configuration error, not an implicit `fallback`. The service will not decide on your behalf which upstream endpoints a deployment contacts or whose quota it spends — if the Census → Nominatim → Google chain is what you want, ask for it by name:

```bash
GEOCODING_PROVIDER=census      # no credential needed
GEOCODING_PROVIDER=fallback    # the chain: Census, then Nominatim, then Google
```

`census` and `nominatim` need no credential, so `fallback` runs with `GEOCODING_PROVIDER` alone: the chain reaches Google only when both free providers fail to resolve an address, and it reports `geocoding_error` for that address if `GOOGLE_MAPS_API_KEY` is unset when it gets there. Setting the key is what turns the third link on.

> **Keep `.env` out of version control.** It holds provider credentials once you fill it in. `.gitignore` excludes `.env`, and `.env.example` — which must stay committed — is unaffected because the exclusion names `.env` exactly.

The service reads configuration from the process environment; it does not parse `.env` itself, so export the values or use a process manager that does:

```bash
set -a; . ./.env; set +a
```

### 4. Start the service

```bash
npm start          # equivalently: node server.js
```

The process **writes nothing to standard output** when it starts. That is deliberate — the service emits no log line the specification does not call for — so confirm it is live with the request below rather than by watching for a banner.

### 5. Verify

```bash
curl -s -i http://localhost:8000/health
```

Real response:

```http
HTTP/1.1 200 OK
Content-Type: application/json
Content-Length: 15
Date: Thu, 06 Aug 2026 11:58:52 GMT
Connection: keep-alive
Keep-Alive: timeout=5

{"status":"ok"}
```

Then confirm the dependencies the service needs — the dataset, and a provider that is both configured and reachable:

```bash
curl -s http://localhost:8000/ready
```

```json
{"status":"ready","provider":"census","dataset_records":50}
```

`dataset_records` counting 50 means the bundled dataset was read successfully. `provider` is reported from the five accepted values only: it is `null` when `GEOCODING_PROVIDER` is unset and the fixed marker `"invalid"` when the variable holds anything outside that vocabulary. The configured text itself is never echoed, because this endpoint is readable by anyone who can reach the service and the commonest cause of an unrecognized value is a credential pasted into the wrong variable. The value is never inferred either — a probe reporting a provider you never chose would hide the misconfiguration it exists to catch.
Source: `server.js` `handleGetReady`

An unset variable fails the probe rather than defaulting:

```json
{"status":"not_ready","provider":null,"dataset_records":0,"message":"GEOCODING_PROVIDER is not set. Set it to one of census, nominatim, google, smartystreets, fallback."}
```

---

<a id="quick-start"></a>

## Quick Start

One request, start to finish, against the first record of the bundled dataset:

```bash
curl -s -X POST http://localhost:8000/api/address \
  -H 'Content-Type: application/json' \
  -d '{"address":"2763 Bell Rd ,Mansfield,OH, 44904-9759"}'
```

Real response, reformatted for reading (the wire format is compact JSON):

```json
{
  "row_index": 0,
  "raw_value": "2763 Bell Rd ,Mansfield,OH, 44904-9759",
  "parsed": {
    "street": "2763 Bell Rd",
    "city": "Mansfield",
    "state": "OH",
    "zip": "44904-9759"
  },
  "normalized": {
    "street_norm": "2763 BELL RD",
    "city_norm": "MANSFIELD",
    "state_norm": "OH",
    "zip5": "44904",
    "zip4": "9759"
  },
  "geocode": {
    "latitude": 40.712957218126,
    "longitude": -82.613242271636,
    "provider": "census",
    "confidence": 1,
    "match_type": "exact"
  },
  "errors": []
}
```

Read it right to left through the pipeline: `raw_value` is what you sent, `parsed` is the four components recovered from it, `normalized` is the comparable form, `geocode` is the coordinate the provider returned, and `errors` is empty because all four stages completed.

*Source: `geoaddress-50-csv.csv`:L2 supplied the address; the response was captured from a running service.*

---

<a id="api-documentation"></a>

## API Documentation

Five endpoints, no more. Every response body is JSON, and every response carries `Content-Type: application/json`.

| Endpoint | Method | Request `Content-Type` | Purpose |
|----------|--------|------------------------|---------|
| `/api/address` | POST | `application/json` | Single address processing |
| `/api/addresses` | POST | `application/json` | Batch processing, 1000 addresses maximum |
| `/api/upload` | POST | `multipart/form-data` | CSV file upload processing |
| `/health` | GET | not applicable | Liveness probe |
| `/ready` | GET | not applicable | Readiness probe |

*Source: Technical Specification §7.2.2, stated identically at §6.3.2.2.*

### Request lifecycle

```mermaid
sequenceDiagram
    participant Client
    participant routeRequest
    participant processAddress
    participant Provider as Geocoding provider
    participant sendJson

    Client->>routeRequest: POST /api/address {"address": "..."}
    routeRequest->>routeRequest: match method and pathname
    routeRequest->>processAddress: raw_value, row_index 0
    processAddress->>processAddress: parseAddress (F-004)
    processAddress->>processAddress: validateAddress (F-005)
    processAddress->>processAddress: normalizeAddress (F-006)
    processAddress->>Provider: geocodeAddress (F-007) with timeout and retries
    Provider-->>processAddress: latitude, longitude, confidence, match_type
    processAddress-->>routeRequest: AddressResult
    routeRequest->>sendJson: 200, AddressResult
    sendJson-->>Client: HTTP/1.1 200 OK, application/json
```

*Source: Technical Specification §7.2.3.*

### `POST /api/address`

Processes one address.

- **Method and path**: `POST /api/address`
- **Request `Content-Type`**: `application/json`
- **Request schema**: `{"address": string}` — the raw address value, four comma-separated components
- **Success response**: `200` with one `AddressResult` at `row_index` 0
- **Error responses**: `400` when the body is empty, is not valid JSON, or has no string `address` property; `413` when the body exceeds 1048576 bytes; `415` when the `Content-Type` is not `application/json`; `500` on an unexpected internal failure

Executed request:

```bash
curl -s -X POST http://localhost:8000/api/address \
  -H 'Content-Type: application/json' \
  -d '{"address":"2763 Bell Rd ,Mansfield,OH, 44904-9759"}'
```

Real response body:

```json
{"row_index":0,"raw_value":"2763 Bell Rd ,Mansfield,OH, 44904-9759","parsed":{"street":"2763 Bell Rd","city":"Mansfield","state":"OH","zip":"44904-9759"},"normalized":{"street_norm":"2763 BELL RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"9759"},"geocode":{"latitude":40.712957218126,"longitude":-82.613242271636,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]}
```

### `POST /api/addresses`

Processes a batch and returns per-item results plus an aggregate count.

- **Method and path**: `POST /api/addresses`
- **Request `Content-Type`**: `application/json`
- **Request schema**: `{"addresses": string[]}` — at most 1000 entries
- **Success response**: `200` with `{total, succeeded, failed, results, errors}`, where `results` holds one `AddressResult` per input in request order and `errors` is every structured error across the batch, flattened
- **Error responses**: `400` when `addresses` is missing or is not an array of strings; `413` when the batch holds more than 1000 addresses or the body exceeds 1048576 bytes; `415` on a wrong `Content-Type`; `500` on an unexpected internal failure

Executed request:

```bash
curl -s -X POST http://localhost:8000/api/addresses \
  -H 'Content-Type: application/json' \
  -d '{"addresses":["2763 Bell Rd ,Mansfield,OH, 44904-9759","97 STATE ST ,MANSFIELD,OH, 44907"]}'
```

Real response body:

```json
{"total":2,"succeeded":2,"failed":0,"results":[{"row_index":0,"raw_value":"2763 Bell Rd ,Mansfield,OH, 44904-9759","parsed":{"street":"2763 Bell Rd","city":"Mansfield","state":"OH","zip":"44904-9759"},"normalized":{"street_norm":"2763 BELL RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"9759"},"geocode":{"latitude":40.712957218126,"longitude":-82.613242271636,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":1,"raw_value":"97 STATE ST ,MANSFIELD,OH, 44907","parsed":{"street":"97 STATE ST","city":"MANSFIELD","state":"OH","zip":"44907"},"normalized":{"street_norm":"97 STATE ST","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44907","zip4":null},"geocode":{"latitude":40.744012382624,"longitude":-82.513814989927,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]}],"errors":[]}
```

Note the second record: its source value carries a five-digit ZIP, so `zip4` is `null` rather than an empty string.

A batch above the limit is rejected whole:

```bash
node -e 'process.stdout.write(JSON.stringify({addresses:Array(1001).fill("2763 Bell Rd ,Mansfield,OH, 44904-9759")}))' > /tmp/too-many.json
curl -s -i -X POST http://localhost:8000/api/addresses \
  -H 'Content-Type: application/json' \
  -d @/tmp/too-many.json
```

```http
HTTP/1.1 413 Payload Too Large

{"message":"Batch contains 1001 addresses, which exceeds the limit of 1000."}
```

Nothing is processed and nothing is truncated. A silently shortened batch would be indistinguishable from a complete one, so the request fails instead.

### Batch lifecycle

```mermaid
stateDiagram-v2
    [*] --> Received: POST /api/addresses or /api/upload
    Received --> SizeValidated: body under 1048576 bytes
    Received --> Rejected413: body over 1048576 bytes
    SizeValidated --> Accepted: 1000 or fewer items
    SizeValidated --> Rejected413: more than 1000 items or rows
    Accepted --> PerItem: iterate in request order
    PerItem --> ItemSucceeded: four stages completed
    PerItem --> ItemFailed: structured error recorded
    ItemSucceeded --> PerItem: next item
    ItemFailed --> PerItem: next item
    PerItem --> Aggregated: all items dispositioned
    Aggregated --> Completed: 200 with total, succeeded, failed, results, errors
    Rejected413 --> [*]: 413 with message
    Completed --> [*]
```

*Source: Technical Specification §6.3.3.3.*

### `POST /api/upload`

Processes a CSV file.

- **Method and path**: `POST /api/upload`
- **Request `Content-Type`**: `multipart/form-data` with a boundary parameter
- **Request schema**: one file part whose filename ends in `.csv` (or whose part `Content-Type` is `text/csv`), containing a header row with an `address` column. At most 1000 data rows.
- **Success response**: `200` with the same aggregate shape as the batch endpoint; `row_index` counts data rows from zero, excluding the header
- **Error responses**: `400` when the CSV is empty or has no `address` column; `413` when the file holds more than 1000 data rows or the body exceeds 1048576 bytes; `415` when the request is not `multipart/form-data`, the boundary is missing, there is no file part, or the file part is not a CSV; `500` on an unexpected internal failure

Executed request, against the dataset in this repository:

```bash
curl -s -X POST http://localhost:8000/api/upload \
  -F 'file=@geoaddress-50-csv.csv'
```

Real response, captured in full. Fifty sequential Census round trips took 7.4 seconds, and the body below is the complete 21362 bytes the `Content-Length` announces — nothing is elided, so the aggregate can be checked against the fifty results that produce it:

```http
HTTP/1.1 200 OK
Content-Type: application/json
Content-Length: 21362
Date: Thu, 06 Aug 2026 16:52:08 GMT
Connection: keep-alive
Keep-Alive: timeout=5
```

```json
{"total":50,"succeeded":49,"failed":1,"results":[{"row_index":0,"raw_value":"2763 Bell Rd ,Mansfield,OH, 44904-9759","parsed":{"street":"2763 Bell Rd","city":"Mansfield","state":"OH","zip":"44904-9759"},"normalized":{"street_norm":"2763 BELL RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"9759"},"geocode":{"latitude":40.712957218126,"longitude":-82.613242271636,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":1,"raw_value":"1415 S Lexington Springmill Rd ,Mansfield,OH, 44903-9422","parsed":{"street":"1415 S Lexington Springmill Rd","city":"Mansfield","state":"OH","zip":"44903-9422"},"normalized":{"street_norm":"1415 S LEXINGTON SPRINGMILL RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44903","zip4":"9422"},"geocode":{"latitude":40.718352265865,"longitude":-82.582982614089,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":2,"raw_value":"2713 Lexington Steam Corners Rd ,Mansfield,OH, 44904-9621","parsed":{"street":"2713 Lexington Steam Corners Rd","city":"Mansfield","state":"OH","zip":"44904-9621"},"normalized":{"street_norm":"2713 LEXINGTON STEAM CORNERS RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"9621"},"geocode":{"latitude":40.680398768592,"longitude":-82.610368636167,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":3,"raw_value":"1550 Graham Rd ,Mansfield,OH, 44903-7764","parsed":{"street":"1550 Graham Rd","city":"Mansfield","state":"OH","zip":"44903-7764"},"normalized":{"street_norm":"1550 GRAHAM RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44903","zip4":"7764"},"geocode":{"latitude":40.715947298412,"longitude":-82.59910243121,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":4,"raw_value":"1580 Graham Rd ,Mansfield,OH, 44903-7764","parsed":{"street":"1580 Graham Rd","city":"Mansfield","state":"OH","zip":"44903-7764"},"normalized":{"street_norm":"1580 GRAHAM RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44903","zip4":"7764"},"geocode":{"latitude":40.714949122935,"longitude":-82.599087922928,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":5,"raw_value":"3550 Lindsey Rd ,Mansfield,OH, 44904-9717","parsed":{"street":"3550 Lindsey Rd","city":"Mansfield","state":"OH","zip":"44904-9717"},"normalized":{"street_norm":"3550 LINDSEY RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"9717"},"geocode":{"latitude":40.660204984968,"longitude":-82.602206395763,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":6,"raw_value":"1395 Charolais Dr ,Mansfield,OH, 44903-6931","parsed":{"street":"1395 Charolais Dr","city":"Mansfield","state":"OH","zip":"44903-6931"},"normalized":{"street_norm":"1395 CHAROLAIS DR","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44903","zip4":"6931"},"geocode":{"latitude":40.719927317977,"longitude":-82.629709831709,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":7,"raw_value":"2960 LEXINGTON STEAM CORNERS RD ,LEXINGTON,OH, 44904","parsed":{"street":"2960 LEXINGTON STEAM CORNERS RD","city":"LEXINGTON","state":"OH","zip":"44904"},"normalized":{"street_norm":"2960 LEXINGTON STEAM CORNERS RD","city_norm":"LEXINGTON","state_norm":"OH","zip5":"44904","zip4":null},"geocode":{"latitude":40.680562399266,"longitude":-82.617624780582,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":8,"raw_value":"1524 Wittmer Rd ,Mansfield,OH, 44903-9431","parsed":{"street":"1524 Wittmer Rd","city":"Mansfield","state":"OH","zip":"44903-9431"},"normalized":{"street_norm":"1524 WITTMER RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44903","zip4":"9431"},"geocode":{"latitude":40.717727955536,"longitude":-82.625076489989,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":9,"raw_value":"1492 Wittmer Rd ,Mansfield,OH, 44903-9431","parsed":{"street":"1492 Wittmer Rd","city":"Mansfield","state":"OH","zip":"44903-9431"},"normalized":{"street_norm":"1492 WITTMER RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44903","zip4":"9431"},"geocode":{"latitude":40.718429039181,"longitude":-82.625282514381,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":10,"raw_value":"2550 Ellen Ave ,Mansfield,OH, 44904-1413","parsed":{"street":"2550 Ellen Ave","city":"Mansfield","state":"OH","zip":"44904-1413"},"normalized":{"street_norm":"2550 ELLEN AVE","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"1413"},"geocode":{"latitude":40.693883701719,"longitude":-82.575293254752,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":11,"raw_value":"179 Delaware Ave ,Mansfield,OH, 44904-1212","parsed":{"street":"179 Delaware Ave","city":"Mansfield","state":"OH","zip":"44904-1212"},"normalized":{"street_norm":"179 DELAWARE AVE","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"1212"},"geocode":{"latitude":40.67509110495,"longitude":-82.58898073473,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":12,"raw_value":"189 Frederick St ,Lexington,OH, 44904-9800","parsed":{"street":"189 Frederick St","city":"Lexington","state":"OH","zip":"44904-9800"},"normalized":{"street_norm":"189 FREDERICK ST","city_norm":"LEXINGTON","state_norm":"OH","zip5":"44904","zip4":"9800"},"geocode":{"latitude":40.674084358525,"longitude":-82.583078650857,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":13,"raw_value":"196 Mohican Trl ,Mansfield,OH, 44904-1029","parsed":{"street":"196 Mohican Trl","city":"Mansfield","state":"OH","zip":"44904-1029"},"normalized":{"street_norm":"196 MOHICAN TRL","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"1029"},"geocode":{"latitude":40.690010075764,"longitude":-82.591258161349,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":14,"raw_value":"290 Oxford Rd ,Mansfield,OH, 44904-1039","parsed":{"street":"290 Oxford Rd","city":"Mansfield","state":"OH","zip":"44904-1039"},"normalized":{"street_norm":"290 OXFORD RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"1039"},"geocode":{"latitude":40.68795726144,"longitude":-82.595950331998,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":15,"raw_value":"26 Church St E ,Mansfield,OH, 44904-1206","parsed":{"street":"26 Church St E","city":"Mansfield","state":"OH","zip":"44904-1206"},"normalized":{"street_norm":"26 CHURCH ST E","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"1206"},"geocode":{"latitude":40.67774415897,"longitude":-82.581964032482,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":16,"raw_value":"180 Hanover Rd ,Mansfield,OH, 44904-1023","parsed":{"street":"180 Hanover Rd","city":"Mansfield","state":"OH","zip":"44904-1023"},"normalized":{"street_norm":"180 HANOVER RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"1023"},"geocode":{"latitude":40.68462115642,"longitude":-82.590728971484,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":17,"raw_value":"100 Lakewood Dr ,Mansfield,OH, 44904-1348","parsed":{"street":"100 Lakewood Dr","city":"Mansfield","state":"OH","zip":"44904-1348"},"normalized":{"street_norm":"100 LAKEWOOD DR","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"1348"},"geocode":{"latitude":40.676850308734,"longitude":-82.57318592211,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":18,"raw_value":"64 E Main St ,Lexington,OH, 44904-1264","parsed":{"street":"64 E Main St","city":"Lexington","state":"OH","zip":"44904-1264"},"normalized":{"street_norm":"64 E MAIN ST","city_norm":"LEXINGTON","state_norm":"OH","zip5":"44904","zip4":"1264"},"geocode":{"latitude":40.678566806509,"longitude":-82.580723683413,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":19,"raw_value":"176 Darby Dr ,Mansfield,OH, 44904-1061","parsed":{"street":"176 Darby Dr","city":"Mansfield","state":"OH","zip":"44904-1061"},"normalized":{"street_norm":"176 DARBY DR","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"1061"},"geocode":{"latitude":40.687605229141,"longitude":-82.596879804907,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":20,"raw_value":"97 STATE ST ,MANSFIELD,OH, 44907","parsed":{"street":"97 STATE ST","city":"MANSFIELD","state":"OH","zip":"44907"},"normalized":{"street_norm":"97 STATE ST","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44907","zip4":null},"geocode":{"latitude":40.744012382624,"longitude":-82.513814989927,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":21,"raw_value":"171 Hanover Rd ,Mansfield,OH, 44904-1022","parsed":{"street":"171 Hanover Rd","city":"Mansfield","state":"OH","zip":"44904-1022"},"normalized":{"street_norm":"171 HANOVER RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"1022"},"geocode":{"latitude":40.6845193405,"longitude":-82.590525994065,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":22,"raw_value":"91 Frederick St ,Mansfield,OH, 44904-1218","parsed":{"street":"91 Frederick St","city":"Mansfield","state":"OH","zip":"44904-1218"},"normalized":{"street_norm":"91 FREDERICK ST","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"1218"},"geocode":{"latitude":40.676389216762,"longitude":-82.582936273462,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":23,"raw_value":"42 State St ,Mansfield,OH, 44907-1346","parsed":{"street":"42 State St","city":"Mansfield","state":"OH","zip":"44907-1346"},"normalized":{"street_norm":"42 STATE ST","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44907","zip4":"1346"},"geocode":{"latitude":40.743894061219,"longitude":-82.514955996933,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":24,"raw_value":"6362 Bunkerhill South Rd ,Butler,OH, 44822-9654","parsed":{"street":"6362 Bunkerhill South Rd","city":"Butler","state":"OH","zip":"44822-9654"},"normalized":{"street_norm":"6362 BUNKERHILL SOUTH RD","city_norm":"BUTLER","state_norm":"OH","zip5":"44822","zip4":"9654"},"geocode":{"latitude":40.585635579965,"longitude":-82.367544643212,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":25,"raw_value":"6639 Hay Rd ,Butler,OH, 44822-9729","parsed":{"street":"6639 Hay Rd","city":"Butler","state":"OH","zip":"44822-9729"},"normalized":{"street_norm":"6639 HAY RD","city_norm":"BUTLER","state_norm":"OH","zip5":"44822","zip4":"9729"},"geocode":{"latitude":40.577328358069,"longitude":-82.342073642544,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":26,"raw_value":"5375 Teeter Rd ,Butler,OH, 44822-9623","parsed":{"street":"5375 Teeter Rd","city":"Butler","state":"OH","zip":"44822-9623"},"normalized":{"street_norm":"5375 TEETER RD","city_norm":"BUTLER","state_norm":"OH","zip5":"44822","zip4":"9623"},"geocode":{"latitude":40.613021928218,"longitude":-82.446560272431,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":27,"raw_value":"4257 Harris Rd ,Butler,OH, 44822-9725","parsed":{"street":"4257 Harris Rd","city":"Butler","state":"OH","zip":"44822-9725"},"normalized":{"street_norm":"4257 HARRIS RD","city_norm":"BUTLER","state_norm":"OH","zip5":"44822","zip4":"9725"},"geocode":{"latitude":40.565280515051,"longitude":-82.369589025744,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":28,"raw_value":"6072 Possum Run Rd ,Bellville,OH, 44813-9196","parsed":{"street":"6072 Possum Run Rd","city":"Bellville","state":"OH","zip":"44813-9196"},"normalized":{"street_norm":"6072 POSSUM RUN RD","city_norm":"BELLVILLE","state_norm":"OH","zip5":"44813","zip4":"9196"},"geocode":null,"errors":[{"row_index":28,"raw_value":"6072 Possum Run Rd ,Bellville,OH, 44813-9196","error_type":"geocoding_no_match","message":"No provider matched the address. Providers attempted: census.","stage":"geocoding"}]},{"row_index":29,"raw_value":"4924 State Route 95 ,Bellville,OH, 44813-9151","parsed":{"street":"4924 State Route 95","city":"Bellville","state":"OH","zip":"44813-9151"},"normalized":{"street_norm":"4924 STATE ROUTE 95","city_norm":"BELLVILLE","state_norm":"OH","zip5":"44813","zip4":"9151"},"geocode":{"latitude":40.625725068784,"longitude":-82.393252447588,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":30,"raw_value":"7719 Hill Rd ,Butler,OH, 44822-8808","parsed":{"street":"7719 Hill Rd","city":"Butler","state":"OH","zip":"44822-8808"},"normalized":{"street_norm":"7719 HILL RD","city_norm":"BUTLER","state_norm":"OH","zip5":"44822","zip4":"8808"},"geocode":{"latitude":40.552749842081,"longitude":-82.405077241822,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":31,"raw_value":"7402 Butler North Liberty Rd ,Butler,OH, 44822-8920","parsed":{"street":"7402 Butler North Liberty Rd","city":"Butler","state":"OH","zip":"44822-8920"},"normalized":{"street_norm":"7402 BUTLER NORTH LIBERTY RD","city_norm":"BUTLER","state_norm":"OH","zip5":"44822","zip4":"8920"},"geocode":{"latitude":40.556437732303,"longitude":-82.418562257445,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":32,"raw_value":"3711 Cole Rd ,Perrysville,OH, 44864-9659","parsed":{"street":"3711 Cole Rd","city":"Perrysville","state":"OH","zip":"44864-9659"},"normalized":{"street_norm":"3711 COLE RD","city_norm":"PERRYSVILLE","state_norm":"OH","zip5":"44864","zip4":"9659"},"geocode":{"latitude":40.624238984337,"longitude":-82.375498464701,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":33,"raw_value":"7429 Divelbiss Rd ,Butler,OH, 44822-9715","parsed":{"street":"7429 Divelbiss Rd","city":"Butler","state":"OH","zip":"44822-9715"},"normalized":{"street_norm":"7429 DIVELBISS RD","city_norm":"BUTLER","state_norm":"OH","zip5":"44822","zip4":"9715"},"geocode":{"latitude":40.557919445779,"longitude":-82.449890659824,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":34,"raw_value":"3695 Statler Rd ,Butler,OH, 44822-9611","parsed":{"street":"3695 Statler Rd","city":"Butler","state":"OH","zip":"44822-9611"},"normalized":{"street_norm":"3695 STATLER RD","city_norm":"BUTLER","state_norm":"OH","zip5":"44822","zip4":"9611"},"geocode":{"latitude":40.555222860217,"longitude":-82.381846732876,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":35,"raw_value":"4892 Teeter Rd ,Bellville,OH, 44813-9165","parsed":{"street":"4892 Teeter Rd","city":"Bellville","state":"OH","zip":"44813-9165"},"normalized":{"street_norm":"4892 TEETER RD","city_norm":"BELLVILLE","state_norm":"OH","zip5":"44813","zip4":"9165"},"geocode":{"latitude":40.625005340157,"longitude":-82.444645850745,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":36,"raw_value":"54 Cleveland St ,Butler,OH, 44822-9305","parsed":{"street":"54 Cleveland St","city":"Butler","state":"OH","zip":"44822-9305"},"normalized":{"street_norm":"54 CLEVELAND ST","city_norm":"BUTLER","state_norm":"OH","zip5":"44822","zip4":"9305"},"geocode":{"latitude":40.587063158218,"longitude":-82.423100356195,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":37,"raw_value":"175 College St ,Butler,OH, 44822-9330","parsed":{"street":"175 College St","city":"Butler","state":"OH","zip":"44822-9330"},"normalized":{"street_norm":"175 COLLEGE ST","city_norm":"BUTLER","state_norm":"OH","zip5":"44822","zip4":"9330"},"geocode":{"latitude":40.592277961364,"longitude":-82.429089211531,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":38,"raw_value":"25 4th Ave ,Butler,OH, 44822-9759","parsed":{"street":"25 4th Ave","city":"Butler","state":"OH","zip":"44822-9759"},"normalized":{"street_norm":"25 4TH AVE","city_norm":"BUTLER","state_norm":"OH","zip5":"44822","zip4":"9759"},"geocode":{"latitude":40.587316263865,"longitude":-82.431691739446,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":39,"raw_value":"31 5th Ave ,Butler,OH, 44822-8923","parsed":{"street":"31 5th Ave","city":"Butler","state":"OH","zip":"44822-8923"},"normalized":{"street_norm":"31 5TH AVE","city_norm":"BUTLER","state_norm":"OH","zip5":"44822","zip4":"8923"},"geocode":{"latitude":40.587288261692,"longitude":-82.432919118897,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":40,"raw_value":"190 Highland Dr ,Butler,OH, 44822-9668","parsed":{"street":"190 Highland Dr","city":"Butler","state":"OH","zip":"44822-9668"},"normalized":{"street_norm":"190 HIGHLAND DR","city_norm":"BUTLER","state_norm":"OH","zip5":"44822","zip4":"9668"},"geocode":{"latitude":40.592845172002,"longitude":-82.431592786434,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":41,"raw_value":"23 Drummond St ,Butler,OH, 44822-9765","parsed":{"street":"23 Drummond St","city":"Butler","state":"OH","zip":"44822-9765"},"normalized":{"street_norm":"23 DRUMMOND ST","city_norm":"BUTLER","state_norm":"OH","zip5":"44822","zip4":"9765"},"geocode":{"latitude":40.586306222151,"longitude":-82.422043763751,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":42,"raw_value":"3470 Robinson Rd ,Mansfield,OH, 44903-9181","parsed":{"street":"3470 Robinson Rd","city":"Mansfield","state":"OH","zip":"44903-9181"},"normalized":{"street_norm":"3470 ROBINSON RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44903","zip4":"9181"},"geocode":{"latitude":40.849724327971,"longitude":-82.466155232053,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":43,"raw_value":"615 Eby Rd ,Shiloh,OH, 44878-8870","parsed":{"street":"615 Eby Rd","city":"Shiloh","state":"OH","zip":"44878-8870"},"normalized":{"street_norm":"615 EBY RD","city_norm":"SHILOH","state_norm":"OH","zip5":"44878","zip4":"8870"},"geocode":{"latitude":40.87318035767,"longitude":-82.491783462698,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":44,"raw_value":"2607 State Route 603 ,Ashland,OH, 44805-9632","parsed":{"street":"2607 State Route 603","city":"Ashland","state":"OH","zip":"44805-9632"},"normalized":{"street_norm":"2607 STATE ROUTE 603","city_norm":"ASHLAND","state_norm":"OH","zip5":"44805","zip4":"9632"},"geocode":{"latitude":40.885071015179,"longitude":-82.425010972336,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":45,"raw_value":"215 Forest Ave ,Butler,OH, 44822-8824","parsed":{"street":"215 Forest Ave","city":"Butler","state":"OH","zip":"44822-8824"},"normalized":{"street_norm":"215 FOREST AVE","city_norm":"BUTLER","state_norm":"OH","zip5":"44822","zip4":"8824"},"geocode":{"latitude":40.592850815556,"longitude":-82.433080469707,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":46,"raw_value":"2958 Pavonia North Rd ,Mansfield,OH, 44903-7202","parsed":{"street":"2958 Pavonia North Rd","city":"Mansfield","state":"OH","zip":"44903-7202"},"normalized":{"street_norm":"2958 PAVONIA NORTH RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44903","zip4":"7202"},"geocode":{"latitude":40.835641036342,"longitude":-82.439368838875,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":47,"raw_value":"2025 Pavonia West Rd ,Mansfield,OH, 44903-9481","parsed":{"street":"2025 Pavonia West Rd","city":"Mansfield","state":"OH","zip":"44903-9481"},"normalized":{"street_norm":"2025 PAVONIA WEST RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44903","zip4":"9481"},"geocode":{"latitude":40.82453196739,"longitude":-82.439530730392,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":48,"raw_value":"2333 Olivesburg Rd ,Mansfield,OH, 44903-9009","parsed":{"street":"2333 Olivesburg Rd","city":"Mansfield","state":"OH","zip":"44903-9009"},"normalized":{"street_norm":"2333 OLIVESBURG RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44903","zip4":"9009"},"geocode":{"latitude":40.818150164022,"longitude":-82.487596892295,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":49,"raw_value":"4557 State Route 545 ,Ashland,OH, 44805-9644","parsed":{"street":"4557 State Route 545","city":"Ashland","state":"OH","zip":"44805-9644"},"normalized":{"street_norm":"4557 STATE ROUTE 545","city_norm":"ASHLAND","state_norm":"OH","zip5":"44805","zip4":"9644"},"geocode":{"latitude":40.883227327515,"longitude":-82.429412625095,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]}],"errors":[{"row_index":28,"raw_value":"6072 Possum Run Rd ,Bellville,OH, 44813-9196","error_type":"geocoding_no_match","message":"No provider matched the address. Providers attempted: census.","stage":"geocoding"}]}
```

Forty-nine of the fifty records geocoded. Row 28 — `6072 Possum Run Rd ,Bellville,OH, 44813-9196` — parsed, validated, and normalized cleanly but no provider could place it, so it appears in `errors` with `geocoding_no_match` while the request still returns `200`.

### `GET /health`

- **Method and path**: `GET /health`
- **Request `Content-Type`**: not applicable
- **Request schema**: none
- **Success response**: `200` with `{"status":"ok"}` whenever the process can serve a request
- **Error responses**: none by design. It touches neither the dataset nor any provider, so it does not fail for an upstream reason. A `404` means the path or method was wrong.

```bash
curl -s -i http://localhost:8000/health
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
Content-Length: 15

{"status":"ok"}
```

### `GET /ready`

- **Method and path**: `GET /ready`
- **Request `Content-Type`**: not applicable
- **Request schema**: none
- **Success response**: `200` with `{"status":"ready","provider":"<one of the five accepted values>","dataset_records":<count>}`
- **Error responses**: `500` with `{"status":"not_ready", ...}` when `GEOCODING_PROVIDER` is unset, blank, or unrecognized; when the dataset cannot be read; or when no provider in the resolved chain is usable — meaning it lacks the credentials it needs **or** its endpoint host cannot be resolved

Captured with `GEOCODING_PROVIDER=census`:

```bash
curl -s http://localhost:8000/ready
```

```json
{"status":"ready","provider":"census","dataset_records":50}
```

Not ready, captured with `GEOCODING_PROVIDER=google` and no key set. The `message` is assembled from the provider name and a fixed reason code, so it identifies the problem without repeating any configuration text:

```json
{"status":"not_ready","provider":"google","dataset_records":50,"message":"No provider in the resolved chain is usable. google: missing_credential."}
```

Not ready, captured with `GEOCODING_PROVIDER` unset. `"provider":null` distinguishes unset from misconfigured:

```json
{"status":"not_ready","provider":null,"dataset_records":0,"message":"GEOCODING_PROVIDER is not set. Set it to one of census, nominatim, google, smartystreets, fallback."}
```

Not ready, captured with `GEOCODING_PROVIDER=Census` — right word, wrong case. The reported `provider` is the fixed marker `"invalid"` and neither the response nor the message repeats what was configured:

```json
{"status":"not_ready","provider":"invalid","dataset_records":0,"message":"GEOCODING_PROVIDER is not one of census, nominatim, google, smartystreets, fallback. Set it to one of those values."}
```

`GEOCODING_PROVIDER=fallback` is ready with nothing else set, because the first two links of the chain need no credential:

```json
{"status":"ready","provider":"fallback","dataset_records":50}
```

Not ready with valid configuration but no route to any provider — the case a configuration check cannot catch. Each link is reported with its own reason:

```json
{"status":"not_ready","provider":"fallback","dataset_records":50,"message":"No provider in the resolved chain is usable. census: endpoint_unreachable; nominatim: endpoint_unreachable; google: missing_credential."}
```

**This probe does real I/O, so it can be cancelled.** A client that gives up mid-check gets nothing written to it — there is no socket left to write to. An expired deadline reports the same domain outcome the processing endpoints report: `500` with `{"status":"not_ready", ... ,"message":"Processing exceeded the 30000 ms request deadline."}`.

**What `/ready` does not tell you.** It is worth being precise about the limits of a `"status":"ready"`, because the checks are deliberately shallow and a green readiness probe is not a promise that geocoding works:

| Not checked | Consequence |
|-------------|-------------|
| Whether a credential is **valid** | Only presence is tested. A `GOOGLE_MAPS_API_KEY` that is expired, revoked, or simply wrong still reports ready, and the failure surfaces per address as `geocoding_error` on the first real request. Validating it would mean spending a metered call on every probe. |
| Whether a provider returns **results** | Reachability proves a route to the host, not that the upstream will match an address. A provider that is up but answering errors reports ready. |
| Whether the **dataset parses** | Readability and row count are checked; the rows are tokenized, but the addresses in them are not put through the pipeline. |
| Anything about **other instances** | Every answer is about the process that served it. The Nominatim request spacing in particular is per-instance, so a ready instance says nothing about the rate the endpoint sees from the deployment as a whole. |

Readiness is therefore a configuration-and-connectivity gate, which is the right scope for taking an instance out of rotation. It is not a synthetic transaction, and it should not be read as one.

### Wire schemas

Response keys are snake_case. They are the specification's own key names and are reproduced exactly; the JavaScript identifiers inside `server.js` are camelCase, which is a deliberate boundary rather than an inconsistency.

**Normalization — the `normalized` member (F-006)**

| Key | Type | Description |
|-----|------|-------------|
| `street_norm` | string | Street line, whitespace-collapsed and upper-cased |
| `city_norm` | string | City name, whitespace-collapsed and upper-cased |
| `state_norm` | string | Two-letter state code, upper-cased |
| `zip5` | string | Five-digit portion of the ZIP code |
| `zip4` | string or `null` | Four-digit add-on, `null` when the source value had none |

**Geocoding — the `geocode` member (F-007)**

| Key | Type | Description |
|-----|------|-------------|
| `latitude` | number | Decimal degrees north of the equator. Always finite — a provider result with unusable coordinates is rejected rather than passed through |
| `longitude` | number | Decimal degrees east of the prime meridian. Always finite |
| `provider` | string | `census`, `nominatim`, `google`, or `smartystreets` — whichever produced the match. Required context for reading the two keys below |
| `confidence` | number or null | Match quality from 0 through 1, or `null` when the provider publishes no signal to derive it from. **Provider-specific — not comparable across providers** |
| `match_type` | string | `exact`, `approximate`, or `unknown`. `unknown` means the provider gave no basis for the judgement, not that the match is poor |

`confidence` is `null` and `match_type` is `unknown` for every `census` and `nominatim` result, because neither service publishes a usable match-quality signal. [How `confidence` and `match_type` are derived](#how-confidence-and-match_type-are-derived) explains each mapping and what it rests on. A client should treat `confidence` as nullable and `match_type` as a three-value enumeration.

**Errors — every entry of an `errors` array (F-008)**

| Key | Type | Description |
|-----|------|-------------|
| `row_index` | number | Zero-based position of the address within the request payload |
| `raw_value` | string | The address value exactly as it was received |
| `error_type` | string | One of the seven tokens in the catalogue below |
| `message` | string | Human-readable explanation |
| `stage` | string | `parsing`, `validation`, `normalization`, or `geocoding` |

*Source: Technical Specification §2.1 F-006, F-007, and F-008 output schemas; F-007 restated as the common provider contract at §6.3.4.5.*

**The composed single-address result**

The specification names this result at §6.3.3.2 without enumerating its members, so its composition is an inference and is stated plainly here: the two F-008 identity keys are lifted to the top level, and each stage's output is nested under its own member so that every nested object matches its pinned schema exactly.

| Key | Type | Description |
|-----|------|-------------|
| `row_index` | number | Zero-based position within the payload — the array index for a batch, the data-row ordinal for an upload, `0` for a single address |
| `raw_value` | string | The address value exactly as it was received |
| `parsed` | object or `null` | `street`, `city`, `state`, `zip` — `null` when parsing failed |
| `normalized` | object or `null` | The F-006 schema — `null` when the pipeline stopped earlier |
| `geocode` | object or `null` | The F-007 schema — `null` when geocoding failed or was never reached |
| `errors` | array | Structured errors, empty when all four stages completed |

**The batch and upload aggregate**

Also an inference from §6.3.3.3, stated for the same reason.

| Key | Type | Description |
|-----|------|-------------|
| `total` | number | Number of addresses received |
| `succeeded` | number | Results whose `errors` array is empty |
| `failed` | number | Results carrying at least one error |
| `results` | array | One composed result per input, in request order |
| `errors` | array | Every structured error across the batch, flattened |

### Error catalogue

Seven `error_type` tokens, and only these seven. They classify what a *stage* rejected, which is why each is paired with the stage that produces it.

| `error_type` | `stage` | Meaning |
|--------------|---------|---------|
| `parse_error` | `parsing` | The value was empty or did not split into exactly four comma-separated components |
| `invalid_state` | `validation` | The state component is not a two-letter alphabetic code |
| `invalid_zip` | `validation` | The ZIP does not match `^\d{5}(-\d{4})?$` |
| `missing_component` | `validation` | One of the four components is absent or blank after trimming |
| `normalization_error` | `normalization` | Normalization could not run on the parsed components |
| `geocoding_error` | `geocoding` | No provider answered successfully — a network failure, an upstream error status, or a missing credential |
| `geocoding_no_match` | `geocoding` | At least one provider answered, and none matched the address |

*Source: Technical Specification §2.1 F-008 Error Types.*

### HTTP status codes

| Status | When |
|--------|------|
| `200` | The request was processed. Applies even when individual addresses failed — see below. |
| `400` | The request was malformed: unparseable JSON, an empty body, a payload of the wrong shape, or a CSV without an `address` column. |
| `413` | The request was too large: more than 1000 addresses, more than 1000 CSV data rows, or a body over 1048576 bytes. |
| `415` | The media type was wrong: a non-JSON `Content-Type` on a JSON endpoint, a non-multipart body on `/api/upload`, a missing boundary, no file part, or a file part that is not a CSV. |
| `500` | An unexpected internal failure, or a readiness probe reporting `not_ready`. The body is a generic message; internal detail is never returned to the client. |

*Source: Technical Specification §6.3.3.4.*

**`404` is separate, and it belongs to routing.** The five codes above describe outcomes of an endpoint that *matched*. A request that matches no method-and-path pair never reaches an endpoint, and is answered at the router boundary with `404`:

```bash
curl -s -i http://localhost:8000/nope | head -n 1
curl -s http://localhost:8000/nope
```

```http
HTTP/1.1 404 Not Found
{"message":"No route matches GET /nope."}
```

The right method on the wrong path and the wrong method on a right path are both unmatched:

```bash
curl -s http://localhost:8000/api/address
```

```json
{"message":"No route matches GET /api/address."}
```

### Why a rejected address still returns `200`

A domain error means the service did its job and the *data* was the problem. The request was received, parsed, dispatched, and answered successfully, so the transport status says `200` and the body says what went wrong:

```bash
curl -s -X POST http://localhost:8000/api/address \
  -H 'Content-Type: application/json' \
  -d '{"address":"123 Main St ,Mansfield,Ohio, 4490"}'
```

```json
{"row_index":0,"raw_value":"123 Main St ,Mansfield,Ohio, 4490","parsed":{"street":"123 Main St","city":"Mansfield","state":"Ohio","zip":"4490"},"normalized":null,"geocode":null,"errors":[{"row_index":0,"raw_value":"123 Main St ,Mansfield,Ohio, 4490","error_type":"invalid_state","message":"State \"Ohio\" must be a two-letter alphabetic code.","stage":"validation"},{"row_index":0,"raw_value":"123 Main St ,Mansfield,Ohio, 4490","error_type":"invalid_zip","message":"ZIP \"4490\" must match ^\\d{5}(-\\d{4})?$.","stage":"validation"}]}
```

Two rules broke and both are reported — validation collects every failure rather than stopping at the first. `normalized` and `geocode` are `null` because the pipeline short-circuits: normalizing an address that failed validation would produce a confidently wrong value. Returning `4xx` here would tell the caller to fix its request when what needs fixing is the data.

*Source: Technical Specification §6.3.3.4.*

### Validation rules

All four are applied by `validateAddress`, and all four must pass.

| Rule | Failure token |
|------|---------------|
| All four components — street, city, state, ZIP — are required | `missing_component` |
| Each component must be non-empty after trimming | `missing_component` |
| The state must be a two-letter alphabetic code | `invalid_state` |
| The ZIP must match `^\d{5}(-\d{4})?$` | `invalid_zip` |

*Source: Technical Specification §2.1 F-005 Validation Rules.*

### Request limits

| Limit | Value | Enforced by |
|-------|-------|-------------|
| Batch size | 1000 addresses | `handlePostAddresses`, rejecting with `413` |
| CSV rows | 1000 data rows | `handlePostUpload`, rejecting with `413` |
| Request timeout | 30 seconds | Two mechanisms, one figure: `requestTimeout` bounds *receiving* the request, and a 30-second operation deadline started by `routeRequest` bounds *answering* it |
| Header receipt | 10 seconds | `headersTimeout`, a third of the request budget, swept every second |
| Concurrent connections | 16 sockets | `maxConnections`; sockets past the cap are closed at the transport layer |
| Request body | 1048576 bytes | `readJsonBody` and `handlePostUpload`, rejecting with `413` while streaming |

The first three are the specification's (§6.3.2.5). The last three are derived, and each derivation is stated where the value is defined in `server.js`: the byte ceiling as the 1000-item limit times a 1 KiB per-address allowance — generous, given that the entire 50-record dataset is 2250 bytes; the header timeout as a third of the request budget; and the connection cap from a measured worst-case request against the documented memory envelope, which [Resource envelope](#resource-envelope) sets out.

**Every limit is enforced before the payload is built, not after.** That distinction is invisible when a request is within the limits and decisive when it is not, because a limit checked after the fact has already paid the cost it exists to prevent. Four places enforce a bound early, and each one changes what an over-limit request costs rather than what it returns:

| Over-limit input | Refused at | Rather than |
|------------------|-----------|-------------|
| A JSON body with more separators than a 1000-address batch can hold | the streaming read, before `JSON.parse` | after parsing every element into an array |
| A batch array over 1000 items | the `length` check, in constant time | after scanning every element to check its type |
| A CSV with more than 1000 data rows | the row that crosses the bound | after tokenizing the whole file |
| An address with more than four comma-separated components | the fourth comma | after splitting on every comma |

Measured, refusing the same hostile payloads against the previous build and this one:

| Payload | Before | After |
|---------|--------|-------|
| CSV upload of ~340000 rows | `413` in 99 ms, 78.1 MiB peak heap | `413` in 6 ms, **1.5 MiB** |
| CSV upload of 400000 blank lines | `200` in 84 ms, 81.2 MiB peak heap | `200` in 18 ms, **1.1 MiB** |
| JSON batch of 69000 distinct addresses (0.92 MiB) | `413` in 22 ms, 5.9 MiB peak heap | `413` in 19 ms, **2.4 MiB** |

The CSV figures are the ones that matter for sizing: 78 MiB for a single 1 MiB upload, multiplied by the connection cap, would have exceeded the whole memory envelope on its own. The new peaks do not scale with the payload's item count at all.

Two consequences of enforcing early that are worth knowing as a client:

- **The separator count is a pre-filter, not the limit.** It refuses a body that could not possibly be a batch within the limit, and its message says so — `Request body exceeds the limit of 1000 addresses.` A payload that is over the limit but small enough to hold reaches the exact check instead and gets the precise count: `Batch contains 1001 addresses, which exceeds the limit of 1000.` Both are `413`.
- **An over-limit body is still read to the end before the refusal is sent.** That is deliberate: answering mid-upload makes the runtime tear the connection down while the client is still writing, and the client then sees a reset instead of the `413` it was sent. Reading to the end costs no memory — the bytes are counted and dropped — and lets the status arrive.

**Why the request timeout takes two mechanisms.** Node's `requestTimeout` bounds only the time allowed to *receive* a complete request from the client; it protects against a slow or stalled uploader. It does not bound how long a handler then runs. On its own it would therefore leave the documented 30-second limit unenforced for the part of a request that actually takes time — a handler walking the provider chain could run far longer while `requestTimeout` sat satisfied, having received the request promptly. So a separate operation deadline, built from the same 30-second figure, is started at dispatch and threaded through every provider call, retry wait, and batch iteration. What a caller experiences is one limit; delivering it needs both halves. See [Performance Characteristics](#performance-characteristics) for what happens when the deadline is reached.

**Why two more settings come with it.** `requestTimeout` alone is not the whole story at the connection level either, and Node's defaults for its two companions are wrong for a 30-second contract:

- **`headersTimeout` defaults to 60000 ms** — twice the documented request timeout. A client that connects and dribbles headers would hold a socket for a minute. It is set to 10000 ms, a third of the budget, which leaves the remaining two thirds for the body and guarantees the header phase alone can never consume the whole limit. Measured: a client sending a partial header block is answered `408 Request Timeout` and closed at 10.0–11.0 s.
- **`connectionsCheckingInterval` defaults to 30000 ms** — and it is the sweep that *enforces* both timeouts, so a 10-second header limit could be applied up to 30 seconds late, making it nominal. It is set to 1000 ms, which bounds the enforcement error to a tenth of the smaller timeout.

All three, plus the connection cap, are passed when the server is constructed rather than assigned afterwards. That is required rather than stylistic: `connectionsCheckingInterval` is read once at construction and assigning it to a live server has no effect.
Source: `server.js` `startServer`

```bash
curl -s -i -X POST http://localhost:8000/api/address -H 'Content-Type: text/plain' -d 'x' | head -n 1
```

```http
HTTP/1.1 415 Unsupported Media Type
{"message":"Content-Type must be application/json."}
```

---

<a id="data-contract"></a>

## Data Contract

The repository ships one data artifact, `geoaddress-50-csv.csv`, and it is the reference for what an address value looks like on the way in.

| Property | Value |
|----------|-------|
| Size | 51 content lines, 2250 bytes |
| Line terminators | CRLF (`\r\n`) throughout |
| Header | the single lowercase token `address` |
| Records | 50, each one double-quoted composite value |
| Value shape | `"<street> ,<city>,<state>, <zip>"` |
| Components per record | exactly 4, in all 50 records |
| State | `OH` in all 50 records |
| Cities | Mansfield 25, Butler 15, Lexington 3, Bellville 3, Ashland 2, Perrysville 1, Shiloh 1 |
| ZIP formats | 48 ZIP+4, 2 five-digit |
| SHA256 | `567f4fcdad09066b8a0ebc43b3082fa938edb1427fe82e8269b5c45574e4f92a` |

The checksum is recorded so that a change to the dataset is detectable rather than silent. Every figure in this section describes *these* bytes; if the file changes, the description above stops being true while still looking plausible.

**This file is read-only.** It is not reformatted, re-cased, line-ending-normalized, renamed, or extended by anything in this project. Fixtures and samples elsewhere may depend on this exact set of 50 records.

*Source: `geoaddress-50-csv.csv`:L1-L51.*

### Four data-quality characteristics

**1. Inconsistent casing.** Most records are mixed case; two are entirely upper case.

```text
L9:  "2960 LEXINGTON STEAM CORNERS RD ,LEXINGTON,OH, 44904"
L22: "97 STATE ST ,MANSFIELD,OH, 44907"
```

Left alone, `MANSFIELD` and `Mansfield` are two different cities to anything that groups, joins, or de-duplicates. `normalizeAddress` folds all three text components to upper case, which is lossless for the two outliers because it is the form they already use.

**2. Whitespace variation around commas.** The spacing is asymmetric: a space *before* the street/city comma, none after it, none before the city/state comma, and a space *after* the state/ZIP comma. `parseAddress` trims every component after splitting, so one rule covers all four positions. Without it the ZIP arrives as `" 44904-9759"` and fails `^\d{5}(-\d{4})?$`.

**3. Mixed ZIP formats.** Forty-eight records carry a ZIP+4 add-on and two do not — and they are the same two rows, L9 and L22, that are also the ALL-CAPS outliers. A single `zip` column cannot be compared or joined reliably across both forms, so `normalizeAddress` splits it: every record gets the same five-digit key in `zip5`, and `zip4` holds the add-on when one exists or `null` when it genuinely does not.

**4. Commas embedded inside quoted values.** This is the one that costs a consumer the most, so it is worked through in full below.

*Source: Technical Specification §1.1.2.*

### Worked example: the correct parse

Line 2 of the dataset is a single CSV field — one column, `address` — that itself contains four comma-separated components:

```text
"2763 Bell Rd ,Mansfield,OH, 44904-9759"
```

The correct order of operations, and which function owns each step:

| Step | Owner | Result |
|------|-------|--------|
| 1. Tokenize the line as RFC 4180, tracking quote state | `parseCsv` | `2763 Bell Rd ,Mansfield,OH, 44904-9759` — enclosing quotes consumed as delimiters |
| 2. Consume the CRLF terminator | `parseCsv` | no stray `\r` on the last field |
| 3. Split the recovered value on commas | `parseAddress` | `['2763 Bell Rd ', 'Mansfield', 'OH', ' 44904-9759']` |
| 4. Trim each component | `parseAddress` | `{ street: '2763 Bell Rd', city: 'Mansfield', state: 'OH', zip: '44904-9759' }` |

### Worked example: the naive-split failure

Splitting the **raw line** on commas returns four fields. They look right and they are all wrong:

```text
[0] = "2763 Bell Rd      <- leading double quote and trailing space retained
[1] = Mansfield
[2] = OH
[3] =  44904-9759"       <- leading space and trailing double quote retained
```

The street now begins with a quote character and the ZIP ends with one, so the ZIP fails `^\d{5}(-\d{4})?$` for **every one of the 50 records** — and nothing in the shape of the output announces the mistake. Tracking quote state instead consumes the quotes as delimiters and recovers the field whole, which leaves the comma split to `parseAddress`, where the commas are data rather than structure.

*Source: `geoaddress-50-csv.csv`:L2; the failure was reproduced byte for byte rather than described from memory.*

---

<a id="code-walkthrough"></a>

## Code Walkthrough

The whole service is [`server.js`](server.js): 24 functions, each carrying a JSDoc block, plus six `@typedef` blocks that state the wire contract once and reference it everywhere. The rendered reference lives at [`docs/api/module-server.html`](docs/api/module-server.html) after `npm run docs`, and the annotated source with its inline comments at [`docs/api/server.js.html`](docs/api/server.js.html).

Inline `//` comments in the file explain **why**, not what. Nine behaviors carry one, chosen because each is a place a reader would otherwise guess wrongly: the RFC 4180 quote handling, the CRLF stripping, the post-split trim, the ZIP+4 split, the case folding, the provider ordering, the retry budget, the batch rejection, and the `200`-with-domain-error convention.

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

*Source: Technical Specification §6.3.3.2.*

### Group 1 — Bootstrap and HTTP plumbing

| Function | What it does |
|----------|--------------|
| `startServer` | Resolves and range-checks the port, creates the `node:http` server with its four connection settings — `requestTimeout` 30000 ms, `headersTimeout` 10000 ms, `connectionsCheckingInterval` 1000 ms, `maxConnections` 16 — and binds. Returns the server so a caller can inspect or close it. A port outside 0–65535 is a synchronous `RangeError`; an unbindable port is the server's `error` event. |
| `routeRequest` | Matches method and pathname against the five endpoints and answers `404` for anything else. Only the pathname selects a handler, so `/health?probe=1` routes normally. |
| `sendJson` | The single writer for every response. Because there is no other, the JSON-only response contract is structural rather than conventional. Serializes once and measures the length with `Buffer.byteLength` rather than allocating a second full-size copy of a large batch response. |
| `readJsonBody` | Checks the media type before buffering a byte, then enforces two limits while streaming — bytes, and the structural-separator count that bounds item cardinality — before parsing. Throws with a `status` property so the handler can map it to `415`, `413`, or `400`. A refused body is drained to its end first, so the `413` is readable rather than lost to a connection reset. |
| `parseMultipartCsv` | Finds the boundary, skips non-file parts, and requires the first file part to be a CSV. Locates the part by scanning the raw buffer with `Buffer.indexOf` rather than decoding and splitting the whole body — the delimiter and part headers are ASCII, so a byte scan cannot cut a multi-byte UTF-8 sequence — then decodes only the located part's bytes as UTF-8. |

Two details worth knowing. `startServer` treats an empty `PORT` as unset, because `.env.example` ships `PORT=` blank and `Number('')` is `0`, which would bind an arbitrary free port. And the rejected-promise handler lives in the `createServer` callback rather than inside the router, so an unexpected throw becomes a generic `500` instead of an unhandled rejection that kills the process.

*Source: [`server.js` L1408-L1853](server.js), Group 1; Technical Specification §6.3.2.2, §6.3.2.5, §8.1.2.3. Rendered reference: [`docs/api/module-server.html#~startServer`](docs/api/module-server.html#~startServer) when reading this file in the repository, or [`module-server.html#~startServer`](module-server.html#~startServer) when reading it as the generated home page.*

### Group 2 — Route handlers

| Function | Endpoint |
|----------|----------|
| `handlePostAddress` | `POST /api/address` |
| `handlePostAddresses` | `POST /api/addresses` |
| `handlePostUpload` | `POST /api/upload` |
| `handleGetHealth` | `GET /health` |
| `handleGetReady` | `GET /ready` |

The three POST handlers share a shape: read the body, reject a malformed or oversize request with the mapped status, run each address through `processAddress`, then answer `200`. Batch and upload iterate **sequentially** rather than with `Promise.all` — the providers are rate limited, and a parallel fan-out over 1000 addresses would be throttled or blocked upstream.

The two probes are deliberately different. `handleGetHealth` touches nothing, because a liveness probe that fails on an upstream outage would have the orchestrator restart a healthy process — which cannot fix the upstream and drops in-flight work. `handleGetReady` checks what the service actually depends on: that `GEOCODING_PROVIDER` names one of the five accepted values, that the dataset is readable, and that at least one provider in the resolved chain both has its credentials and has an endpoint host that resolves inside that provider's own timeout budget. It walks the chain in order and stops at the first usable link, so a healthy deployment pays for one name resolution.

Reachability is tested by resolving the endpoint host, not by issuing a geocoding request. Two of the four providers are metered, so probing with a real request would spend quota on every readiness check — roughly six an hour per instance at the suggested probe period, multiplied by every instance — and it would need an address to send, which means inventing one. Resolution exercises the part of the path that actually breaks in this failure and costs the provider nothing. It is honest about its limits: a resolvable host can still refuse a credential or return errors. Readiness is a routing decision, not a guarantee.

All five handlers now take the same optional cancellation context, `handleGetReady` included. It reads the dataset and resolves a hostname, so there is real work to abandon: a client that disconnects gets nothing written, and an expired deadline gets the same reported outcome as any other endpoint.

*Source: [`server.js` L1861-L2373](server.js), Group 2; Technical Specification §7.2.2, §6.3.5.3. Rendered reference: [`docs/api/module-server.html#~handlePostAddress`](docs/api/module-server.html#~handlePostAddress) when reading this file in the repository, or [`module-server.html#~handlePostAddress`](module-server.html#~handlePostAddress) when reading it as the generated home page.*

### Group 3 — Processing pipeline

| Function | Stage | Emits |
|----------|-------|-------|
| `parseAddress` | `parsing` | `ParsedAddress` |
| `validateAddress` | `validation` | `ValidationResult` |
| `normalizeAddress` | `normalization` | `NormalizedAddress` |
| `geocodeAddress` | `geocoding` | `GeocodeResult` |
| `processAddress` | orchestrator | `AddressResult` |

The division between `parseAddress` and `validateAddress` is worth stating: parsing is **structural** and validation is **semantic**. A value that does not split into exactly four components is a `parse_error`; a value that splits into four of which one is blank is a `missing_component`. That is why a three-component input is a parse failure and `"123 Main St , ,OH, 44904"` is a validation failure.

`processAddress` never throws. Every failure becomes a `ProcessingError` inside the result, which is what lets a batch report per-item outcomes instead of aborting on the first bad row. The first three stages short-circuit; geocoding does not, because its failure still leaves a useful normalized address behind.

*Source: [`server.js` L2381-L2804](server.js), Group 3; Technical Specification §6.3.3.2. Rendered reference: [`docs/api/module-server.html#~parseAddress`](docs/api/module-server.html#~parseAddress) when reading this file in the repository, or [`module-server.html#~parseAddress`](module-server.html#~parseAddress) when reading it as the generated home page.*

### Group 4 — CSV handling

| Function | What it does |
|----------|--------------|
| `readAddresses` | Reads the dataset from disk, locates the `address` column, and returns one raw value per data row. Used by the readiness probe to prove the dataset is reachable. Takes an optional abort signal, forwarded to the read itself, and lets an `AbortError` through unwrapped so a cancellation is never misreported as an unreadable file. |
| `parseCsv` | An RFC 4180 tokenizer: quoted fields may hold commas, terminators, and doubled quotes; CRLF and LF both end a row; a row that is a single empty field is dropped **as it is produced**, so a trailing terminator creates no phantom record and a file of blank lines allocates nothing. Takes an optional row bound and stops tokenizing when a document crosses it. |

`parseCsv` carries the most important comment in the file — the reproduced naive-split corruption from [Data Contract](#data-contract), written into the code at the point where a future maintainer would be tempted to replace the tokenizer with `split(',')`.

*Source: [`server.js` L2812-L3088](server.js), Group 4; Technical Specification §2.1 F-001. Rendered reference: [`docs/api/module-server.html#~readAddresses`](docs/api/module-server.html#~readAddresses) when reading this file in the repository, or [`module-server.html#~readAddresses`](module-server.html#~readAddresses) when reading it as the generated home page.*

### Group 5 — Geocoding providers

| Function | Provider | Configuration required | Timeout / retries |
|----------|----------|------------------------|-------------------|
| `selectProvider` | resolves `GEOCODING_PROVIDER` to a provider or the chain | `GEOCODING_PROVIDER` | not applicable |
| `geocodeWithCensus` | US Census | none | 10 s / 1 retry |
| `geocodeWithNominatim` | Nominatim | none (the endpoint and the identifying `User-Agent` are both module constants) | 10 s / 1 retry |
| `geocodeWithGoogle` | Google Maps | `GOOGLE_MAPS_API_KEY` | 5 s / 2 retries |
| `geocodeWithSmartyStreets` | SmartyStreets | `SMARTYSTREETS_AUTH_ID` + `SMARTYSTREETS_AUTH_TOKEN` | 5 s / 2 retries |

All four adapters return the same five keys — `latitude`, `longitude`, `provider`, `confidence`, `match_type`. **Identical keys do not mean comparable values.** `confidence` and `match_type` are derived from whatever each upstream publishes, and those signals are not calibrated against one another: a Google `confidence` of 0.8 and a SmartyStreets `confidence` of 0.8 are not claims of equal strength, and two of the four providers publish nothing to derive either key from. Read both alongside `provider`, never across providers. [How `confidence` and `match_type` are derived](#how-confidence-and-match_type-are-derived) sets out each mapping and what it rests on.

Six adapter details a reader can miss:

- **Every provider response is strictly decoded.** Each adapter validates its own documented shape — the container, the required nested fields, and finite numeric coordinates — before it builds a result. An empty match list is a no-match; a body the adapter cannot read is an error. The distinction matters because collapsing the two reports "this address does not exist" on the strength of a response nobody understood.
- **Every non-2xx response has its body released** before the error is thrown, because an unread body holds its connection out of the pool — which would leak sockets during exactly the provider outage that caused it.
- **Every 2xx body is read through a byte ceiling** rather than buffered whole, so how much memory a provider's answer costs is this service's decision and not the provider's.
- **All four adapters issue their request through one function**, which is what makes the failure classification identical rather than four near-copies that drift. A `fetch` rejection is turned into a typed, retryable error there; without that step it reached the retry loop unmarked and stopped it after one attempt, so the specified budgets were configured but never spent.
- **Retrying is opt-in.** Only failures a provider documents as transient are attempted again. A rejected credential, a malformed request, or exhausted quota fails immediately, because retrying spends the request's budget, and a metered provider's quota, to reach the same answer.
- **No provider text reaches a response body.** The Google and SmartyStreets adapters keep the request URL out of every message because it carries credentials, and upstream response text is never echoed — a failure is reported as its provider plus a stable category token. Configuration failures are the one exception: they name the variable you have to set, because that is the fix rather than a secret.

The Nominatim adapter carries an additional obligation the code cannot discharge on its own; see [Provider matrix](#provider-matrix).

*Source: [`server.js` L3096-L3658](server.js), Group 5; Technical Specification §6.3.2.3, §6.3.4.1, §6.3.4.2, §6.3.4.3. Rendered reference: [`docs/api/module-server.html#~selectProvider`](docs/api/module-server.html#~selectProvider) when reading this file in the repository, or [`module-server.html#~selectProvider`](module-server.html#~selectProvider) when reading it as the generated home page.*

### Group 6 — Support

| Function | What it does |
|----------|--------------|
| `withRetry` | Runs an operation up to `retries + 1` times. The computed interval doubles per attempt — 500 ms then 1000 ms — with each wait drawn from the lower half of its interval so a fleet does not retry in lockstep. Only a failure explicitly flagged retryable is attempted again; everything else, including a missing credential that cannot become present between attempts, stops immediately. A provider-supplied `Retry-After` replaces the computed backoff when it fits inside a minute and ends the attempt when it does not. Every wait is interruptible, so a disconnected client does not hold the run for the remaining delay. |
| `createError` | Builds the F-008 error object with its five keys in the specification's order. Pairing `error_type` with `stage` is what lets a consumer tell a data problem from an infrastructure problem without parsing message text. |

*Source: [`server.js` L3665-L3808](server.js), Group 6; Technical Specification §6.3.5.1, §2.1 F-008. Rendered reference: [`docs/api/module-server.html#~withRetry`](docs/api/module-server.html#~withRetry) when reading this file in the repository, or [`module-server.html#~withRetry`](module-server.html#~withRetry) when reading it as the generated home page.*

### Type definitions

Six `@typedef` blocks state the contract once: `ParsedAddress`, `ValidationResult`, `NormalizedAddress`, `GeocodeResult`, `ProcessingError`, `AddressResult`. A seventh type-level symbol, the `@callback` named `RetryableOperation`, documents what `withRetry` accepts. Type names are PascalCase because they are types; their property keys are snake_case because they are wire keys. Both halves of that boundary are intentional.

*Source: `server.js`, type definitions; Technical Specification §2.1 F-004 through F-008, §6.3.3.2.*

---

<a id="configuration-reference"></a>

## Configuration Reference

Five options, all read from the process environment, all documented with empty values in `.env.example`. There is no sixth.

| Variable | Valid values | Default | Effect |
|----------|--------------|---------|--------|
| `PORT` | any bindable port | `8000` | The TCP port `startServer` binds. An empty value counts as unset. |
| `GEOCODING_PROVIDER` | `census`, `nominatim`, `google`, `smartystreets`, `fallback` | **none — required** | Which provider — or chain — `geocodeAddress` uses. An unset, blank, or unrecognized value is reported as an error rather than coerced. |
| `GOOGLE_MAPS_API_KEY` | a Google Maps Geocoding API key | none | Required when the provider is `google`, or when the fallback chain reaches Google. |
| `SMARTYSTREETS_AUTH_ID` | a SmartyStreets auth identifier | none | Required when the provider is `smartystreets`. |
| `SMARTYSTREETS_AUTH_TOKEN` | a SmartyStreets auth token | none | Required when the provider is `smartystreets`. |

*Source: Technical Specification §6.3.4.3; `PORT` default from §8.1.2.3.*

**`GEOCODING_PROVIDER` is required and is not defaulted.** The specification enumerates `fallback` as a valid value but names no default, and auto-populating one would silently commit a deployment to a particular set of upstream endpoints — deciding for the operator which services get contacted and whose quota gets spent. `selectProvider` therefore rejects an unset or blank value with a non-retryable `geocoding_error`, and `/ready` answers 500 with `"provider":null`. `PORT` is the only variable in the table with a default, and it has one only because the specification states the local development target as `localhost:8000`.

**No provider endpoint is configurable, and none of the four is a variable.** All four upstream URLs — Census, Nominatim, Google, and SmartyStreets — are module constants in `server.js`, as is Nominatim's identifying `User-Agent`. The specification's provider configuration names exactly four environment variables, all of them credentials, and no endpoint override; introducing one would invent a configuration key the interface never names. An endpoint is a property of the provider, not a setting of this service. What that means in practice for Nominatim, whose usage policy asks a geocoding-primary application to run its own instance, is set out under [Running the nominatim provider](#running-the-nominatim-provider).

**An unrecognized value is never echoed back.** `selectProvider` names the five accepted values in its message and does not repeat what it rejected, and `/ready` reports `"provider":"invalid"` rather than the text. Both surfaces are readable by anyone who can reach the service, and the commonest way an unrecognized value arrives is a credential pasted into the wrong variable.

<a id="provider-matrix"></a>

### Provider matrix

| Provider | Configuration required | Timeout | Retries | Cost | Notes |
|----------|------------------------|---------|---------|------|-------|
| `census` | none | 10 s | 1 | free | US Census geocoder. Leads the fallback chain. Covers US addresses only. Publishes no match-quality signal. |
| `nominatim` | none | 10 s | 1 | free | Public OpenStreetMap instance, sent an identifying `User-Agent` and spaced at one request per second. Carries operator obligations — see below. Publishes no match-quality signal usable as confidence. |
| `google` | `GOOGLE_MAPS_API_KEY` | 5 s | 2 | metered | Enable the Geocoding API for the project in the Google Cloud console. Requests count against project quota. |
| `smartystreets` | `SMARTYSTREETS_AUTH_ID` + `SMARTYSTREETS_AUTH_TOKEN` | 5 s | 2 | metered | Both credentials are issued together as a key pair and both must be set. |

*Source: Technical Specification §6.3.4.1 (provider matrix), §6.3.5.1 (retry configuration); OSMF Nominatim Usage Policy.*

The retry budgets differ for a reason. Census and Nominatim are free but slower, so one extra attempt against a 10-second timeout is a cheap way to ride out a hiccup. Google and SmartyStreets are fast but metered, so a shorter 5-second timeout with two retries spends a comparable wall-clock budget in smaller, more responsive units.

#### Which failures are retried

Retrying is opt-in: a failure is attempted again only when the provider documents it as transient. The reason is not caution for its own sake — retrying a permanent failure spends the request's deadline, and a metered provider's quota, to arrive at the same answer, and it reports the failure as temporary when it is not.

| Condition | Retried | Why |
|-----------|---------|-----|
| The per-attempt timeout expired | Yes | The next attempt gets a fresh timeout. Measured: a provider that never answers is attempted twice on Census's budget and three times on Google's. |
| A connection failure — DNS, TCP, TLS, or a reset mid-stream | Yes | Same reason. Measured: a stub that resets the socket is attempted three times on a 2-retry budget. |
| A provider body larger than 1048576 bytes | Yes | Treated as a transport-level anomaly rather than a contract violation, because a truncated or misrouted response is often a one-off. The read is cancelled at the ceiling rather than buffered to the end. |
| HTTP `408`, `429`, or any `5xx` | Yes | Transient by definition. A `Retry-After` header is honored in place of the computed backoff, in both its delay-seconds and HTTP-date forms — see below for when it is not. |
| HTTP `400`, `401`, `402`, `403`, `404`, `422` | No | The request will fail identically next time. |
| Google `UNKNOWN_ERROR` | Yes | The one status Google documents as a server error that "may succeed if you try again". |
| Google `OVER_QUERY_LIMIT`, `OVER_DAILY_LIMIT` | No | Exhausted quota. Retrying cannot replenish it and would misreport quota exhaustion as a timeout. |
| Google `REQUEST_DENIED`, `INVALID_REQUEST` | No | A key, project, or query problem. `REQUEST_DENIED` usually means the Geocoding API is not enabled or the key is restricted. |
| Google `ZERO_RESULTS` | Not applicable | Not a failure — this is a successful geocode with no match, reported as `geocoding_no_match`. |
| A body that is not valid JSON, or does not match the provider's documented shape | No | A provider answering `200` with an unreadable body will answer identically to an identical request. |
| A non-JSON content type | No | A proxy or captive-portal sign-in page answers the same way every time. |
| A missing credential | No | Configuration cannot change between attempts within one request. |
| The operation deadline expired, or the client disconnected | No | The budget that would fund the retry is the budget that just ran out. |

*Source: Technical Specification §6.3.5.1; Google Geocoding API status codes; measured against a local stub provider.*

**A timeout and a broken connection are told apart from the request ending.** Both arrive as an aborted `fetch`, and the abort carries no indication of which signal fired — the per-attempt timeout and the request deadline are composed into one signal precisely so that either can release the connection. The operation signal is therefore consulted directly: if it has fired, the failure is the request ending and is terminal; if it has not, the abort was this attempt's own timeout and is retryable. That distinction is what makes the retry budgets above real rather than nominal, and it is also why a timeout during the body read is reported as `timeout` rather than as `malformed_payload` — the two have opposite remedies.

**When `Retry-After` is not honored.** A provider can ask for a delay longer than this request has left. Waiting it out would spend the remaining budget and still fail, while ignoring it and retrying after 500 ms would hit a provider that has just said to stop. So a requested delay above one minute ends the attempt immediately with the `429` or `503` intact. Measured: `Retry-After: 1` produces a second attempt about 1000 ms later; `Retry-After: 300` fails in 2 ms with no second attempt at all.

**The computed backoff carries jitter; a server-directed delay does not.** The interval doubles per attempt — 500 ms then 1000 ms — and each wait is drawn uniformly from the lower half of its interval, so the mean spacing is preserved while no two instances retry in lockstep. Without it a fleet retrying on an identical schedule reconverges on a recovering provider in a thundering herd, turning one transient failure into a sustained one. Measured across six runs, the first-retry gap fell at 295, 400, 428, 439, 463 and 504 ms rather than at exactly 500 every time. A `Retry-After` is left exactly as asked, because a provider that named an instant should not have its callers scattered around it.

**Every provider response is read through a byte ceiling.** `response.json()` buffers whatever the provider sends, which makes the size of the allocation the upstream's choice. The body is streamed and counted instead, and cancelled at 1048576 bytes — a geocoding answer for one address is a few hundred bytes to a few kilobytes, so the ceiling is three orders of magnitude of headroom and still bounds a body that is wrong rather than large. Measured: a stub streaming 4 MiB is refused in 10 ms.

<a id="running-the-nominatim-provider"></a>

#### Running the `nominatim` provider

This provider needs no configuration, which is exactly why this section is the part of the documentation most likely to be skipped and most consequential to skip. The endpoint is the public `nominatim.openstreetmap.org` instance, compiled in as a module constant, and using it carries obligations that fall on you rather than on this code.

```bash
GEOCODING_PROVIDER=nominatim    # nothing else to set
```

The OpenStreetMap Foundation's Nominatim Usage Policy governs that public service. Four of its provisions bear directly on this service:

| Provision | What it means here |
|-----------|--------------------|
| Applications whose primary function is related to geocoding **must run their own service** | This service's primary function *is* geocoding, so a deployment that uses this provider at volume is expected to stand up its own Nominatim instance. |
| Limits apply **per application**, as "the sum of traffic by all your users" | A per-process rate limit cannot deliver compliance for a deployment. Two instances each honoring one request per second issue two per second between them. |
| Results **must be cached** on the requesting side, and repeated identical queries may be treated as faulty | This service has no cache. Every request re-runs the pipeline, so two identical requests produce two upstream calls. |
| An application must be able to **switch endpoints on request** | This service reads no endpoint override, so switching is a network-layer operation rather than a configuration change. |

**How to route to your own instance.** Because the endpoint is a constant, redirect it outside the process: a private DNS record for `nominatim.openstreetmap.org` pointing at your instance, an egress proxy, or a service-mesh route. All three are standard deployment mechanisms and none requires this service to read a configuration key the specification never names. If routing at the network layer is not available to you, select `census`, `google`, or `smartystreets` instead — `census` is free, needs no credential, and covers the same US addresses.

What this service does and does not do for you:

- **Does**: sends the identifying `User-Agent` the policy requires, and spaces the requests it issues at no less than one per second. Callers are admitted through a single-slot first-in first-out queue, so concurrent calls are serialized rather than left to compute the same delay and fire together. Measured: three concurrent calls issued at +7, +1020 and +2021 ms. Note this bounds requests *issued*: their arrival can be marginally closer together, because the first request in a run pays for connection setup while later ones reuse a pooled connection. No client-side timer can control that.
- **Does**: hand the queue position on when a caller gives up. A disconnected client or an expired deadline releases the waiter immediately, while the *next* caller still starts no earlier than the interval allows — an abandoned wait leaves nothing behind in the schedule, and it cannot let a queue of cancelled waiters collapse and fire the survivor early. Measured: with two of four queued callers aborted at +150 ms, exactly two requests went upstream, at +988 and +1996 ms, and the two abandoned callers returned at once with a `geocoding_error`.
- **Does not**: cache results, aggregate the rate across instances, or emit attribution. Nominatim returns a `licence` field naming the ODbL terms, and the policy requires attribution to be clearly displayed — but `GeocodeResult` has five specification-fixed keys with no room for it, so **any surface that presents these coordinates to end users must carry OpenStreetMap attribution itself.** That obligation is yours; see [Limitations and Out of Scope](#limitations-and-out-of-scope).

<a id="how-confidence-and-match_type-are-derived"></a>

### How `confidence` and `match_type` are derived

The specification pins both keys but not their ranges. `confidence` is a number from 0 through 1 **or `null`**, and `match_type` is one of `exact`, `approximate`, or **`unknown`**.

**These values are provider-specific and are not comparable between providers.** Each mapping below is derived from what one upstream service publishes, and those signals are not calibrated against each other. Two providers reporting 0.8 are not making equivalent claims. Read `confidence` and `match_type` together with `provider`, and do not rank results from different providers against one another.

| Provider | Native signal | `confidence` | `match_type` | What the mapping rests on |
|----------|---------------|--------------|--------------|---------------------------|
| `census` | none | always `null` | always `unknown` | Nothing — and that is the point. The `locations/onelineaddress` endpoint publishes no quality field at all. |
| `nominatim` | none usable | always `null` | always `unknown` | Nothing usable. `importance` and `place_rank` exist but measure other things; see below. |
| `google` | `location_type`, `partial_match` | `ROOFTOP` 1, `RANGE_INTERPOLATED` 0.8, `GEOMETRIC_CENTER` 0.6, `APPROXIMATE` 0.4, halved when `partial_match` is true; `null` when `location_type` is absent or unrecognized | `exact` only for a non-partial `ROOFTOP`; `unknown` when `location_type` is absent or unrecognized; otherwise `approximate` | Google's own published match-quality signals. **The numeric spacing is this service's heuristic**, not a Google score — Google publishes ordered categories. |
| `smartystreets` | `metadata.precision` | `Rooftop` 1, `Parcel` 0.9, `Street` 0.8, `Zip9` 0.7, `Zip8` 0.6, `Zip7` 0.5, `Zip6` 0.4, `Zip5` 0.3, `Unknown` 0 | `exact` for `Rooftop` only; `unknown` for `Unknown`; otherwise `approximate` | Smarty's documented precision tiers. **The numbers are again this service's heuristic** over the provider's ordering. |

*Source: Technical Specification §2.1 F-007 Output Schema, §6.3.4.5 (common provider contract); Google Geocoding API `location_type`; Smarty US Street API `metadata.precision`.*

**Why Census and Nominatim report nothing.** Both once carried a derived value here, and both were wrong in a way that mattered — a consumer filtering on `match_type == "exact"` was filtering on noise:

- **Census** returns no quality field. Candidate *count* was previously used as a proxy, but one candidate means the geocoder found one interpretation, not that the coordinate is on the building. Census coordinates are interpolated along a TIGER/Line address range: a verified response for `2763 BELL RD` reports `fromAddress` 2763 and `toAddress` 2939 on a single line segment. Reporting that as confidence `1`, `exact` presented an interpolation as certainty.
- **Nominatim** returns `importance` and `place_rank`, and neither is a match-quality measure. `importance` ranks how *prominent a place is* — a capital city outranks a hamlet — computed independently of your query, so a perfectly matched rural address scores low while a loosely matched landmark scores high. That inverts the meaning for exactly the addresses this service handles. `place_rank` describes the *granularity* of the returned feature; `place_rank` 30 says "this is a building", not "this is the building you asked for", so reading it as exactness graded any confidently wrong house match as `exact`.

Reporting `null` and `unknown` states the absence instead. `unknown` means the provider gave no basis for a judgement — **not** that the match is poor.

**Why the SmartyStreets tiers map as they do.** Only `Rooftop` is documented as the structure itself. `Parcel` is a property-parcel centroid, which Smarty's own accuracy guidance warns can sit hundreds of feet from the building and is "inaccurate at best, misleading at worst" on multi-building lots. `Street` is a position interpolated along the street from the house number. The `Zip*` tiers below `Zip9` are averages of neighbouring ZIP coordinates. So `Rooftop` is the only tier that identifies a specific structure and the only one mapped to `exact`. Note also that `Street`, `Parcel`, and `Rooftop` require the US Rooftop Geocoding subscription; on the basic plan `Zip9` is the best precision available. A precision value outside the documented set is refused as a malformed payload rather than graded, because grading an unrecognized tier would invent a quality claim.

### Provider fallback

`GEOCODING_PROVIDER=fallback` resolves to Census, then Nominatim, then Google, in that order. Only that explicit value selects the chain — an unset variable is a configuration error, not a chain. The order is the specification's and it is not arbitrary: exhausting the free government and open-source endpoints before spending a metered commercial request keeps both the bill and the quota risk at zero for every address they can resolve. SmartyStreets is deliberately **not** in the chain; reach it by setting `GEOCODING_PROVIDER=smartystreets` explicitly.

A link whose configuration is missing is skipped rather than fatal: with no `GOOGLE_MAPS_API_KEY` set, the chain runs Census then Nominatim and stops, and the skip is reported as that link's failure if every link fails. The first two links need no credential, so `fallback` always has at least two live attempts.

```mermaid
sequenceDiagram
    participant geocodeAddress
    participant Census as geocodeWithCensus (10 s, 1 retry)
    participant Nominatim as geocodeWithNominatim (10 s, 1 retry)
    participant Google as geocodeWithGoogle (5 s, 2 retries)
    participant createError

    geocodeAddress->>Census: query built from street_norm, city_norm, state_norm, zip5
    alt Census matches
        Census-->>geocodeAddress: GeocodeResult provider census
    else Census fails or matches nothing
        geocodeAddress->>Nominatim: same query, spaced at 1 request per second
        alt Nominatim matches
            Nominatim-->>geocodeAddress: GeocodeResult provider nominatim
        else Nominatim fails or matches nothing
            geocodeAddress->>Google: same query, needs GOOGLE_MAPS_API_KEY
            alt Google matches
                Google-->>geocodeAddress: GeocodeResult provider google
            else every provider exhausted
                geocodeAddress->>createError: geocoding_error when none answered
                geocodeAddress->>createError: geocoding_no_match when one answered and none matched
            end
        end
    end
```

*Source: Technical Specification §6.3.4.2.*

Both terminal outcomes are real and distinguishable. Captured with `GEOCODING_PROVIDER=google` and no key set — no provider answered at all:

```json
{"row_index":0,"raw_value":"2763 Bell Rd ,Mansfield,OH, 44904-9759","parsed":{"street":"2763 Bell Rd","city":"Mansfield","state":"OH","zip":"44904-9759"},"normalized":{"street_norm":"2763 BELL RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"9759"},"geocode":null,"errors":[{"row_index":0,"raw_value":"2763 Bell Rd ,Mansfield,OH, 44904-9759","error_type":"geocoding_error","message":"Every provider failed. google: GOOGLE_MAPS_API_KEY is not configured.","stage":"geocoding"}]}
```

Captured with the default chain against an address that does not exist — providers answered, none matched:

```json
{"row_index":0,"raw_value":"99999 Nonexistent Phantom Rd ,Mansfield,OH, 44904","parsed":{"street":"99999 Nonexistent Phantom Rd","city":"Mansfield","state":"OH","zip":"44904"},"normalized":{"street_norm":"99999 NONEXISTENT PHANTOM RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":null},"geocode":null,"errors":[{"row_index":0,"raw_value":"99999 Nonexistent Phantom Rd ,Mansfield,OH, 44904","error_type":"geocoding_no_match","message":"No provider matched the address. Providers attempted: census, nominatim, google.","stage":"geocoding"}]}
```

---

<a id="deployment"></a>

## Deployment

### Local operation

```bash
npm install
npm start
```

`npm start` runs in the foreground and holds the terminal, so ask the running process from a second one:

```bash
curl -s http://localhost:8000/health
```

The service is a single process with no business or persisted state. Stopping it loses nothing, because nothing is persisted between requests.

### Container build

The image is small because the dependency footprint is: a slim Node.js 24 base, the manifest, and one source file. Nothing is compiled and nothing is fetched at build time for the runtime path.

This listing is **documentation, not a file in this repository** — the requirement is for a deployment guide. Copy it into a `Dockerfile` in your own deployment pipeline if you want it:

```dockerfile
# Documentation only - this repository intentionally ships no Dockerfile.
FROM node:24-slim

WORKDIR /usr/src/app

# The manifest is copied first so a dependency layer can be cached
# independently of source changes.
COPY package.json ./
RUN npm install --omit=dev

# The service itself has no runtime dependencies; these three files are all it needs.
COPY server.js ./
COPY geoaddress-50-csv.csv ./

ENV PORT=8000
EXPOSE 8000

# Run unprivileged. The base image ships a "node" user for exactly this.
USER node

CMD ["node", "server.js"]
```

Build and push using the specified naming convention. The five variables are yours to set; define them first so the two commands below run as written rather than expanding to empty strings:

```bash
export REGION=us-east1
export PROJECT_ID=your-gcp-project
export REPOSITORY=your-artifact-registry-repo
export IMAGE_NAME=address-geocoding-service
export TAG=$(git rev-parse --short HEAD)
```

`TAG` is derived from the commit rather than typed, which is what makes the image identify what is running and a rollback name an exact build.

```bash
docker build -t "${REGION}-docker.pkg.dev/${PROJECT_ID}/${REPOSITORY}/${IMAGE_NAME}:${TAG}" .
docker push "${REGION}-docker.pkg.dev/${PROJECT_ID}/${REPOSITORY}/${IMAGE_NAME}:${TAG}"
```

*Source: Technical Specification §8.3.2.1 (base image and build optimizations), §8.3.3.1 (image naming and tagging).*

### Image naming and tagging

| Element | Value |
|---------|-------|
| Registry path | `${REGION}-docker.pkg.dev/${PROJECT_ID}/${REPOSITORY}/${IMAGE_NAME}:${TAG}` |
| `TAG` | An immutable identifier — a commit SHA or a release version. Deploy that, not `latest`, so a rollback names an exact image. |
| `latest` | A convenience alias only. It is not a deployment target, because it does not identify what is running. |

### Managed platform

The deployment target is Cloud Run in region `us-east1`. The service fits its model directly: one HTTP process, one port, no local disk, no background work between requests. **No business or persisted state lives in the process** — no session, no cache, no accumulated result. The one exception is deliberate and worth naming: the `nominatim` adapter keeps in-process request-pacing state so it can hold its one-request-per-second floor across requests. That state is per-instance, which is what makes the pacing floor per-instance too; see [Running the `nominatim` provider](#running-the-nominatim-provider) before scaling out with that provider selected.

```bash
gcloud run deploy "${SERVICE_NAME}" \
  --image "${REGION}-docker.pkg.dev/${PROJECT_ID}/${REPOSITORY}/${IMAGE_NAME}:${TAG}" \
  --region us-east1 \
  --port 8000 \
  --concurrency 16 \
  --memory 512Mi \
  --timeout 35s \
  --set-env-vars GEOCODING_PROVIDER=fallback
```

**`--concurrency 16` and `--memory 512Mi` are not optional garnish.** Cloud Run's default concurrency is 80 requests per instance, and the service refuses sockets past 16 — so leaving the default would have the platform dispatch requests the process closes at the transport layer, which reads to a client as a connection reset rather than as backpressure. Matching the two numbers makes the platform queue or scale out instead. The memory figure is the envelope the connection cap was derived against; [Resource envelope](#resource-envelope) shows the measurement. `--timeout 35s` sits just above the service's own 30-second deadline so the service answers first and the platform never truncates a response it was about to send.

Provider credentials belong in the platform's secret manager, referenced as environment variables. Do not bake `GOOGLE_MAPS_API_KEY` or the SmartyStreets pair into the image; an image is copied and shared far more freely than a secret should be.

*Source: Technical Specification §8.1.1.1.*

### TLS termination

The service speaks plain HTTP and does not terminate TLS itself. Terminate it in front — the managed platform does this for you, or Nginx does when you run the container yourself:

```nginx
server {
    listen 443 ssl;
    server_name geocoding.example.com;

    ssl_certificate     /etc/ssl/certs/geocoding.crt;
    ssl_certificate_key /etc/ssl/private/geocoding.key;

    # Matched to the service's own 1048576-byte body guard. Left at nginx's
    # default the two happen to agree, but only by coincidence, and a proxy
    # refusal arrives as an HTML error page instead of the service's JSON.
    # Stating it keeps the 413 the caller sees the one the API documents.
    client_max_body_size 1m;

    location / {
        proxy_pass         http://127.0.0.1:8000;
        proxy_set_header   Host $host;
        proxy_set_header   X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header   X-Forwarded-Proto $scheme;

        # Must exceed the service's own 30-second limit so the proxy
        # is not the component that gives up first.
        proxy_read_timeout 60s;

        # Reaching the service on the loopback either works immediately or
        # is not going to; a long connect timeout only delays the failure.
        proxy_connect_timeout 10s;
    }
}
```

### Health probe configuration

| Probe | Path | Method | Success | Suggested period | Suggested failure threshold |
|-------|------|--------|---------|------------------|-----------------------------|
| Liveness | `/health` | GET | `200` | 10 s | 3 |
| Readiness | `/ready` | GET | `200` | 10 s | 3 |

Point liveness at `/health` and readiness at `/ready`, never the reverse. `/health` answers from the process alone, so it fails only when the process is genuinely unable to serve — which is the one condition a restart can fix. `/ready` answers only when the dataset is readable **and** a provider is both configured and reachable, so an instance that cannot do useful work is taken out of rotation instead of restarted in a loop.

`/ready` catches three distinct problems, each with its own `message`: a missing or unrecognized `GEOCODING_PROVIDER`, a provider selected without the credential it needs (`missing_credential`), and a provider whose endpoint host cannot be resolved (`endpoint_unreachable`). The third is the one a configuration check misses — an instance with a complete `.env` and no egress route answers every request with `geocoding_error`, and without this it would report itself ready and be sent live traffic.

**Budget the readiness timeout above 25 seconds, or leave it at the default.** Each reachability probe is bounded by its own provider's timeout, so the worst case — the whole `fallback` chain with name resolution hanging — is Census 10 s plus Nominatim 10 s, inside the 30-second request deadline. Measured at 20.0 s with `GOOGLE_MAPS_API_KEY` unset, since a missing credential is decided without a probe. A probe timeout below that would report an instance unready for taking too long to say it was unready. The healthy case is 2–18 ms.

A failing readiness probe returns `500`, not the conventional `503`: the specification's status catalogue is frozen at `200`, `400`, `413`, `415`, and `500`, and inventing a sixth code would break that contract. Configure the probe to treat any non-`200` as failure and it behaves identically.

*Source: Technical Specification §6.3.5.3.*

<a id="resource-envelope"></a>

### Resource envelope

| Resource | Guidance |
|----------|----------|
| CPU | 1 vCPU per instance. Work is I/O-bound on provider calls; a second core buys little. |
| Memory | **512 MiB.** Not a round guess — the figure the connection cap was derived against, with the arithmetic below. |
| Concurrency | **16 requests per instance**, capped in-process by `maxConnections` and matched by `--concurrency 16` on the platform. Batch and upload requests process sequentially *inside* one request, so throughput scales by adding instances rather than by raising per-instance concurrency. **If you run the `nominatim` provider, read this together with [Running the `nominatim` provider](#running-the-nominatim-provider)**: the request spacing is per-instance, while the usage policy limit is per-application, so adding instances multiplies the rate the endpoint sees. |
| Disk | None. Nothing is written at runtime. |

**Where 512 MiB and 16 come from.** The sizing driver is the *response*, not the request — which is the opposite of what the 1048576-byte body ceiling suggests, and worth knowing before tuning either number. The F-008 error schema repeats `raw_value` in every error object alongside the copy already in the result, so a large input is amplified on the way out. Measured on Node 22 against the running service:

| Request | Request size | Response size | Peak heap for that request |
|---------|--------------|---------------|----------------------------|
| 1000 unparseable addresses | 0.02 MiB | 0.40 MiB | 5.6 MiB |
| 1000 addresses failing two validation rules | 0.05 MiB | 0.95 MiB | 3.4 MiB |
| 1000 addresses of ~1 KiB each (body at the ceiling) | 0.96 MiB | **6.40 MiB** | **14.8 MiB** |
| The same 1000 rows as a CSV upload | 0.05 MiB | 0.95 MiB | 7.3 MiB |

The worst case is 14.8 MiB for one request, against a resident baseline of 55–65 MiB. Sixteen of those at once is about 237 MiB, which together with the runtime sits near 300 MiB and leaves real headroom inside 512 MiB — headroom V8 requires, since it does not collect at 100% of the heap. A cap of 32 would put the same product at 472 MiB and leave none, which is why the figure is 16.

*Source: Technical Specification §8.1.1.1; `server.js` `MAX_CONNECTIONS`; measured with a 1000-item batch and a 1000-row upload.*

### Recovery expectations

| Failure | Effect | Recovery |
|---------|--------|----------|
| Process crash or restart | In-flight requests are lost | The orchestrator restarts the container; there is no business or persisted state to rebuild, so a new instance is ready as soon as it binds. A restart also resets the `nominatim` pacing window, which is the one thing that does not carry across |
| Provider outage | Affected addresses return `geocoding_error`; requests still return `200` | Automatic when the provider recovers. With `fallback` configured, the chain routes around a single failed provider without intervention |
| Missing credential | Affected provider returns `geocoding_error`; `/ready` reports `not_ready` | Set the variable and restart |
| Dataset unreadable | `/ready` reports `not_ready`; the three processing endpoints are unaffected | Restore `geoaddress-50-csv.csv` beside `server.js` |

Because the service holds no business or persisted state, recovery is replacement: start a new instance, and it is equivalent to the old one — with the single caveat that its `nominatim` pacing window starts fresh.

---

<a id="observability-and-health"></a>

## Observability and Health

Two probes, two different questions.

| | `/health` | `/ready` |
|---|-----------|----------|
| Question | Is this process able to serve a request? | Is this instance able to do useful work? |
| Checks | nothing beyond the process itself | `GEOCODING_PROVIDER` is set to an accepted value; the dataset is readable; at least one provider in the resolved chain has its credentials **and** an endpoint host that resolves |
| Success body | `{"status":"ok"}` | `{"status":"ready","provider":"census","dataset_records":50}` |
| Failure | none by design | `500` with `{"status":"not_ready", ...}` and a `message` naming the cause as a provider plus a fixed reason code |
| Cost | approximately 1.5 ms, no I/O | 2–18 ms healthy: one 2250-byte file read and one name resolution. Bounded at 20 s worst case |
| Cancellable | not applicable — no I/O to abandon | yes: a disconnected client gets nothing written, an expired deadline gets the deadline outcome |
| Use for | liveness / restart decisions | routing / traffic decisions |

*Source: Technical Specification §6.3.5.3.*

The service writes **no log lines** — not on startup, not per request, not on error. That is deliberate: it emits no output the specification does not call for. Request-level observability therefore comes from the layer in front of it, which is where an access log belongs in a deployment that terminates TLS elsewhere anyway. Every error a caller needs is already in the response body, structured and stage-attributed.

Two consequences worth planning around.

**A startup failure is silent, and the exit status is the signal.** A port collision, or a `PORT` that is not a number in 0–65535, terminates the process with exit status `1` and writes nothing at all — no message, no stack trace. That is the same rule applied consistently: a stack trace would be both unrequested output and a needless disclosure of the container's filesystem layout. Read the status rather than the output:

```bash
npm start; echo "exit=$?"      # exit=1 when the port cannot be bound
```

An orchestrator already treats a non-zero exit as a failed start, so nothing is lost. If you need a reason rather than a fact, `ss -lptn 'sport = :8000'` names the process holding the port.

**Correlate with a request ID you generate, not with address text.** There is no per-request log here, so correlation has to come from the layer in front. Have that layer mint a request ID per inbound request and log the pair *(request ID, `row_index`)* — `row_index` locates the address within the batch, and the ID locates the batch. Deliberately **do not** log `raw_value`: it is the caller's postal address, verbatim, and copying it into log storage turns a transient request field into retained personal data with its own retention, access, and deletion obligations. Where a stable per-address identifier is genuinely needed across systems, log a keyed hash of the normalized address rather than the address itself.

---

<a id="performance-characteristics"></a>

## Performance Characteristics

Measured on the running service against the bundled dataset, `GEOCODING_PROVIDER=census`, over a live network. Numbers are `curl`'s `time_total`, so they include client and network time.

| Operation | Measured | Dominated by |
|-----------|----------|--------------|
| `GET /health` | 1.5 – 7.7 ms (first call warmest-path slowest) | process scheduling |
| `GET /ready` | 2.1 – 5.3 ms | one 2250-byte file read |
| `POST /api/address`, validation failure | 1.5 – 1.7 ms | nothing — the pipeline short-circuits before any provider call |
| `POST /api/address`, full pipeline with a provider match | 141 – 341 ms | the provider round trip |
| `POST /api/upload`, all 50 dataset records | 7.1 – 7.4 s (about 145 ms per address) | 50 sequential provider round trips |

The shape of that table is the important part: the local stages — parse, validate, normalize — cost approximately 1.5 ms per address, and everything else is the provider. A batch's duration is therefore roughly the item count times one provider round trip, and the way to make it faster is a faster or nearer provider, not faster local code.

*Per-stage budget and batch targets are governed by Technical Specification §6.3.7.1; the figures above are what this implementation measured rather than a restatement of that budget.*

### The timeout interaction to know about

Per-provider timeouts and retries are the specification's, and left to themselves they add up past the 30-second limit. With the `fallback` chain, an address where every provider times out on every attempt would cost roughly: Census 2 attempts at 10 s plus 500 ms of backoff, Nominatim the same, then Google 3 attempts at 5 s plus 1.5 s of backoff — about 57 s of provider work for one address.

**The operation deadline is what stops that from becoming a 57-second response.** It is checked before each link of the chain, before each item of a batch, and before each retry, and it is combined into every provider call's abort signal — so whichever expires first, the per-attempt timeout or the deadline, releases the connection. A request is answered at 30 seconds regardless of how slow the providers are.

What that means in practice:

- **A single address** against wholly unreachable providers returns at the deadline with a `geocoding_error` in `errors`, not after 57 seconds.
- **A large batch** will reach the deadline mid-run — necessarily, since the addresses are processed sequentially and a thousand of them cannot geocode inside 30 seconds. This is handled rather than hidden: the addresses already processed keep their results, every remaining address is reported with the deadline error, and `total` still equals the number you submitted, so you can see exactly how far the batch got. Measured: a 40-address batch against a provider answering in 1.2 s returned in 30.0 s with 24 results and 16 deadline errors, `row_index` 0 through 39 intact.
- **A disconnected client** stops the work immediately. Measured: aborting 4 s into a 30-address batch produced zero further provider calls. No response is written, because there is nobody to write to — and nothing further is spent on a result that would be discarded.

If you are processing a large batch, or working against slow providers, split it into smaller requests sized to finish inside the deadline.

A separate, shorter bound applies before the handler runs at all: `headersTimeout` closes a connection whose header block has not arrived within 10 seconds, answering `408 Request Timeout`. It is enforced by a sweep running every second, so the observed close lands at 10.0–11.0 s. This is about the client's sending speed rather than the service's processing speed, and the two limits do not compose — a request that arrives promptly gets the full 30-second deadline regardless.

---

<a id="troubleshooting"></a>

## Troubleshooting

### Error classification

```mermaid
flowchart TB
    subgraph Sources["Four stage sources"]
        S1["parseAddress<br/>stage: parsing"]
        S2["validateAddress<br/>stage: validation"]
        S3["normalizeAddress<br/>stage: normalization"]
        S4["geocodeAddress<br/>stage: geocoding"]
    end

    subgraph Tokens["Seven error_type tokens"]
        T1["parse_error"]
        T2["invalid_state"]
        T3["invalid_zip"]
        T4["missing_component"]
        T5["normalization_error"]
        T6["geocoding_error"]
        T7["geocoding_no_match"]
    end

    subgraph Statuses["HTTP status mapping"]
        H200["200<br/>request processed,<br/>errors in the body"]
        H400["400 malformed request"]
        H413["413 too large"]
        H415["415 wrong media type"]
        H500["500 internal failure<br/>or not_ready"]
        H404["404 unmatched route<br/>router boundary only"]
    end

    S1 --> T1
    S2 --> T2
    S2 --> T3
    S2 --> T4
    S3 --> T5
    S4 --> T6
    S4 --> T7

    T1 --> H200
    T2 --> H200
    T3 --> H200
    T4 --> H200
    T5 --> H200
    T6 --> H200
    T7 --> H200

    RQ["Request-level failure<br/>before any stage runs"] --> H400
    RQ --> H413
    RQ --> H415
    RQ --> H500
    RT["No method and path match"] --> H404
```

*Source: Technical Specification §6.3.3.4.*

### The seven error tokens

| `error_type` | `stage` | Cause | Resolution |
|--------------|---------|-------|------------|
| `parse_error` | `parsing` | The value was empty, or it did not split into exactly four comma-separated components — for example `"123 Main St ,Mansfield,OH"`, which has three. | Send the value as `street ,city,state, zip`. A comma inside a component is indistinguishable from a separator, so remove it or send the components already separated. |
| `invalid_state` | `validation` | The state is not two alphabetic characters — `"Ohio"` rather than `"OH"`. | Use the two-letter postal abbreviation. |
| `invalid_zip` | `validation` | The ZIP does not match `^\d{5}(-\d{4})?$` — too few digits, letters, or a malformed add-on. | Send five digits, or five digits plus a hyphen and four digits. A stray quote character from a naive CSV split is a common cause; see [Data Contract](#data-contract). |
| `missing_component` | `validation` | Four components were present but one was blank after trimming — for example `"123 Main St , ,OH, 44904"`. | Supply all four. The message names which one is missing. |
| `normalization_error` | `normalization` | Normalization could not run on the parsed components. Unreachable through the HTTP endpoints, because validation already guarantees four non-empty strings; it is the defensive classification for a direct call with a malformed argument. | Pass a `ParsedAddress` whose four members are strings. |
| `geocoding_error` | `geocoding` | No provider answered usably. Six distinct causes, listed separately below because their fixes differ. | See the table below. `curl -s http://localhost:8000/ready` diagnoses every configuration case. |
| `geocoding_no_match` | `geocoding` | At least one provider answered and none could place the address. Real for rural and new-construction addresses — dataset row 28, `6072 Possum Run Rd ,Bellville,OH, 44813-9196`, does this against Census, whose upstream response genuinely carries an empty `addressMatches` array. | Confirm the address exists as sent. Try a different provider: coverage differs, and a commercial provider often matches what a free one cannot. |

#### Reading a `geocoding_error`

The message is deliberately terse — provider response text is never echoed into a response body, because it can carry credentials or upstream internals. What you get instead is the provider name plus a stable category token, or, for a configuration problem, the name of the variable to set.

| Message you see | Cause | Resolution |
|-----------------|-------|------------|
| `GEOCODING_PROVIDER is not set. Set it to one of ...` | The variable is unset or blank. There is no default. | Set it. Use `fallback` for the chain — see [Configuration Reference](#configuration-reference). |
| `GEOCODING_PROVIDER is not one of ... Set it to one of those values.` | Unrecognized value. Comparison is exact, so `Census` fails where `census` succeeds. The rejected text is deliberately not repeated back — the value you set is the one to check. | Use one of the five values, lower case. |
| `Every provider failed (google: GOOGLE_MAPS_API_KEY is not configured.)` | Metered provider selected with no credential. The same shape appears for `smartystreets`. | Set the named variable. |
| `Every provider failed (<provider>: upstream_status)` | The provider answered with an error status. Transient statuses were already retried. | Check the provider's status page and your quota. |
| `Every provider failed (<provider>: malformed_payload)` | The provider answered 200 with a body that does not match its documented shape — an unparseable body, missing fields, non-finite coordinates, or an undocumented SmartyStreets precision tier. | Usually transient or a provider-side change. If it persists, the provider's response format may have changed. |
| `Every provider failed (<provider>: unavailable)` | A failure this service could not classify. | Reproduce and check the provider directly. |
| `Normalized address is missing required <fields> for a geocoding query.` | `geocodeAddress` was called directly with an incomplete `NormalizedAddress`. Unreachable through the HTTP endpoints, where validation runs first. | Pass all four of `street_norm`, `city_norm`, `state_norm`, `zip5`. |
| `Processing exceeded the 30000 ms request deadline.` | The request hit the end-to-end deadline. Expected for large batches, since addresses are processed sequentially. | Split the batch. Results completed before the deadline are still in the response — see [Performance Characteristics](#performance-characteristics). |

### Symptoms not tied to a token

| Symptom | Cause | Resolution |
|---------|-------|------------|
| The process exits immediately after `npm start`, printing nothing | The port could not be bound — usually another process holds it | Free the port, or set `PORT` to something else. Nothing is printed by design, so check the status: `npm start; echo "exit=$?"` gives `exit=1`. `ss -lptn 'sport = :8000'` names the holder. |
| The process exits immediately and `PORT` was set from a variable | `PORT` did not resolve to an integer in 0–65535 — an unexpanded template, a stray unit like `8000/tcp`, or a value above the range | Same silent exit status `1`. Print the value you are actually passing: `echo "[$PORT]"`. |
| Nothing printed after `npm start`, and no visible sign of life | Expected. The service writes nothing to standard output. | `curl -s -i http://localhost:8000/health` |
| `404` on a request you believe is right | Method and path must both match. `GET /api/address` is unmatched; the endpoint is `POST`. | Check the method against the endpoint table. |
| `415` with `Content-Type must be application/json` | The header is missing or wrong | Add `-H 'Content-Type: application/json'`. |
| `415` on an upload naming your file | The file part is not a CSV | Send a `.csv` filename, or set the part type: `-F 'file=@data.csv;type=text/csv'`. |
| `413` on a batch you consider small | Either more than 1000 items, or a body over 1048576 bytes | Split the request. The message says which limit was hit. |
| `EBADENGINE` during `npm install` | Node.js older than 24 | Install Node.js 24.19.0 or newer; see [Prerequisites](#prerequisites). |
| Every ZIP fails with `invalid_zip` when reading a CSV yourself | A naive comma split left a quote character on the value | Use an RFC 4180 parser. The failure is worked through in [Data Contract](#data-contract). |
| `/ready` returns `500` while `/health` returns `200` | Dependency problem, not a process problem: `GEOCODING_PROVIDER` unset or unknown, unreadable dataset, or no usable provider in the resolved chain | The `message` names the cause. `"provider":null` means the variable is unset; `"provider":"invalid"` means it holds something outside the five accepted values, and the value itself is not echoed back. |
| `/ready` reports `endpoint_unreachable` for a provider you know exists | The provider's host could not be resolved from this instance: no DNS, an egress policy that blocks it, or a private route that is missing. Configuration is fine; the network path is not. | Resolve the host from inside the container — `getent hosts nominatim.openstreetmap.org`. Check the egress rules and any DNS policy. Selecting a different provider is the immediate workaround. |
| `/ready` takes about 20 seconds to answer, then reports `endpoint_unreachable` | Name resolution is not failing, it is hanging. Each probe waits out its provider's own timeout — Census 10 s then Nominatim 10 s. | Fix the resolver rather than the timeout. A DNS server that accepts queries and never answers produces exactly this. |
| A request returns nothing at all and the connection closes | The client disconnected before the response was written, so the service deliberately wrote nothing — there was no longer anywhere to write it. Provider work stops at the same moment. | Check the calling side's own timeout. If it is below 30 seconds, it will abandon requests this service would have answered. |
| A large batch returns with deadline errors on later rows | Expected. Addresses are processed sequentially and the end-to-end deadline is 30 seconds. | Split the batch. Earlier rows keep their results and `total` still matches what you sent. |
| A batch is slower than expected | One provider round trip per address, sequentially | See [Performance Characteristics](#performance-characteristics). Split the batch so it finishes inside the 30-second deadline. Adding instances raises total throughput, but note the Nominatim caveat in [Running the `nominatim` provider](#running-the-nominatim-provider). |

---

<a id="generating-api-documentation"></a>

## Generating API Documentation

The JSDoc annotations in `server.js` render to a browsable HTML reference:

```bash
npm run docs
```

That runs `jsdoc -c jsdoc.json` and writes to `docs/api/`:

| File | Contents |
|------|----------|
| `docs/api/index.html` | This README, rendered as the home page — `jsdoc.json` sets `opts.readme` to `README.md` |
| `docs/api/module-server.html` | The API reference: all 24 functions, the six type definitions, and the callback |
| `docs/api/server.js.html` | The annotated source, inline comments included |

View it by opening `docs/api/index.html` in a browser, or serve the directory:

```bash
npx --yes http-server@14.1.1 docs/api -p 8080
```

That static server is a convenience, not a project dependency — nothing in `package.json` requires it. The version is pinned for the same reason the two optional Markdown commands below are: an unpinned `npx` invocation resolves to whatever the registry publishes at the moment it runs, which is a different program each time and not one this project has checked.

Two things worth knowing about the build. `jsdoc.json` sets `allowUnknownTags` to `false`, so a malformed or non-standard tag **fails the build** rather than passing silently; the documentation build is the only automated check on annotation quality here. And because the README is the generated home page, editing either `README.md` or `server.js` changes the output — re-run `npm run docs` after either.

Three known limits of the generated copy, all consequences of the default JSDoc template and none of them affecting this document as read in the repository or on GitHub:

- This document's relative links — `server.js`, `geoaddress-50-csv.csv`, `package.json` — are written relative to the **repository root**, which is where the README lives. Rendered into `docs/api/index.html` they resolve relative to `docs/api/` instead and do not open. Read the repository copy to follow them.
- The table-of-contents links do not jump on the generated page. The default template's Markdown renderer emits no heading identifiers, so there is nothing for `#setup-instructions` to target. The same links work on GitHub, which does generate them.
- On `docs/api/module-server.html`, backticks inside JSDoc comments appear as literal backtick characters rather than as inline code, because no Markdown plugin is configured — `jsdoc.json` is kept to the minimum key set. The text is unaffected; only its styling is.

---

<a id="project-structure"></a>

## Project Structure

```text
.
├── README.md                 # this document
├── server.js                 # the service: 24 JSDoc-annotated functions, 6 typedefs, zero runtime dependencies
├── package.json              # engines.node >=24.0.0, the start and docs scripts, jsdoc as the only dependency
├── jsdoc.json                # documentation build: source, destination, README home page, strict tag checking
├── .env.example              # the five configuration options, with empty values
├── .gitignore                # excludes node_modules/, docs/api/, and .env
├── geoaddress-50-csv.csv     # 50 sample records - read-only reference, never modified
└── docs/
    └── api/                  # generated by `npm run docs`, not committed
        ├── index.html        # this README
        ├── module-server.html
        └── server.js.html
```

Eight paths: **six authored files, one pre-existing read-only dataset, and one generated tree.** The six authored files are `README.md`, `server.js`, `package.json`, `jsdoc.json`, `.env.example`, and `.gitignore`; `geoaddress-50-csv.csv` came with the repository and is never modified; `docs/api/` is produced by `npm run docs` and is not committed. There is no `src/`, no build step, and no test harness in this repository.

---

<a id="limitations-and-out-of-scope"></a>

## Limitations and Out of Scope

Deliberately absent. Each of these is excluded by the specification, and none is partially implemented — if you need one, it is work to be added rather than configuration to be found.

| Not supported | Note |
|---------------|------|
| Address autocomplete | No suggestion or type-ahead endpoint |
| Reverse geocoding | Coordinates to address is not offered; the pipeline runs one way |
| Address history and versioning | Nothing is stored, so nothing has a history |
| User authentication | No credential, token, or session is checked. Put an authenticating proxy in front if the service is exposed. |
| Rate limiting | No per-client throttle. The only spacing is the Nominatim adapter's one-request-per-second floor, which protects that provider rather than this service — and which is per-instance, not per-deployment. |
| Caching | Every request re-runs the pipeline, including the provider call. Two identical requests cost two provider calls. The OSMF Nominatim Usage Policy *requires* caching of results, so a deployment using that provider must supply a cache in front of this service or in front of its own Nominatim instance. |
| OpenStreetMap attribution | Not emitted. Nominatim returns a `licence` field, and its usage policy requires attribution to be clearly displayed, but `GeocodeResult` has five specification-fixed keys with no room for it. **A surface presenting Nominatim-derived coordinates to end users must carry OpenStreetMap attribution itself.** Emitting it through the API would need a change to the frozen response contract. |
| Persistent storage | No database. The bundled CSV is read-only sample data, not a store. |
| USPS standardization | Normalization folds case, collapses whitespace, and splits the ZIP. It does not correct, verify, or CASS-certify deliverability. |
| Message queues | Batches are processed inside the request, synchronously. There is no asynchronous submission and no job status endpoint. |
| International addresses | The validator requires a two-letter US state and a US ZIP pattern. Non-US addresses fail validation. |
| PO Box and APO/FPO addresses | Not specially handled. They parse if they fit the four-component shape, but no PO Box or military-address logic exists. |

*Source: Technical Specification §1.3.2.*

Two further boundaries that follow from how the service is built rather than from the exclusion list. There is no log output, so request-level observability belongs to the layer in front. And `zip4` is preserved but never used to refine a geocoding query — provider lookups use `zip5`, because the add-on identifies a delivery segment rather than a coordinate.

---

<a id="references"></a>

## References

### Specification sections

| Section | Subject |
|---------|---------|
| §1.1.2 | The four data-quality characteristics the pipeline addresses |
| §1.3.2 | Excluded capabilities, mirrored in [Limitations and Out of Scope](#limitations-and-out-of-scope) |
| §2.1.1 | Feature catalog F-001 through F-008 |
| §2.1 F-004 | Expected data elements — the parsed components |
| §2.1 F-005 | Validation rules — required components, state code, ZIP pattern |
| §2.1 F-006 | Normalization output schema |
| §2.1 F-007 | Geocoding output schema |
| §2.1 F-008 | Error schema and the seven error types |
| §6.3.2.2 | HTTP endpoint surface |
| §6.3.2.3 | Nominatim User-Agent identification |
| §6.3.2.5 | Request limits: batch size, CSV rows, request timeout |
| §6.3.3.2 | Pipeline stage model and the composed result |
| §6.3.3.3 | Batch lifecycle |
| §6.3.3.4 | HTTP status mapping and the 200-with-domain-error convention |
| §6.3.4.1 | Provider configuration matrix |
| §6.3.4.2 | Provider fallback order |
| §6.3.4.3 | Environment variables and valid provider values |
| §6.3.4.5 | Common provider result contract |
| §6.3.5.1 | Retry configuration |
| §6.3.5.3 | Health and readiness probe criteria |
| §6.3.7.1 | Performance budget |
| §7.2.1 | Programmatic interaction boundary |
| §7.2.2 | Authoritative endpoint surface |
| §7.2.3 | Request lifecycle; no graphical interface |
| §8.1.1.1 | Deployment platform, region, resources, recovery |
| §8.1.2.3 | Local development target, which fixes the default port |
| §8.3.2.1 | Base image strategy and build optimizations |
| §8.3.3.1 | Image naming convention and tagging strategy |

### Repository artifacts

| Artifact | Role |
|----------|------|
| [`server.js`](server.js) | The service, and the subject of [Code Walkthrough](#code-walkthrough) |
| [`geoaddress-50-csv.csv`](geoaddress-50-csv.csv) | 50 sample records, SHA256 `567f4fcdad09066b8a0ebc43b3082fa938edb1427fe82e8269b5c45574e4f92a`, read-only |
| [`.env.example`](.env.example) | Configuration template, five options, no values |
| [`package.json`](package.json) | Runtime floor, scripts, the single development dependency |
| [`jsdoc.json`](jsdoc.json) | Documentation build configuration |

### Runtime endpoints called

These are the hosts the service issues requests to, not documentation links — fetching one directly in a browser answers with a provider error rather than a reference page, because each expects a query and, for the metered two, a credential. The documentation that describes their behaviour is in [External policy and reference material](#external-policy-and-reference-material) below.

| Provider | Endpoint used |
|----------|---------------|
| US Census | `https://geocoding.geo.census.gov/geocoder/locations/onelineaddress` |
| Nominatim | `https://nominatim.openstreetmap.org/search` — see [Running the `nominatim` provider](#running-the-nominatim-provider) for the obligations that come with it |
| Google Maps | `https://maps.googleapis.com/maps/api/geocode/json` |
| SmartyStreets | `https://us-street.api.smarty.com/street-address` |

All four hosts are compiled in as module constants and none is configurable, so no user input and no environment value can redirect a provider call.

<a id="external-policy-and-reference-material"></a>

### External policy and reference material

| Source | Bears on |
|--------|----------|
| OSMF Nominatim Usage Policy | User-Agent identification, aggregate rate limits, caching, attribution, and running a private instance — see [Running the `nominatim` provider](#running-the-nominatim-provider) |
| Google Geocoding API status codes | Which statuses are retried: `UNKNOWN_ERROR` only, the one Google documents as possibly succeeding on a second attempt |
| Google Geocoding API `location_type` | The ordered categories behind the `google` confidence mapping |
| Smarty US Street API `metadata.precision` | The documented tier set `Unknown`, `Zip5`–`Zip9`, `Street`, `Parcel`, `Rooftop` |
| Smarty geocoding accuracy guidance | Why `Parcel` is mapped to `approximate` rather than `exact` |
