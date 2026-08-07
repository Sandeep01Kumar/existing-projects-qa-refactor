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
    - [The runtime version is a security control](#the-runtime-version-is-a-security-control)
6. [Setup Instructions](#setup-instructions)
    - [Supply chain and reproducibility](#supply-chain-and-reproducibility)
7. [Quick Start](#quick-start)
8. [API Documentation](#api-documentation)
    - [Responses the application does not write](#responses-the-application-does-not-write)
9. [Data Contract](#data-contract)
10. [Code Walkthrough](#code-walkthrough)
11. [Configuration Reference](#configuration-reference)
    - [How many upstream calls one address costs](#how-many-upstream-calls-one-address-costs)
    - [Privacy and data sharing](#privacy-and-data-sharing)
    - [Running the `nominatim` provider](#running-the-nominatim-provider)
12. [Deployment](#deployment)
    - [Mandatory edge controls](#mandatory-edge-controls)
    - [Resource envelope](#resource-envelope)
    - [Sizing platform concurrency](#sizing-platform-concurrency)
13. [Observability and Health](#observability-and-health)
14. [Performance Characteristics](#performance-characteristics)
15. [Troubleshooting](#troubleshooting)
16. [Generating API Documentation](#generating-api-documentation)
    - [What the post-processing step does](#what-the-post-processing-step-does)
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

Five endpoints in front, one pipeline in the middle, four interchangeable providers behind. There is no database, no cache, and no queue — a request is answered from the data it carries plus **at least one and at most seven** upstream geocoding calls, depending on the configured provider and how many of those calls fail. [How many upstream calls one address costs](#how-many-upstream-calls-one-address-costs) gives the exact arithmetic; [Privacy and data sharing](#privacy-and-data-sharing) says which providers may see the address and what they may retain. The absence of a cache is worth noting rather than glossing: it means repeat traffic reaches the providers every time, which matters for the metered ones and is an explicit obligation for [`nominatim`](#running-the-nominatim-provider).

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
    SEL -.->|"resolved chain and its credentials<br/>for the readiness probe"| E5
```

**Nothing fans out, but the chain does walk.** `geocodeAddress` never calls providers concurrently: `selectProvider` resolves `GEOCODING_PROVIDER` to a chain — one provider for the four named values, or Census then Nominatim then Google for `fallback` — and walks it in order, stopping at the first provider that returns a match. The four edges above are the five configurable outcomes, not four concurrent calls.

That is **not** the same as "one call per address", and the difference matters for both cost and disclosure: a chain link that fails is retried on its own budget, and a chain link that answers with no match hands on to the next. So the same normalized address can reach up to three different companies and cost up to seven upstream requests. See [How many upstream calls one address costs](#how-many-upstream-calls-one-address-costs) for the arithmetic, and [Privacy and data sharing](#privacy-and-data-sharing) for who sees what.

`/ready` is drawn against both of the things it actually checks, the dataset and the resolved provider chain; see [`GET /ready`](#api-documentation) for what that verdict does and does not cover.

*Source: Technical Specification §7.2.1 (programmatic interaction boundary), §6.3.1.1 (integration architecture), §6.3.4.2 (provider fallback order), §6.3.4.3 (provider selection).*

---

<a id="prerequisites"></a>

## Prerequisites

| Requirement | Version | Why this version |
|-------------|---------|------------------|
| Node.js | **exactly 24.19.0 LTS ("Krypton") or a later 24.x patch** | A security floor, not a preference — see [The runtime version is a security control](#the-runtime-version-is-a-security-control) below. The service also uses the global `fetch` and `AbortSignal.timeout`, which need a modern runtime. |
| npm | **11.17.0** | Ships with Node.js 24.19.0. Installs the one development dependency. |

Check what you have before going further:

```bash
node --version   # v24.19.0
npm --version    # 11.17.0
```

An older Node.js line prints an `EBADENGINE` warning during `npm install` and may fail at runtime. There is nothing else to install — no database, no message broker, no Python toolchain.

Network access is needed only for geocoding. The parse, validate, and normalize stages are entirely local.

<a id="the-runtime-version-is-a-security-control"></a>

### The runtime version is a security control

**Read this before deploying.** `package.json` declares `"engines": { "node": ">=24.0.0" }`. That range is satisfied by Node.js releases carrying publicly disclosed, remotely reachable vulnerabilities that directly affect this service, so **the manifest range is not a safe deployment target and must not be treated as one**. Pin the runtime externally — in your image tag, your platform's runtime setting, and your version manager — to **24.19.0 or a later 24.x patch**.

Two disclosures are the reason, and both land squarely on code paths this service exercises on unauthenticated input:

| Advisory | Rating | Fixed in | Why it matters *here* |
|----------|--------|----------|-----------------------|
| **CVE-2026-21717** — V8 hashes integer-like strings to their numeric value, so hash collisions in V8's internal string table are predictable. Crafted input forces mass collisions and degrades the process. Disclosed in the March 24, 2026 security releases. | Medium | **24.14.1** | The documented trigger is an HTTP handler that calls `JSON.parse()` on a request body. That is exactly what `readJsonBody` does, on unauthenticated input, for `POST /api/address` and `POST /api/addresses`. The published guidance is explicit that edge rate limiting does **not** fully mitigate it, because a small number of large crafted payloads suffices — and this service imposes **no inbound body-size limit of its own** ([Request limits](#request-limits)), so its 1000-address limit reduces the blast radius but does not close the hole. Only the patched runtime does, and an edge body-size limit is a deployment prerequisite here rather than an optimization ([Mandatory edge controls](#mandatory-edge-controls), row 3). |
| **The July 29, 2026 security releases** — 11 CVEs, three rated High. Two are HTTP/2 flaws (retained header blocks evading `maxSessionMemory`, and a heap use-after-free); one is a Permission Model escape. The batch also fixed HTTP header-count handling in which Node.js could omit headers beyond `maxHeadersCount` from `req.headers` and `req.rawHeaders` while still using them internally for message framing — a request-desynchronization hazard for forwarding proxies. | up to High | **24.18.1** | This service is designed to run behind a reverse proxy (see [TLS termination](#tls-termination)), which is precisely the topology the header-framing desync affects. Anything below 24.18.1 carries it. |

Node.js **24.19.0** is the current patched Active LTS release, the version this documentation was written against, and the runtime **every executed request and response shown in this document was captured on**. Because `24.19.0 > 24.18.1 > 24.14.1`, it carries both sets of fixes.

One table in this document was **not** produced on it, and it says so where it appears: the hostile-payload table in [Request limits](#request-limits) reports heap measurements taken on **Node 22**. It is labelled rather than silently mixed in, because a memory figure belongs to the runtime that produced it — V8's allocation and collection behavior differs across major versions, so read that one as the runtime it names and treat it as indicative rather than exact on 24.19.0. Every other measured figure here — response sizes, status codes, timings, bodies, and the peak-working-set figures in [Resource envelope](#resource-envelope) — comes from 24.19.0.

One nearby advisory that does **not** apply, stated so you do not have to guess: the July batch fixed a `dns.resolveAny()` abort on replies carrying more than 256 A records. This service never calls `resolveAny`, and in fact performs no DNS resolution of its own at all — it imports `node:http`, `node:fs`, `node:path` and `node:url` only, and leaves name resolution to `fetch` — so that specific issue is not reachable through this code. Upgrade anyway for the other ten.

**Why the manifest is not simply narrowed to `>=24.19.0 <25`.** The `engines.node` literal is fixed by this project's authoring specification and is out of scope for change here, so the floor is enforced *outside* the manifest instead: by this section, by the version-pinned and digest-pinned base image in [Container build](#container-build), and by the runtime setting in [Managed platform](#managed-platform). Verify it in your own pipeline rather than trusting the manifest — `node --version` before the service starts is the cheapest check available. If you are able to change the manifest in your fork, narrowing it to `>=24.19.0 <25` is the better fix and makes `npm install` enforce the floor for you.

Source: `package.json`; `server.js` `readJsonBody`. Advisory references are listed under [External policy and reference material](#external-policy-and-reference-material).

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

It is a development dependency used to render the API reference; **the service itself has no runtime dependencies**. So this step belongs to *documentation work only* — running the service needs no `npm install` at all, and a deployment image should not contain one. `npm install --omit=dev` would produce an empty `node_modules` while still contacting the registry to resolve the dev tree's metadata, which is a network dependency and a supply-chain surface bought for nothing; see [Supply chain and reproducibility](#supply-chain-and-reproducibility) and [Container build](#container-build).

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
GEOCODING_PROVIDER=census      # no credential needed — the recommended value
GEOCODING_PROVIDER=fallback    # the chain: Census, then Nominatim, then Google
```

`census` and `nominatim` need no credential, so `fallback` starts with `GEOCODING_PROVIDER` alone: the chain reaches Google only when both free providers fail to resolve an address, and it reports `geocoding_error` for that address if `GOOGLE_MAPS_API_KEY` is unset when it gets there. Setting the key is what turns the third link on. Note that `fallback` includes the `nominatim` leg, so before deploying either value read [Running the `nominatim` provider](#running-the-nominatim-provider) — the public OpenStreetMap instance is not a lawful target for this service, and `census` alone is the setting that needs nothing else.

> **⚠ Before you choose `nominatim` or `fallback`, read [Running the `nominatim` provider](#running-the-nominatim-provider).** Both values reach the public OpenStreetMap Nominatim instance, and this service cannot satisfy that instance's usage policy — it has no cache and paces per process rather than per deployment. Both values are therefore **not deployable against the public endpoint**, which makes `census` the right choice for most deployments. `GEOCODING_PROVIDER` is validated, not filtered: the service will start and run with either value because the specification enumerates them, so nothing in the code will stop you.

> **⚠ `.env` is *not* excluded by `.gitignore`, and it will hold your credentials.** This repository's `.gitignore` contains exactly two patterns, `node_modules/` and `docs/api/`, so a `.env` you create in the repository root is an untracked file that `git add .` will happily stage. Keeping it out of history is therefore **your** responsibility, and there are three ways to discharge it, in descending order of preference:
>
> 1. **Do not create the file here at all.** Export the values, or let your process manager, container runtime, or platform secret store supply them — see the options below. This is the only approach with nothing to leak.
> 2. **Keep the file outside the working tree** and point Node at it: `node --env-file=/etc/geocoding/geocoding.env server.js`. A path outside the repository cannot be staged from it.
> 3. **If you do create `./.env`,** add it to your global gitignore (`git config --global core.excludesFile`) or to `.git/info/exclude`, which is local to your clone and not committed. Do not add it to this repository's `.gitignore`: that file's contents are fixed by the project plan.
>
> `.env.example` itself holds only empty placeholders, is safe to commit, and must stay committed.

> **⚠ `package-lock.json` is the other file `git add .` will stage.** It is not a credential, so it is a hygiene problem rather than a leak, but it has the same shape: the `npm install` in step 2 writes one, and the two-pattern `.gitignore` does not exclude it either. That is deliberate — the repository ships without a lockfile, for the reasons and with the consequences set out in [Supply chain and reproducibility](#supply-chain-and-reproducibility). Either commit it as a **reviewed** lockfile if you are authorized to, which is the better answer, or keep it out of history the same way as `.env`: `.git/info/exclude` or your global excludes file, never this repository's `.gitignore`.

The service reads configuration from the process environment and nothing else — it does not open `.env`, because it has no runtime dependencies and no dotenv loader. Choose one of these:

```bash
# A. Export the values in your shell. Nothing is written to disk.
export GEOCODING_PROVIDER=census
npm start

# B. Let Node read a KEY=value file with its own built-in flag.
node --env-file=.env server.js
```

**Do not source `.env` with the shell.** A line such as `set -a; . ./.env; set +a` does not read the file as key/value pairs — `.` executes it as a shell script, so a value containing `$(…)`, backticks, or a `;` runs as a command with your privileges. That turns a configuration file, which is exactly the kind of file that gets pasted around and pulled from a colleague or a wiki, into an execution vector. `node --env-file` parses `KEY=value` and evaluates nothing.

Note that option B replaces `npm start`, because `npm start` runs `node server.js` without the flag and therefore does not read `.env`. For anything beyond a local machine, prefer a platform secret store injecting real environment variables over any file at all — see [Deployment](#deployment).

### 4. Start the service

```bash
npm start          # equivalently: node server.js
```

The service process **writes nothing to standard output or standard error** when it starts. That is deliberate — it emits no log line the specification does not call for — so confirm it is live with the request below rather than by waiting for a startup message that will never arrive. One caveat about what you will see: `npm start` prints npm's own two lifecycle lines, `> address-geocoding-service@1.0.0 start` and `> node server.js`, before handing off. That output is npm's, not the service's; `node server.js` prints nothing at all. Measured: 59 bytes on stdout from `npm start`, all of it npm's banner, and 0 bytes from the process itself on either stream.

**Know what you have just started.** The listener binds every interface, not just loopback, and the service has no authentication and no rate limiting of its own — so on your own machine this is fine, and on a shared or network-reachable host it is not until something restricts who can reach the port. [Local operation](#local-operation) shows the two wildcard listeners as measured, and [Mandatory edge controls](#mandatory-edge-controls) row 9 is the control.

### 5. Verify

```bash
curl -s -i http://localhost:8000/health
```

Real response:

```http
HTTP/1.1 200 OK
Content-Type: application/json
Content-Length: 15
Cache-Control: no-store
X-Content-Type-Options: nosniff
Date: Thu, 06 Aug 2026 21:40:21 GMT
Connection: keep-alive
Keep-Alive: timeout=5

{"status":"ok"}
```

`Cache-Control: no-store` and `X-Content-Type-Options: nosniff` accompany every response this service writes, whatever its status — see [Response headers](#response-headers).

Then confirm the dependencies the service reads — the dataset, and a configured provider with the credentials it needs:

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

<a id="supply-chain-and-reproducibility"></a>

### Supply chain and reproducibility

This applies to the **documentation build only**. The service has zero runtime dependencies, so nothing in this subsection touches the code path that serves requests — which is also the single largest thing working in your favour here.

**What is and is not reproducible, stated plainly.** `package.json` pins the one direct dependency exactly, at `jsdoc@4.0.5`. It does **not** pin that package's own dependencies, and **this repository intentionally ships no `package-lock.json`** — the lockfile is excluded by the project plan that governs these files. Two consequences follow, and neither should be discovered later:

- **A fresh `npm install` can produce a different tree than the one measured here.** JSDoc's transitive dependencies are declared as ranges, so they resolve to whatever satisfies them on the day you install. The closure measured for this documentation was **30 packages** (31 lines from `npm ls --all --parseable`, counting the project root). Yours may differ.
- **`npm ci` and `npm audit` do not work on the repository as cloned.** Both read a lockfile. Measured on a fresh clone: `npm ci` exits 1 with `code EUSAGE`, and `npm audit` exits 1 with `code ENOLOCK`. Any pipeline step that assumes either is available will fail there, and that is a property of the repository rather than a misconfiguration on your side. **Both start working the moment you install**, because `npm install` writes a `package-lock.json` locally — measured on the same manifest, `npm ci` then exits 0 with `added 30 packages` and `npm audit --audit-level=low` exits 0 with `found 0 vulnerabilities`. Read that carefully rather than as reassurance: a green audit after your own install describes a tree *you* resolved on the day you resolved it and that nobody reviewed, which is a weaker statement than the same command against a committed lockfile. It is also why a pipeline can appear to work locally and fail on a clean checkout, and why the lockfile that made it pass should not be committed unreviewed.

**What was verified, and how.** With the 30-package closure installed on Node 24.19.0, `npm audit --audit-level=low` reported **0 vulnerabilities**. That is a point-in-time result for one resolved tree, not a standing guarantee for the tree you will resolve — which is exactly why the procedure below is a per-build obligation and not a one-time check.

**Two packages in that closure clear their advisories with no version margin at all, which is what makes the re-audit a real obligation rather than a formality.** A clean audit here does not mean the tree is comfortably clear; it means the resolved versions happen to be the first releases that are clear:

| Package | Resolved version | Advisory | Fixed in | Margin |
|---------|------------------|----------|----------|--------|
| `underscore` | 1.13.8 | CVE-2026-27601, High | **1.13.8** | **none** — the resolved version *is* the fix |
| `linkify-it` | 5.0.2 | CVE-2026-59887, High | **5.0.2** | **none** — same |

Read that together with the two facts above it: the ranges are floating, and no lockfile is committed. So `npm install` resolving one patch release lower on some future day is enough to turn a green audit red, and nothing in this repository would prevent it or record that it happened. Three things follow, and none of them is alarming on its own:

- **Re-audit on a cadence, not once.** Treat a passing audit as valid for the tree in front of you on the day you resolved it. Re-run it on every build, and additionally on a schedule if a build is infrequent, because an advisory published tomorrow applies to the tree you installed yesterday.
- **Record what you resolved.** `npm ls --all` output kept with the build is what makes the difference between "we were clear" and "we believe we were clear" — step 3 of the procedure below exists for this.
- **Nothing in this closure runs when the service runs.** All 30 are `devDependencies` of the documentation generator; `package.json` declares no runtime dependencies and `server.js` imports only `node:` builtins, so no package here is loaded by a process serving requests. That bounds the impact of any of this to the machine that builds documentation — it does not make the re-audit optional, because that machine is a real machine with real credentials nearby, which is what step 1 of the procedure below is about.

**The procedure to follow, given no lockfile:**

| # | Step | Why |
|---|------|-----|
| 1 | Build documentation in an **isolated environment with no secrets present** — no `GOOGLE_MAPS_API_KEY`, no SmartyStreets credentials, no cloud tokens. | An install runs third-party code paths you did not review. Anything not in the environment cannot be exfiltrated from it. |
| 2 | Install with **`npm install --ignore-scripts`**. | Lifecycle scripts (`preinstall`, `install`, `postinstall`) execute arbitrary code from every package in the tree at install time. Disabling them removes the single largest install-time execution surface. JSDoc's tree does not need them to render documentation. |
| 3 | **Independently verify registry integrity and advisories on every build** — resolve the tree, then check it against an advisory source that does not depend on a lockfile. Record the resolved versions with `npm ls --all` as the build's provenance. | With no lockfile, "it was clean last time" carries no information about this time. Recording the resolved tree is what makes an after-the-fact investigation possible. |
| 4 | **Never install dependencies in the runtime image.** | The runtime needs none — see [Container build](#container-build), where the install step is deliberately absent. An image with no `node_modules` has no dependency supply chain to attack. |
| 5 | Do not treat `npx`-invoked tooling as pinned. | Pinning `http-server@14.1.1` pins the top level only; its transitives still resolve fresh. Fine for an optional local preview, not for a build step. |

```bash
# The documentation build, as it should be run.
npm install --ignore-scripts
npm ls --all          # record this output as the build's provenance
npm run docs
```

**If you can authorize it, commit a reviewed lockfile instead.** A committed `package-lock.json` is the better answer to all of this: it makes the tree byte-reproducible, re-enables `npm ci`, and makes `npm audit` work. It is excluded here by the governing project plan rather than on technical grounds, so if your fork is not bound by that constraint, adding one supersedes steps 1 through 3 above.

Source: `package.json`; `.gitignore`. Measured on Node 24.19.0 with npm 11.17.0.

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
    "confidence": null,
    "match_type": "unknown"
  },
  "errors": []
}
```

Read it left to right through the pipeline: `raw_value` is what you sent, `parsed` is the four components recovered from it, `normalized` is the comparable form, `geocode` is the coordinate the provider returned, and `errors` is empty because all four stages completed.

`confidence` is `null` and `match_type` is `unknown` because **Census publishes no match-quality signal at all** — not because the match is poor. Its `locations/onelineaddress` response carries a coordinate and a matched address and nothing that rates either, so the two fields report absence rather than a number this service would have had to invent. Providers that do publish quality signals populate them; [How `confidence` and `match_type` are derived](#how-confidence-and-match_type-are-derived) gives the per-provider mapping.

*Source: `geoaddress-50-csv.csv`:L2 supplied the address; the response was captured from a running service on Node.js 24.19.0.*

---

<a id="api-documentation"></a>

## API Documentation

Five endpoints, no more. Every response this service *writes* is JSON and carries `Content-Type: application/json`. A small set of responses on this port are written by Node's HTTP parser before the application ever sees the request, and none of those is JSON; they are enumerated, as measured, under [Responses the application does not write](#responses-the-application-does-not-write).

| Endpoint | Method | Request `Content-Type` | Purpose |
|----------|--------|------------------------|---------|
| `/api/address` | POST | `application/json` | Single address processing |
| `/api/addresses` | POST | `application/json` | Batch processing, 1000 addresses maximum |
| `/api/upload` | POST | `multipart/form-data` | CSV file upload processing |
| `/health` | GET | not applicable | Liveness probe |
| `/ready` | GET | not applicable | Readiness probe |

*Source: Technical Specification §7.2.2, stated identically at §6.3.2.2.*

<a id="response-headers"></a>

### Response headers

Every response written by the application carries these four, on every status code:

| Header | Value | Why |
|--------|-------|-----|
| `Content-Type` | `application/json` | Every body is JSON. No charset parameter, because JSON is defined as UTF-8. |
| `Content-Length` | byte length of the body | Every response is fully buffered before it is written; nothing is chunked. |
| `Cache-Control` | `no-store` | Request and response bodies carry postal addresses and precise coordinates. Without an explicit directive an intermediary or client may retain a `200`, so this is what keeps location data out of shared caches and on-disk histories. Applied to errors too — a `400` body names the address that failed. |
| `X-Content-Type-Options` | `nosniff` | Several bodies reflect caller-supplied text (`raw_value`, and the unmatched target in a `404`). Without this a browser may disregard `application/json` and re-interpret the body as a type of its own choosing. |

*Source: `server.js` `sendJson`.*

**Two of those four are additions, and that is stated rather than glossed.** `Content-Type` and `Content-Length` describe the body and are implied by the response contract. `Cache-Control` and `X-Content-Type-Options` are **not named anywhere in the governing specification** — they were added on the security grounds given in the table, and they widen the response surface the specification fixes. They are documented here, in `server.js` `sendJson`, and in the Nginx listing under [TLS termination](#tls-termination) precisely so the addition is visible to whoever owns that contract: keeping them is a deliberate decision to be ratified or reversed by a specification amendment, not an implementation detail. Removing them would reintroduce the two exposures the table describes, so nothing in this repository removes them silently.

<a id="responses-the-application-does-not-write"></a>

#### Responses the application does not write

Not every response on this port comes from this application. Node's HTTP parser answers some requests itself, before any handler runs, and those responses bypass `sendJson` entirely — so **none of them is JSON, none carries `Content-Type: application/json`, and none carries the two security headers above.** Each row below was measured against the running service over a raw TCP socket, because `curl` cannot emit most of these request shapes:

| # | Trigger | Response, as measured | Code |
|---|---------|-----------------------|------|
| 1 | The client does not finish sending its request inside the deadline — a stalled body, or a header block that never terminates. | `HTTP/1.1 408 Request Timeout` + `Connection: close`. **51 bytes**, no body, no `Date`. Observed at 31.26 s, inside the documented `(30 s, 35 s]` window; the full distribution is in [Request limits](#enforcement-granularity-of-the-receiving-half). | `408` — outside the catalogue |
| 2 | A method token the parser will not accept: an unknown token such as `FROBNICATE`, a lowercase `get`, or a 64-character token. | `HTTP/1.1 400 Bad Request` + `Connection: close`. **47 bytes**, no body, no `Date`. | `400` — in the catalogue, but not the application's `400` shape |
| 3 | An HTTP/1.1 request with no `Host` header. | `HTTP/1.1 400 Bad Request` + `Connection: close` + `Date` + `Transfer-Encoding: chunked`, then the empty chunk `0\r\n\r\n`. **117 bytes** — the same status as row 2 in a different shape. | `400` — in the catalogue, third shape |
| 4 | A header block over the runtime's own `http.maxHeaderSize`, which is **16 KiB** on Node.js 24.19.0: one header line of 16 KB or more, or a request target of 64 KB. | `HTTP/1.1 431 Request Header Fields Too Large` + `Connection: close`. **67 bytes**, no body. Measured `200` at 8 KB and `431` at every size from 16 KB through 64 KB. | **`431` — outside the catalogue** |
| 5 | A header block *far* over that limit — 80 KB and beyond. | **Non-deterministic**, and stated that way because it measures that way: the `431` is written, but its delivery races the socket teardown while the rest of the request sits unread. Repeated trials at 100 KB delivered it 5 times out of 6; at 512 KB the split moved between runs, 2 of 4 and then 1 of 4. Every other attempt read **zero bytes** — connection gone, nothing to parse. Depend on neither outcome. | `431`, or no response |

Three consequences worth planning for rather than discovering:

- **`431` is not in the application's status catalogue, so a monitoring rule derived from that catalogue will not expect it.** The five codes in [HTTP status codes](#http-status-codes) are frozen by the governing specification and describe what a *matched endpoint* returns. `408` and `431` come from the runtime beneath it. Allow for both — and for row 5's empty response — in any alert that treats an unfamiliar status as an incident.
- **Two of these are a `400` that does not look like the application's `400`.** Rows 2 and 3 carry no JSON body, so a client that parses every `400` as `{"message": …}` fails on them. They are only reachable by a malformed request, but a misbehaving client or an intermediary is exactly what produces one.
- **This process cannot put the two security headers on any of them**, because none reaches `sendJson`. The proxy in front is the only component positioned to, which is why the listing under [TLS termination](#tls-termination) uses `add_header … always` rather than a plain `add_header`.

**Why none of these is intercepted.** Rows 1 and 4 exist because the runtime enforces `requestTimeout` and `maxHeaderSize` itself — the service passes one transport setting, `requestTimeout` 30000 ms, and Node derives `headersTimeout` from it, so both read 30000 ms on the created server. Rows 2 and 3 are rejected by the parser before a request object exists at all, so there is nothing for a handler to be called with. Taking any of them over would mean re-implementing message framing and timeout enforcement in application code, replacing a runtime-maintained guarantee with a hand-rolled one for the sake of the response format on requests that were never well formed. They are documented instead.

One neighbouring parser behaviour, recorded because it is the sort of thing a proxy chain cares about: a request carrying **two `Host` headers** is *not* rejected — it answers `200` with the complete application header set. Nothing here reads `Host` (routing compares the method and the raw path, nothing else), so the duplicate has no effect on this service. It matters only if something upstream of this process routes on it.

*Source: `server.js` `startServer`, `sendJson`. Every figure above is a raw-socket measurement against the running service on Node.js 24.19.0, byte counts included.*

### Request lifecycle

```mermaid
sequenceDiagram
    participant Client
    participant routeRequest
    participant processAddress
    participant Provider as Geocoding provider
    participant sendJson

    Client->>routeRequest: POST /api/address {"address": "..."}
    routeRequest->>routeRequest: compare method and raw target byte for byte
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

<a id="post-apiaddress"></a>

### `POST /api/address`

Processes one address.

- **Method and path**: `POST /api/address`
- **Request `Content-Type`**: `application/json`
- **Request schema**: `{"address": string}` — the raw address value, four comma-separated components
- **Success response**: `200` with one `AddressResult` at `row_index` 0
- **Error responses**: `400` when the body is empty, is not valid JSON, or has no string `address` property; `415` when the `Content-Type` is not `application/json`; `500` on an unexpected internal failure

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

<a id="post-apiaddresses"></a>

### `POST /api/addresses`

Processes a batch and returns per-item results plus an aggregate count.

- **Method and path**: `POST /api/addresses`
- **Request `Content-Type`**: `application/json`
- **Request schema**: `{"addresses": string[]}` — at most 1000 entries
- **Success response**: `200` with `{total, succeeded, failed, results, errors}`, where `results` holds one `AddressResult` per input in request order and `errors` is every structured error across the batch, flattened
- **Error responses**: `400` when `addresses` is missing or is not an array of strings; `413` when the batch holds more than 1000 addresses; `415` on a wrong `Content-Type`; `500` on an unexpected internal failure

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
    Received --> SizeValidated: count items or rows while reading
    SizeValidated --> Accepted: 1000 or fewer items or rows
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

<a id="post-apiupload"></a>

### `POST /api/upload`

Processes a CSV file.

- **Method and path**: `POST /api/upload`
- **Request `Content-Type`**: `multipart/form-data` with a boundary parameter
- **Request schema**: **exactly one** file part whose filename ends in `.csv` (or whose part `Content-Type` is `text/csv`), containing a header row with an `address` column and at most 1000 data rows. Every part must carry `Content-Disposition`, the body must end with its closing delimiter, and the file content must be valid UTF-8 — the framing is validated rather than searched, so a truncated or ambiguous upload is refused instead of processed as though it were whole
- **Success response**: `200` with the same aggregate shape as the batch endpoint; `row_index` counts data rows from zero, excluding the header
- **Error responses**: `400` when the CSV is empty, has no `address` column, or has invalid RFC 4180 quoting, and when the multipart framing is malformed — no closing delimiter, a part whose header block is unterminated or lacks `Content-Disposition`, more than one file part, or content that is not valid UTF-8; `413` when the file holds more than 1000 data rows (blank lines count); `415` when the request is not `multipart/form-data`, the boundary parameter is missing, duplicated, or not a legal boundary token, there is no file part, or the file part is not a CSV; `500` on an unexpected internal failure

Executed request, against the dataset in this repository:

```bash
curl -s -i -X POST http://localhost:8000/api/upload \
  -F 'file=@geoaddress-50-csv.csv'
```

Real response headers. Fifty sequential Census round trips took 6.9 seconds, about 138 ms per address:

```http
HTTP/1.1 200 OK
Content-Type: application/json
Content-Length: 21362
Cache-Control: no-store
X-Content-Type-Options: nosniff
Date: Thu, 06 Aug 2026 21:40:29 GMT
Connection: keep-alive
Keep-Alive: timeout=5
```

Real response body — all 21362 bytes of it, on one line, exactly as it arrives on the wire. Nothing is elided or reformatted, so what you read here is what the endpoint returns for this repository's own dataset. Note what publishing it means: it pairs each of the fifty addresses **already committed** in `geoaddress-50-csv.csv` with the coordinates Census returned for that address, and the coordinate pairing is not in the CSV. If your fork cannot publish that pairing, this block is the one to remove — the aggregate table below it carries everything the example demonstrates.

```json
{"total":50,"succeeded":49,"failed":1,"results":[{"row_index":0,"raw_value":"2763 Bell Rd ,Mansfield,OH, 44904-9759","parsed":{"street":"2763 Bell Rd","city":"Mansfield","state":"OH","zip":"44904-9759"},"normalized":{"street_norm":"2763 BELL RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"9759"},"geocode":{"latitude":40.712957218126,"longitude":-82.613242271636,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":1,"raw_value":"1415 S Lexington Springmill Rd ,Mansfield,OH, 44903-9422","parsed":{"street":"1415 S Lexington Springmill Rd","city":"Mansfield","state":"OH","zip":"44903-9422"},"normalized":{"street_norm":"1415 S LEXINGTON SPRINGMILL RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44903","zip4":"9422"},"geocode":{"latitude":40.718352265865,"longitude":-82.582982614089,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":2,"raw_value":"2713 Lexington Steam Corners Rd ,Mansfield,OH, 44904-9621","parsed":{"street":"2713 Lexington Steam Corners Rd","city":"Mansfield","state":"OH","zip":"44904-9621"},"normalized":{"street_norm":"2713 LEXINGTON STEAM CORNERS RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"9621"},"geocode":{"latitude":40.680398768592,"longitude":-82.610368636167,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":3,"raw_value":"1550 Graham Rd ,Mansfield,OH, 44903-7764","parsed":{"street":"1550 Graham Rd","city":"Mansfield","state":"OH","zip":"44903-7764"},"normalized":{"street_norm":"1550 GRAHAM RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44903","zip4":"7764"},"geocode":{"latitude":40.715947298412,"longitude":-82.59910243121,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":4,"raw_value":"1580 Graham Rd ,Mansfield,OH, 44903-7764","parsed":{"street":"1580 Graham Rd","city":"Mansfield","state":"OH","zip":"44903-7764"},"normalized":{"street_norm":"1580 GRAHAM RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44903","zip4":"7764"},"geocode":{"latitude":40.714949122935,"longitude":-82.599087922928,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":5,"raw_value":"3550 Lindsey Rd ,Mansfield,OH, 44904-9717","parsed":{"street":"3550 Lindsey Rd","city":"Mansfield","state":"OH","zip":"44904-9717"},"normalized":{"street_norm":"3550 LINDSEY RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"9717"},"geocode":{"latitude":40.660204984968,"longitude":-82.602206395763,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":6,"raw_value":"1395 Charolais Dr ,Mansfield,OH, 44903-6931","parsed":{"street":"1395 Charolais Dr","city":"Mansfield","state":"OH","zip":"44903-6931"},"normalized":{"street_norm":"1395 CHAROLAIS DR","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44903","zip4":"6931"},"geocode":{"latitude":40.719927317977,"longitude":-82.629709831709,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":7,"raw_value":"2960 LEXINGTON STEAM CORNERS RD ,LEXINGTON,OH, 44904","parsed":{"street":"2960 LEXINGTON STEAM CORNERS RD","city":"LEXINGTON","state":"OH","zip":"44904"},"normalized":{"street_norm":"2960 LEXINGTON STEAM CORNERS RD","city_norm":"LEXINGTON","state_norm":"OH","zip5":"44904","zip4":null},"geocode":{"latitude":40.680562399266,"longitude":-82.617624780582,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":8,"raw_value":"1524 Wittmer Rd ,Mansfield,OH, 44903-9431","parsed":{"street":"1524 Wittmer Rd","city":"Mansfield","state":"OH","zip":"44903-9431"},"normalized":{"street_norm":"1524 WITTMER RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44903","zip4":"9431"},"geocode":{"latitude":40.717727955536,"longitude":-82.625076489989,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":9,"raw_value":"1492 Wittmer Rd ,Mansfield,OH, 44903-9431","parsed":{"street":"1492 Wittmer Rd","city":"Mansfield","state":"OH","zip":"44903-9431"},"normalized":{"street_norm":"1492 WITTMER RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44903","zip4":"9431"},"geocode":{"latitude":40.718429039181,"longitude":-82.625282514381,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":10,"raw_value":"2550 Ellen Ave ,Mansfield,OH, 44904-1413","parsed":{"street":"2550 Ellen Ave","city":"Mansfield","state":"OH","zip":"44904-1413"},"normalized":{"street_norm":"2550 ELLEN AVE","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"1413"},"geocode":{"latitude":40.693883701719,"longitude":-82.575293254752,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":11,"raw_value":"179 Delaware Ave ,Mansfield,OH, 44904-1212","parsed":{"street":"179 Delaware Ave","city":"Mansfield","state":"OH","zip":"44904-1212"},"normalized":{"street_norm":"179 DELAWARE AVE","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"1212"},"geocode":{"latitude":40.67509110495,"longitude":-82.58898073473,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":12,"raw_value":"189 Frederick St ,Lexington,OH, 44904-9800","parsed":{"street":"189 Frederick St","city":"Lexington","state":"OH","zip":"44904-9800"},"normalized":{"street_norm":"189 FREDERICK ST","city_norm":"LEXINGTON","state_norm":"OH","zip5":"44904","zip4":"9800"},"geocode":{"latitude":40.674084358525,"longitude":-82.583078650857,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":13,"raw_value":"196 Mohican Trl ,Mansfield,OH, 44904-1029","parsed":{"street":"196 Mohican Trl","city":"Mansfield","state":"OH","zip":"44904-1029"},"normalized":{"street_norm":"196 MOHICAN TRL","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"1029"},"geocode":{"latitude":40.690010075764,"longitude":-82.591258161349,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":14,"raw_value":"290 Oxford Rd ,Mansfield,OH, 44904-1039","parsed":{"street":"290 Oxford Rd","city":"Mansfield","state":"OH","zip":"44904-1039"},"normalized":{"street_norm":"290 OXFORD RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"1039"},"geocode":{"latitude":40.68795726144,"longitude":-82.595950331998,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":15,"raw_value":"26 Church St E ,Mansfield,OH, 44904-1206","parsed":{"street":"26 Church St E","city":"Mansfield","state":"OH","zip":"44904-1206"},"normalized":{"street_norm":"26 CHURCH ST E","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"1206"},"geocode":{"latitude":40.67774415897,"longitude":-82.581964032482,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":16,"raw_value":"180 Hanover Rd ,Mansfield,OH, 44904-1023","parsed":{"street":"180 Hanover Rd","city":"Mansfield","state":"OH","zip":"44904-1023"},"normalized":{"street_norm":"180 HANOVER RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"1023"},"geocode":{"latitude":40.68462115642,"longitude":-82.590728971484,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":17,"raw_value":"100 Lakewood Dr ,Mansfield,OH, 44904-1348","parsed":{"street":"100 Lakewood Dr","city":"Mansfield","state":"OH","zip":"44904-1348"},"normalized":{"street_norm":"100 LAKEWOOD DR","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"1348"},"geocode":{"latitude":40.676850308734,"longitude":-82.57318592211,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":18,"raw_value":"64 E Main St ,Lexington,OH, 44904-1264","parsed":{"street":"64 E Main St","city":"Lexington","state":"OH","zip":"44904-1264"},"normalized":{"street_norm":"64 E MAIN ST","city_norm":"LEXINGTON","state_norm":"OH","zip5":"44904","zip4":"1264"},"geocode":{"latitude":40.678566806509,"longitude":-82.580723683413,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":19,"raw_value":"176 Darby Dr ,Mansfield,OH, 44904-1061","parsed":{"street":"176 Darby Dr","city":"Mansfield","state":"OH","zip":"44904-1061"},"normalized":{"street_norm":"176 DARBY DR","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"1061"},"geocode":{"latitude":40.687605229141,"longitude":-82.596879804907,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":20,"raw_value":"97 STATE ST ,MANSFIELD,OH, 44907","parsed":{"street":"97 STATE ST","city":"MANSFIELD","state":"OH","zip":"44907"},"normalized":{"street_norm":"97 STATE ST","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44907","zip4":null},"geocode":{"latitude":40.744012382624,"longitude":-82.513814989927,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":21,"raw_value":"171 Hanover Rd ,Mansfield,OH, 44904-1022","parsed":{"street":"171 Hanover Rd","city":"Mansfield","state":"OH","zip":"44904-1022"},"normalized":{"street_norm":"171 HANOVER RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"1022"},"geocode":{"latitude":40.6845193405,"longitude":-82.590525994065,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":22,"raw_value":"91 Frederick St ,Mansfield,OH, 44904-1218","parsed":{"street":"91 Frederick St","city":"Mansfield","state":"OH","zip":"44904-1218"},"normalized":{"street_norm":"91 FREDERICK ST","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"1218"},"geocode":{"latitude":40.676389216762,"longitude":-82.582936273462,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":23,"raw_value":"42 State St ,Mansfield,OH, 44907-1346","parsed":{"street":"42 State St","city":"Mansfield","state":"OH","zip":"44907-1346"},"normalized":{"street_norm":"42 STATE ST","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44907","zip4":"1346"},"geocode":{"latitude":40.743894061219,"longitude":-82.514955996933,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":24,"raw_value":"6362 Bunkerhill South Rd ,Butler,OH, 44822-9654","parsed":{"street":"6362 Bunkerhill South Rd","city":"Butler","state":"OH","zip":"44822-9654"},"normalized":{"street_norm":"6362 BUNKERHILL SOUTH RD","city_norm":"BUTLER","state_norm":"OH","zip5":"44822","zip4":"9654"},"geocode":{"latitude":40.585635579965,"longitude":-82.367544643212,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":25,"raw_value":"6639 Hay Rd ,Butler,OH, 44822-9729","parsed":{"street":"6639 Hay Rd","city":"Butler","state":"OH","zip":"44822-9729"},"normalized":{"street_norm":"6639 HAY RD","city_norm":"BUTLER","state_norm":"OH","zip5":"44822","zip4":"9729"},"geocode":{"latitude":40.577328358069,"longitude":-82.342073642544,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":26,"raw_value":"5375 Teeter Rd ,Butler,OH, 44822-9623","parsed":{"street":"5375 Teeter Rd","city":"Butler","state":"OH","zip":"44822-9623"},"normalized":{"street_norm":"5375 TEETER RD","city_norm":"BUTLER","state_norm":"OH","zip5":"44822","zip4":"9623"},"geocode":{"latitude":40.613021928218,"longitude":-82.446560272431,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":27,"raw_value":"4257 Harris Rd ,Butler,OH, 44822-9725","parsed":{"street":"4257 Harris Rd","city":"Butler","state":"OH","zip":"44822-9725"},"normalized":{"street_norm":"4257 HARRIS RD","city_norm":"BUTLER","state_norm":"OH","zip5":"44822","zip4":"9725"},"geocode":{"latitude":40.565280515051,"longitude":-82.369589025744,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":28,"raw_value":"6072 Possum Run Rd ,Bellville,OH, 44813-9196","parsed":{"street":"6072 Possum Run Rd","city":"Bellville","state":"OH","zip":"44813-9196"},"normalized":{"street_norm":"6072 POSSUM RUN RD","city_norm":"BELLVILLE","state_norm":"OH","zip5":"44813","zip4":"9196"},"geocode":null,"errors":[{"row_index":28,"raw_value":"6072 Possum Run Rd ,Bellville,OH, 44813-9196","error_type":"geocoding_no_match","message":"No provider matched the address. Providers attempted: census.","stage":"geocoding"}]},{"row_index":29,"raw_value":"4924 State Route 95 ,Bellville,OH, 44813-9151","parsed":{"street":"4924 State Route 95","city":"Bellville","state":"OH","zip":"44813-9151"},"normalized":{"street_norm":"4924 STATE ROUTE 95","city_norm":"BELLVILLE","state_norm":"OH","zip5":"44813","zip4":"9151"},"geocode":{"latitude":40.625725068784,"longitude":-82.393252447588,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":30,"raw_value":"7719 Hill Rd ,Butler,OH, 44822-8808","parsed":{"street":"7719 Hill Rd","city":"Butler","state":"OH","zip":"44822-8808"},"normalized":{"street_norm":"7719 HILL RD","city_norm":"BUTLER","state_norm":"OH","zip5":"44822","zip4":"8808"},"geocode":{"latitude":40.552749842081,"longitude":-82.405077241822,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":31,"raw_value":"7402 Butler North Liberty Rd ,Butler,OH, 44822-8920","parsed":{"street":"7402 Butler North Liberty Rd","city":"Butler","state":"OH","zip":"44822-8920"},"normalized":{"street_norm":"7402 BUTLER NORTH LIBERTY RD","city_norm":"BUTLER","state_norm":"OH","zip5":"44822","zip4":"8920"},"geocode":{"latitude":40.556437732303,"longitude":-82.418562257445,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":32,"raw_value":"3711 Cole Rd ,Perrysville,OH, 44864-9659","parsed":{"street":"3711 Cole Rd","city":"Perrysville","state":"OH","zip":"44864-9659"},"normalized":{"street_norm":"3711 COLE RD","city_norm":"PERRYSVILLE","state_norm":"OH","zip5":"44864","zip4":"9659"},"geocode":{"latitude":40.624238984337,"longitude":-82.375498464701,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":33,"raw_value":"7429 Divelbiss Rd ,Butler,OH, 44822-9715","parsed":{"street":"7429 Divelbiss Rd","city":"Butler","state":"OH","zip":"44822-9715"},"normalized":{"street_norm":"7429 DIVELBISS RD","city_norm":"BUTLER","state_norm":"OH","zip5":"44822","zip4":"9715"},"geocode":{"latitude":40.557919445779,"longitude":-82.449890659824,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":34,"raw_value":"3695 Statler Rd ,Butler,OH, 44822-9611","parsed":{"street":"3695 Statler Rd","city":"Butler","state":"OH","zip":"44822-9611"},"normalized":{"street_norm":"3695 STATLER RD","city_norm":"BUTLER","state_norm":"OH","zip5":"44822","zip4":"9611"},"geocode":{"latitude":40.555222860217,"longitude":-82.381846732876,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":35,"raw_value":"4892 Teeter Rd ,Bellville,OH, 44813-9165","parsed":{"street":"4892 Teeter Rd","city":"Bellville","state":"OH","zip":"44813-9165"},"normalized":{"street_norm":"4892 TEETER RD","city_norm":"BELLVILLE","state_norm":"OH","zip5":"44813","zip4":"9165"},"geocode":{"latitude":40.625005340157,"longitude":-82.444645850745,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":36,"raw_value":"54 Cleveland St ,Butler,OH, 44822-9305","parsed":{"street":"54 Cleveland St","city":"Butler","state":"OH","zip":"44822-9305"},"normalized":{"street_norm":"54 CLEVELAND ST","city_norm":"BUTLER","state_norm":"OH","zip5":"44822","zip4":"9305"},"geocode":{"latitude":40.587063158218,"longitude":-82.423100356195,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":37,"raw_value":"175 College St ,Butler,OH, 44822-9330","parsed":{"street":"175 College St","city":"Butler","state":"OH","zip":"44822-9330"},"normalized":{"street_norm":"175 COLLEGE ST","city_norm":"BUTLER","state_norm":"OH","zip5":"44822","zip4":"9330"},"geocode":{"latitude":40.592277961364,"longitude":-82.429089211531,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":38,"raw_value":"25 4th Ave ,Butler,OH, 44822-9759","parsed":{"street":"25 4th Ave","city":"Butler","state":"OH","zip":"44822-9759"},"normalized":{"street_norm":"25 4TH AVE","city_norm":"BUTLER","state_norm":"OH","zip5":"44822","zip4":"9759"},"geocode":{"latitude":40.587316263865,"longitude":-82.431691739446,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":39,"raw_value":"31 5th Ave ,Butler,OH, 44822-8923","parsed":{"street":"31 5th Ave","city":"Butler","state":"OH","zip":"44822-8923"},"normalized":{"street_norm":"31 5TH AVE","city_norm":"BUTLER","state_norm":"OH","zip5":"44822","zip4":"8923"},"geocode":{"latitude":40.587288261692,"longitude":-82.432919118897,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":40,"raw_value":"190 Highland Dr ,Butler,OH, 44822-9668","parsed":{"street":"190 Highland Dr","city":"Butler","state":"OH","zip":"44822-9668"},"normalized":{"street_norm":"190 HIGHLAND DR","city_norm":"BUTLER","state_norm":"OH","zip5":"44822","zip4":"9668"},"geocode":{"latitude":40.592845172002,"longitude":-82.431592786434,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":41,"raw_value":"23 Drummond St ,Butler,OH, 44822-9765","parsed":{"street":"23 Drummond St","city":"Butler","state":"OH","zip":"44822-9765"},"normalized":{"street_norm":"23 DRUMMOND ST","city_norm":"BUTLER","state_norm":"OH","zip5":"44822","zip4":"9765"},"geocode":{"latitude":40.586306222151,"longitude":-82.422043763751,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":42,"raw_value":"3470 Robinson Rd ,Mansfield,OH, 44903-9181","parsed":{"street":"3470 Robinson Rd","city":"Mansfield","state":"OH","zip":"44903-9181"},"normalized":{"street_norm":"3470 ROBINSON RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44903","zip4":"9181"},"geocode":{"latitude":40.849724327971,"longitude":-82.466155232053,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":43,"raw_value":"615 Eby Rd ,Shiloh,OH, 44878-8870","parsed":{"street":"615 Eby Rd","city":"Shiloh","state":"OH","zip":"44878-8870"},"normalized":{"street_norm":"615 EBY RD","city_norm":"SHILOH","state_norm":"OH","zip5":"44878","zip4":"8870"},"geocode":{"latitude":40.87318035767,"longitude":-82.491783462698,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":44,"raw_value":"2607 State Route 603 ,Ashland,OH, 44805-9632","parsed":{"street":"2607 State Route 603","city":"Ashland","state":"OH","zip":"44805-9632"},"normalized":{"street_norm":"2607 STATE ROUTE 603","city_norm":"ASHLAND","state_norm":"OH","zip5":"44805","zip4":"9632"},"geocode":{"latitude":40.885071015179,"longitude":-82.425010972336,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":45,"raw_value":"215 Forest Ave ,Butler,OH, 44822-8824","parsed":{"street":"215 Forest Ave","city":"Butler","state":"OH","zip":"44822-8824"},"normalized":{"street_norm":"215 FOREST AVE","city_norm":"BUTLER","state_norm":"OH","zip5":"44822","zip4":"8824"},"geocode":{"latitude":40.592850815556,"longitude":-82.433080469707,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":46,"raw_value":"2958 Pavonia North Rd ,Mansfield,OH, 44903-7202","parsed":{"street":"2958 Pavonia North Rd","city":"Mansfield","state":"OH","zip":"44903-7202"},"normalized":{"street_norm":"2958 PAVONIA NORTH RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44903","zip4":"7202"},"geocode":{"latitude":40.835641036342,"longitude":-82.439368838875,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":47,"raw_value":"2025 Pavonia West Rd ,Mansfield,OH, 44903-9481","parsed":{"street":"2025 Pavonia West Rd","city":"Mansfield","state":"OH","zip":"44903-9481"},"normalized":{"street_norm":"2025 PAVONIA WEST RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44903","zip4":"9481"},"geocode":{"latitude":40.82453196739,"longitude":-82.439530730392,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":48,"raw_value":"2333 Olivesburg Rd ,Mansfield,OH, 44903-9009","parsed":{"street":"2333 Olivesburg Rd","city":"Mansfield","state":"OH","zip":"44903-9009"},"normalized":{"street_norm":"2333 OLIVESBURG RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44903","zip4":"9009"},"geocode":{"latitude":40.818150164022,"longitude":-82.487596892295,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]},{"row_index":49,"raw_value":"4557 State Route 545 ,Ashland,OH, 44805-9644","parsed":{"street":"4557 State Route 545","city":"Ashland","state":"OH","zip":"44805-9644"},"normalized":{"street_norm":"4557 STATE ROUTE 545","city_norm":"ASHLAND","state_norm":"OH","zip5":"44805","zip4":"9644"},"geocode":{"latitude":40.883227327515,"longitude":-82.429412625095,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]}],"errors":[{"row_index":28,"raw_value":"6072 Possum Run Rd ,Bellville,OH, 44813-9196","error_type":"geocoding_no_match","message":"No provider matched the address. Providers attempted: census.","stage":"geocoding"}]}
```

Measured aggregate for that run:

| Field | Value |
|-------|-------|
| `total` | 50 — one per data row, matching the dataset's 50 records |
| `succeeded` | 49 |
| `failed` | 1 |
| `results` length | 50, in file order, `row_index` 0 through 49 |
| `errors` length | 1 |
| Distinct `provider` values in `results` | `census` on the 49 matches. The failing row has no `geocode` object at all — the member is `null` — so it carries no `provider` key to report |
| Response size | 21362 bytes |
| Elapsed | 6.9 s, about 138 ms per address |

The single failure is **row 28**, whose `error_type` is `geocoding_no_match` at `stage` `geocoding` with the message `No provider matched the address. Providers attempted: census.` It parsed, validated, and normalized cleanly — Census simply has no match for that rural address — so it appears in `errors` while the request still returns `200`, which is the [200-with-domain-error convention](#why-a-rejected-address-still-returns-200) working as designed. Its raw value is line 30 of `geoaddress-50-csv.csv` if you want to reproduce it.

Every other item in `results` has the shape the [single-address](#post-apiaddress) and [batch](#post-apiaddresses) examples show, which is worth reading first if you are skimming: one `AddressResult` per data row, in file order, with `row_index` running 0 through 49.

*Source: response captured from a running service on Node.js 24.19.0 against `geoaddress-50-csv.csv` (SHA256 `567f4fcdad09066b8a0ebc43b3082fa938edb1427fe82e8269b5c45574e4f92a`); `GEOCODING_PROVIDER=census`. The body above is the captured bytes verbatim; the timing is that request's own elapsed time over a live network, so it varies with the provider's latency rather than with this service.*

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
Cache-Control: no-store
X-Content-Type-Options: nosniff
Date: Thu, 06 Aug 2026 21:40:21 GMT
Connection: keep-alive
Keep-Alive: timeout=5

{"status":"ok"}
```

Every response carries the same four headers this one does; see [Response headers](#response-headers) for why `Cache-Control` and `X-Content-Type-Options` are on a liveness probe as well as on a result.

### `GET /ready`

- **Method and path**: `GET /ready`
- **Request `Content-Type`**: not applicable
- **Request schema**: none
- **Success response**: `200` with `{"status":"ready","provider":"<one of the five accepted values>","dataset_records":<count>}`
- **Error responses**: `500` with `{"status":"not_ready", ...}` when `GEOCODING_PROVIDER` is unset, blank, or unrecognized; when the dataset cannot be read; or when no provider in the resolved chain has the credentials it needs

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

**This probe reads the dataset, so it can be cancelled.** A client that gives up mid-check gets nothing written to it — there is no socket left to write to. An expired deadline reports the same domain outcome the processing endpoints report: `500` with `{"status":"not_ready", ... ,"message":"Processing exceeded the 30000 ms request deadline."}`.

**What `/ready` does not tell you.** It is worth being precise about the limits of a `"status":"ready"`, because the checks are deliberately shallow and a green readiness probe is not a promise that geocoding works:

| Not checked | Consequence |
|-------------|-------------|
| Whether a credential is **valid** | Only presence is tested. A `GOOGLE_MAPS_API_KEY` that is expired, revoked, or simply wrong still reports ready, and the failure surfaces per address as `geocoding_error` on the first real request. Validating it would mean spending a metered call on every probe. |
| Whether a provider is **reachable** | Nothing upstream is contacted. An instance with complete configuration and no egress route reports ready and then answers every address with `geocoding_error`. A probe cannot tell you this without either spending metered quota on a real geocoding call or inventing an address to send, so it does not try — watch for `geocoding_error` on real traffic instead, and read [Reading a `geocoding_error`](#troubleshooting) for how to tell a network failure from a credential one. |
| Whether a provider returns **results** | A configured provider is not one that will match a given address. Coverage differs per provider, so a `geocoding_no_match` is expected on some addresses whatever the probe says. |
| Whether the **dataset parses** | Readability and row count are checked; the rows are tokenized, but the addresses in them are not put through the pipeline. |
| Anything about **other instances** | Every answer is about the process that served it. The Nominatim request spacing in particular is per-instance, so a ready instance says nothing about the rate the endpoint sees from the deployment as a whole. |

Readiness is therefore a configuration gate, which is the right scope for taking an instance out of rotation before it has served anything. It is not a synthetic transaction, and it should not be read as one.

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
| `latitude` | number | Decimal degrees north of the equator, always finite and within `-90` to `90` inclusive. A provider result outside that range, or one that is not a finite number, is rejected as a malformed payload rather than passed through — `999` is a number but not a place |
| `longitude` | number | Decimal degrees east of the prime meridian, always finite and within `-180` to `180` inclusive, validated the same way |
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

`raw_value` and `street_norm` carry caller-supplied text through unchanged — the first verbatim, the second upper-cased — which is what the schema requires and what makes them the two fields to handle deliberately if a response is ever written into a spreadsheet. See [If you export results to a spreadsheet](#if-you-export-results-to-a-spreadsheet).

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

<a id="http-status-codes"></a>

### HTTP status codes

| Status | When |
|--------|------|
| `200` | The request was processed. Applies even when individual addresses failed — see below. |
| `400` | The request was malformed: unparseable JSON, an empty body, a payload of the wrong shape, a CSV without an `address` column, invalid RFC 4180 quoting, or a `multipart/form-data` body whose framing is not well formed — no closing delimiter, a part with no terminated header block or no `Content-Disposition`, more than one file part, or file content that is not valid UTF-8. |
| `413` | The request was too large: more than 1000 addresses, more than 1000 CSV data rows (blank lines count). |
| `415` | The media type was wrong: a non-JSON `Content-Type` on a JSON endpoint, a non-multipart body on `/api/upload`, a boundary parameter that is missing, duplicated, or not a legal RFC 2046 boundary token, no file part, or a file part that is not a CSV. |
| `500` | An unexpected internal failure, or a readiness probe reporting `not_ready`. The body is a generic message; internal detail is never returned to the client. |

*Source: Technical Specification §6.3.3.4.*

**These five are the endpoints' codes. They are not the complete set a deployment can emit.** The table above is frozen by the specification and describes outcomes of a *matched* endpoint. Two more codes reach clients on this port without any endpoint being involved, and a monitoring allowlist built from the five above will not recognize either:

| Code | Origin | Reachable by |
|------|--------|--------------|
| `404 Not Found` | This service's router, before any endpoint | A request whose method and path match no documented pair — see immediately below |
| `408 Request Timeout` | Node's HTTP layer, before any handler | A client that does not finish sending its request inside the deadline |
| `431 Request Header Fields Too Large` | Node's HTTP parser, before any handler | A header block over the runtime's 16 KiB `maxHeaderSize` — one long header line, or a very long request target |

`404` is this service's own and is described below. `408` and `431` are the runtime's: they carry no JSON body and none of the four response headers, and at header sizes far beyond the limit a client may receive **no response at all**. All three, with their measured byte counts, are in [Responses the application does not write](#responses-the-application-does-not-write). Nothing in this service produces `431`, and nothing in it can suppress one.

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

<a id="why-a-rejected-address-still-returns-200"></a>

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

<a id="request-limits"></a>

### Request limits

| Limit | Value | Enforced by |
|-------|-------|-------------|
| Batch size | 1000 addresses | `handlePostAddresses`, rejecting with `413` |
| CSV rows | 1000 data rows | `handlePostUpload`, rejecting with `413` |
| Request timeout | 30 seconds | Two mechanisms, one figure: `requestTimeout` bounds *receiving* the request, and a 30-second operation deadline started by `routeRequest` bounds *answering* it. Answering is enforced to the millisecond; receiving is enforced to within one 5-second sweep — see [Enforcement granularity of the receiving half](#enforcement-granularity-of-the-receiving-half) |

**Those three are the specification's (§6.3.2.5), and they are the only limits this service imposes.** In particular there is **no request-size limit in bytes**, no header timeout of its own, and no cap on concurrent connections. That is a deliberate reading of the contract rather than an omission: the specification counts *items* and *rows*, so a request carrying 1000 addresses is within the limit however long its strings are, and a byte ceiling would refuse requests the contract permits — while a socket cap or a shorter header timeout would end a connection with an outcome none of the five documented status codes covers. Everything else at the transport level is Node's own default.

**Both count-based limits are enforced before the payload is built, not after.** That distinction is invisible when a request is within the limits and decisive when it is not, because a limit checked after the fact has already paid the cost it exists to prevent. Four places enforce a bound early, and each one changes what an over-limit request costs rather than what it returns:

| Over-limit input | Refused at | Rather than |
|------------------|-----------|-------------|
| A JSON body with more separators than a 1000-address batch can hold | the streaming read, before `JSON.parse` | after parsing every element into an array |
| A batch array over 1000 items | the `length` check, in constant time | after scanning every element to check its type |
| A CSV with more than 1000 data rows | the row that crosses the bound | after tokenizing the whole file |
| An address with more than four comma-separated components | the fourth comma | after splitting on every comma |

Measured against hostile payloads on **Node 22** — not the 24.19.0 runtime the rest of this document is captured on, and labelled so the two are not confused ([why that distinction matters](#the-runtime-version-is-a-security-control)) — one fresh server process per payload, with peak heap reported as the rise above a collected baseline:

| Payload | Outcome | Peak heap |
|---------|---------|-----------|
| CSV upload of ~340000 rows (0.97 MiB) | `413` in 18 ms — `Uploaded CSV contains more than 1000 data rows, which exceeds the limit of 1000.` | **1.69 MiB** |
| CSV upload of 400000 blank lines (0.76 MiB) | `413` in 13 ms — the same message: blank rows are counted *before* they are elided, so padding cannot walk past the ceiling | **1.44 MiB** |
| JSON batch of 69000 addresses (2.17 MiB) | `413` in 16 ms — `Request body exceeds the limit of 1000 addresses.` | **0.55 MiB** |

The last row is the one that shows the shape of the contract: a body of 2.17 MiB is read without complaint, because size is not a limit here, and is refused on the item count that *is* a limit — after 16 ms and under 1 MiB of heap, because the count is reached while the bytes stream rather than after they have become objects. The middle row is the one worth reading twice: 400000 blank lines are 400000 rows for the purposes of the ceiling even though none of them carries an address, because a bound applied after elision could be walked past with padding. None of the three peaks scales with the payload's row or item count.

**The middle row changed status, not just cost.** A file of 400000 blank lines used to be answered `200`, because the row ceiling was applied to rows that *survived* blank-row elision — and blank rows survive nothing, so 400000 of them counted as zero and sailed past a limit meant to bound the work the file demands. The ceiling is now applied to physical data rows as they are read, before elision, so the file is refused as what it is: 400000 rows against a 1000-row limit. Blank rows are still elided from the *results* of a file that is within the limit, so a trailing newline is as harmless as it ever was.
Source: `server.js` `parseCsv`

Two consequences of enforcing early that are worth knowing as a client:

- **The separator count is a pre-filter, not the limit.** It refuses a body that could not possibly be a batch within the limit, and its message says so — `Request body exceeds the limit of 1000 addresses.` A payload that is over the limit but small enough to hold reaches the exact check instead and gets the precise count: `Batch contains 1001 addresses, which exceeds the limit of 1000.` Both are `413`.
- **The pre-filter is not scoped per endpoint.** One reader serves both JSON endpoints, so a `POST /api/address` body is bounded by the same batch-shaped ceiling as a batch, and a single-address request carrying more separators than that ceiling allows is refused with the batch limit's message even though the endpoint takes one address. That is deliberate rather than an oversight: the specification states no per-request size limit, so a narrower single-address bound would be a limit this service invented, and one reader with one bound is the version that can be read and audited in a single place.
Source: `server.js` `readJsonBody`
- **An over-limit body is still read to the end before the refusal is sent.** That is deliberate: answering mid-upload makes the runtime tear the connection down while the client is still writing, and the client then sees a reset instead of the `413` it was sent. Reading to the end costs no memory — each chunk is dropped as it arrives — and lets the status arrive. The drain ends when the body ends, or when the 30-second `requestTimeout` does.

**Why the request timeout takes two mechanisms.** Node's `requestTimeout` bounds only the time allowed to *receive* a complete request from the client; it protects against a slow or stalled uploader. It does not bound how long a handler then runs. On its own it would therefore leave the documented 30-second limit unenforced for the part of a request that actually takes time — a handler walking the provider chain could run far longer while `requestTimeout` sat satisfied, having received the request promptly. So a separate operation deadline, built from the same 30-second figure, is started at dispatch and threaded through every provider call, retry wait, and batch iteration. What a caller experiences is one limit; delivering it needs both halves. See [Performance Characteristics](#performance-characteristics) for what happens when the deadline is reached.

<a id="enforcement-granularity-of-the-receiving-half"></a>

**Enforcement granularity of the receiving half.** `startServer` passes two transport settings, and only the first is a limit. `requestTimeout` is 30000 ms. `connectionsCheckingInterval` is 5000 ms, and it is the interval at which Node sweeps incomplete requests looking for ones that have outlived that timeout — enforcement granularity, not a limit of its own. It refuses nothing that 30 seconds does not already refuse, and it changes no status code, message, or response shape.

It has to be set because the default granularity is as coarse as the limit it enforces. Node's own default for the sweep is 30000 ms, and a request is reaped at the first tick whose time already exceeds the request's age plus the timeout — never earlier. A request that stalls just after a tick therefore survives that tick, is only 30 seconds old midway through the next interval, and is not released until the tick after that. Left at the default, the effective bound is the half-open interval **(30 s, 60 s]**. Measured before the interval was set: a client that sent one body byte every two seconds was released at a request age of **59.99 s** — 199.9 % of the documented figure — and, on repeat runs started at different offsets, always at 60.00 s since the process began listening, which is the second tick and the proof of the mechanism.

At 5000 ms the bound is 30 seconds plus at most one tick, so the guarantee is **(30 s, 35 s]**. Where a given request lands inside that window depends only on when it started relative to the sweep, which is why the same client was run at six different offsets rather than once. Measured after the change, one byte every two seconds, Node.js 24.19.0:

| Request started, relative to the sweep | Released at request age |
|----------------------------------------|-------------------------|
| immediately after listen | **30.03 s** |
| immediately after listen (repeat) | **30.03 s** |
| 4.5 s later | **30.52 s** |
| 3.75 s later | **31.30 s** |
| 2.5 s later | **32.53 s** |
| 1.25 s later | **33.79 s** |

Every run answered `408 Request Timeout` with `Connection: close`, closed cleanly with no socket error, and `/health` answered `200` immediately afterwards. Cross-checked on Node.js 22.23.2: **30.05 s** and **32.55 s** — the behaviour is the runtime's, not a version artefact, in both directions.

So plan for **30–35 seconds** of socket holding time for a stalled sender rather than 30 exactly. A sweep cannot be exact, and a per-socket timer accurate to the millisecond would mean re-implementing enforcement the runtime already maintains. Everything other than these two settings is left at Node's default, so this service configures no limit beyond the ones documented here — but the runtime's own defaults still apply beneath it, and one of them is observable from outside: `http.maxHeaderSize` is 16 KiB, and a header block over it is answered by the parser with `431 Request Header Fields Too Large` before any handler runs. That is a limit on the request's *headers*, not on its body, and it is the only default that produces a status this service never writes; see [Responses the application does not write](#responses-the-application-does-not-write).
Source: `server.js` `startServer`, `TIMEOUT_SWEEP_INTERVAL_MS`; `http.maxHeaderSize` read from the running runtime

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

<a id="if-you-export-results-to-a-spreadsheet"></a>

### If you export results to a spreadsheet

This service is not a formula sink and cannot be one: every response it writes is JSON, and JSON has no formula semantics — a leading `=` is a character in a string and nothing else. The hazard is one layer out, in whatever *you* do with the response, and it is worth stating because the natural thing to do with geocoded addresses is put them in a spreadsheet.

Two response fields carry caller-supplied text through unchanged: `raw_value`, which is the submitted value verbatim, and `street_norm`, which is that value upper-cased. Neither is escaped for a spreadsheet, because escaping them would corrupt them for every other consumer. A value beginning with `=`, `+`, `-`, `@`, tab, or carriage return is treated by Excel, LibreOffice Calc, and Google Sheets as a formula when a CSV is *opened* rather than imported as text — which is how CSV injection works, and it needs no cooperation from this service at all.

Executed against the running service. The input is a two-row CSV, CRLF-terminated like the bundled dataset, whose first record's street begins with `=` and whose second begins with `+`:

```text
address
"=cmd|' /C calc'!A0 ,Mansfield,OH, 44907"
"+2763 Bell Rd ,Mansfield,OH, 44904-9759"
```

```bash
curl -s -X POST http://localhost:8000/api/upload -F 'file=@formula.csv;type=text/csv'
```

Real response body — all 1171 bytes, on one line, exactly as it arrives on the wire:

```json
{"total":2,"succeeded":1,"failed":1,"results":[{"row_index":0,"raw_value":"=cmd|' /C calc'!A0 ,Mansfield,OH, 44907","parsed":{"street":"=cmd|' /C calc'!A0","city":"Mansfield","state":"OH","zip":"44907"},"normalized":{"street_norm":"=CMD|' /C CALC'!A0","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44907","zip4":null},"geocode":null,"errors":[{"row_index":0,"raw_value":"=cmd|' /C calc'!A0 ,Mansfield,OH, 44907","error_type":"geocoding_no_match","message":"No provider matched the address. Providers attempted: census.","stage":"geocoding"}]},{"row_index":1,"raw_value":"+2763 Bell Rd ,Mansfield,OH, 44904-9759","parsed":{"street":"+2763 Bell Rd","city":"Mansfield","state":"OH","zip":"44904-9759"},"normalized":{"street_norm":"+2763 BELL RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"9759"},"geocode":{"latitude":40.712957218126,"longitude":-82.613242271636,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]}],"errors":[{"row_index":0,"raw_value":"=cmd|' /C calc'!A0 ,Mansfield,OH, 44907","error_type":"geocoding_no_match","message":"No provider matched the address. Providers attempted: census.","stage":"geocoding"}]}
```

Both payloads survive in `raw_value` and `street_norm` exactly as sent — `=cmd|' /C calc'!A0` and `=CMD|' /C CALC'!A0` on the first row, `+2763 Bell Rd` and `+2763 BELL RD` on the second. That is correct behaviour, and precisely why the next step is yours. Nothing else about the rows is unusual: the first reported a `geocoding_no_match` because that street does not exist, and the second geocoded normally.

If you write these values into a CSV, XLSX, or clipboard payload that a spreadsheet may open:

| Do | Instead of |
|----|-----------|
| Import as text — an explicit import with every column typed as text, rather than double-clicking the file | Relying on the default open behaviour, which evaluates formulas |
| Write XLSX with a library that sets cell types explicitly, so a string is stored as a string | Writing CSV and letting the application guess |
| Prefix a leading `=`, `+`, `-`, `@`, tab, or CR with a single quote, or wrap the value, at the point of export | Sanitizing upstream, which would make `raw_value` no longer the raw value |
| Keep the JSON as the system of record and treat the spreadsheet as a view | Round-tripping data back out of a spreadsheet that may have evaluated it |

*Source: measured against the running service; `server.js` `createError`, `normalizeAddress`. The service performs no spreadsheet-oriented escaping by design — see [Limitations and Out of Scope](#limitations-and-out-of-scope).*

---

<a id="code-walkthrough"></a>

## Code Walkthrough

The whole service is [`server.js`](server.js): **24 exported functions plus 21 private helpers**, each of the 45 carrying a JSDoc block, plus six `@typedef` blocks and one `@callback` that state the wire and callback contracts once and reference them everywhere. The 24 are the public API — they are what `module.exports` exposes and what the generated reference documents; the 21 are marked `@private` and exist so behavior several public functions share is written once. The rendered reference lives at [`docs/api/module-server.html`](docs/api/module-server.html) after `npm run docs`, and the annotated source with its inline comments at [`docs/api/server.js.html`](docs/api/server.js.html).

Inline `//` comments in the file explain **why**, not what. Nine behaviors carry one, chosen because each is a place a reader would otherwise guess wrongly: the RFC 4180 quote handling, the CRLF stripping, the post-split trim, the ZIP+4 split, the case folding, the provider ordering, the retry budget, the batch rejection, and the `200`-with-domain-error convention.

**How to follow the rendered-reference links below.** Each group ends with a `Source:` line pointing into the generated reference as `docs/api/module-server.html#~<symbol>`. That is the path from the **repository root**, so it resolves in the repository copy of this file once `npm run docs` has produced the tree. If you are reading this text as the generated home page instead, that page is the home page's *sibling*: drop the directory and use `module-server.html#~<symbol>`, or click **server** in the sidebar and then the symbol. The same substitution applies to the `docs/api/server.js.html` link above. See [Generating API Documentation](#generating-api-documentation) for why the two contexts differ.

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
| `startServer` | Resolves and range-checks the port, creates the `node:http` server with the one connection setting the specification states — `requestTimeout` 30000 ms — and binds. Returns the server so a caller can inspect or close it. A port outside 0–65535 is a synchronous `RangeError`; an unbindable port is the server's `error` event. |
| `routeRequest` | Compares the request target — `req.url` with only its query or fragment removed — **byte for byte** against the five endpoint literals, and answers `404` for anything else. The target is deliberately **not** normalized through `URL`, because `URL` is a normalizer and normalizing is what let several spellings alias one endpoint; nothing is decoded and no path segment is resolved. Only the part left of `?` or `#` selects a handler, so `/health?probe=1` routes normally. |
| `sendJson` | The single writer for every response. Because there is no other, the JSON-only response contract is structural rather than conventional. Serializes once and measures the length with `Buffer.byteLength` rather than allocating a second full-size copy of a large batch response. |
| `readJsonBody` | Checks the media type before buffering a byte, then counts structural separators while streaming so an over-limit batch is refused before `JSON.parse` builds it. Throws with a `status` property so the handler can map it to `415`, `413`, or `400`. A refused body is drained to its end first, so the `413` is readable rather than lost to a connection reset. |
| `parseMultipartCsv` | Finds the boundary, skips non-file parts, and requires **exactly one** file part, which must be a CSV — a second file part is rejected with `400` rather than ignored. A part counts as a file when it carries a `filename` attribute in either legal spelling, quoted or the bare RFC 2045 token form. Locates the part by scanning the raw buffer with `Buffer.indexOf` rather than decoding and splitting the whole body — the delimiter and part headers are ASCII, so a byte scan cannot cut a multi-byte UTF-8 sequence — then decodes only the located part's bytes as UTF-8. |

Two details worth knowing. `startServer` treats an empty `PORT` as unset, because `.env.example` ships `PORT=` blank and `Number('')` is `0`, which would bind an arbitrary free port. And the rejected-promise handler lives in the `createServer` callback rather than inside the router, so an unexpected throw becomes a generic `500` instead of an unhandled rejection that kills the process.

*Source: [`server.js` L1323-L2098](server.js), Group 1; Technical Specification §6.3.2.2, §6.3.2.5, §8.1.2.3. Rendered reference: [`docs/api/module-server.html#~startServer`](docs/api/module-server.html#~startServer).*

### Group 2 — Route handlers

| Function | Endpoint |
|----------|----------|
| `handlePostAddress` | `POST /api/address` |
| `handlePostAddresses` | `POST /api/addresses` |
| `handlePostUpload` | `POST /api/upload` |
| `handleGetHealth` | `GET /health` |
| `handleGetReady` | `GET /ready` |

The three POST handlers share a shape: read the body, reject a malformed or oversize request with the mapped status, run each address through `processAddress`, then answer `200`. Batch and upload iterate **sequentially** rather than with `Promise.all` — the providers are rate limited, and a parallel fan-out over 1000 addresses would be throttled or blocked upstream.

The two probes are deliberately different. `handleGetHealth` touches nothing, because a liveness probe that fails on an upstream outage would have the orchestrator restart a healthy process — which cannot fix the upstream and drops in-flight work. `handleGetReady` checks what the service reads: that `GEOCODING_PROVIDER` names one of the five accepted values, that the dataset is readable, and that at least one provider in the resolved chain has the credentials it needs. It walks the chain in order and stops at the first usable link, so the verdict names the provider a request would actually reach first.

Every one of those checks is local — a file the service ships with, and configuration it was given. Nothing upstream is contacted, because two of the four providers are metered, so probing with a real request would spend quota on every readiness check, and it would need an address to send, which means inventing one. The cost of that choice is stated rather than hidden: a configured provider can still be unreachable from the instance, and [`GET /ready`](#api-documentation) lists exactly what the probe leaves unproven.

Four of the five handlers take the same optional cancellation context, `handleGetReady` included, because it reads the dataset and so has real work to abandon: a client that disconnects gets nothing written, and an expired deadline gets the same reported outcome as any other endpoint. `handleGetHealth` takes none, because it performs no I/O for a deadline to interrupt.

*Source: [`server.js` L2101-L2581](server.js), Group 2; Technical Specification §7.2.2, §6.3.5.3. Rendered reference: [`docs/api/module-server.html#~handlePostAddress`](docs/api/module-server.html#~handlePostAddress).*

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

*Source: [`server.js` L2584-L3017](server.js), Group 3; Technical Specification §6.3.3.2. Rendered reference: [`docs/api/module-server.html#~parseAddress`](docs/api/module-server.html#~parseAddress).*

### Group 4 — CSV handling

| Function | What it does |
|----------|--------------|
| `readAddresses` | Reads the dataset from disk, locates the `address` column, and returns one raw value per data row. Used by the readiness probe to prove the dataset is reachable. Takes an optional abort signal, forwarded to the read itself, and lets an `AbortError` through unwrapped so a cancellation is never misreported as an unreadable file. |
| `parseCsv` | An RFC 4180 tokenizer: quoted fields may hold commas, terminators, and doubled quotes; CRLF and LF both end a row; a row that is a single empty field is dropped **as it is produced**, so a trailing terminator creates no phantom record and a file of blank lines accumulates nothing. Takes an optional row bound, counts **physical** data rows against it — before blank rows are dropped, so a file cannot evade the limit by consisting of rows that vanish — and stops tokenizing when a document crosses it. |

`parseCsv` carries the most important comment in the file — the reproduced naive-split corruption from [Data Contract](#data-contract), written into the code at the point where a future maintainer would be tempted to replace the tokenizer with `split(',')`.

*Source: [`server.js` L3020-L3326](server.js), Group 4; Technical Specification §2.1 F-001. Rendered reference: [`docs/api/module-server.html#~readAddresses`](docs/api/module-server.html#~readAddresses).*

### Group 5 — Geocoding providers

| Function | Provider | Configuration required | Timeout / retries |
|----------|----------|------------------------|-------------------|
| `selectProvider` | resolves `GEOCODING_PROVIDER` to a provider or the chain | `GEOCODING_PROVIDER` | not applicable |
| `geocodeWithCensus` | US Census | none | 10 s / 1 retry |
| `geocodeWithNominatim` | Nominatim | none in this service, but **an instance you run** — the compiled-in endpoint is not a deployable target, see [Running the `nominatim` provider](#running-the-nominatim-provider) | 10 s / 1 retry |
| `geocodeWithGoogle` | Google Maps | `GOOGLE_MAPS_API_KEY` | 5 s / 2 retries |
| `geocodeWithSmartyStreets` | SmartyStreets | `SMARTYSTREETS_AUTH_ID` + `SMARTYSTREETS_AUTH_TOKEN` | 5 s / 2 retries |

All four adapters return the same five keys — `latitude`, `longitude`, `provider`, `confidence`, `match_type`. **Identical keys do not mean comparable values.** `confidence` and `match_type` are derived from whatever each upstream publishes, and those signals are not calibrated against one another: a Google `confidence` of 0.8 and a SmartyStreets `confidence` of 0.8 are not claims of equal strength, and two of the four providers publish nothing to derive either key from. Read both alongside `provider`, never across providers. [How `confidence` and `match_type` are derived](#how-confidence-and-match_type-are-derived) sets out each mapping and what it rests on.

Six adapter details a reader can miss:

- **Every provider response is strictly decoded.** Each adapter validates its own documented shape — the container, the required nested fields, and finite numeric coordinates — before it builds a result. An empty match list is a no-match; a body the adapter cannot read is an error. The distinction matters because collapsing the two reports "this address does not exist" on the strength of a response nobody understood.
- **Every non-2xx response has its body released** before the error is thrown, because an unread body holds its connection out of the pool — which would leak sockets during exactly the provider outage that caused it.
- **Every 2xx body is read through a byte ceiling** rather than buffered whole, so how much memory a provider's answer costs is this service's decision and not the provider's.
- **All four adapters issue their request through one function**, which is what makes the failure classification identical rather than four near-copies that drift. A `fetch` rejection is turned into a typed, retryable error there; without that step a rejection would reach the retry loop unmarked and stop it after one attempt, leaving the specified budgets configured but never spent.
- **Retrying is opt-in.** Only failures a provider documents as transient are attempted again. A rejected credential, a malformed request, or exhausted quota fails immediately, because retrying spends the request's budget, and a metered provider's quota, to reach the same answer.
- **No provider text reaches a response body.** The Google and SmartyStreets adapters keep the request URL out of every message because it carries credentials, and upstream response text is never echoed — a failure is reported as its provider plus a stable category token. Configuration failures are the one exception: they name the variable you have to set, because that is the fix rather than a secret.

The Nominatim adapter carries an additional obligation the code cannot discharge on its own; see [Provider matrix](#provider-matrix).

*Source: [`server.js` L3329-L3909](server.js), Group 5; Technical Specification §6.3.2.3, §6.3.4.1, §6.3.4.2, §6.3.4.3. Rendered reference: [`docs/api/module-server.html#~selectProvider`](docs/api/module-server.html#~selectProvider).*

### Group 6 — Support

| Function | What it does |
|----------|--------------|
| `withRetry` | Runs an operation up to `retries + 1` times. The computed interval doubles per attempt — 500 ms then 1000 ms — with each wait drawn uniformly from the lower half of its interval, so waits land in `[250, 500)` then `[500, 1000)` ms; that is equal jitter, and it keeps a fleet from retrying in lockstep. Only a failure explicitly flagged retryable is attempted again; everything else, including a missing credential that cannot become present between attempts, stops immediately. A provider-supplied `Retry-After` replaces the computed backoff when it fits inside a minute and ends the attempt when it does not. Every wait is interruptible, so a disconnected client does not hold the run for the remaining delay. |
| `createError` | Builds the F-008 error object with its five keys in the specification's order. Pairing `error_type` with `stage` is what lets a consumer tell a data problem from an infrastructure problem without parsing message text. |

*Source: [`server.js` L3911-L4053](server.js), Group 6; Technical Specification §6.3.5.1, §2.1 F-008. Rendered reference: [`docs/api/module-server.html#~withRetry`](docs/api/module-server.html#~withRetry).*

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

**No provider endpoint is configurable, and none of the four is a variable.** All four upstream URLs — Census, Nominatim, Google, and SmartyStreets — are module constants in `server.js`, as is Nominatim's identifying `User-Agent`. The specification's provider configuration names exactly four environment variables, all of them credentials, and no endpoint override; introducing one would invent a configuration key the interface never names. An endpoint is a property of the provider, not a setting of this service. A fixed endpoint is only as fixed as its redirect behaviour, so provider requests also refuse to follow a `3xx` — see [Runtime endpoints called](#runtime-endpoints-called) for why that matters. What that means in practice for Nominatim, whose usage policy asks a geocoding-primary application to run its own instance, is set out under [Running the nominatim provider](#running-the-nominatim-provider).

**An unrecognized value is never echoed back.** `selectProvider` names the five accepted values in its message and does not repeat what it rejected, and `/ready` reports `"provider":"invalid"` rather than the text. Both surfaces are readable by anyone who can reach the service, and the commonest way an unrecognized value arrives is a credential pasted into the wrong variable.

<a id="provider-matrix"></a>

### Provider matrix

| Provider | Configuration required | Timeout | Retries | Cost | Notes |
|----------|------------------------|---------|---------|------|-------|
| `census` | none | 10 s | 1 | free | US Census geocoder. Leads the fallback chain. Covers US addresses only. Publishes no match-quality signal. |
| `nominatim` | none in this service, but **an instance you run** | 10 s | 1 | free | The compiled-in endpoint is the public OpenStreetMap instance, which the usage policy does **not** permit a geocoding service such as this one to use — see [Running the `nominatim` provider](#running-the-nominatim-provider) before selecting it. Sent an identifying `User-Agent` and spaced at one request per second. Publishes no match-quality signal usable as confidence. |
| `google` | `GOOGLE_MAPS_API_KEY` | 5 s | 2 | metered | Enable the Geocoding API for the project in the Google Cloud console. Requests count against project quota. |
| `smartystreets` | `SMARTYSTREETS_AUTH_ID` + `SMARTYSTREETS_AUTH_TOKEN` | 5 s | 2 | metered | Both credentials are issued together as a key pair and both must be set. |

*Source: Technical Specification §6.3.4.1 (provider matrix), §6.3.5.1 (retry configuration); OSMF Nominatim Usage Policy.*

The retry budgets differ for a reason. Census and Nominatim carry no per-request charge but are slower, so one extra attempt against a 10-second timeout is a cheap way to ride out a hiccup. Google and SmartyStreets are fast but charge per request, so a shorter 5-second timeout with two retries spends a comparable wall-clock budget in smaller, more responsive units. Carrying no charge is not the same as being unrestricted: Nominatim's usage policy still caps a client at one request per second.

<a id="how-many-upstream-calls-one-address-costs"></a>

#### How many upstream calls one address costs

One address is **not** one upstream call. The count depends on the configured provider and on how many attempts fail, and the ceiling is worth knowing before pointing traffic at a metered provider or reasoning about who sees an address.

Attempts per provider are `retries + 1`, so:

| `GEOCODING_PROVIDER` | Providers contacted | Minimum calls | Maximum calls | Arithmetic |
|----------------------|---------------------|---------------|---------------|------------|
| `census` | Census | 1 | **2** | 1 retry → 2 attempts |
| `nominatim` | Nominatim | 1 | **2** | 1 retry → 2 attempts |
| `google` | Google | 1 | **3** | 2 retries → 3 attempts |
| `smartystreets` | SmartyStreets | 1 | **3** | 2 retries → 3 attempts |
| `fallback` | Census, then Nominatim, then Google | 1 | **7** | Census 2 + Nominatim 2 + Google 3 |

*Source: `server.js` `PROVIDER_SETTINGS` and `withRetry`; Technical Specification §6.3.5.1.*

Two behaviors produce the maximum, and they compose:

- **Retries within a link.** A transient failure — a timeout, a connection error, a 429, a 5xx — is attempted again on that provider's own budget. A permanent failure is not; see [Which failures are retried](#which-failures-are-retried).
- **Advancing to the next link.** With `fallback`, a link that exhausts its attempts *or* answers with no match hands the same normalized address to the next provider. So `fallback` can send one address to **three different companies**.

Multiply by the batch size for the request total: a 1000-address batch with `fallback` has a ceiling of 7000 upstream calls, though in practice a healthy chain short-circuits at Census on the first attempt and issues 1000. Since there is no cache, an identical request repeats the whole thing. The 30-second deadline is what actually bounds a pathological case, at the cost of reporting the remaining addresses as deadline errors — see [The timeout interaction to know about](#the-timeout-interaction-to-know-about).

<a id="privacy-and-data-sharing"></a>

#### Privacy and data sharing

Postal addresses and precise coordinates are location data about identifiable premises. This section states exactly what leaves the process, where it goes, and what this service can and cannot promise about it.

**What the service itself retains: nothing.** There is no database, no cache, no session, no queue, and no application log sink — no `console` call, no stdout or stderr write, no telemetry. A request's data lives in process memory for the duration of that request and is gone when it returns. That is a real property, verifiable in `server.js`, and it is also the *limit* of what this service can promise, because the interesting disclosure is outbound.

**What is sent upstream, field by field.** Only the normalized address is sent — never the raw request body, never the whole batch, and nothing that identifies the caller:

| Sent to the provider | Source field | Notes |
|----------------------|--------------|-------|
| Street | `street_norm` | Upper-cased, whitespace-collapsed |
| City | `city_norm` | Upper-cased |
| State | `state_norm` | Two-letter code |
| ZIP | `zip5` | Five digits only — **`zip4` is never sent**, because the add-on identifies a delivery segment rather than a coordinate |

The four fields are assembled into a single-line query string. No IP address, header, cookie, or identifier of yours is forwarded; the provider sees a request from your deployment's egress address, not from your caller.

**Which providers may receive it.** Whichever the resolved chain reaches — see [How many upstream calls one address costs](#how-many-upstream-calls-one-address-costs). With `fallback`, one address may be disclosed to the **US Census Bureau, the OpenStreetMap Foundation's public Nominatim service, and Google** in that order. With a single named provider, only that provider.

**What happens to it there is governed by their terms, not by this service.** This is the part that process-level non-retention does not cover, and it is not a small caveat:

| Provider | Who operates it | Retention governed by |
|----------|-----------------|-----------------------|
| `census` | US Census Bureau (US federal government) | Its own published terms and applicable federal records policy |
| `nominatim` | OpenStreetMap Foundation, public shared instance | The OSMF Nominatim Usage Policy, which **explicitly warns against submitting personal or confidential material to the public service.** See [Running the `nominatim` provider](#running-the-nominatim-provider) — this is one of the reasons that provider is not deployable here as configured. |
| `google` | Google | The Google Maps Platform terms of service |
| `smartystreets` | Smarty | The Smarty terms of service |

Assume every provider logs the queries it receives. Read the terms of whichever you enable, and if the addresses you process are personal data under a regime such as the GDPR or a US state privacy law, then selecting a provider is a processor decision with the obligations that follow — a contractual basis, a lawful basis for the transfer, and a record of it. This service cannot make that decision for you, which is why `GEOCODING_PROVIDER` has no default.

**What the request path itself exposes.** All five endpoints are unauthenticated by design ([Limitations](#limitations-and-out-of-scope)), so anyone who can reach the service can submit addresses and read geocodes, and can spend your metered quota doing it. Put an authenticating proxy in front; the requirements are in [Managed platform](#managed-platform). Responses carry `Cache-Control: no-store` so intermediaries do not retain them ([Response headers](#response-headers)).

**Where the provider credential travels — it is not the same for both.** `census` and `nominatim` send no credential at all, so only two providers have anything to protect here, and they protect it differently. The difference decides what you have to redact:

| Provider | Credential transport | What that means for a log |
|----------|----------------------|---------------------------|
| `smartystreets` | An `Authorization: Basic` header carrying `SMARTYSTREETS_AUTH_ID` and `SMARTYSTREETS_AUTH_TOKEN`. Smarty accepts a query-parameter form as well; this service deliberately does not use it. | Nothing sensitive is in the URL, so a URL-only access log does not capture the credential. Anything that records request **headers** — a forward proxy, an APM agent, a tracing span — does. Redact `Authorization`. |
| `google` | The `GOOGLE_MAPS_API_KEY` as a **`key=` query parameter in the request URL**. This is not a choice this service makes: Google's Geocoding API authenticates by query parameter and offers no header equivalent. | Any egress log, proxy access log, or tracing span that records the **request URL** records the key. **Redact `key=` there.** Measured with a placeholder credential, the outbound URL is `https://maps.googleapis.com/maps/api/geocode/json?address=…&key=…` and the only header sent is `Accept: application/json`. |
| `census`, `nominatim` | No credential is sent. | None. |

Nothing leaks from this process itself. It writes no log lines at all ([Observability and Health](#observability-and-health)), and no provider request URL or credential is ever echoed into a response body — a provider failure is reported by status and provider name, without the URL that carries the key ([Group 5 — Geocoding providers](#code-walkthrough)). The exposure is entirely in whatever sits between this service and the provider, which is exactly the layer you control. Note separately that **the address is in the outbound query string for every provider**, `census` and `nominatim` included, so a URL-logging intermediary captures the addresses whichever provider you configure — and that is a privacy question, not a credential one.

**What this repository publishes.** The fifty addresses themselves were already here: they are the committed contents of `geoaddress-50-csv.csv`. What this document adds is the **coordinate pairing** — [`POST /api/upload`](#post-apiupload) prints that endpoint's complete captured response, which pairs every one of the fifty with the coordinate Census returned for it, and the smaller examples show five more between them. That is a deliberate consequence of this project's documentation contract, which requires every example to show its real response body rather than a summary; it is not an oversight. If you fork this repository into a setting where publishing that pairing is unacceptable, the upload body block is the one to remove, and the aggregate table beside it preserves what the example demonstrates. Note also that the generated `docs/api/index.html` embeds the same content — see [Generating API Documentation](#generating-api-documentation), which is why that tree should not be served from a public origin.

*Source: `server.js` `geocodeAddress` (query construction, `REQUIRED_QUERY_FIELDS`), `geocodeWithGoogle` (`key=` query parameter), `geocodeWithSmartyStreets` (`Authorization: Basic` header), `sendJson` (response headers), full-source scan for persistence and log sinks; OSMF Nominatim Usage Policy; Technical Specification §1.3.2 (excluded capabilities).*

<a id="which-failures-are-retried"></a>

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

**When `Retry-After` is not honored.** A provider can ask for a delay longer than any request here could survive. Waiting it out would spend the remaining budget and still fail, while ignoring it and retrying after 500 ms would hit a provider that has just said to stop. So a requested delay **above one minute** — twice the whole request budget — ends the attempt immediately with the `429` or `503` intact. Measured: `Retry-After: 1` produces a second attempt 1002–1014 ms later; `Retry-After: 300` fails after a single attempt in under a millisecond.

**A shorter delay is waited out, and the deadline is what interrupts it.** The ceiling is a fixed one minute, not a comparison against the time the request has left: the retry wrapper is handed a cancellation signal rather than a deadline. That is enough, because the wait is abortable — a `Retry-After` the request cannot in fact afford ends the moment the 30-second deadline expires (or the client disconnects), and the request then reports that outcome rather than making another attempt. Measured: a 30-second `Retry-After` under a deadline expiring at 500 ms ended at 502–512 ms, after one attempt, with the deadline error rather than a provider error.

**The computed backoff carries jitter; a server-directed delay does not.** The interval doubles per attempt — 500 ms then 1000 ms — and each wait is drawn uniformly from the lower half of its interval, so the actual waits fall in `[250, 500)` ms before the second attempt and `[500, 1000)` ms before the third. Drawing from a band that moves with the interval, rather than from `[0, interval)`, is **equal jitter**: it spreads the callers without ever collapsing the delay toward zero, which is what full jitter permits. Without any jitter a fleet retrying on an identical schedule reconverges on a recovering provider in a thundering herd, turning one transient failure into a sustained one. Measured over eighteen observations, the first-retry gap ranged from 262 to 488 ms and the second from 504 to 931 ms — spread across each band rather than landing on 500 and 1000 every time, and never outside it. A `Retry-After` is left exactly as asked, because a provider that named an instant should not have its callers scattered around it.

**Every provider response is read through a byte ceiling.** `response.json()` buffers whatever the provider sends, which makes the size of the allocation the upstream's choice. The body is streamed and counted instead, and cancelled at 1048576 bytes — a geocoding answer for one address is a few hundred bytes to a few kilobytes, so the ceiling is three orders of magnitude of headroom and still bounds a body that is wrong rather than large. Measured: a stub streaming 4 MiB is refused in 10 ms.

<a id="running-the-nominatim-provider"></a>

#### Running the `nominatim` provider

This provider needs no configuration, which is exactly why this section is the part of the documentation most likely to be skipped and most consequential to skip. The endpoint is the public `nominatim.openstreetmap.org` instance, compiled in as a module constant.

> **The public instance is not a deployable target for this service.** The OpenStreetMap Foundation's Nominatim Usage Policy requires applications whose primary function is related to geocoding to run their own service — and geocoding is precisely this service's primary function. So `GEOCODING_PROVIDER=nominatim` is fine for a local trial and is **not** a production setting on its own: a deployment either routes that hostname to an instance it runs, as described below, or selects `census`, `google`, or `smartystreets` instead.

```bash
GEOCODING_PROVIDER=nominatim    # local trial only; see the routing note below
```

Four provisions of that policy bear directly on this service:

| Provision | What it means here |
|-----------|--------------------|
| Applications whose primary function is related to geocoding **must run their own service** | This service's primary function *is* geocoding, so any deployment using this provider stands up its own Nominatim instance. This is not a volume threshold to grow into — it applies to the service as shipped. |
| Limits apply **per application**, as "the sum of traffic by all your users" | A per-process rate limit cannot deliver compliance for a deployment. Two instances each honoring one request per second issue two per second between them. |
| Results **must be cached** on the requesting side, and repeated identical queries may be treated as faulty | This service has no cache. Every request re-runs the pipeline, so two identical requests produce two upstream calls. |
| An application must be able to **switch endpoints on request** | This service reads no endpoint override, so switching is a network-layer operation rather than a configuration change. |

**The conclusion these four provisions add up to: do not deploy this service with `GEOCODING_PROVIDER=nominatim` or `GEOCODING_PROVIDER=fallback` against the public instance.** Not "prefer not to" — the first two provisions cannot be satisfied by anything this process can do, and `fallback` reaches Nominatim automatically as the second link in the Census → Nominatim → Google chain, so selecting `fallback` opts into the same violation without naming it. Compliance would need a configurable validated endpoint, a deployment-wide throttle, and a result cache; all three sit outside the frozen contract this service implements (see [Limitations and Out of Scope](#limitations-and-out-of-scope)), so they cannot be added here. **Treat this as a release blocker for any deployment that selects either value.** Use `census` — free, no credential, same US coverage — or `google` or `smartystreets` if you need their coverage and are willing to meter them.

**If you run your own Nominatim instance.** The endpoint is a compiled-in constant, so reaching your instance is a network-layer decision — but it has to be one that keeps TLS identity intact. Use an **egress proxy or service-mesh route that terminates and re-originates TLS with a certificate your client trusts**.

**Do not do it with DNS.** Pointing a private `A` record for `nominatim.openstreetmap.org` at your own host does not work and should not be attempted: your instance cannot present a certificate valid for a hostname it does not control, so the connection either fails verification outright or is only made to "work" by disabling verification — which trades a policy violation for a substantially worse security posture, on the exact request that carries the address being geocoded. An earlier revision of this document recommended precisely that; it was wrong, and it has been removed.

Even with a correctly proxied private endpoint, note what does *not* change: this service still has no cache and still paces per process rather than per deployment, so the caching provision and the aggregate-rate provision remain yours to satisfy in front of the service.

Source: `server.js` `geocodeWithNominatim`, `PROVIDER_FALLBACK_CHAIN`.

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

Both terminal outcomes are real and distinguishable. Captured with `GEOCODING_PROVIDER=google` and no key set — no provider answered at all, so the message is `geocoding_error` naming the variable to set:

```json
{"row_index":0,"raw_value":"2763 Bell Rd ,Mansfield,OH, 44904-9759","parsed":{"street":"2763 Bell Rd","city":"Mansfield","state":"OH","zip":"44904-9759"},"normalized":{"street_norm":"2763 BELL RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"9759"},"geocode":null,"errors":[{"row_index":0,"raw_value":"2763 Bell Rd ,Mansfield,OH, 44904-9759","error_type":"geocoding_error","message":"Every provider failed (google: GOOGLE_MAPS_API_KEY is not configured.).","stage":"geocoding"}]}
```

Captured with `GEOCODING_PROVIDER=census` against an address that does not exist — the provider answered and had no match. `Providers attempted` lists whichever links the chain actually reached, so with `fallback` it would name all three:

```json
{"row_index":0,"raw_value":"99999 Nonexistent Phantom Rd ,Mansfield,OH, 44904","parsed":{"street":"99999 Nonexistent Phantom Rd","city":"Mansfield","state":"OH","zip":"44904"},"normalized":{"street_norm":"99999 NONEXISTENT PHANTOM RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":null},"geocode":null,"errors":[{"row_index":0,"raw_value":"99999 Nonexistent Phantom Rd ,Mansfield,OH, 44904","error_type":"geocoding_no_match","message":"No provider matched the address. Providers attempted: census.","stage":"geocoding"}]}
```

---

<a id="deployment"></a>

## Deployment

<a id="local-operation"></a>

### Local operation

```bash
npm install
npm start
```

`npm start` runs in the foreground and holds the terminal, so ask the running process from a second one:

```bash
curl -s http://localhost:8000/health
```

**`localhost` is how you reach it, not a limit on who can.** The process binds every interface — `server.listen(PORT)` is called with no host argument, so the listener comes up on the wildcard address in both families, and the same `/health` request answers `200` on any address the machine holds:

```bash
netstat -an | grep ':8000' | grep LISTENING
```

```text
  TCP    0.0.0.0:8000           0.0.0.0:0              LISTENING
  TCP    [::]:8000              [::]:0                 LISTENING
```

Two listeners, one per address family, both wildcard. On a laptop behind a firewall that is unremarkable. On a shared build host, a bastion, a container with a published port, or a VM with a public interface it is not, because this service has no authentication and no rate limiting to fall back on ([Limitations and Out of Scope](#limitations-and-out-of-scope)). Before running it anywhere but your own machine, read [Mandatory edge controls](#mandatory-edge-controls) — row 9 is this exact fact and what to do about it.

The service is a single process with no business or persisted state. Stopping it loses nothing, because nothing is persisted between requests.

<a id="container-build"></a>

### Container build

The image is small because the dependency footprint is: a pinned slim Node.js 24 base, the manifest, and one source file. **Nothing is installed and nothing is fetched from a package registry at build time** — the runtime has zero dependencies, so the build has no registry step to fail, to be tampered with, or to make non-reproducible.

This listing is **documentation, not a file in this repository** — the requirement is for a deployment guide. Copy it into a `Dockerfile` in your own deployment pipeline if you want it:

```dockerfile
# Documentation only - this repository intentionally ships no Dockerfile.
#
# Pinned by version AND by digest. The version tag states the intent; the digest
# is what actually makes the build reproducible, because a tag can be repointed
# at new content while the digest cannot. Resolve and review the digest yourself
# before adopting it - see "Pinning and refreshing the base image" below.
FROM node:24.19.0-slim@sha256:3638d9a6fe4030bd716be989438248074489337ba3275657f93595428be4fc03

WORKDIR /usr/src/app

# No install step. The service has zero runtime dependencies, so there is nothing
# to install: `npm install --omit=dev` here would still contact the registry and
# resolve the dev tree's metadata only to install none of it, which buys a
# network dependency and a supply-chain surface in exchange for an empty
# node_modules. The manifest is copied for provenance - so the running image
# records its own name, version, and engines floor - not to be installed from.
COPY package.json ./

# These are the only files the service needs at runtime.
COPY server.js ./
COPY geoaddress-50-csv.csv ./

# EXPOSE is documentation for whoever runs the image - it declares the port and
# restricts nothing. The service restricts nothing either: it binds every
# interface (see "Mandatory edge controls", row 9), so how you publish this port
# is the control. Publish it to loopback unless something in front needs it.
ENV PORT=8000
EXPOSE 8000

# Run unprivileged. The base image ships a "node" user for exactly this.
USER node

CMD ["node", "server.js"]
```

Run it with the port published only where it is needed, because `-p 8000:8000` binds the host side on every interface too:

```bash
docker run --rm -p 127.0.0.1:8000:8000 -e GEOCODING_PROVIDER=census \
  "${REGION}-docker.pkg.dev/${PROJECT_ID}/${REPOSITORY}/${IMAGE_NAME}:${TAG}"
```

`-p 127.0.0.1:8000:8000` is the container-level form of row 9: it makes the published port reachable from the host's loopback only, which is exactly what a reverse proxy on the same host needs and nothing more. Widen it deliberately — to a specific interface, or with a firewall rule admitting a specific source — rather than by leaving the host side wildcard.

#### Pinning and refreshing the base image

The digest above is the multi-platform image index for `node:24.19.0-slim`, resolved from the registry and covering `linux/amd64`, `linux/arm64/v8`, and `linux/ppc64le`. **Do not copy it on trust — re-resolve it and review what you get**, both because a digest should be verified rather than inherited and because it will go stale as the base image is rebuilt for its own OS-level patches:

```bash
docker buildx imagetools inspect node:24.19.0-slim
```

Two rules for keeping it current, which pull in opposite directions and both matter:

- **Never float the tag.** `node:24-slim` resolves to whatever the latest 24.x happens to be at build time, which means two builds of the same commit can ship different runtimes — including one below the [security floor](#the-runtime-version-is-a-security-control). A floating tag also silently un-pins the fix set the floor exists to guarantee.
- **Never freeze the digest forever.** A pinned digest stops receiving base-OS patches. Refresh it on a **controlled cadence** — a scheduled review, plus an out-of-band refresh whenever a Node.js security release or a base-image CVE lands — and treat each refresh as a reviewed change: re-resolve, confirm `node --version` in the new image still meets the floor, then update the pin.

Verify the floor is actually met by the image you built, rather than assuming the tag told the truth:

```bash
docker run --rm node:24.19.0-slim@sha256:3638d9a6fe4030bd716be989438248074489337ba3275657f93595428be4fc03 node --version
# v24.19.0
```

Build and push using the specified naming convention. The six variables are yours to set; define them all first so every command below runs as written rather than expanding to empty strings:

```bash
export REGION=us-east1
export PROJECT_ID=your-gcp-project
export REPOSITORY=your-artifact-registry-repo
export IMAGE_NAME=address-geocoding-service
export SERVICE_NAME=address-geocoding-service
export TAG=$(git rev-parse --short HEAD)
```

`SERVICE_NAME` is the deployed service's name on the platform and `IMAGE_NAME` is the image's name in the registry. They are separate variables because the two names need not agree — the same image is often deployed as `address-geocoding-service-staging` and `address-geocoding-service` — and they are set to the same value here because that is the simple case. `TAG` is derived from the commit rather than typed, which is what makes the image identify what is running and a rollback name an exact build.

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

<a id="managed-platform"></a>

### Managed platform

The deployment target is Cloud Run in region `us-east1`. The service fits its model directly: one HTTP process, one port, no local disk, no background work between requests. **No business or persisted state lives in the process** — no session, no cache, no accumulated result. The one exception is deliberate and worth naming: the `nominatim` adapter keeps in-process request-pacing state so it can hold its one-request-per-second floor across requests. That state is per-instance, which is what makes the pacing floor per-instance too; see [Running the `nominatim` provider](#running-the-nominatim-provider) before scaling out with that provider selected.

```bash
gcloud run deploy "${SERVICE_NAME}" \
  --image "${REGION}-docker.pkg.dev/${PROJECT_ID}/${REPOSITORY}/${IMAGE_NAME}:${TAG}" \
  --region us-east1 \
  --port 8000 \
  --memory 512Mi \
  --timeout 35s \
  --no-allow-unauthenticated \
  --set-env-vars GEOCODING_PROVIDER=census
```

**`--memory 512Mi` and `--timeout 35s` are not optional garnish.** The memory figure is the specification's envelope, and [Resource envelope](#resource-envelope) shows what a single request actually costs against it. `--timeout 35s` sits just above the service's own 30-second deadline so the service answers first and the platform never truncates a response it was about to send. Concurrency is left at the platform's own default: the service caps nothing at the socket level, so the ceiling to tune is the memory envelope rather than a number this process enforces.

**`--no-allow-unauthenticated` is a requirement, not a hardening suggestion** — see [Mandatory edge controls](#mandatory-edge-controls) immediately below. The command above sets `GEOCODING_PROVIDER=census` deliberately; do not substitute `fallback` or `nominatim` without first reading [Running the `nominatim` provider](#running-the-nominatim-provider).

**Where the bind scope matters, and where it does not.** The process listens on every interface inside its container (row 9 of [Mandatory edge controls](#mandatory-edge-controls)). On Cloud Run that container is not routable except through the platform's own front end, so the reachable surface is what the platform's authentication and ingress settings say it is — `--no-allow-unauthenticated` plus an `--ingress` setting narrower than `all` if the service should not be callable from the internet at all. The bind scope becomes yours to handle the moment you run this image anywhere else: on a VM, in Kubernetes with a `hostPort`, in Docker Compose, or beside a proxy on the same host. Do not carry the platform's convenience over to those, because none of them provides it.

Provider credentials belong in the platform's secret manager, referenced as environment variables. Do not bake `GOOGLE_MAPS_API_KEY` or the SmartyStreets pair into the image; an image is copied and shared far more freely than a secret should be.

*Source: Technical Specification §8.1.1.1.*

<a id="mandatory-edge-controls"></a>

### Mandatory edge controls

**These are deployment prerequisites, not recommendations. Do not expose this service to a network you do not control until every applicable row is in place.**

The reason is structural rather than incidental. Authentication and rate limiting are excluded from this service's scope by its governing specification (see [Limitations and Out of Scope](#limitations-and-out-of-scope)), so **the service contains none and will never contain any** — no API key check, no per-client throttle, no per-caller budget. Every one of the five endpoints answers anyone who can reach the port. The in-process limits the service *does* have — 1000 addresses, 1000 CSV data rows, a 30-second request deadline — bound the *work* one request may ask for; they are not abuse control and cannot be pressed into that role. There is deliberately no socket cap and no body-size limit, because the specification states neither, so nothing in this process bounds how many connections a caller opens or how many bytes one request carries. Concretely, an unauthenticated caller can open connections until the memory envelope is exhausted, a single large request costs roughly **12 × its payload in peak memory** and produces a response roughly 3 × its payload (see [Resource envelope](#resource-envelope)), and with the `fallback` chain one batch can issue up to 7000 upstream provider calls (see [How many upstream calls one address costs](#how-many-upstream-calls-one-address-costs)). Nothing in this codebase stands between that caller and your provider bill.

**And the process accepts connections on every interface, which is what makes the rows below load-bearing rather than precautionary.** `startServer` calls `server.listen(PORT)` with no host argument, so Node binds the wildcard address. Measured on the running service: `netstat -ano` reports **both** `0.0.0.0:<PORT>` and `[::]:<PORT>` as `LISTENING`, `Get-NetTCPConnection` gives the listener's `LocalAddress` as `::`, and `GET /health` answered `200 {"status":"ok"}` on `127.0.0.1`, on `[::1]`, and on **every one of the host's non-loopback addresses**. Nothing in this repository narrows that, and nothing here should be added to narrow it: the specification names `PORT` and no bind-address key, so introducing one would extend a configuration contract this project does not own (see [Configuration Reference](#configuration-reference)). **Restricting reachability is therefore an operator action rather than a code setting, and it is row 9 below.**

The consequence is worth stating in one sentence, because it is the thing this section is easiest to read past: a reverse proxy in front does not take the service's own port off the network — it sits *beside* it. The `proxy_pass http://127.0.0.1:8000` in [TLS termination](#tls-termination) says where the proxy sends traffic; it says nothing about what the service will accept from elsewhere, and by default the service accepts from everywhere.

The controls therefore have to live at the edge — Cloud Run, a load balancer, or the reverse proxy in [TLS termination](#tls-termination) — with row 9 being what forces traffic through that edge in the first place:

| # | Control | Required when | Why this specific control |
|---|---------|---------------|---------------------------|
| 1 | **Authenticated access.** Cloud Run IAM (`--no-allow-unauthenticated`) with per-caller service accounts, or an authenticating proxy or API gateway in front. | **Always.** | Without it, every other control below is per-IP guesswork against an anonymous population. Authentication is what makes a quota attributable, a bad actor revocable, and an incident investigable. |
| 2 | **Per-client connection and request-rate quotas** at the edge. | **Always.** | The service caps nothing at the socket level, so a single client can open as many connections as the instance's memory allows and crowd out every other caller. A per-client ceiling is what turns a shared instance into a fair one. |
| 3 | **Body-size limit** at the edge. This is the **only** enforcement point for the byte dimension of the contract, and the number it holds is an input to row 4. | **Always.** | The service enforces no size limit of its own — the specification counts items and rows, not bytes — so whatever the edge applies is the only one in force, and if the edge applies none then none exists. A request's peak memory is about **12 × its payload** ([Resource envelope](#resource-envelope)), so the cap you choose *is* the per-request memory ceiling: 8 MiB ⇒ ~96 MB, 32 MiB ⇒ ~390 MB against a 512 MiB instance. Set it above the largest contract-valid request you intend to serve — a 1000-address batch can exceed 1 MiB — and below `envelope ÷ 12 ÷ intended concurrency`. Too low and the proxy refuses requests the API accepts, with its own HTML page instead of the documented `413`. Present in the Nginx listing as `client_max_body_size 8m`. |
| 4 | **Concurrency limit** at the platform, derived from row 3's number. | **Always.** | The service caps nothing itself, so this is the only bound on how many requests share an instance. Use the procedure in [Sizing platform concurrency](#sizing-platform-concurrency): the larger of a ~30 MB per-item floor and 12 × row 3's byte cap, divided into the envelope. With `client_max_body_size 8m` that is about **5 concurrent requests** per 512 MiB instance. Repeated here because it is a control and not only a tuning knob. |
| 5 | **Circuit breaking / outlier ejection** at the load balancer. | **Always.** | The service has no breaker of its own. A provider outage turns every request into a full timeout-and-retry walk of the chain, and without a breaker that backlog is absorbed by your instances until the platform's concurrency limit converts it into refused or queued requests. |
| 6 | **Restrict the Google key to the Geocoding API only**, in the Google Cloud console. | Whenever `google` is reachable — including via `fallback`. | An unrestricted key is usable against every API in the project, so a leak is not scoped to geocoding. Google's own guidance is explicit that unrestricted keys can incur charges. |
| 7 | **Restrict the Google key by IP/CIDR** to the service's egress addresses, which requires **stable egress** — on Cloud Run, a VPC connector or Direct VPC egress with Cloud NAT. | Whenever `google` is reachable. | An IP restriction is what makes a leaked key useless to anyone else. It only holds if your egress addresses are stable, which by default on a serverless platform they are not — so the egress configuration is part of the control, not a prerequisite for it. |
| 8 | **Provider quota caps plus budget alerts and monitoring** on the upstream account. | Whenever a **metered** provider is reachable — `google` or `smartystreets`, including via `fallback`. | This is the only control that bounds financial loss. Given the 7000-call ceiling per batch and no authentication in the service, a quota cap is the difference between a rejected request and an unbounded invoice. Alerting matters as much as the cap: Google explicitly warns that authentication is required for client access to proxy servers, and a proxy in front of a metered API is exactly what this service is. |
| 9 | **Restrict who can reach the service port**, because the process itself restricts nobody. Pick whichever applies to how you run it: a host firewall admitting only the proxy or load balancer; a loopback-only container publish, `docker run -p 127.0.0.1:8000:8000`; a private network or VPC with no route from the internet; or the platform's own ingress setting. | **Always.** | `server.listen(PORT)` passes no host, so the socket accepts on `0.0.0.0` and `[::]` — measured above. Rows 1 through 5 are enforced by whatever sits in the request path, and a caller who connects to the service port directly is not in that path, so they meet **none** of them: no authentication, no quota, no body-size cap, no concurrency limit, no breaker. This row is what makes the request path the only path. Two ways it is commonly missed: publishing a container port as `-p 8000:8000` binds it on every interface of the *host* as well, which is the same omission one layer out; and running the proxy on the same host as the service leaves the service's port reachable beside it unless a firewall rule says otherwise. |

**A note on where this leaves you if you skip row 1.** Rows 2 through 9 are still worth having, but per-IP quotas are trivially evaded and a budget alert tells you about the loss after it happens. Authenticated access is the control the others depend on; the rest are depth behind it — except row 9, which is not depth behind anything. It is the precondition that puts callers in front of rows 1 through 5 at all, so skipping *it* does not weaken the others, it bypasses them.

Source: `server.js` `startServer`, `MAX_BATCH_ADDRESSES`, `MAX_CSV_ROWS`, `PROVIDER_FALLBACK_CHAIN`. The bind scope is measured, not inferred: `netstat -ano`, `Get-NetTCPConnection -State Listen`, and a `GET /health` against each of the host's addresses, all against the running service. Response-amplification and call-ceiling figures are the measured ones in [Resource envelope](#resource-envelope) and [How many upstream calls one address costs](#how-many-upstream-calls-one-address-costs).

<a id="tls-termination"></a>

### TLS termination

The service speaks plain HTTP and does not terminate TLS itself. Terminate it in front — the managed platform does this for you, or Nginx does when you run the container yourself:

```nginx
# Do not advertise the proxy's version in responses or error pages. Shown here at
# the outer level, which in a real nginx.conf means inside http{} so it covers
# every server block. It is also valid inside server{} or location{} if you would
# rather scope it - but scoping it means remembering to repeat it.
server_tokens off;

server {
    listen 443 ssl;
    server_name geocoding.example.com;

    ssl_certificate     /etc/ssl/certs/geocoding.crt;
    ssl_certificate_key /etc/ssl/private/geocoding.key;

    # The service enforces no body-size limit of its own, so this is the only
    # one in force. Size it for the batches your callers actually send: a
    # 1000-address batch is contract-valid and can exceed 1m, and a proxy
    # refusal arrives as nginx's HTML error page rather than the service's JSON.
    client_max_body_size 8m;

    # HSTS. Add this ONLY once every route on this hostname is served over
    # HTTPS, including redirects - see the warning below the listing.
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;

    location / {
        # Where the proxy SENDS traffic. It is not where the service listens:
        # the service binds every interface, so port 8000 stays reachable
        # beside this proxy until a firewall rule or a loopback-only container
        # publish says otherwise. See "Mandatory edge controls", row 9.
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

        # The service already sets both of these on every response it writes
        # itself. They are repeated here to cover the responses it does NOT
        # write: nginx's own error pages, and the parser-level 408, 400 and 431
        # Node can emit before any handler runs - see "Responses the application
        # does not write". `always` is required - without it add_header applies
        # only to 2xx/3xx and skips exactly those cases.
        add_header Cache-Control "no-store" always;
        add_header X-Content-Type-Options "nosniff" always;
    }
}
```

The service imposes no body-size limit of its own, so whatever `client_max_body_size` your proxy applies is the effective one — and a proxy refusal arrives as that proxy's error page rather than as this service's JSON. Set it to fit the batch sizes your callers send.

**This listing terminates TLS; it does not take the service off the network.** Every control in it — the body-size cap, the header assertions, the timeouts, and TLS itself — applies to traffic that arrives *through* it. The service continues to accept connections on `0.0.0.0:8000` and `[::]:8000` at the same time, so on this topology a caller who reaches port 8000 directly gets a plaintext, unauthenticated, uncapped path to the API. Pair the listing with row 9 of [Mandatory edge controls](#mandatory-edge-controls) — a firewall rule admitting only this proxy, or a loopback-only container publish — or the block above is a second door rather than the only one.

Three things about that listing worth stating rather than leaving to be inferred:

- **`add_header` inside `location` replaces the inherited set.** Nginx does not merge `add_header` directives across nesting levels — declaring any in `location /` discards the ones declared in `server`. The HSTS header above therefore has to be repeated inside `location /` too if you keep both blocks, or moved down into it. Verify against the proxy rather than against the service, and confirm all three headers are present:

  ```bash
  curl -i https://geocoding.example.com/health
  ```

  Use `-i` with a `GET`, not `-I`. `-I` sends a `HEAD` request, and this service routes `GET` and `POST` only — a `HEAD` is an unmatched route and answers `404` by design, which makes it a confusing thing to read a header set from even though `always` does apply the headers to it.
- **Do not enable HSTS until HTTPS is genuinely universal for the hostname.** `max-age=31536000` instructs browsers to refuse plaintext for a year, and it is not quickly reversible. If any route on this hostname still needs to answer over HTTP, ship without HSTS first, complete the migration, then add it. Consider a short `max-age` during the transition.
- **The two application headers are duplicated on purpose, and that duplication is the point.** `sendJson` sets `Cache-Control: no-store` and `X-Content-Type-Options: nosniff` on every response the application produces (see [Response headers](#response-headers)). It cannot set them on responses that never reach the application, and there are more of those than the timeout: Node's `408`, its `400` on an unparseable method token, its `400` on a missing `Host`, its `431` on an oversized header block — all enumerated with measurements in [Responses the application does not write](#responses-the-application-does-not-write) — plus nginx's own error pages. The proxy is the only component positioned to cover any of them, which is why this is a **deployment obligation and not belt-and-braces**. If a header is required by policy on 100% of responses, it has to be applied here. One case even the proxy cannot cover: at header sizes far beyond the limit the client may receive nothing at all, and a response that is never written cannot be decorated.

CSP and frame-ancestors headers are deliberately **not** in the listing. Every route this proxy fronts returns `application/json` and none is a document a browser renders, so those headers would be inert. They do become relevant for the generated HTML in `docs/api/` — but that is a separate artifact with a separate policy, and [Generating API Documentation](#generating-api-documentation) explains why it should not be served from a public origin at all.

<a id="health-probe-configuration"></a>

### Health probe configuration

| Probe | Path | Method | Success | Suggested period | Suggested failure threshold |
|-------|------|--------|---------|------------------|-----------------------------|
| Liveness | `/health` | GET | `200` | 10 s | 3 |
| Readiness | `/ready` | GET | `200` | 10 s | 3 |

**Configure both probes with `GET`, not `HEAD`.** A `HEAD` request matches no route here — the path matches but the method does not, and the router requires both — so it answers `404`, which an orchestrator reads as a failing instance. The specification names `GET` for both probes, and the router serves exactly the methods it documents.

Point liveness at `/health` and readiness at `/ready`, never the reverse. `/health` answers from the process alone, so it fails only when the process is genuinely unable to serve — which is the one condition a restart can fix. `/ready` answers only when the dataset is readable **and** a provider is configured with the credentials it needs, so an instance that was never going to be able to work is taken out of rotation instead of restarted in a loop.

`/ready` catches two distinct problems, each with its own `message`: a missing or unrecognized `GEOCODING_PROVIDER`, and a provider selected without the credential it needs (`missing_credential`). What it does not catch is an instance whose configuration is complete but whose egress is blocked; that surfaces as `geocoding_error` on real traffic, so alert on the error rate rather than expecting the probe to find it. [`GET /ready`](#api-documentation) sets out the full list of what the probe leaves unproven.

**Neither probe can hang on an upstream, but neither is immune to the work in flight beside it.** Every check is local — one 2250-byte file read and a look at the environment — so no probe response waits on a provider. What a probe *does* wait for is the event loop, and this service processes a request body synchronously once it has arrived. A probe issued while a large request is being tokenized and serialized is answered after that span finishes, not during it.

Measured with a keep-alive prober at 100 ms intervals, one request in flight, Node.js 24.19.0:

| In flight | `/health` maximum during |
|-----------|--------------------------|
| nothing (idle) | 7.19 ms |
| 1000 dataset-shaped rows — the documented maximum shape | 27–119 ms |
| 15.63 MiB (1000 rows × 16 KiB, contract-legal) | 299 ms |
| 32 MiB in a single CSV field | 431 ms |

The bound scales with payload bytes at roughly **25–30 ms per MiB**, and it is the same for a JSON batch as for a CSV upload — 256 ms and 299 ms respectively for the same 15.63 MiB of content. Every probe in every run answered `200`; the exposure is latency, never a failed check.

**So set a probe timeout with headroom rather than relying on a platform default.** A default of 1 s is comfortable for documented-shape traffic and for payloads up to about 32 MiB. Beyond that, bound it the other way — with the row-3 byte cap in [Mandatory edge controls](#mandatory-edge-controls) — because a probe timeout shorter than the largest in-flight synchronous span is how an orchestrator restarts a healthy process and drops its in-flight work (see [Recovery expectations](#recovery-expectations)). With `client_max_body_size 8m` in force the worst case is about 200 ms, and any timeout works again.

An earlier revision of this section stated that any probe timeout worked, including the default, and that probes answered in single-digit milliseconds. That held for documented-shape traffic and not for large payloads: before `parseCsv` was changed to copy runs rather than characters, one contract-legal 15.63 MiB upload held `/health` for **2369 ms**, and a 32 MiB field for over 3 s. The figures above are what it costs now.
Source: `server.js` `parseCsv`, `sendJson`

**`/ready` has a second, independent source of latency, and it is worth a wider timeout than `/health`.** It reads the dataset from disk on every call, so its tail follows the filesystem rather than the event loop: measured idle at p50 1.6 / max 2.3 ms, but **p95 24.9 and max 101.7 ms under concurrent load**, against a no-I/O `/health` control of p95 8.8 in the same run. Give the readiness probe a timeout in the hundreds of milliseconds rather than tens, and keep the failure threshold at 3 so a single filesystem stall does not pull a working instance out of rotation. Full distributions and the `/health` comparison are in [Performance Characteristics](#performance-characteristics).
Source: `server.js` `handleGetReady`

A failing readiness probe returns `500`, not the conventional `503`: the specification's status catalogue is frozen at `200`, `400`, `413`, `415`, and `500`, and inventing a sixth code would break that contract. Configure the probe to treat any non-`200` as failure and it behaves identically.

*Source: Technical Specification §6.3.5.3.*

<a id="resource-envelope"></a>

### Resource envelope

| Resource | Guidance |
|----------|----------|
| CPU | 1 vCPU per instance. Work is I/O-bound on provider calls; a second core buys little. |
| Memory | **512 MiB**, the specification's figure. What one request costs against it is measured below. |
| Concurrency | Left to the platform. The service caps nothing at the socket level, so per-instance concurrency is bounded by the memory envelope rather than by a number this process enforces — size it with the procedure below. Batch and upload requests process sequentially *inside* one request, so throughput scales by adding instances rather than by raising per-instance concurrency. **If you run the `nominatim` provider, read this together with [Running the `nominatim` provider](#running-the-nominatim-provider)**: the request spacing is per-instance, while the usage policy limit is per-application, so adding instances multiplies the rate the endpoint sees. |
| Disk | None. Nothing is written at runtime. |

#### What one request costs

Two things drive it, and a request pays whichever is larger: the **number of items** — because a result object per item is built and held until the response is written — and the **total bytes** of the payload, because the response is a multiple of them.

The multiple comes from the response schema and is not avoidable at this layer. Each `raw_value` is serialized **three** times: once as `AddressResult.raw_value`, once inside `results[].errors[]`, and once again in the top-level `errors` array, which is the same error objects flattened rather than a second set. Add the four `parsed` components, which together are about as long as the value again, and a request of *n* bytes produces a response of roughly 3*n* and a peak of roughly 11*n*. That is the shape of the F-008 contract, so it is documented rather than worked around.

**Metric.** Figures below are the rise in **peak working set** (`PeakWorkingSet64`) above a warmed, collected floor, one fresh process per payload. Working set, not V8 heap: the 512 MiB envelope is a container limit, and a heap figure understates what the container sees by roughly a factor of two. Earlier revisions of this table reported heap rises against the same envelope, which made the sizing arithmetic optimistic before any other consideration. Measured on Node.js 24.19.0 with an instant provider stub so provider latency does not colour the memory result.

**By item count** — 1000 items, the documented maximum, delivered both ways. Fixtures are stated exactly so the rows can be reproduced:

| Request | Request size | Response size | Peak working set |
|---------|--------------|---------------|------------------|
| 1000 × `xxx` — unparseable, one component where four are required | 6015 bytes | 381735 bytes (0.36 MiB) | 3.28 MB |
| 1000 × `1 Main St ,Springfield,XYZ,12` — parseable, failing two validation rules | 32015 bytes (0.03 MiB) | 863515 bytes (0.82 MiB) | 7.93 MB |
| The same 1000 values as a CSV upload | 33009 bytes (0.03 MiB) | 863515 bytes — byte-identical | 5.11 MB |
| 1000 × a 999-character value failing one validation rule | 1002015 bytes (0.96 MiB) | 4391735 bytes (4.19 MiB) | 21.76 MB |
| The same 1000 values as a CSV upload | 1003009 bytes (0.96 MiB) | 4391735 bytes — byte-identical | 20.47 MB |
| **1000 valid dataset-shaped addresses, fully geocoded** | 41015 bytes (0.04 MiB) | 412956 bytes (0.39 MiB) | **28.84 MB** |
| The same 1000 rows as a CSV upload | 42009 bytes (0.04 MiB) | 412956 bytes — byte-identical | **29.75 MB** |

The last pair is the realistic worst case and the largest of the seven, even though its payload is the second smallest: every one of its 1000 results carries a populated `parsed`, `normalized` and `geocode` object, where the failing rows carry `null`s. So **budget about 30 MB for a documented-shape request at the item limit**, and note that each pair of rows is byte-identical in response — delivery mechanism is not a cost driver.

**By payload bytes** — the same 1000-item and single-item limits with long values, which is where the byte dimension takes over. Every row below satisfies every documented limit, because no limit is expressed in bytes:

| Request | Request size | Response size | Peak working set | Peak ÷ request |
|---------|--------------|---------------|------------------|----------------|
| CSV upload, 1 row × 4 MiB quoted field | 4.00 MiB | 12.00 MiB | 43.75 MB | 10.9× |
| CSV upload, 1 row × 8 MiB | 8.00 MiB | 24.00 MiB | 83.82 MB | 10.5× |
| CSV upload, 1 row × 16 MiB | 16.00 MiB | 48.00 MiB | 180.72 MB | 11.3× |
| CSV upload, 1 row × 32 MiB | 32.00 MiB | 96.00 MiB | 390.12 MB | 12.2× |
| CSV upload, 1000 rows × 8 KiB | 7.81 MiB | 23.79 MiB | 84.19 MB | 10.8× |
| JSON batch, 1000 × 8 KiB — same content | 7.81 MiB | 23.79 MiB — byte-identical | 89.64 MB | 11.5× |
| CSV upload, 1000 rows × 16 KiB | 15.63 MiB | 47.22 MiB | 179.52 MB | 11.5× |
| JSON batch, 1000 × 16 KiB — same content | 15.63 MiB | 47.22 MiB — byte-identical | 166.96 MB | 10.7× |

**The multiplier is 10.5× to 12.2× of the payload, and it is the same for both endpoints.** The two byte-identical pairs are the proof: 84.19 against 89.64 MB, and 179.52 against 166.96 MB — within noise of each other in both directions. Cross-checked on Node.js 22.23.2: the 1000 × 16 KiB upload cost 162.57 MB, the 16 MiB single field 164.94 MB and the 1000 × 16 KiB JSON batch 174.23 MB, so the figures are not a runtime artefact.

That symmetry is recent, and worth stating because an earlier revision of this section documented the opposite. The CSV tokenizer used to accumulate each field one character at a time, which cost roughly 500 MB of heap to hold 15.63 MiB of field text; the same payload as a JSON batch cost 167 MB. A single contract-legal 15.63 MiB upload therefore peaked at **757 MB — 1.48× the whole 512 MiB envelope, at a concurrency of one** — and this section described the upload-versus-batch difference as an additive 0.32 MiB when it was in fact multiplicative and reached +590 MB. `parseCsv` now copies whole runs of characters instead, the same payload peaks at 179.52 MB, and the delivery mechanism costs nothing measurable either way.
Source: `server.js` `parseCsv`

<a id="sizing-platform-concurrency"></a>

#### Sizing platform concurrency

The service caps no number of sockets, so this arithmetic is the only bound on how many requests share an instance. Take the **larger** of the two costs, then divide:

1. **Per-item floor:** about **30 MB** per in-flight request at the 1000-item limit.
2. **Per-byte cost:** about **12 × the largest payload you allow through the edge**.
3. Concurrency ≈ 512 MiB ÷ that figure, and leave headroom — V8 does not collect at 100 % of the heap, and the figures above are peaks, not averages.

Worked, with the `client_max_body_size 8m` from the [Nginx listing](#tls-termination): 8 MiB × 12 ≈ 96 MB, which is above the 30 MB floor, so 512 ÷ 96 ≈ **5 concurrent requests** per 512 MiB instance. Raise the byte cap and that number falls proportionally: at a 32 MiB cap one request peaks at 390 MB, so a 512 MiB instance can serve one at a time and has no room for a second. **Step 2 is why a byte cap at the edge is a deployment requirement rather than a tuning preference** — without one there is no largest payload to substitute, and the arithmetic has no answer. See [Mandatory edge controls](#mandatory-edge-controls), rows 3 and 4.

*Source: Technical Specification §8.1.1.1. Measured per the metric stated above; the fixtures are described in full so each row can be reproduced.*

<a id="recovery-expectations"></a>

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
| Question | Is this process able to serve a request? | Is this instance configured to do useful work? |
| Checks | nothing beyond the process itself | `GEOCODING_PROVIDER` is set to an accepted value; the dataset is readable; at least one provider in the resolved chain has its credentials |
| Success body | `{"status":"ok"}` | `{"status":"ready","provider":"census","dataset_records":50}` |
| Failure | none by design | `500` with `{"status":"not_ready", ...}` and a `message` naming the cause as a provider plus a fixed reason code |
| Cost | approximately 1 ms idle, no I/O — but a probe waits for whatever request is in flight beside it, up to about 300 ms for a 15.63 MiB payload ([Health probe configuration](#health-probe-configuration)) | 1.4–2.3 ms idle, rising to a p95 of 25 ms under load: one 2250-byte file read **per call**, and nothing upstream contacted ([Performance Characteristics](#performance-characteristics)) |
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

Measured on Node.js 24.19.0 against the bundled dataset, `GEOCODING_PROVIDER=census`, over a live network. Numbers are `curl`'s `time_total`, so they include client and network time. Sample sizes are given because two of these rows have a wide spread that a single figure would misrepresent.

**Read these as one host on one network at one moment, not as a specification.** Every row except the two local probes is dominated by a round trip to a provider you do not operate, so the absolute figures are a property of the measuring environment as much as of this code. A re-run on the *same* machine landed outside the single-address range at both ends — a cold first call at 579 ms and a warm floor at 129 ms — and a re-run of the upload came back at 7.34 s and 7.36 s, inside its range. Expect your own numbers to differ, sometimes by tens of percent, and expect a more distant or busier provider to move them much further. The shape of the table below is the part that carries over; the digits are not a budget to hold anyone to.

| Operation | Measured | Dominated by |
|-----------|----------|--------------|
| `GET /health` | idle 0.9 – 13.7 ms, n=500 (p50 1.0, p95 1.2); the occasional double-digit sample is host scheduling rather than the handler, and it is not reliably the first call | process scheduling |
| `GET /ready` | idle 1.4 – 2.3 ms, n=500 (p50 1.6, p95 1.9); 5.6 – 6.2 ms for the first call on a cold process; **under load p95 25 ms, max 102 ms** — see below | one 2250-byte file read, on every call |
| `POST /api/address`, validation failure | 1.5 – 1.7 ms | nothing — the pipeline short-circuits before any provider call |
| `POST /api/address`, full pipeline with a provider match | 132 – 336 ms, n=8 | the provider round trip |
| `POST /api/upload`, all 50 dataset records | 6.8 – 7.2 s (about 137 – 144 ms per address), n=3 | 50 sequential provider round trips |

The shape of that table is the important part: essentially all of a request's time is the provider, and the local work is not close to being a factor. Measured directly against the exported functions, 200000 iterations, no HTTP and no provider in the path:

| Local work | Per address |
|------------|-------------|
| `parseAddress` | 0.00018 ms |
| `parseAddress` + `validateAddress` | 0.00037 ms |
| `parseAddress` + `validateAddress` + `normalizeAddress` | **0.00096 ms — about one microsecond** |

Inside a real request the marginal per-address cost is larger, because each item also builds its error objects and is serialized into the response: a 1000-item batch of unparseable addresses, which makes no provider call at all, returns in **14.5 ms (p50, n=40)** — about **0.015 ms per address**. And a whole *single*-address request end-to-end, HTTP and client time included, costs **1.37 ms (p50, n=40, min 1.25)**; that figure describes one request, not one address, and an earlier revision of this section misattributed it to the local stages as "approximately 1.5 ms per address", overstating them by three orders of magnitude. A batch's duration is therefore roughly the item count times one provider round trip, and the way to make it faster is a faster or nearer provider, not faster local code. The spread on the upload row is the provider's, not this service's: across those three runs the response was **byte-identical at 21362 bytes** every time while the elapsed time moved by about 350 ms.

**Why `/ready` costs more than `/health`, and where that difference stops being negligible.** `/health` answers from the process alone. `/ready` additionally reads the 2250-byte dataset from disk **on every call** and inspects the environment. Neither contacts anything upstream, so neither can hang on a provider — but the file read makes `/ready` sensitive to filesystem latency, and filesystem latency is not something this process controls. Measured side by side, same host, same runs:

| | idle, warm, n=500 | first call on a cold process | under concurrent load, n=2000 |
|---|---|---|---|
| `/ready` | p50 1.6, p95 1.9, p99 2.3, max **2.3 ms**, 0 samples above 7 ms | 5.6 – 6.2 ms (second call 2.8 – 3.2 ms) | p50 2.1, p95 **24.9**, p99 **45.7**, max **101.7 ms** |
| `/health` (no I/O, control) | p50 1.0, p95 1.2, max 13.7 ms | — | p50 4.1, p95 8.8, p99 28.0, max 41.1 ms |

The load column is 2000 `/ready` calls at concurrency 15 issued alongside 2000 `/health` and 4000 `POST /api/address` calls on the same instance; every one of the 8000 answered `200`. The `/health` control is what isolates the cause: both endpoints degrade under load, but `/ready`'s p95 is 2.8× the control's, and the per-call disk read is the only difference between them. On a host doing real-time anti-virus scanning of the working directory, expect the tail to be wider still.

Two corrections to earlier revisions of this text, both of which mattered for probe configuration. The documented range was **1.6 – 7.0 ms** with the slowest sample attributed to "the first call on a cold process": the range excluded the tail — a warm process was measured at 14.65 ms before this revision and at up to 101.7 ms under load — and the attribution does not hold, since a cold first call costs about 6 ms and is nowhere near the maximum. What is true is that a cold first call costs roughly twice a warm one. The idle figures also improved as a side effect of the `parseCsv` change: `/ready` parses the dataset on every call, and its warm maximum over 500 samples is now 2.3 ms where a single 100-sample run previously produced 14.65 ms. Nothing here needs a cache to fix: caching the dataset would trade a measurable tail for a staleness the specification does not ask for, and would stop the probe from noticing that the file it reports on has gone.
Source: `server.js` `handleGetReady`, `readAddresses`

*Per-stage budget and batch targets are governed by Technical Specification §6.3.7.1; the figures above are what this implementation measured rather than a restatement of that budget.*

<a id="the-timeout-interaction-to-know-about"></a>

### The timeout interaction to know about

Per-provider timeouts and retries are the specification's, and left to themselves they add up past the 30-second limit. With the `fallback` chain, an address where every provider times out on every attempt would cost roughly: Census 2 attempts at 10 s plus 500 ms of backoff, Nominatim the same, then Google 3 attempts at 5 s plus 1.5 s of backoff — about 57 s of provider work for one address.

**The operation deadline is what stops that from becoming a 57-second response.** It is checked before each link of the chain, before each item of a batch, and before each retry, and it is combined into every provider call's abort signal — so whichever expires first, the per-attempt timeout or the deadline, releases the connection. A request is answered at 30 seconds regardless of how slow the providers are.

What that means in practice:

- **A single address** against wholly unreachable providers returns at the deadline with a `geocoding_error` in `errors`, not after 57 seconds.
- **A large batch** will reach the deadline mid-run — necessarily, since the addresses are processed sequentially and a thousand of them cannot geocode inside 30 seconds. This is handled rather than hidden: the addresses already processed keep their results, every remaining address is reported with the deadline error, and `total` still equals the number you submitted, so you can see exactly how far the batch got. Measured: a 40-address batch against a provider answering in 1.2 s returned in 30.0 s with 24 results and 16 deadline errors, `row_index` 0 through 39 intact.
- **A disconnected client** stops the work immediately. Measured: aborting 4 s into a 30-address batch produced zero further provider calls. No response is written, because there is nobody to write to — and nothing further is spent on a result that would be discarded.

If you are processing a large batch, or working against slow providers, split it into smaller requests sized to finish inside the deadline.

Receiving the request is bounded separately from answering it, by the same 30-second figure: `requestTimeout` covers the client's sending speed and the operation deadline covers the service's processing speed. The two do not compose — a request that arrives promptly gets the full 30-second deadline regardless of how long its receipt took.

The two halves are not enforced to the same precision, and the difference is worth knowing before you set a proxy timeout. Answering is bounded by a deadline checked in-line, so it lands on the figure: measured **30.02 s** for a hanging `fallback` chain and **30.01 s** for a 40-address batch. Receiving is bounded by a periodic sweep, so it lands within one sweep of the figure: measured **30.03 s to 33.79 s** across six starting offsets for a client stalling at one byte every two seconds, with a guaranteed ceiling of 35 s. Size an upstream `proxy_read_timeout` above **35 s**, not above 30 — the [Nginx listing](#tls-termination) uses 60 s, which covers both with room to spare. [Enforcement granularity of the receiving half](#enforcement-granularity-of-the-receiving-half) explains the mechanism.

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
| `GEOCODING_PROVIDER is not set. Set it to one of ...` | The variable is unset or blank. There is no default. | Set it. `census` is the recommended value — free, no credential. Do not reach for `nominatim` or `fallback` without reading [Running the `nominatim` provider](#running-the-nominatim-provider) first. |
| `GEOCODING_PROVIDER is not one of ... Set it to one of those values.` | Unrecognized value. Comparison is exact, so `Census` fails where `census` succeeds. The rejected text is deliberately not repeated back — the value you set is the one to check. | Use one of the five values, lower case. |
| `Every provider failed (google: GOOGLE_MAPS_API_KEY is not configured.)` | Metered provider selected with no credential. The same shape appears for `smartystreets`. | Set the named variable. |
| `Every provider failed (<provider>: upstream_status)` | The provider answered with an error status. Transient statuses were already retried. | Check the provider's status page and your quota. |
| `Every provider failed (<provider>: malformed_payload)` | The provider answered 200 with a body that does not match its documented shape — an unparseable body, a body of the wrong JSON type, missing fields, non-finite coordinates, a coordinate outside its valid range (latitude beyond ±90 or longitude beyond ±180), or an undocumented SmartyStreets precision tier. | Usually transient or a provider-side change. If it persists, the provider's response format may have changed. |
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
| `400` with `Request body is not valid JSON.` on a body you are sure is valid JSON | A **UTF-8 byte-order mark** at the front of the body is the usual answer, and the message does not call it out because the parser sees only that byte 1 is not `{`. JSON is defined as UTF-8 *without* a BOM, so `EF BB BF` before the opening brace is not valid JSON and is correctly rejected. Windows editors and PowerShell's default `Set-Content`/`Out-File` add one; so does saving as "UTF-8 with BOM" | Check for it before guessing — `head -c 3 body.json \| xxd` prints `00000000: efbb bf` when the BOM is there and the first three characters of your JSON when it is not. Then write the file without one: your editor's "UTF-8" rather than "UTF-8 with BOM"; on PowerShell 7, `Set-Content -Encoding utf8NoBOM`; on Windows PowerShell 5.1, which has no BOM-less UTF-8 option on `Set-Content`, `[System.IO.File]::WriteAllText($path, $json, (New-Object System.Text.UTF8Encoding $false))`. Both checks and the 5.1 form were run against this service. The same message also covers ordinary malformed JSON — a trailing comma, single quotes, an unquoted key — so rule the BOM out first, then re-validate the text |
| `415` on an upload naming your file | The file part is not a CSV | Send a `.csv` filename, or set the part type: `-F 'file=@data.csv;type=text/csv'`. |
| `413` on a batch you consider small | More than 1000 items, or an upload of more than 1000 data rows. Size in bytes is never the cause — there is no byte limit | Split the request. The message says which limit was hit and, where it can, the exact count. |
| `EBADENGINE` during `npm install` | Node.js older than 24 | Install Node.js 24.19.0 or newer; see [Prerequisites](#prerequisites). |
| Every ZIP fails with `invalid_zip` when reading a CSV yourself | A naive comma split left a quote character on the value | Use an RFC 4180 parser. The failure is worked through in [Data Contract](#data-contract). |
| `/ready` returns `500` while `/health` returns `200` | Configuration problem, not a process problem: `GEOCODING_PROVIDER` unset or unknown, unreadable dataset, or no provider in the resolved chain holding the credential it needs | The `message` names the cause. `"provider":null` means the variable is unset; `"provider":"invalid"` means it holds something outside the five accepted values, and the value itself is not echoed back. |
| `/ready` says `ready` but every address returns `geocoding_error` | The probe checks configuration, not connectivity, so this is the failure it deliberately cannot catch: the provider host is unreachable from this instance — no DNS, an egress policy that blocks it, or a missing private route. | Read the `message` on the error: `Every provider failed (<provider>: transport_failure)` or `(<provider>: timeout)` points at the network path rather than at the configuration. Resolve the host from inside the container — `getent hosts nominatim.openstreetmap.org` — then check the egress rules and any DNS policy. Selecting a different provider is the immediate workaround. |
| `431 Request Header Fields Too Large`, a status this document's endpoint catalogue does not list | The request's header block exceeded the runtime's 16 KiB `maxHeaderSize` — one long header line, or a very long request target. Node's parser answers it; nothing in this service produces or can suppress it | Shorten the headers or move the data into the body. A long query string is the usual cause; every endpoint here takes its input in the body instead. See [Responses the application does not write](#responses-the-application-does-not-write) |
| `400 Bad Request` with **no JSON body**, and none of the four response headers | Not the application's `400`. Node's parser rejected the message before any handler ran — an unacceptable method token (including a lowercase `get`), or an HTTP/1.1 request with no `Host` header | Fix the request line or add `Host`. Distinguish the two `400`s by the body: the application's always carries `{"message": …}`, the parser's carries nothing |
| A request returns nothing at all and the connection closes | Two different causes. Usually the client disconnected before the response was written, so the service deliberately wrote nothing — there was no longer anywhere to write it, and provider work stopped at the same moment. The other cause is a header block far over the 16 KiB limit: the `431` is written but races the socket teardown, and measured across repeated trials it sometimes loses | Check the calling side's own timeout — if it is below 30 seconds it will abandon requests this service would have answered. If the request carried an unusually large header or target, treat it as the `431` row above |
| A large batch returns with deadline errors on later rows | Expected. Addresses are processed sequentially and the end-to-end deadline is 30 seconds. | Split the batch. Earlier rows keep their results and `total` still matches what you sent. |
| A batch is slower than expected | One provider round trip per address, sequentially | See [Performance Characteristics](#performance-characteristics). Split the batch so it finishes inside the 30-second deadline. Adding instances raises total throughput, but note the Nominatim caveat in [Running the `nominatim` provider](#running-the-nominatim-provider). |

---

<a id="generating-api-documentation"></a>

## Generating API Documentation

The JSDoc annotations in `server.js` render to a browsable HTML reference:

```bash
npm run docs
```

That runs two steps in sequence — `jsdoc -c jsdoc.json`, then `node tools/docs-postprocess.js` — and writes to `docs/api/`:

| File | Contents |
|------|----------|
| `docs/api/index.html` | This README, rendered as the home page — `jsdoc.json` sets `opts.readme` to `README.md` |
| `docs/api/module-server.html` | The API reference: all 24 exported functions, the six type definitions, and the callback. The 21 `@private` helpers are deliberately absent — JSDoc omits them, which is what keeps the published surface exactly the public API |
| `docs/api/server.js.html` | The annotated source, inline comments included |
| `docs/api/styles/docs-enhancements.css` | Written by the post-processing step. Corrects the default template's presentation — see [What the post-processing step does](#what-the-post-processing-step-does) |
| `docs/api/scripts/mermaid-init.js` | Written by the post-processing step. Renders the six diagrams in the browser |
| `docs/api/scripts/mermaid.min.js` | The pinned diagram renderer, cached into the tree on the first build |
| `docs/api/geoaddress-50-csv.csv`, `package.json`, `jsdoc.json`, `.env.example` | Copies of the four repository files this document links to by path, placed beside the generated pages so those links resolve from there |

The second step exists because the default JSDoc template is a fixed HTML shell with no configuration surface for any of this, and this project deliberately ships no third-party template. Correcting the generated HTML after the fact is the only route that does not add a dependency. `tools/docs-postprocess.js` uses Node core only, is safe to re-run — it stamps each page it rewrites and skips a page already stamped — and fails the build rather than publishing something it cannot vouch for.

**Prefer opening `docs/api/index.html` directly in a browser.** It is a static tree of files on your disk; it needs no server, and a `file://` URL exposes nothing to the network. Reach for a server only if you specifically need one — the generated pages work fine without.

If you do need one, bind it to loopback and disable caching:

```bash
npx --yes http-server@14.1.1 docs/api -p 8080 -a 127.0.0.1 -c-1
```

Every flag there is load-bearing, and two of them are security-relevant rather than cosmetic:

- **`-a 127.0.0.1` restricts it to loopback.** Without it `http-server` binds `0.0.0.0` — every interface on the machine, reachable by anything on your network or, on a shared or cloud host, potentially further. What it would be serving is not innocuous: `docs/api/server.js.html` is the full annotated source, and `docs/api/index.html` is this README including its executed examples and the real coordinates in them. Do not run it on a bastion, a shared build host, or anything with a public interface.
- **`-c-1` disables caching.** The default is `-c3600`, which tells clients to hold the generated pages for an hour — so a stale page keeps being served after you have rebuilt, and the content lingers in a browser cache after you are done with it.
- **Run it without credentials in the environment.** It is a static file server and needs none. A shell that has `GOOGLE_MAPS_API_KEY` or the SmartyStreets pair exported does not need to be the shell that runs it.
- **Stop it when you are finished.** It has no idle timeout and will keep serving for as long as the process lives.

That static server is a convenience, not a project dependency — nothing in `package.json` requires it, and it is deliberately invoked through `npx` rather than added to the manifest. The version is pinned for the same reason the two optional Markdown commands below are: an unpinned `npx` invocation resolves to whatever the registry publishes at the moment it runs, which is a different program each time and not one this project has checked. Note that pinning the top-level version is **not** the same as pinning what runs: `npx` still resolves that package's own ranged transitive dependencies fresh on each invocation, so an `npx` tool is never fully reproducible. That is an acceptable trade for a local preview you can also skip entirely — it is not acceptable for anything in a build or deployment path. See [Supply chain and reproducibility](#supply-chain-and-reproducibility).

**Do not publish `docs/api/` to a public origin.** It is excluded from version control by `.gitignore` for a build-hygiene reason, but there is a second reason not to serve it: it embeds this README's executed examples, which contain real addresses and coordinates from the sample dataset. If you do publish it, the header policy for it is a **document** policy — CSP and frame-ancestors, unlike the JSON API in [TLS termination](#tls-termination) — and it should be treated as a separate artifact with its own review.

Three things worth knowing about the build. `jsdoc.json` sets `allowUnknownTags` to `false`, so a malformed or non-standard tag **fails the build** rather than passing silently; the documentation build is the only automated check on annotation quality here. `jsdoc.json` also enables `plugins/markdown`, which ships inside JSDoc itself and adds no dependency — it is what makes the backticked identifiers and bold text in `server.js`'s comments render as inline code and emphasis on `docs/api/module-server.html` rather than as literal punctuation. And because the README is the generated home page, editing either `README.md` or `server.js` changes the output — re-run `npm run docs` after either.

<a id="what-the-post-processing-step-does"></a>

### What the post-processing step does

Each item below is a correction to something measured in the generated output, not a preference. The figures are before-and-after from a real browser against a real build.

- **It rebases this document's repository-root-relative links.** `server.js`, `geoaddress-50-csv.csv`, `package.json`, `jsdoc.json`, `.env.example` and the `docs/api/…` links in the [Code Walkthrough](#code-walkthrough) are written relative to the repository root, which is where the README lives. Rendered into `docs/api/index.html` they would otherwise resolve against `docs/api/`, so `server.js` became `docs/api/server.js` and `docs/api/module-server.html` doubled the directory — 21 anchors across 7 targets, all dead. In the generated copy the documentation links now point at their siblings (`server.js.html`, `module-server.html#~<symbol>`) and the four plain files are copied in beside the pages, so every one resolves. **The authored links in this file are left exactly as they are**, because they are correct where this file is read. Measured after the fix: 13 distinct in-tree targets, all HTTP 200, and the same eight links clicked over both a served root and a `file://` URL with zero failures.
- **It verifies every link in the generated tree at build time.** Every `href` and `src` must resolve to a file that exists, and every fragment must match an `id`, or the build fails with the list. That is what stops the rebasing above from silently rotting. The one documented exemption is `server.js.html#line<N>`, whose identifiers the template's own `scripts/linenumber.js` attaches in the browser.
- **It renders the six Mermaid diagrams.** GitHub draws fenced `mermaid` blocks natively; the JSDoc template does not, and showed all six as raw diagram source with literal `<br/>` markers. Each block is now re-tagged for the renderer and the page loads a pinned Mermaid **11.16.1** bundle whose SHA-384 is `aBQXj4hK6Jm05i7aQAsUV3bLdSUrHX1BGYfMB0166TtWt/RRaw+h0Eelme9OCOvy`. The digest is checked before the bundle is written or referenced, and a mismatch fails the build — publishing unverified third-party script from a documentation page is not something to wave through. The bundle is cached inside `docs/api/` on the first build and reused after that, so a rebuild needs no network. For a machine that has none at all, point `DOCS_MERMAID_BUNDLE` at a local copy of that exact file; the digest is still enforced. If the download fails outright the build still succeeds, and the pages fall back to the pinned URL with an `integrity` attribute so the reader's browser performs the same check. It is the UMD build loaded with a classic `<script>` tag on purpose: an ES module would be blocked by the origin rules that apply to `file://`, which is the workflow recommended above.
- **It makes the pages responsive.** The template emits no viewport declaration and no media query at any width, so a 375px-wide device laid the page out at 980px and scaled it down to about a third — roughly 5px of effective body text, and every link below a usable touch size. The pages now declare a viewport, the two floated columns stack below 900px, and the base text is 16px. Measured at 375, 768, 1280 and 1920: no page-level horizontal overflow at any of them, against 303px of it on the API reference before.
- **It gives wide content somewhere to go.** A reference table or a long example wider than the column used to spill across the page with no way to scroll it back. Every table is now wrapped in a container that scrolls on its own axis, and so does every code block. Measured: 221 containers whose content is wider than their box, and all 221 scroll — nothing is clipped and unreachable.
- **It corrects the shell's semantics.** Two skip links become the first focusable elements; the sidebar moves ahead of the content in the source order — it keeps its position on the right, because the template floats it there and float order does not follow source order — and the content wrapper becomes a real `<main>` landmark. Reaching the navigation by keyboard took **216** Tab presses; it now takes **3**. The template's placeholder empty heading and its duplicate `<h1>` on this page are removed, the API reference's headings are renumbered so the levels descend one at a time instead of skipping twice, and every table header cell gains a `scope`. Comparison tables authored with an empty top-left corner cell get their row labels promoted to row headers, which Markdown itself cannot express.
- **It fixes the palette.** The template's link colour reached 3.31:1 against white and carried no underline, its muted metadata 2.32:1, its table and gutter rules 1.36:1, and its syntax highlighting as little as 2.51:1. All of it is re-based above the WCAG AA floor, prose links are underlined so colour is not the only cue, and there is a visible focus ring. Lighthouse's accessibility score went from **69** to **100** on this page and **80** to **100** on the API reference, at both desktop and mobile, with no failing audit left on either.

**In-document cross-references work on the generated page**, and the mechanism is worth stating because it is not obvious and is easy to break. The default template's Markdown renderer emits **no** heading identifiers of its own: every generated heading is a bare `<h2>` or `<h3>`. What makes `#setup-instructions` resolve is that this document writes its own `<a id="setup-instructions"></a>` immediately above the heading, and those literal anchors survive rendering. All fragment targets in this document have one, verified against a fresh build, and they scroll in the browser. The consequence for anyone editing this file: **a new cross-reference needs a new anchor beside its heading.** A GitHub-style slug alone will jump on GitHub and do nothing here, silently.

One limit remains, and it runs the other way — it affects the repository copy rather than the generated one. The `docs/api/…` links in this document have no target until `npm run docs` has produced the tree, and because `docs/api/` is git-ignored they never resolve on GitHub at all. A link checker run from the repository root reports exactly those and nothing else on a fresh clone:

```bash
npx --yes markdown-link-check@3.15.0 README.md
```

Run the documentation build first and it reports none — measured, on the tree as delivered. That command is an optional local check and deliberately not a project dependency, for the same `npx` reasons given above.

---

<a id="project-structure"></a>

## Project Structure

```text
.
├── README.md                 # this document
├── server.js                 # the service: 24 exported functions plus 21 private helpers, all JSDoc-annotated, 6 typedefs, zero runtime dependencies
├── package.json              # engines.node >=24.0.0, the start and docs scripts, jsdoc as the only dependency
├── jsdoc.json                # documentation build: source, destination, README home page, strict tag checking, bundled markdown plugin
├── .env.example              # the five configuration options, with empty values
├── .gitignore                # excludes node_modules/ and docs/api/ - exactly two patterns, and NOT .env or package-lock.json
├── geoaddress-50-csv.csv     # 50 sample records - read-only reference, never modified
├── tools/
│   └── docs-postprocess.js   # second half of `npm run docs` - see "What the post-processing step does"; Node core only, nothing imports it at runtime
└── docs/
    └── api/                  # generated by `npm run docs`, not committed
        ├── index.html        # this README
        ├── module-server.html
        └── server.js.html
```

Nine paths: **seven authored files, one pre-existing read-only dataset, and one generated tree.** The seven authored files are `README.md`, `server.js`, `package.json`, `jsdoc.json`, `.env.example`, `.gitignore`, and `tools/docs-postprocess.js`; `geoaddress-50-csv.csv` came with the repository and is never modified; `docs/api/` is produced by `npm run docs` and is not committed. There is no `src/` and no test harness in this repository. The only build step is the documentation build — the service itself is not built, transpiled, or bundled, and `tools/docs-postprocess.js` is never loaded by a process serving requests.

---

<a id="limitations-and-out-of-scope"></a>

## Limitations and Out of Scope

Deliberately absent. Each of these is excluded by the specification, and none is partially implemented — if you need one, it is work to be added rather than configuration to be found.

| Not supported | Note |
|---------------|------|
| Address autocomplete | No suggestion or type-ahead endpoint |
| Reverse geocoding | Coordinates to address is not offered; the pipeline runs one way |
| Address history and versioning | Nothing is stored, so nothing has a history |
| User authentication | No credential, token, or session is checked — all five endpoints answer anyone who can reach the port. **Authenticated edge access is a deployment prerequisite, not an option: see [Mandatory edge controls](#mandatory-edge-controls).** |
| Rate limiting | No per-client throttle. The only spacing is the Nominatim adapter's one-request-per-second floor, which protects that provider rather than this service — and which is per-instance, not per-deployment. The in-process limits that do exist — 1000 addresses, 1000 CSV data rows, and the 30-second deadline — bound the *work* one request may ask for; there is no cap on connections and no body-size limit at all, and none of the three is abuse control. **See [Mandatory edge controls](#mandatory-edge-controls).** |
| Circuit breaking and provider budgets | No breaker and no spend cap. A provider outage turns each request into a full timeout-and-retry walk of the chain, and nothing in this service limits what that costs upstream. **See [Mandatory edge controls](#mandatory-edge-controls), rows 5 and 8.** |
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

<a id="runtime-endpoints-called"></a>

### Runtime endpoints called

These are the hosts the service issues requests to, not documentation links — fetching one directly in a browser answers with a provider error rather than a reference page, because each expects a query and, for the metered two, a credential. The documentation that describes their behaviour is in [External policy and reference material](#external-policy-and-reference-material) below.

| Provider | Endpoint used |
|----------|---------------|
| US Census | `https://geocoding.geo.census.gov/geocoder/locations/onelineaddress` |
| Nominatim | `https://nominatim.openstreetmap.org/search` — see [Running the `nominatim` provider](#running-the-nominatim-provider) for the obligations that come with it |
| Google Maps | `https://maps.googleapis.com/maps/api/geocode/json` |
| SmartyStreets | `https://us-street.api.smarty.com/street-address` |

All four hosts are compiled in as module constants and none is configurable, so no user input and no environment value can redirect a provider call. **Nor can the upstream redirect it.** Provider requests are issued with redirect following disabled, so a `3xx` from any of these hosts is refused rather than followed, and the `Location` header is neither read nor logged. Without that, a compromised or misconfigured upstream could point the service — carrying a SmartyStreets `Authorization` header or a Google key — at a host of its choosing, and a redirect is the one way a fixed endpoint constant can still be circumvented. The refusal is reported as a non-retryable provider failure, because a redirect is a deliberate answer rather than a transient fault and retrying it would only repeat the refusal.
Source: `server.js` `fetchProvider`

<a id="external-policy-and-reference-material"></a>

### External policy and reference material

| Source | Bears on |
|--------|----------|
| OSMF Nominatim Usage Policy | User-Agent identification, aggregate rate limits, caching, attribution, and running a private instance — see [Running the `nominatim` provider](#running-the-nominatim-provider) |
| Google Geocoding API status codes | Which statuses are retried: `UNKNOWN_ERROR` only, the one Google documents as possibly succeeding on a second attempt |
| Google Geocoding API `location_type` | The ordered categories behind the `google` confidence mapping |
| Smarty US Street API `metadata.precision` | The documented tier set `Unknown`, `Zip5`–`Zip9`, `Street`, `Parcel`, `Rooftop` |
| Smarty geocoding accuracy guidance | Why `Parcel` is mapped to `approximate` rather than `exact` |
| Node.js security releases, **March 24, 2026** — including CVE-2026-21717 (V8 HashDoS via `JSON.parse`, rated Medium, fixed in **24.14.1**) | The lower bound of the runtime security floor — see [The runtime version is a security control](#the-runtime-version-is-a-security-control) |
| Node.js security releases, **July 29, 2026** — 11 CVEs, three rated High, fixed in **24.18.1**; includes the HTTP header-count/message-framing fix relevant to forwarding proxies | The upper bound of the runtime security floor, and why a proxied deployment specifically needs it |
| Node.js release schedule and LTS status | Why **24.19.0** is the pinned Active LTS ("Krypton") rather than a Current release |
| Google Maps Platform API key best practices — API restriction, application/IP restriction, and the requirement to authenticate client access to proxy servers | Rows 6, 7, and 8 of [Mandatory edge controls](#mandatory-edge-controls) |
| Docker Hub registry manifest for `node:24.19.0-slim` | The reviewed base-image digest pinned in [Container build](#container-build) — `linux/amd64`, `linux/arm64/v8`, `linux/ppc64le` |
