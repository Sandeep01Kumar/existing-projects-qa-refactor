# 1. Executive Summary

## 1.1 Project Overview

The Address Geocoding Service turns messy US postal address strings into validated, normalized, geocoded records over five HTTP endpoints — single address, batch, CSV upload, liveness and readiness. Each address passes a four-stage pipeline (parse, validate, normalize, geocode) backed by four interchangeable geocoding providers. Its users are integrators and data teams cleaning address data at scale, and the operators who run the service. Technically it is a single-file Node.js service with zero runtime dependencies, fully annotated for a generated API reference, and documented by one comprehensive README.

## 1.2 Completion Status

```mermaid
pie showData title Project Completion — 73.3%
    "Completed (316h)" : 316
    "Remaining (115h)" : 115
```

Chart colours: **Completed = Dark Blue `#5B39F3`**, **Remaining = White `#FFFFFF`**.

| Metric | Value |
|---|---|
| **Total Hours** | **431** |
| Completed Hours (AI + Manual) | 316 (316 autonomous + 0 manual) |
| Remaining Hours | 115 |
| **Percent Complete** | **73.3%** |

`316 ÷ (316 + 115) × 100 = 73.3%`. The denominator is the delivered scope plus the path-to-production work needed to run it.

## 1.3 Key Accomplishments

- ✅ Five HTTP endpoints delivered and verified live, with all five documented status codes plus the router 404 observed.
- ✅ Four-stage pipeline verified across all 50 bundled records; all seven error tokens reachable with stage attribution.
- ✅ Four geocoding providers with a fallback chain, retry budgets, a 30-second answering deadline and disconnect cancellation.
- ✅ 24 functions, 6 wire schemas and 1 callback annotated, publishing as 31 symbols with no private helper leaking.
- ✅ One 19-section README covering setup, the API contract, a code walkthrough and deployment, with six rendering diagrams.
- ✅ 52 frozen wire literals byte-identical across code and documentation.
- ✅ Generated reference scores 100/100 accessibility on both pages, with zero console errors and zero failed requests.
- ✅ Zero runtime dependencies, zero process output, and the bundled dataset byte-identical to baseline.

## 1.4 Critical Unresolved Issues

| Issue | Impact | Owner | ETA |
|---|---|---|---|
| No automated regression suite exists; verification is by executable gates and live request replay | Every future change must be re-verified by hand; contract drift is caught only when a gate is run deliberately | Engineering | 28h |
| The HTTP surface is unauthenticated and unthrottled, with no inbound byte ceiling | Cannot be exposed to untrusted traffic until the nine documented edge controls are configured | Platform / DevOps | 14h |
| Google and SmartyStreets success mapping never exercised against the live APIs | Selecting either provider in production is unproven; `census` is the verified default | Engineering | 10h |
| `GEOCODING_PROVIDER=nominatim` or `fallback` against the public instance breaches that provider's usage policy, and the value is validated but not filtered | A policy-violating deployment is possible; no code path prevents it | Infrastructure | 8h |
| Two response headers, the eighth authored build file, the inferred envelope shapes and the derived limits await a ratification decision | Consumers and reviewers need these confirmed before external integration | Product / Architecture | 6h |

## 1.5 Access Issues

| System/Resource | Type of Access | Issue Description | Resolution Status | Owner |
|---|---|---|---|---|
| Google Maps Geocoding API | API key (`GOOGLE_MAPS_API_KEY`) | No key available. The endpoint is reachable and answers `REQUEST_DENIED` without one, so the adapter's success mapping cannot be verified | Open | Project owner |
| SmartyStreets US Street API | Auth ID + token pair | No credentials available. The endpoint answers 401 without them, so the response mapping cannot be verified | Open | Project owner |
| Operator-owned Nominatim instance | Hosted service | The public instance is reachable but its usage policy bars a geocoding-primary service from using it, and no owned instance exists to verify against | Open | Infrastructure |
| Container registry and managed platform | Registry push + deploy credentials | The deployment guide targets an artifact registry and a managed container platform; no project or credentials exist, so no image was built or deployed | Open | Platform / DevOps |
| Build-host runtime floor | Toolchain | An interpreter below the declared `engines.node ">=24.0.0"` floor can be first on PATH; the declared 24.19.0 / npm 11.17.0 pair must be put ahead of it | Worked around; pin for release | DevOps |

## 1.6 Recommended Next Steps

1. **[High]** Stand up an automated regression suite, beginning by promoting the existing executable gates into a single command (28h).
2. **[High]** Configure the nine documented edge controls before any exposure — TLS, bind restriction, authentication, rate limiting, byte cap (14h).
3. **[High]** Obtain Google and SmartyStreets credentials and verify both adapters end to end; until then pin `GEOCODING_PROVIDER=census` (10h).
4. **[High]** Settle the Nominatim question — an operator-owned instance, or restrict deployments to `census` (8h).
5. **[Medium]** Materialise the container image and a pipeline running the gate set, then provision the environment and its secrets (28h).

# 2. Project Hours Breakdown

## 2.1 Completed Work Detail

| Component | Hours | Description |
|---|---:|---|
| HTTP boundary and endpoint surface | 26 | `startServer`, `routeRequest`, `sendJson`, `readJsonBody`, `parseMultipartCsv` plus the five route handlers; byte-exact target matching, JSON-only responses with a four-header block, 404 at the router boundary (`server.js`) |
| Processing pipeline | 20 | `parseAddress`, `validateAddress`, `normalizeAddress`, `geocodeAddress`, `processAddress` — the four stages and their orchestration, with short-circuiting on validation failure |
| CSV ingestion | 12 | `parseCsv` RFC 4180 tokenizer handling quoted fields with embedded commas, doubled quotes and CRLF, plus `readAddresses` and the physical-row ceiling |
| Geocoding provider layer | 34 | `selectProvider` and four adapters (`geocodeWithCensus`, `geocodeWithNominatim`, `geocodeWithGoogle`, `geocodeWithSmartyStreets`) over a shared transport and classifier, with per-provider credential transport and `confidence`/`match_type` mapping |
| Resilience and cancellation | 18 | `withRetry` budgets with jittered exponential backoff, the 30-second answering deadline threaded through every provider call, client-disconnect cancellation, Nominatim pacing, and 21 private helpers |
| Structured error reporting | 8 | `createError`, the seven error tokens, the five error keys in specification order, stage attribution, and the transport-rejection envelope |
| JSDoc annotation (R-1) | 26 | 57 annotation blocks: 24 exported functions in a fixed tag order with 102 `@param`, 46 `@returns`, 26 `@throws`, 47 `@example` and 57 `@see`; 6 wire `@typedef` blocks with snake_case properties; 1 `@callback`; file and module header |
| Inline code explanations (R-2) | 8 | The nine designated why-not-what explanations, from RFC 4180 quote handling to the deliberate 200-with-domain-error convention, plus 45 in-source citations |
| API documentation (R-5) | 30 | Five endpoints each with method, path, content type, request schema, success response, error responses and an executed example; three wire-schema tables; the seven-token catalogue; the status mapping; the documented limits; the data contract with checksum |
| README remainder (R-3) | 28 | Overview, architecture, quick start, code walkthrough, configuration reference, observability, performance characteristics, troubleshooting, project structure, limitations and references; six Mermaid diagrams; 50 anchors and a full table of contents |
| Setup instructions and project scaffolding (R-4) | 8 | `README.md` prerequisites and setup steps, `package.json` (engine floor, `start` and `docs` scripts, single dev dependency), `.env.example` with all five options, `.gitignore` |
| Deployment guide (R-6) | 16 | Local operation, container listing, managed-platform deployment, TLS termination, health-probe configuration, resource envelope and sizing, image naming and tagging, recovery expectations, edge controls, supply chain and privacy |
| Documentation build and generated site | 22 | `jsdoc.json` with the strict tag gate, the rendering path, and post-processing of the published HTML — link rebasing, landmarks and skip link, table header scopes, responsive wrappers, contrast correction and diagram wiring across a 35-file output |
| Verification and measurement | 34 | Live endpoint suites and the readiness configuration matrix, the 52-literal equivalence gate, tokenizer output-equivalence over 200,000+ generated documents, memory, latency and deadline measurement, browser render and accessibility validation, link checking |
| Hardening of the service and its documented facts | 26 | Request-boundary hardening, bounded CSV upload memory, probes that stay responsive under load, the request-receipt timeout, provider payload classification, and measured capacity, credential-transport and bind-scope documentation |
| **Total** | **316** | |

## 2.2 Remaining Work Detail

| Category | Hours | Priority |
|---|---:|---|
| Automated regression test suite — unit coverage for the 24 exported functions, endpoint coverage for the five routes and every refusal path, tokenizer and dataset fixtures, and a runner wired to a `test` script | 28 | High |
| Credentialed provider verification — obtain Google and SmartyStreets credentials and exercise both adapters' success mapping end to end | 10 | High |
| Nominatim policy compliance — stand up or route to an operator-owned instance and verify the pacing gate against it, or restrict deployments to `census` | 8 | High |
| Contract ratifications — the two extra response headers, the eighth authored build file and generator plugin key, the inferred envelope shapes and derived limits, and the status-catalogue decisions | 6 | High |
| Edge controls before exposure — TLS termination, bind restriction, authentication, per-client rate limiting and the 8 MiB request byte cap | 14 | High |
| Container image materialisation — turn the documented listing into a real Dockerfile, build, scan and publish under the documented tag scheme | 8 | Medium |
| CI/CD pipeline — a workflow running the documented gate set on the pinned runtime, a live example-replay job, and a deploy stage | 12 | Medium |
| Supply-chain reproducibility — settle the lockfile policy so a clean clone can run `npm ci` and `npm audit`, pin the base image, and set a re-audit cadence | 4 | Medium |
| Deployment environment and secrets — provision the runtime, inject the four provider credentials, and configure probe timeouts and resource limits | 8 | Medium |
| Monitoring and alerting — export request, latency and error-token signals at the edge, and alert on geocoding failure rate and probe failure | 8 | Medium |
| Air-gapped documentation build — vendor the diagram bundle and exercise both offline fallback paths | 3 | Low |
| Generated-site legibility and polish — the two widest flowcharts, state-diagram label collisions, sticky navigation and a page description | 4 | Low |
| Markdown style policy — adopt a lint configuration reflecting the document's mandated style, or record acceptance of the tool's defaults | 2 | Low |
| **Total** | **115** | |

Priority split of the remaining work: **High 66h**, **Medium 40h**, **Low 9h**.

## 2.3 Hours Reconciliation

| Check | Expected | Actual | Result |
|---|---:|---:|---|
| Section 2.1 rows sum | 316 | 316 | ✅ |
| Section 2.2 rows sum | 115 | 115 | ✅ |
| 2.1 + 2.2 = Total Hours (Section 1.2) | 431 | 431 | ✅ |
| Remaining Hours identical in 1.2, 2.2 and Section 7 | 115 | 115 | ✅ |
| Completion percentage `316 ÷ 431` | 73.3% | 73.3% | ✅ |
| Priority split re-sums to remaining | 115 | 66 + 40 + 9 = 115 | ✅ |

Confidence: **high** on the completed half — every component traces to a delivered file and to a gate that was executed and observed. **Medium** on the remaining rows that depend on a target platform not yet chosen (CI/CD, deployment environment, monitoring, edge controls) and on third-party credentials that do not exist yet (provider verification, Nominatim endpoint); those two are calendar-bound as much as effort-bound.

# 3. Test Results

Every row below was executed against the delivered tree on the declared runtime (Node.js 24.19.0 / npm 11.17.0) and its result observed. The project carries no committed automated test suite — the delivery plan excludes test files outright — so the verification vehicle is the project's own executable gate set plus live request replay. Totals: **153 checks executed, 153 passed, 0 failed**.

| Area / Category | Framework | Tests | Passed | Failed | Coverage | What This Proves |
|---|---|---:|---:|---:|---|---|
| Syntax and module load | `node --check`, CommonJS require | 3 | 3 | 0 | both JavaScript files | The service and the build tool parse, and importing the module exposes exactly the 24 named functions while writing nothing to either stream |
| Documentation build (strict tag gate) | jsdoc 4.0.5, `allowUnknownTags: false` | 1 | 1 | 0 | 31/31 symbols rendered | All 57 annotation blocks use standard tags only; 24 functions, 6 wire schemas and 1 callback publish, with none of the 21 private helpers leaking |
| Frozen-contract literal equivalence | grep gate over both artifacts | 52 | 52 | 0 | 10/10 literal groups | The wire contract in the code and the wire contract in the documentation are byte-identical — paths, status codes, wire keys, error tokens, configuration keys, provider values, the ZIP pattern, stages, media types and limits |
| Live HTTP endpoint suite | `node:http` probe against a running service | 18 | 18 | 0 | 5/5 endpoints + router boundary | Every endpoint and every documented refusal path answers exactly as documented, down to the byte count: 410-byte single result, 21362-byte upload result with 50/49/1 and its one no-match row, and 200/400/404/413/415 all observed |
| Readiness configuration matrix | fresh process per configuration | 6 | 6 | 0 | 5/5 provider values + unset | Misconfiguration is caught before traffic: a valid provider reports ready with the dataset count, and unset, unrecognised and missing-credential states each report not-ready without echoing the rejected value |
| Documentation link integrity | markdown-link-check 3.15.0 | 63 | 63 | 0 | 50/50 anchors, 0 dangling | Every internal cross-reference and every relative file reference in the project document resolves |
| Generated site runtime and accessibility | headless Chrome + Lighthouse | 8 | 8 | 0 | accessibility 100/100 on both pages | The rendered reference is usable: six diagrams draw as real vector graphics, all 52 in-page fragments resolve and scroll, 4,300 source-line deep links work, zero console messages and zero failed requests |
| Dependency closure and data integrity | `npm ls`, SHA-256 + `git diff` | 2 | 2 | 0 | full closure | One dev dependency and zero runtime dependencies, and the bundled dataset is byte-identical to its baseline |

### Not Covered

These capabilities are delivered but are not exercised by any test or runtime check. Each should be covered before release.

- **Google adapter success mapping** — the path that turns a successful Google response into a geocode result, including the `location_type` and partial-match grading. Only the missing-credential path and stubbed malformed-container cases run. A human needs a `GOOGLE_MAPS_API_KEY` to test it.
- **SmartyStreets adapter success mapping** — the coordinate and precision-tier mapping. Only the `Authorization: Basic` header construction is verified, against a local stub. Needs a live auth ID and token.
- **Nominatim network leg** — deliberately never called, because that provider's usage policy bars a geocoding-primary service from its public instance. The one-request-per-second pacing gate around it is verified against a stub only; it should be re-verified against an operator-owned instance.
- **Census multi-candidate branch** — the ambiguous-result path that divides confidence across candidates. Every address tried returned exactly one candidate, so the branch never ran.
- **`normalization_error` over HTTP** — unreachable through the endpoints by design, because validation guarantees four non-empty components first. It is a guard on a function that is also a public export, and should be covered by a direct unit test.
- **The router's generic 500 fallback and the response writer's serialisation guard** — neither has a reachable trigger in correct code; both are caller-contract guards and want unit tests with injected faults.
- **Backoff under a genuine upstream throttle** — no provider returned a retryable status during verification, so the delay path was never timed against a real 429 or 503.
- **The multipart missing-boundary branch** — the no-file-part, non-CSV and non-multipart branches are all covered; the boundary-absent branch is not.
- **The documented container, managed-platform and TLS listings** — documentation by design, so nothing was built, pushed or deployed.
- **The documentation build's offline diagram paths** — the vendored-bundle override and the pinned fallback both exist; the network path succeeded on every build, so neither fallback has run.

# 4. Runtime Validation & UI Verification

The service was started and driven for real on the declared runtime; the generated documentation site was driven in a real browser. Anything not exercised at runtime is stated plainly rather than left absent.

- ✅ **Start-up, port binding and silence** — `npm start` binds the documented default port 8000 and answers immediately. The process writes 0 bytes to stdout and 0 bytes to stderr in every run, which is the documented behaviour: there is no banner and no visible sign of life.
- ✅ **`GET /health`** — 200 with a 15-byte body, `Content-Type: application/json`, `Content-Length`, `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`. No filesystem or network work.
- ✅ **`GET /ready`** — both branches driven across six configurations in fresh processes: a valid provider reports ready with the dataset record count; unset, unrecognised, and both missing-credential cases report not-ready with the cause and never echo the rejected value.
- ✅ **`POST /api/address`** — success returns the full composed result with real coordinates from the live geocoder in a 410-byte body. Validation and parse failures return 200 carrying the classified error with its stage, which is the documented convention.
- ✅ **`POST /api/addresses`** — accepted at 2 and at exactly 1000 items; refused at 1001 with the exact documented message and count; a non-array payload rejected with 400. Nothing is truncated.
- ✅ **`POST /api/upload`** — the bundled 50-record dataset returns 200 with a body of exactly 21,362 bytes, 50 results in file order, 49 succeeded and 1 failed with a single no-match row. Refusals verified for 1001 rows, a non-CSV part, a non-multipart request and a CSV with no address column.
- ✅ **Router and media-type boundaries** — an unknown path and a known path with the wrong method both return 404 with the method and path echoed; a wrong content type returns 415; malformed and empty bodies return 400.
- ✅ **Census provider — live egress** — real requests to the live geocoder, matching 49 of the 50 bundled records with coordinates that trace back to the normalized query sent upstream.
- ⚠ **Nominatim, Google and SmartyStreets providers — partial** — Nominatim's pacing gate and host resolution are exercised but no live geocode was issued, because that provider's usage policy bars a geocoding-primary service from its public instance. Google and SmartyStreets are exercised only on their missing-credential and request-construction paths; neither adapter's success mapping has run, because no credentials exist in any environment.
- ✅ **Generated documentation site** — driven in headless Chrome over loopback: six architectural diagrams render as real vector graphics with no raw diagram source left visible, all 52 in-page fragments resolve and land within a quarter-pixel of the viewport top, the API reference publishes 31 symbol anchors, the source listing exposes 4,300 line anchors with deep links resolving on a cold navigation, real click-through works across all three pages, and Lighthouse reports 100/100 accessibility on both measured pages. Zero console messages of any severity and zero requests returning 400 or above across 76 requests. At a 375-pixel viewport there is no horizontal page overflow and body copy stays at 16 pixels.

# 5. Compliance & Quality Review

## 5.1 Compliance Matrix

Each row is the verified state of a deliverable as it stands now.

| # | Deliverable | Benchmark | Status | Progress | Evidence |
|---|---|---|---|---|---|
| 1 | JSDoc annotation of every function | Every function carries a summary, typed parameters, a return, a raise clause where applicable, an example and a specification reference | ✅ PASS | 24/24 (100%) | 57 blocks in `server.js`; 31 symbols publish in `docs/api/module-server.html` |
| 2 | Wire schemas as type definitions | Each schema documented once with its exact snake_case keys | ✅ PASS | 6/6 (100%) | `ParsedAddress`, `ValidationResult`, `NormalizedAddress`, `GeocodeResult`, `ProcessingError`, `AddressResult` |
| 3 | Inline code explanations | Nine designated behaviours explained as *why*, not *what* | ✅ PASS | 9/9 (100%) | `server.js`, carried verbatim into `docs/api/server.js.html` |
| 4 | Endpoint documentation | Method, path, content type, request schema, success response, error responses and an executed example, per endpoint | ✅ PASS | 5/5 (100%) | `README.md` § API Documentation; every body reproduced live |
| 5 | Error vocabulary | Every token documented with cause, originating stage and resolution | ✅ PASS | 7/7 (100%) | `README.md` § Troubleshooting; all seven reachable at runtime |
| 6 | HTTP status catalogue | The five specified codes documented and observable | ✅ PASS | 5/5 (100%) | All five plus the router 404 observed live |
| 7 | Configuration surface | Every option documented, and nothing beyond it read | ✅ PASS | 5/5 (100%) | `.env.example`, `README.md` § Configuration Reference; exactly five environment reads in `server.js` |
| 8 | Provider coverage | Every enumerated provider value handled, not a subset | ✅ PASS | 5/5 (100%) | `selectProvider` plus four adapters; all five values accepted, unknown values rejected |
| 9 | Feature traceability | Every catalogued feature reachable from documentation to code | ✅ PASS | 8/8 (100%) | F-001…F-008 referenced in both artifacts |
| 10 | Mandated README content areas | Setup, API documentation, code walkthrough and deployment as first-class top-level sections | ✅ PASS | 4/4 (100%) | 19 sections in the planned order, four of them the mandated areas |
| 11 | Frozen-contract fidelity | Every inherited literal byte-identical in code and documentation | ✅ PASS | 52/52 (100%) | Literal-equivalence gate over both artifacts |
| 12 | Path to production | Container image, pipeline, edge controls, monitoring, credentialed providers and a regression suite | ⚠ PARTIAL | ~15% | Documented in full with worked figures; none configured or built — see Section 2.2 |

## 5.2 AAP & Rule Divergences and Gaps

| # | What the AAP/Rule Required | What Was Delivered Instead | Why It Diverged | Impact | Remediation |
|---|---|---|---|---|---|
| D1 | A seven-row file plan, with no in-scope file lacking a requirement, and no generator plugin entry | An eighth authored file `tools/docs-postprocess.js`, a `plugins` entry in `jsdoc.json`, and a two-step `docs` script | The generator's HTML shell is not configurable and plugins run before it publishes | Additive; zero new dependencies; the strict tag gate survives | Ratify the eighth file and the plugin entry, or name a preferred mechanism (1.5h) |
| D2 | Diagrams chosen because they need no tooling; the diagram CLI rejected | A pinned, integrity-verified diagram bundle fetched at build time and served from the generated tree | The no-tooling premise holds for the repository view but not for the generated site, which ships no renderer | Keeps the dependency closure intact; adds a build-time network fetch | Accept, or vendor the bundle for offline builds (3h) |
| D3 | Response header names are a frozen surface | Two extra headers on every response: `Cache-Control: no-store` and `X-Content-Type-Options: nosniff` | They close caching and MIME-sniffing exposure on bodies carrying addresses and coordinates | Two header names beyond the agreed set; both security-positive | Ratify with a recorded waiver, or amend the interface (1.5h) |
| D4 | Nested schemas pinned; outer envelopes, byte limits, backoff interval and quality vocabularies unspecified | Inferred envelope shapes, a derived request ceiling and backoff base, a three-valued match type and a nullable confidence | The endpoints cannot answer without a shape, and synthesising a cross-provider score is forbidden | Consumers depend on shapes the interface never fixed | Confirm the inferences, or specify the intended ones (1.5h) |
| D5 | Status codes frozen at five | Readiness failure answers 500, not 503; 404, 408 and 431 documented outside the frozen table | Adding a sixth code would break the frozen mapping the literal gate checks | An orchestrator keying on 503 must key on non-200 instead | Confirm, or extend the catalogue (part of D4's ratification block) |
| D6 | A fallback provider value is enumerated but no default is named | An unset provider resolves to the fallback chain, and readiness reports not-ready until one is chosen | The chain is the only enumerated member usable with no credentials | A deployment that sets nothing geocodes through the chain | Confirm the intended default (1.5h) |
| D7 | The provider endpoint must be a compiled-in constant, and every enumerated value must be handled | Both affected provider values remain accepted; the usage-policy obligation is documented as operator-owned at the network layer | A configuration key the interface never names cannot be invented, and no value may be dropped | Nothing in the code prevents a policy-violating deployment | Route to an operator-owned instance, or restrict to the default provider (8h) |
| D8 | Test files, a lockfile, container and pipeline artifacts, application authentication, throttling, caching and persistence are all out of scope | None of them exist; each is documented as an operator prerequisite instead | The plan excludes them explicitly, and the governing rule forbids adding test files | No regression suite, non-reproducible installs, no image or pipeline, and no in-application protection | Remaining-work rows 1, 2, 5, 6, 7, 8 and 13 (76h) |

**D1 — the eighth authored file.** The plan fixed the deliverable set at seven paths, asserted that no in-scope file lacks a requirement, and ruled out a generator plugin entry. The tree carries eight: `tools/docs-postprocess.js` (1,297 lines, node-core only), a `plugins` entry in `jsdoc.json`, and a two-step `docs` script. The generator's template emits a fixed HTML shell — no viewport declaration, no landmarks, a low-contrast palette, repository-relative links that do not resolve from the output directory — which is not configurable and cannot be reached from a plugin, since plugins run before the template publishes. The strict unknown-tag gate remains intact. Ratify the extra file and the plugin entry, or name a mechanism you prefer.

**D2 — the diagram bundle fetched at build time.** Diagrams were chosen because the hosting platform renders them natively, needing no tooling, and the diagram command-line tool was rejected. That premise holds for the repository view of the document but not for the generated site, which ships no renderer of its own. The build therefore downloads a pinned bundle, verifies it against a recorded digest, and serves it from `docs/api/scripts/` — adding nothing to the manifest and preserving the 30-package closure the documentation advertises. The cost is a network fetch, which fires on a clean tree. An offline override and a pinned fallback exist, unexercised. Decide whether the fetch is acceptable; if not, vendor the bundle (3h).

**D3 — two response headers beyond the frozen surface.** Neither the plan nor the interface names `Cache-Control` or `X-Content-Type-Options`, and header names are frozen. Both are emitted on every response by the single response writer, observable in any live call. The reasoning is exposure rather than preference: responses carry postal addresses and precise coordinates, which an intermediary should not cache unqualified, and they reflect caller-supplied text, which should not be MIME-sniffed. Both facts are disclosed at the code site and in the document's response-header section, so the decision is visible where it is made. This needs a signature, not engineering: confirm the two names with a recorded waiver, or amend the interface (1.5h).

**D4 — inferred shapes and derived values.** The interface pins the three nested schemas and their fifteen keys, but states no outer envelope for a single result or batch, no body for a transport-level rejection, no byte ceiling, no backoff interval, and no vocabulary for the two quality keys. Delivery inferred each: a composed result with identity keys lifted and each stage nested separately, a batch aggregate of counts plus results and errors, a single-key message body for transport rejections, a derived request ceiling and backoff base, a provider-supplied match type with an explicit unknown, and a nullable confidence. Every inference is disclosed in the wire-schema tables and beside the code. Confirm or replace them before external integration (1.5h).

**D5 — the status catalogue.** Five codes are frozen. A failing readiness probe therefore answers 500 rather than the conventional 503, because a sixth code would break the very mapping the literal-equivalence gate checks. The router's 404 sits outside the catalogue because the plan names it explicitly for the dispatcher, and the two codes the runtime's own HTTP parser writes before any handler runs are documented in a separate adjacent table rather than merged into the frozen five. The operator consequence is narrow but real: a probe treating only 503 as failure will read a not-ready service as healthy, so probes must key on any non-200. Confirm the arrangement, or extend the catalogue.

**D6 — the default provider.** The interface enumerates a fallback value but never says what an unset variable means. Delivery resolves unset or empty to the fallback chain, whose first leg needs no credential, and rejects an unrecognised value outright rather than quietly defaulting — which avoids billing or throttling against a provider nobody chose. In practice the readiness probe answers not-ready while the variable is unset and names all five valid values, so an operator is told rather than surprised, and the setup instructions mark the variable required. Confirm that the chain is the intended reading of an unset variable (1.5h).

**D7 — the provider endpoint and its usage policy.** One provider's usage policy expects a geocoding-primary service to run its own instance and to change endpoints without a software release. The plan requires that endpoint to be a compiled-in constant so no configuration key the interface never names is invented, and the governing rule requires every enumerated provider value to be handled — so the value cannot be dropped either. Selecting it, or the chain containing it, therefore still runs against the public instance: the value is validated but not filtered. The obligation is documented as operator-owned. Route the host to an owned instance at the network layer, or pin the default provider (8h).

**D8 — the gaps the plan itself created.** The plan excludes every test file, the lockfile, container and pipeline artifacts, and application-level authentication, throttling, caching and persistence; the governing rule forbids adding test files at all. Those exclusions are visible in the tree: no regression suite, `npm ci` and `npm audit` failing from a clean checkout for want of a lockfile, no image or workflow, and no protection of its own — safety rests on the edge controls the deployment guide specifies. Two smaller consequences follow: the commercial providers' examples are labelled illustrative for want of credentials, and the Markdown linter's default-rule warnings stand, since the wide tables and explicit anchors it flags are mandated house style (76h).

Of the two user-specified rules governing this project, one carries no body at all, so nothing was manufactured for it and enterprise-standard practice was applied in its place. The other rule's conformance points are exactly what rows D3 through D6 disclose; everything else it demands was verified and holds — identifiers and their attachment scope match the interface character for character, wire keys stay snake_case while JavaScript identifiers stay camelCase, all five enumerated provider values are handled rather than a subset, no test file was added or read, and the service emits no message, log line or other observable side effect the interface does not require.

# 6. Risk Assessment

Forward-looking risks only — what could still go wrong once this is running.

| Risk | Category | Severity | Probability | Mitigation | Status |
|---|---|---|---|---|---|
| No automated regression suite, so a change can break the wire contract silently | Technical | High | High | Promote the existing executable gates into a single CI command — the strict documentation build, the literal-equivalence check and the live example replay already catch contract drift the moment they run — then grow unit coverage outward from the 24 exported functions | Open — 28h |
| The HTTP surface is unauthenticated, unthrottled and has no inbound byte ceiling | Security | High | High | The nine mandatory edge controls are specified with worked figures, including an 8 MiB request cap and the concurrency arithmetic it implies. Configure them before exposure; the application implements none of them by design | Open — 14h |
| Commercial provider adapters have never answered a real request, so selecting one in production is unproven | Integration | Medium | High | Keep the verified default provider until a key and a token pair are available, then replay the documented examples against both adapters and publish the real output | Open — 10h |
| A deployment selecting the open-source provider, or the chain containing it, breaches that provider's usage policy | Operational | Medium | Medium | The value is validated but not filtered, so nothing in the code stops it. Route the host to an operator-owned instance at the network layer, or pin the default provider | Open — 8h |
| The service writes no log line by design, and no metrics or alerting are wired, so a degradation is invisible | Operational | Medium | High | Probe semantics and measured timeout guidance are documented — readiness timeouts in the hundreds of milliseconds, probe latency scaling with in-flight payload size. Export request, latency and error-token signals at the edge and alert on geocoding failure rate and probe failure | Open — 8h |
| No committed lockfile, so installs are not byte-reproducible and the advisory audit cannot run from a clean clone | Security | Medium | Medium | The closure is a single dev dependency over 30 packages and resolves clean today. Generate and audit a lockfile inside CI and discard it, or lift the exclusion and commit a reviewed one | Open — 4h |
| Consumers integrate against envelope shapes and derived limits the interface never pinned, then those change | Technical | Medium | Medium | Every inference is disclosed both in the wire-schema tables and beside the code it governs. Ratify the composed result, the batch aggregate, the transport rejection body, the derived limits and the quality vocabularies before external integration | Open — 6h |
| The documentation build depends on a network fetch of the diagram bundle, so an offline or air-gapped build fails | Operational | Low | Medium | The fetch is verified against a recorded digest, and an offline override plus a pinned fallback both exist — neither has been exercised. Vendor the bundle and prove the offline path | Open — 3h |

# 7. Visual Project Status

### Overall progress — 73.3% complete

```mermaid
pie showData title Project Hours Breakdown (431h total)
    "Completed Work" : 316
    "Remaining Work" : 115
```

Colours: **Completed Work = Dark Blue `#5B39F3`**, **Remaining Work = White `#FFFFFF`**.

### Remaining work by priority

```mermaid
pie showData title Remaining 115h by Priority
    "High" : 66
    "Medium" : 40
    "Low" : 9
```

### Remaining work by category

| Category | Hours | Share of remaining |
|---|---:|---:|
| Automated regression test suite | 28 | 24.3% |
| Edge controls before exposure | 14 | 12.2% |
| CI/CD pipeline | 12 | 10.4% |
| Credentialed provider verification | 10 | 8.7% |
| Nominatim policy compliance | 8 | 7.0% |
| Container image materialisation | 8 | 7.0% |
| Deployment environment and secrets | 8 | 7.0% |
| Monitoring and alerting | 8 | 7.0% |
| Contract ratifications | 6 | 5.2% |
| Supply-chain reproducibility | 4 | 3.5% |
| Generated-site legibility and polish | 4 | 3.5% |
| Air-gapped documentation build | 3 | 2.6% |
| Markdown style policy | 2 | 1.7% |
| **Total** | **115** | **100%** |

### Delivered scope at a glance

| Dimension | Delivered | Target |
|---|---|---|
| Functions annotated | 24 | 24 |
| Wire schemas documented | 6 | 6 |
| Endpoints documented and verified | 5 | 5 |
| Error tokens catalogued | 7 | 7 |
| HTTP status codes documented and observed | 5 | 5 |
| Configuration options documented | 5 | 5 |
| Provider values handled | 5 | 5 |
| Features traced | 8 | 8 |
| Mandated document sections | 4 | 4 |
| Architectural diagrams rendering | 6 | 6 |

# 8. Summary & Recommendations

**What was delivered.** The repository now holds a complete, working Address Geocoding Service and the documentation set that describes it. `server.js` is a 4,301-line single-file Node.js service with zero runtime dependencies: five HTTP endpoints, a four-stage parse–validate–normalize–geocode pipeline, an RFC 4180 CSV tokenizer, four interchangeable geocoding providers behind a fallback chain, per-provider retry budgets with jittered backoff, a 30-second answering deadline, client-disconnect cancellation and a seven-token structured error vocabulary with stage attribution. Its programmatic surface is exactly the 24 named functions the plan called for, in the planned order, each carrying a full annotation block; those annotations plus six wire schemas and one callback publish as 31 symbols in a generated, browsable API reference. Alongside it, `README.md` is one 19-section document whose four mandated areas — setup, API contract, code walkthrough and deployment — are first-class top-level sections, illustrated by six architectural diagrams. Every measured coverage target reads 100%.

**What was verified.** Verification was executable rather than asserted. The service was started and driven on the runtime it declares: 18 live request cases plus a six-configuration readiness matrix covered all five endpoints, both probe branches, every documented refusal path, and all five documented status codes plus the router 404 — with responses matching the documentation byte for byte, including a 410-byte single-address result and a 21,362-byte upload result reporting 50 records, 49 matched and one no-match. Fifty-two frozen wire literals are byte-identical in the code and in the documentation. The documentation build runs clean under a strict tag gate that fails on any non-standard annotation, and the site it produces was driven in a real browser: six diagrams render as vector graphics, all 52 in-page fragments resolve, 4,300 source-line deep links work, accessibility scores 100/100 on both measured pages, and there are no console messages and no failed requests. Across every run the process wrote nothing to stdout or stderr, and the bundled dataset is byte-identical to its baseline.

**What remains.** The gaps are almost entirely path-to-production, and they are concentrated. There is no automated regression suite — the delivery plan excluded test files outright — so today's confidence rests on gates a human must choose to run; that is the single largest remaining item at 28 hours. The service has no authentication, no throttling and no inbound byte ceiling of its own, by design, so it cannot face untrusted traffic until the nine documented edge controls are configured. Two of the four providers have never answered a real request because no credentials exist anywhere, and a third cannot lawfully be pointed at its public instance, so `census` is the only provider proven end to end. Beyond that: no container image, no pipeline, no deployment environment, no monitoring, and a handful of contract decisions — two extra response headers, an eighth build-time file, several inferred envelope shapes and derived limits — that need a human signature rather than a human keyboard.

**Critical path to production.** In order: adopt the gate set as a CI job and grow real unit coverage (28h); configure the edge controls (14h); obtain provider credentials and verify the two commercial adapters, or formally restrict deployment to the verified provider (10h, plus 8h for the Nominatim decision); ratify the contract divergences (6h); then materialise the image, the pipeline, the environment and its secrets, and the monitoring (36h). The remaining 13 hours are supply-chain reproducibility and low-priority polish. Success metrics for that path are concrete and already measurable: the gate set green in CI on the pinned runtime, every documented example replayed against a deployed instance, a readiness probe wired to a timeout in the hundreds of milliseconds, and an alert on geocoding failure rate.

**Production readiness.** The project is **73.3% complete** against its full scope — 316 of 431 hours. The application itself is functionally ready and behaves exactly as documented under every condition that could be driven here; what is not ready is the surround. Read it as a service that is finished and proven at the code and contract level, and unfinished at the operational level: safe to integrate against in a controlled environment today, not safe to expose publicly until the edge controls exist, and not safe to change confidently until a regression suite does.

# 9. Development Guide

Every command below was executed against this repository and its output observed.

### System prerequisites

| Requirement | Value | Notes |
|---|---|---|
| Node.js | **24.19.0** | `package.json` declares `engines.node: ">=24.0.0"`. Verify with `node -v`. |
| npm | **11.17.0** | Ships with that Node line. Verify with `npm -v`. |
| Outbound HTTPS | Required | The default geocoder is a live external service; the documentation build fetches a pinned diagram bundle on a cold cache. |
| Disk | ~15 MB | 12.4 MB install tree plus a 35-file generated documentation tree. |
| Other services | None | No database, cache or queue. Zero runtime dependencies. |

> If an interpreter below the 24.x floor is first on your `PATH`, put the 24.19.0 install ahead of it before running anything. Installing under an older line raises an engine warning, and the runtime pin is what the documentation and the deployment guidance assume.

### Environment setup

```bash
git clone <repository-url>
cd <repository>

# Install the single development dependency (jsdoc). Adding --no-package-lock
# keeps the working tree clean, since no lockfile is committed.
CI=true npm install --no-package-lock

# Copy the configuration template. All five values start empty.
cp .env.example .env
```

Expected install output on a cold cache is `added 30 packages`, and `up to date` on a warm one. Confirm the closure:

```bash
npm ls --depth=0
# address-geocoding-service@1.0.0
# `-- jsdoc@4.0.5
```

Set the one required option before starting. `census` needs no credential and is the verified default:

```bash
# PowerShell
$env:GEOCODING_PROVIDER = 'census'

# bash / zsh
export GEOCODING_PROVIDER=census
```

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `PORT` | No | `8000` | Port the service binds |
| `GEOCODING_PROVIDER` | **Yes** | none | `census`, `nominatim`, `google`, `smartystreets` or `fallback` |
| `GOOGLE_MAPS_API_KEY` | When provider is `google` | none | Google Maps credential |
| `SMARTYSTREETS_AUTH_ID` | With the token, when provider is `smartystreets` | none | SmartyStreets identifier |
| `SMARTYSTREETS_AUTH_TOKEN` | With the ID, when provider is `smartystreets` | none | SmartyStreets token |

### Application startup

```bash
npm start          # equivalently: node server.js
```

The service binds port 8000 and answers immediately. It writes **nothing** to stdout or stderr — no banner, no request log. That silence is intended, so do not read it as a failed start. To bind elsewhere:

```bash
PORT=18777 npm start
```

### Verification steps

```bash
curl -s -i http://localhost:8000/health
```

```text
HTTP/1.1 200 OK
Content-Type: application/json
Content-Length: 15
Cache-Control: no-store
X-Content-Type-Options: nosniff
Connection: keep-alive
Keep-Alive: timeout=5

{"status":"ok"}
```

```bash
curl -s http://localhost:8000/ready
```

```text
{"status":"ready","provider":"census","dataset_records":50}
```

### Example usage

Single address — write the payload to a file first, which avoids shell-quoting differences between platforms:

```bash
printf '%s' '{"address":"2763 Bell Rd ,Mansfield,OH, 44904-9759"}' > one.json
curl -s -X POST http://localhost:8000/api/address \
  -H "Content-Type: application/json" \
  --data-binary "@one.json"
```

Real response — 200, exactly 410 bytes:

```json
{"row_index":0,"raw_value":"2763 Bell Rd ,Mansfield,OH, 44904-9759","parsed":{"street":"2763 Bell Rd","city":"Mansfield","state":"OH","zip":"44904-9759"},"normalized":{"street_norm":"2763 BELL RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"9759"},"geocode":{"latitude":40.712957218126,"longitude":-82.613242271636,"provider":"census","confidence":null,"match_type":"unknown"},"errors":[]}
```

CSV upload of the bundled dataset — 200, exactly 21,362 bytes, about 7 seconds against the live geocoder:

```bash
curl -s -X POST http://localhost:8000/api/upload \
  -F "file=@geoaddress-50-csv.csv" \
  -w "\nHTTP=%{http_code} bytes=%{size_download} time=%{time_total}s\n"
# HTTP=200 bytes=21362 time=7.302330s
# body reports: total 50, succeeded 49, failed 1 (one no-match row)
```

### Building the API reference

```bash
node --check server.js                     # exit 0
node --check tools/docs-postprocess.js     # exit 0
npm run docs                               # exit 0
```

`npm run docs` runs the generator and then the post-processing step. Its real output:

```text
  post-processed 3/3 page(s) in docs/api
  styles/docs-enhancements.css written
  17 repository link(s) rebased, 4 reference file(s) copied
  6 diagram(s) wired to mermaid@11.16.1 from cache
  111 file reference(s) and 164 fragment target(s) verified
```

The build is idempotent and safe to re-run; delete `docs/` first for a clean rebuild. Preview the result over HTTP so in-page navigation behaves as it will for a reader:

```bash
npx --yes http-server docs/api -p 8099
# then open http://127.0.0.1:8099/index.html
```

Optional local documentation checks — neither is a project dependency:

```bash
npx --yes markdown-link-check@3.15.0 README.md    # exit 0, 63 links, 0 dead
npx --yes markdownlint-cli2@0.23.2 "**/*.md"      # default-rule warnings only; see Section 5.2 D8
```

### Troubleshooting

| Symptom | Cause | Resolution |
|---|---|---|
| Nothing printed after `npm start` | The service emits no output at all, by design | Confirm with `curl -s -i http://localhost:8000/health` |
| `/ready` → 500, message names the provider variable | `GEOCODING_PROVIDER` is unset | Set it to one of the five documented values |
| `/ready` → 500 with `missing_credential` | The selected provider needs credentials that are absent | Supply the Google key, or both SmartyStreets values |
| `/ready` → 500 with `"provider":"invalid"` | The value is not one of the five; the rejected value is never echoed back | Correct the value — matching is exact and case-sensitive |
| 415 on `/api/address` or `/api/addresses` | Wrong request content type | Send `Content-Type: application/json` |
| 415 on `/api/upload` | Not a multipart request, or the part is not a CSV | Send `multipart/form-data` with a `.csv` part typed `text/csv` |
| 413 | A count ceiling was exceeded — 1000 addresses, or 1000 CSV data rows | Split the payload. Nothing is truncated |
| 400 `Uploaded CSV has no "address" column.` | The header row lacks the expected column | Add an `address` header |
| 400 `Request body is not valid JSON.` from a shell one-liner | Shell quoting mangled the payload before curl saw it | Pass the payload from a file with `--data-binary "@file.json"` |
| `npm ci` fails `EUSAGE`, `npm audit` fails `ENOLOCK` | No lockfile is committed | Generate one in CI if you need either command — see Section 5.2 D8 |
| Engine warning during install | The interpreter on `PATH` is below the declared floor | Put the 24.19.0 install first |
| `npm run docs` fails on a network error | The cold-cache build fetches the pinned diagram bundle | Set `DOCS_MERMAID_BUNDLE` to a vendored copy for an offline build |

# 10. Appendices

## A. Command Reference

| Command | Purpose | Observed result |
|---|---|---|
| `CI=true npm install --no-package-lock` | Install the single development dependency without creating a lockfile | exit 0, `added 30 packages` cold / `up to date` warm |
| `npm ls --depth=0` | Confirm the dependency closure | `jsdoc@4.0.5` only |
| `npm start` / `node server.js` | Run the service | Binds port 8000; writes 0 bytes to both streams |
| `PORT=<n> npm start` | Run on another port | Binds the given port |
| `node --check server.js` | Syntax gate for the service | exit 0 |
| `node --check tools/docs-postprocess.js` | Syntax gate for the build tool | exit 0 |
| `npm run docs` | Generate the API reference and post-process it | exit 0, 35 files, 111 references and 164 fragments verified |
| `npx --yes http-server docs/api -p 8099` | Preview the generated site over HTTP | Serves all three pages |
| `npx --yes markdown-link-check@3.15.0 README.md` | Check documentation links | exit 0, 63 links, 0 dead |
| `git ls-files` | List the tracked deliverable set | 8 paths |

## B. Port Reference

| Port | Used by | Configurable | Notes |
|---|---|---|---|
| 8000 | The service, by default | Yes, via `PORT` | The documented default that every example assumes |
| 8099 | Documentation preview server | Yes | Local convenience only; not part of the deliverable |

No other listener is opened. The service binds the wildcard address in both IP families; restricting that is a deployment-layer concern — see Section 5.2 D7 and the edge-controls work in Section 2.2.

## C. Key File Locations

| Path | Size | Role |
|---|---:|---|
| `server.js` | 214,487 B / 4,301 lines | The service and the annotated subject: 24 exported functions, 21 private helpers, 6 wire schemas, 1 callback |
| `README.md` | 248,648 B / 2,290 lines | The single comprehensive document: 19 sections, 6 diagrams, 50 anchors |
| `tools/docs-postprocess.js` | 48,463 B / 1,297 lines | Post-processes the generated HTML — links, landmarks, table headers, responsive wrappers, contrast, diagram wiring |
| `jsdoc.json` | 438 B | Generator configuration; strict unknown-tag gate; renders the project document as the site home page |
| `package.json` | 437 B | Engine floor, `start` and `docs` scripts, single development dependency |
| `.env.example` | 1,200 B | All five configuration options, values empty |
| `.gitignore` | 156 B | Two patterns: the install tree and the generated documentation output |
| `geoaddress-50-csv.csv` | 2,250 B | Read-only reference dataset, 50 records; SHA-256 `567f4fcd…4e4f92a`, byte-identical to baseline |
| `docs/api/index.html` | 318,634 B | Generated home page — the project document rendered, with the six diagrams |
| `docs/api/module-server.html` | 152,099 B | Generated API reference — 31 symbols |
| `docs/api/server.js.html` | 216,606 B | Generated source listing with the inline explanations and 4,300 line anchors |

`node_modules/` (12.4 MB) and `docs/api/` (35 files) are generated and excluded from version control.

## D. Technology Versions

| Component | Version | Role |
|---|---|---|
| Node.js | 24.19.0 | Runtime; `engines.node: ">=24.0.0"` |
| npm | 11.17.0 | Package manager |
| jsdoc | 4.0.5 | The only dependency, development-only; renders the API reference |
| mermaid | 11.16.1 | Diagram renderer for the generated site — a pinned, integrity-verified asset, not an npm dependency |
| Dependency closure | 30 packages | All transitive, all development-only |
| Runtime dependencies | 0 | Node core modules and the global fetch only |
| Module system | CommonJS | Single module, no internal imports |

## E. Environment Variable Reference

| Variable | Required | Default | Valid values | Consumed by |
|---|---|---|---|---|
| `PORT` | No | `8000` | Any bindable port | The service at start-up |
| `GEOCODING_PROVIDER` | **Yes** | none | `census`, `nominatim`, `google`, `smartystreets`, `fallback` | Provider selection; an unrecognised value is rejected |
| `GOOGLE_MAPS_API_KEY` | When provider is `google`, and by the last leg of the chain | none | A Google Maps API key | The Google adapter; travels in the request query string |
| `SMARTYSTREETS_AUTH_ID` | With the token, when provider is `smartystreets` | none | A SmartyStreets identifier | The SmartyStreets adapter; travels in an `Authorization: Basic` header |
| `SMARTYSTREETS_AUTH_TOKEN` | With the ID, when provider is `smartystreets` | none | A SmartyStreets token | As above |
| `DOCS_MERMAID_BUNDLE` | No | none | Path to a vendored diagram bundle | The documentation build only, for offline builds |

The service reads exactly these five runtime variables and nothing else.

## F. Developer Tools Guide

| Tool | How it is used | Status |
|---|---|---|
| Strict documentation build | `npm run docs` with unknown tags disallowed — a malformed or non-standard annotation fails the build. This is the project's annotation-hygiene gate | The project's own gate; runs clean |
| Syntax gate | `node --check` on both JavaScript files | Runs clean |
| Literal-equivalence check | Greps every frozen wire literal in both the code and the document; 52 literals across 10 groups | Passes 52/52 |
| Live example replay | Starts the service and reissues every documented request, comparing status, headers and body bytes | Passes 18/18 |
| markdown-link-check 3.15.0 | Optional local link check, run through `npx` | exit 0, 63 links, 0 dead |
| markdownlint-cli2 0.23.2 | Optional local style check, run through `npx` | Reports default-rule warnings against mandated house style — see Section 5.2 D8 |
| http-server | Optional local preview of the generated site | Serves all three pages |

None of the optional tools is a project dependency; the manifest deliberately carries one package.

## G. Glossary

| Term | Meaning |
|---|---|
| Pipeline | The four sequential stages every address passes through: parse, validate, normalize, geocode |
| Stage | One pipeline step, and the value recorded on an error so a failure can be attributed |
| Provider | An external geocoding service. Four are supported; one is selected, or a chain is walked |
| Fallback chain | The fixed provider order tried in turn until one matches, ending in a geocoding error if none does |
| Normalized address | The output of the third stage: whitespace collapsed, casing standardised, and the ZIP split into its five-digit and add-on parts |
| Wire key | A field name in a request or response body. All fifteen are snake_case and frozen |
| Error token | One of the seven classified `error_type` values, each tied to the stage that produces it |
| Frozen literal | A path, status code, key, token or pattern inherited from the interface, which must appear byte-identically in both the code and the documentation |
| Liveness vs readiness | Liveness answers from the process alone; readiness additionally checks that the dataset is readable and the selected provider is usable |
| ZIP+4 | A nine-digit postal code. 48 of the 50 bundled records use this form; the other two are five-digit, and normalization then reports `zip4` as `null` |
| 200-with-domain-error | The deliberate convention that a request processed successfully still returns 200 when the address itself fails a stage; the classified error travels in the body |
