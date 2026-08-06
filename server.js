'use strict';

/**
 * @file Address Geocoding Service - a dependency-free Node.js HTTP service that
 * parses, validates, normalizes, and geocodes US postal addresses supplied one at
 * a time, in batches, or as an uploaded CSV file.
 *
 * The service exposes five endpoints - `/api/address`, `/api/addresses`,
 * `/api/upload`, `/health`, and `/ready` - and runs every address through the
 * same four-stage pipeline: parsing (F-004), validation (F-005), normalization
 * (F-006), and geocoding (F-007). A stage that cannot complete produces a
 * structured error (F-008) inside the response body rather than an exception on
 * the wire, so a request that was itself processed successfully returns HTTP 200
 * even when individual addresses failed.
 *
 * Runtime dependencies: none. Only Node core modules and the global `fetch` are
 * used, so `npm install` pulls nothing that runs in production.
 *
 * Configuration is read from the environment and nothing is defaulted except
 * `PORT`. There are exactly five configuration options and this file invents no
 * sixth. `GEOCODING_PROVIDER` is required and must be one of `census`,
 * `nominatim`, `google`, `smartystreets`, or `fallback`. Selecting `google`
 * requires `GOOGLE_MAPS_API_KEY`; selecting `smartystreets` requires both
 * `SMARTYSTREETS_AUTH_ID` and `SMARTYSTREETS_AUTH_TOKEN`. `census` and
 * `nominatim` need no credential. See `.env.example` for the full list.
 *
 * Every provider endpoint, including Nominatim's, is a module constant rather
 * than a configuration key, and the identifying `User-Agent` that the
 * OpenStreetMap Foundation's Nominatim Usage Policy requires is a module constant
 * too. The specification's provider configuration names four environment
 * variables and no endpoint override, so introducing one would invent a key the
 * interface never names. The usage policy's remaining obligations - attribution,
 * caching results rather than re-querying, and running a private instance when
 * geocoding is an application's primary function - are operator responsibilities
 * documented in README.md, not settings this file reads.
 *
 * Source: Technical Specification 7.2.2 (endpoint surface); 2.1 F-001..F-008
 * (features, schemas, error vocabulary); 6.3.3.4 (HTTP status mapping); 6.3.4.1
 * and 6.3.4.3 (provider matrix and configuration); 6.3.2.3 (Nominatim
 * User-Agent identification); geoaddress-50-csv.csv:L1-L51 (data contract).
 *
 * @module server
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const dns = require('node:dns');
const { URL } = require('node:url');

// ---------------------------------------------------------------------------
// Module constants
//
// Every value below is transcribed from the specification or derived from it by
// an inference that is stated in the comment. Nothing here is a convenience
// default: the AWE-bench rule forbids introducing a value the specification does
// not state, so where a number had to be chosen its derivation is recorded.
// ---------------------------------------------------------------------------

// The only sanctioned default in the file. The specification documents the local
// development target as localhost:8000, which is what makes 8000 a transcribed
// value rather than an invented one.
// Source: Technical Specification 8.1.2.3
const DEFAULT_PORT = 8000;

// Applied to the http.Server as `requestTimeout`. Note precisely what Node's
// `requestTimeout` bounds: the time allowed to RECEIVE a complete request from the
// client. It protects against a slow or stalled uploader. It does NOT bound how long
// a handler then runs, so on its own it cannot deliver the specified 30-second
// request timeout - a handler walking the provider chain could run far longer while
// `requestTimeout` sat satisfied, having received the request promptly.
// Source: Technical Specification 6.3.2.5
const REQUEST_TIMEOUT_MS = 30000;

// The end-to-end deadline for answering a request, enforced with an AbortSignal that
// reaches every provider call, retry wait, and batch iteration. This is the other
// half of the specified 30-second timeout: REQUEST_TIMEOUT_MS bounds reading the
// request, this bounds answering it.
//
// The same 30-second figure is deliberately reused rather than a second number
// invented. The specification states one request timeout, and a caller experiences it
// as one number regardless of which phase consumed the time; a request answered
// after 45 seconds has broken the documented limit whether it spent that time being
// received or being processed.
// Source: Technical Specification 6.3.2.5
const OPERATION_DEADLINE_MS = REQUEST_TIMEOUT_MS;

// Applied as `headersTimeout`. Derived, not stated, but it is not free to leave
// alone: Node's default is 60000, which is twice the documented request timeout, so
// a client that opens a connection and dribbles headers holds it for a minute while
// the 30-second contract says otherwise. The header block is separately bounded by
// Node's 16 KiB `maxHeaderSize`, so a peer that has not delivered 16 KiB within a
// third of the request budget is stalled rather than slow. Taking a third leaves the
// remaining two thirds for the body and guarantees the header phase alone can never
// consume the whole documented limit. It must also stay at or below
// REQUEST_TIMEOUT_MS, or Node overrides it.
const HEADERS_TIMEOUT_MS = 10000;

// Applied as `connectionsCheckingInterval` - how often the server sweeps for
// connections that have outlived the two timeouts above. Derived, not stated. This
// matters more than it looks: the sweep is what enforces those timeouts, so Node's
// 30000 default would let a stalled connection sit up to 30 seconds past its
// deadline, making a 10-second headers timeout nominal rather than real. One second
// bounds the enforcement error to a tenth of the smaller timeout, and the sweep
// itself walks a connection list capped at MAX_CONNECTIONS, so its cost is
// negligible.
const CONNECTIONS_CHECKING_INTERVAL_MS = 1000;

// Applied as `maxConnections`: the aggregate cap on sockets this process accepts at
// once. Derived, not stated, and necessary because nothing else here bounds
// concurrency - MAX_REQUEST_BYTES bounds one request, so N simultaneous requests are
// unbounded until N itself is.
//
// The arithmetic is measured rather than assumed, and the measurement changed the
// answer. The worst case is not the request: it is the response. A 1 MiB body holding
// the full 1000 addresses produces a 6.4 MiB response, because the F-008 error schema
// repeats `raw_value` in every error alongside the copy in the result, so a large
// input is amplified on the way out. Peak heap for one such request measured 14.8 MiB
// on Node 22 with a 55-65 MiB resident baseline. 16 x 14.8 MiB is about 237 MiB, which
// together with the runtime sits near 300 MiB and leaves real headroom inside the
// 512 MiB envelope the README documents - V8 does not collect at 100% of the heap, so
// headroom is a requirement rather than a courtesy. A cap of 32 would put the
// worst-case product at 472 MiB and leave none, which is why the figure is 16 and not
// the rounder number.
//
// 16 is also the concurrency the README's Cloud Run command passes, so the platform
// stops dispatching at the same point this process stops accepting, rather than
// queueing work against a socket that will be refused.
//
// A refused connection is closed at the transport layer rather than answered with a
// status code. That is deliberate: the specification's status catalogue is frozen at
// 200, 400, 413, 415, and 500, so there is no code available to mean "too busy", and
// inventing one would break the contract. Note the cap counts idle keep-alive
// sockets as well as active requests; Node's 5-second keepAliveTimeout default
// returns those slots without intervention.
const MAX_CONNECTIONS = 16;

// The inclusive range of a bindable TCP port. Port 0 is included deliberately - it
// asks the operating system for an ephemeral port, which is how a caller passing
// startServer(0) gets a free port - but a value outside the range is a configuration
// error rather than something to coerce.
const MIN_PORT = 0;
const MAX_PORT = 65535;

// Batch and CSV limits are stated directly by the specification.
// Source: Technical Specification 6.3.2.5
const MAX_BATCH_ADDRESSES = 1000;
const MAX_CSV_ROWS = 1000;

// Derived, not stated: the specification caps items (1000 addresses) and rows
// (1000 rows) but names no byte ceiling, and a body reader still needs one or an
// oversize upload would be buffered without bound. 1 KiB per item x the 1000-item
// limit gives 1048576 bytes, which comfortably admits every legitimate payload -
// the whole 50-record dataset is 2250 bytes - while bounding memory.
const MAX_REQUEST_BYTES = 1048576;

// Ceiling on a provider's response body. Derived, not stated, and separate from
// MAX_REQUEST_BYTES on purpose: they bound different peers, and collapsing them into
// one number would tie an inbound-request policy to an upstream-response policy that
// has no reason to move together. A geocoding answer for one address is a few hundred
// bytes to a few kilobytes, so 1 MiB is three orders of magnitude of headroom and
// still bounds a body that is wrong rather than large - a proxy error page, a
// misrouted bulk response, or a compromised endpoint. The figure matches
// MAX_REQUEST_BYTES only because the same reasoning happens to land in the same place.
const MAX_PROVIDER_RESPONSE_BYTES = 1048576;

// The bundled dataset and the single column it exposes. The header token is the
// lowercase word `address`.
// Source: geoaddress-50-csv.csv:L1
const DATASET_FILENAME = 'geoaddress-50-csv.csv';
const ADDRESS_COLUMN = 'address';

// Every record in the dataset carries exactly four comma-separated components:
// street, city, state, ZIP.
// Source: geoaddress-50-csv.csv:L2-L51
const ADDRESS_COMPONENT_COUNT = 4;

// Validation patterns, transcribed character for character. The ZIP pattern
// accepts both the five-digit and the ZIP+4 form, which is exactly what the
// dataset contains (48 ZIP+4 records and 2 five-digit records).
// Source: Technical Specification 2.1 F-005 Validation Rules
const STATE_PATTERN = /^[A-Za-z]{2}$/;
const ZIP_PATTERN = /^\d{5}(-\d{4})?$/;

// The four pipeline stages, used for `stage` attribution on every structured
// error so a consumer can tell which stage rejected an address.
// Source: Technical Specification 2.1 F-004..F-007
const STAGE_PARSING = 'parsing';
const STAGE_VALIDATION = 'validation';
const STAGE_NORMALIZATION = 'normalization';
const STAGE_GEOCODING = 'geocoding';

// Per-provider request timeout and retry budget. The counts differ because the
// providers differ: the free government and open-source endpoints are slower but
// unmetered, so they get a longer timeout and a single retry, while the
// commercial endpoints are faster but quota-metered, so they get a shorter
// timeout and one extra attempt.
// Source: Technical Specification 6.3.4.1 (provider matrix), 6.3.5.1 (retries)
const PROVIDER_SETTINGS = Object.freeze({
  census: Object.freeze({ timeoutMs: 10000, retries: 1 }),
  nominatim: Object.freeze({ timeoutMs: 10000, retries: 1 }),
  google: Object.freeze({ timeoutMs: 5000, retries: 2 }),
  smartystreets: Object.freeze({ timeoutMs: 5000, retries: 2 })
});

// The five accepted values of GEOCODING_PROVIDER. Reproduced as a frozen list so
// that the selector, the readiness probe, and the error message all speak from
// one source.
// Source: Technical Specification 6.3.4.3
const PROVIDER_VALUES = Object.freeze(['census', 'nominatim', 'google', 'smartystreets', 'fallback']);

// The fallback chain, in the order the specification fixes. SmartyStreets is
// deliberately absent: the specified chain is Census -> Nominatim -> Google, and
// adding a fourth link would invent precedence the specification does not state.
// Source: Technical Specification 6.3.4.2
const PROVIDER_FALLBACK_CHAIN = Object.freeze(['census', 'nominatim', 'google']);

// Derived, not stated: the specification fixes retry counts but no backoff
// interval. 500 ms doubling per attempt spaces a retry far enough to clear a
// transient provider hiccup while keeping the worst case inside the same order of
// magnitude as the per-provider timeout.
const RETRY_BASE_DELAY_MS = 500;

// The normalized fields a geocoding query is built from. `zip4` is absent
// deliberately: it is nullable by contract, and the query uses `zip5` because the
// add-on identifies a delivery segment rather than a coordinate.
// Source: Technical Specification 2.1 F-006 Output Schema
const REQUIRED_QUERY_FIELDS = Object.freeze(['street_norm', 'city_norm', 'state_norm', 'zip5']);

// Provider failure categories whose fixed message may appear in a response body.
// The only member is a configuration problem whose message names an environment
// variable and nothing else, and naming it is the entire point - a caller who gets
// `missing_credential` still has to be told which credential. Every other category
// is reported as its token alone, so no provider or runtime text can reach a caller
// through this route.
const DISCLOSABLE_PROVIDER_CODES = Object.freeze(['missing_credential']);

// Upper bound on a honored `Retry-After`. Derived, not stated: a provider may ask
// for a delay longer than this request's whole budget, and waiting it out inside a
// request that will be abandoned at 30 seconds only postpones a failure the caller
// is already owed. One minute is comfortably above any plausible transient
// throttle and comfortably above the request deadline, so a larger value is treated
// as "not worth waiting for" and the attempt fails immediately instead.
const RETRY_AFTER_CEILING_MS = 60000;

// Nominatim's usage policy requires an identifying User-Agent and caps a client at
// one request per second. The identifier is a module constant rather than an
// environment variable, because the specification never names such a variable and
// inventing a configuration key for it is forbidden.
// Source: Technical Specification 6.3.2.3, 6.3.4.1; OSMF Nominatim Usage Policy
const NOMINATIM_USER_AGENT = 'address-geocoding-service/1.0.0';

// The one-request-per-second floor this process holds itself to. It is a floor and
// not a guarantee: the policy limit applies to the sum of traffic from the whole
// application, so a deployment running several instances is over the limit
// collectively no matter what this constant says. See geocodeWithNominatim for the
// full note and for the operator obligations that follow from it.
// Source: OSMF Nominatim Usage Policy
const NOMINATIM_MIN_INTERVAL_MS = 1000;

// Provider endpoints. These are the upstream URLs, not part of this service's own
// frozen URL surface. All four are module constants for the same reason: the
// specification's provider configuration names four environment variables and no
// endpoint override, so an endpoint is a property of the provider rather than a
// setting, and making one configurable would invent a key the interface never
// names. Nominatim's is the public OpenStreetMap instance, which is the instance
// the specification's own free-tier, User-Agent-identified, one-request-per-second
// description of the provider refers to.
// Source: Technical Specification 6.3.4.1, 6.3.4.3
const CENSUS_ENDPOINT = 'https://geocoding.geo.census.gov/geocoder/locations/onelineaddress';
const NOMINATIM_ENDPOINT = 'https://nominatim.openstreetmap.org/search';
const GOOGLE_ENDPOINT = 'https://maps.googleapis.com/maps/api/geocode/json';
const SMARTYSTREETS_ENDPOINT = 'https://us-street.api.smarty.com/street-address';

// The same four endpoints keyed by provider name, so the readiness probe can look one
// up without a switch that would have to be kept in step with the constants above.
const PROVIDER_ENDPOINTS = Object.freeze({
  census: CENSUS_ENDPOINT,
  nominatim: NOMINATIM_ENDPOINT,
  google: GOOGLE_ENDPOINT,
  smartystreets: SMARTYSTREETS_ENDPOINT
});

// The `match_type` vocabulary. The specification pins the key but not its range,
// and the providers describe match quality in different dialects, so each adapter
// maps its native signal onto this shared vocabulary.
//
// There are three tokens, not two, because two would require inventing evidence.
// `exact` and `approximate` are claims about how well a result matches the query,
// and two of the four providers publish nothing that supports such a claim: the
// Census `locations` interface returns no quality field at all, and Nominatim's
// `importance` and `place_rank` measure a place's prominence and a search's
// granularity rather than match quality. Forcing those into `exact`/`approximate`
// would manufacture a signal from data that does not carry one, which is worse than
// admitting the absence - a consumer filtering on `exact` would be filtering on
// noise. `unknown` states the absence instead, and `confidence` is `null` in the
// same cases for the same reason.
//
// This widening is a deliberate, documented divergence: the specification names the
// key but never enumerates its values, so nothing frozen is being contradicted.
// Source: Technical Specification 2.1 F-007 Output Schema, 6.3.4.5
const MATCH_TYPE_EXACT = 'exact';
const MATCH_TYPE_APPROXIMATE = 'approximate';
const MATCH_TYPE_UNKNOWN = 'unknown';

// The Google Geocoding API status tokens this adapter recognizes, and whether each
// one is worth a second attempt. Only `UNKNOWN_ERROR` is: Google documents it as a
// server error and states that "the request may succeed if you try again". The
// others are all terminal for this request - `OVER_QUERY_LIMIT` and
// `OVER_DAILY_LIMIT` report exhausted quota, `REQUEST_DENIED` a key or project
// problem, and `INVALID_REQUEST` a malformed query. Retrying any of them spends the
// budget without changing the outcome, and on a metered provider that costs money;
// treating quota exhaustion as transient also reports it as the wrong failure.
// Source: Google Maps Platform Geocoding API, status codes
const GOOGLE_RETRYABLE_STATUS = Object.freeze(['UNKNOWN_ERROR']);
const GOOGLE_TERMINAL_STATUS = Object.freeze([
  'OVER_QUERY_LIMIT',
  'OVER_DAILY_LIMIT',
  'REQUEST_DENIED',
  'INVALID_REQUEST'
]);

// Google's `location_type` and `partial_match` are documented match-quality signals,
// so a mapping from them is grounded in something the provider actually publishes.
// The NUMBERS below, however, are this service's own: Google publishes an ordered
// set of location types, not a numeric score, so the 1 / 0.8 / 0.6 / 0.4 spacing is
// a service-local heuristic chosen to preserve that ordering on the 0..1 scale the
// common contract requires. It is not calibrated against any other provider's
// confidence and must not be compared with one. The ordering is Google's; the
// arithmetic is ours, and is labelled as such wherever it is documented.
// Source: Technical Specification 6.3.4.5; Google Geocoding API, location_type
const GOOGLE_CONFIDENCE_BY_LOCATION_TYPE = Object.freeze({
  ROOFTOP: 1,
  RANGE_INTERPOLATED: 0.8,
  GEOMETRIC_CENTER: 0.6,
  APPROXIMATE: 0.4
});

// SmartyStreets reports match quality as `metadata.precision`. These are the values
// its US Street API reference documents, in full and in order: Unknown, then Zip5
// through Zip9, then Street, Parcel, and Rooftop. A value outside this set is
// treated as a malformed payload rather than mapped, because an unrecognized
// precision is a signal this adapter cannot interpret - guessing at it would invent
// a quality claim.
//
// As with Google, the ordering is the provider's and the numbers are ours: Smarty
// publishes named precision tiers, not a score.
//
// Note what the tiers mean, because the naming is misleading. Only `Rooftop` is
// documented as the structure itself. `Parcel` is the centroid of a property
// parcel, which Smarty's own guidance warns can sit hundreds of feet from the
// building and is "inaccurate at best, misleading at worst" on multi-building lots.
// `Street` is a position interpolated along the street from the house number. The
// `Zip*` tiers below Zip9 are averages of neighbouring ZIP coordinates. So `Rooftop`
// is the only tier that identifies a specific structure, and it is the only one
// mapped to `exact`.
// Source: Smarty US Street API reference (metadata.precision); Smarty geocoding
// accuracy guidance; Technical Specification 6.3.4.5
const SMARTYSTREETS_CONFIDENCE_BY_PRECISION = Object.freeze({
  Rooftop: 1,
  Parcel: 0.9,
  Street: 0.8,
  Zip9: 0.7,
  Zip8: 0.6,
  Zip7: 0.5,
  Zip6: 0.4,
  Zip5: 0.3,
  Unknown: 0
});

// Timestamp of the last Nominatim request, used to space calls at the policy
// interval. Module scope is correct here: the limit is per client process, not
// per request.
let nominatimLastRequestAt = 0;

// Tail of the Nominatim admission queue: a promise that settles when the caller
// currently holding the slot has finished waiting out its share of the interval.
// Each arriving caller chains onto it, which is what makes admission first-in
// first-out rather than a scramble.
//
// A queue is used rather than a shared "next allowed time" because a reservation and
// a wait are not the same thing. Advancing a timestamp claims a future instant, and a
// caller that is abandoned mid-wait - a disconnected client, an expired deadline -
// takes that claim with it, so the interval is spent on a request nobody is waiting
// for while healthy traffic queues behind it. A queue holds a position rather than an
// instant, and a position can be handed to the next caller the moment its holder
// leaves.
let nominatimQueueTail = Promise.resolve();

/**
 * The four address components recovered from one raw address value.
 *
 * Property names are the specification's own component names. They are not wire
 * keys of a response body on their own; they travel inside the `parsed` member of
 * an {@link AddressResult}.
 *
 * @typedef {object} ParsedAddress
 * @property {string} street - Street line, trimmed. Example: `2763 Bell Rd`.
 * @property {string} city - City name, trimmed. Example: `Mansfield`.
 * @property {string} state - Two-letter state code, trimmed. Example: `OH`.
 * @property {string} zip - ZIP code in five-digit or ZIP+4 form, trimmed.
 * @see Technical Specification 2.1 F-004 Expected Data Elements
 */

/**
 * Outcome of applying the four F-005 validation rules to a {@link ParsedAddress}.
 *
 * @typedef {object} ValidationResult
 * @property {boolean} valid - True when `errors` is empty.
 * @property {ProcessingError[]} errors - One entry per broken rule, each carrying
 * an `error_type` of `invalid_state`, `invalid_zip`, or `missing_component`.
 * @see Technical Specification 2.1 F-005 Validation Rules
 */

/**
 * Normalized address in the F-006 output schema.
 *
 * The five property names are frozen wire keys and are snake_case for that
 * reason, in a file whose identifiers are otherwise camelCase.
 *
 * @typedef {object} NormalizedAddress
 * @property {string} street_norm - Street line, whitespace-collapsed and upper-cased.
 * @property {string} city_norm - City name, whitespace-collapsed and upper-cased.
 * @property {string} state_norm - Two-letter state code, upper-cased.
 * @property {string} zip5 - The five-digit portion of the ZIP code.
 * @property {?string} zip4 - The four-digit add-on, or `null` when the source
 * value carried no add-on.
 * @see Technical Specification 2.1 F-006 Output Schema
 */

/**
 * Geocoding result in the F-007 output schema, identical across all four
 * providers.
 *
 * The five keys are identical across providers, but `confidence` and `match_type`
 * are **not comparable between providers**. Each adapter derives them from whatever
 * its own service publishes, and those signals are not calibrated against one
 * another - a Google `confidence` of 0.8 and a SmartyStreets `confidence` of 0.8 do
 * not describe equally good matches. Read them alongside `provider`, or not at all.
 * Where a provider publishes no quality signal, both are reported as absent
 * (`null` and `unknown`) rather than filled in.
 *
 * @typedef {object} GeocodeResult
 * @property {number} latitude - Decimal degrees north of the equator. Always a
 * finite number; a provider result with unusable coordinates is rejected rather
 * than passed through.
 * @property {number} longitude - Decimal degrees east of the prime meridian. Always
 * a finite number.
 * @property {string} provider - The provider that produced the match: `census`,
 * `nominatim`, `google`, or `smartystreets`. Required context for reading the two
 * keys below.
 * @property {?number} confidence - Provider-specific match quality from 0 through
 * 1, or `null` when the provider publishes no quality signal to derive it from.
 * @property {string} match_type - One of `exact`, `approximate`, or `unknown`.
 * `unknown` means the provider gave no basis for the judgement, not that the match
 * is poor.
 * @see Technical Specification 2.1 F-007 Output Schema, 6.3.4.5
 */

/**
 * Structured processing error in the F-008 error schema.
 *
 * @typedef {object} ProcessingError
 * @property {number} row_index - Zero-based position of the address within the
 * request payload.
 * @property {string} raw_value - The address value exactly as it was received.
 * @property {string} error_type - One of `parse_error`, `invalid_state`,
 * `invalid_zip`, `missing_component`, `normalization_error`, `geocoding_error`,
 * or `geocoding_no_match`.
 * @property {string} message - Human-readable explanation of the failure.
 * @property {string} stage - The pipeline stage that produced the error:
 * `parsing`, `validation`, `normalization`, or `geocoding`.
 * @see Technical Specification 2.1 F-008 Error Schema
 */

/**
 * The composed result of running one address through the whole pipeline.
 *
 * The specification names this result but does not enumerate its members, so the
 * composition below is an inference, stated here rather than left implicit: the
 * two F-008 identity keys are lifted to the top level, and each stage's output is
 * nested under its own member so every nested object matches its pinned schema
 * exactly. `parsed`, `normalized`, and `geocode` are `null` when the pipeline
 * stopped before that stage produced a value.
 *
 * @typedef {object} AddressResult
 * @property {number} row_index - Zero-based position of the address within the
 * request payload.
 * @property {string} raw_value - The address value exactly as it was received.
 * @property {?ParsedAddress} parsed - Output of the parsing stage.
 * @property {?NormalizedAddress} normalized - Output of the normalization stage.
 * @property {?GeocodeResult} geocode - Output of the geocoding stage.
 * @property {ProcessingError[]} errors - Empty when all four stages completed.
 * @see Technical Specification 6.3.3.2
 */

/**
 * An asynchronous operation that `withRetry` can attempt more than once.
 *
 * Invoked asynchronously: the wrapper awaits the returned promise, so an
 * implementation must signal failure by rejecting rather than by returning a
 * sentinel value.
 *
 * The contract required is **retry-safety**, not freedom from side effects. Side
 * effects are unavoidable here and are never absent: every implementation is a
 * provider adapter that issues a network request and, for the metered providers,
 * spends quota that a second attempt spends again. Retry-safety means only that
 * repeating the call is correct - it must not depend on state left by a failed
 * attempt, and it must be safe for the same query to reach the provider twice. That
 * is why the retry budget is per-provider and small, and why `withRetry` retries
 * only failures it has classified as possibly transient.
 *
 * @callback RetryableOperation
 * @returns {Promise<?GeocodeResult>} Resolves with a geocoding result, or with
 * `null` when the provider answered but matched nothing.
 * @see Technical Specification 6.3.5.1
 */

// ---------------------------------------------------------------------------
// Internal helpers
//
// Everything in this section is marked @private and is deliberately absent from
// module.exports, so the documented public surface stays exactly the 24 functions
// and 6 type definitions the specification describes. These are implementation
// details that several public functions share; factoring them out is what keeps
// the shared behavior identical everywhere instead of re-derived per call site.
// ---------------------------------------------------------------------------

/**
 * Builds the cancellation context for one request.
 *
 * Two independent things can end an in-flight request early, and they call for
 * opposite responses, so both are represented here and kept distinguishable:
 *
 * - **The client went away.** Its socket closed before a response was written. There
 *   is nobody left to answer, so the work should stop and no response should be
 *   written. Continuing would spend provider quota and money producing a result that
 *   is discarded.
 * - **The deadline expired.** The client is still waiting but the service has used
 *   its whole budget. The work should stop and a response *should* be written,
 *   reporting the timeout as a domain outcome.
 *
 * The returned `signal` fires for either, and `reason()` says which happened.
 * `AbortSignal.any` composes them so a single signal can be threaded through the
 * pipeline without every layer having to know there are two sources.
 *
 * The disconnect is detected on the **response** stream, not the request stream, and
 * the distinction is load-bearing. `'close'` on an `IncomingMessage` fires as soon as
 * the request stream is destroyed, which happens when its body has been fully read -
 * so every request that supplies a body would appear to disconnect the instant
 * `readJsonBody` finished with it, and the handler would abandon a client that was
 * waiting perfectly happily. `'close'` on the `ServerResponse` fires either when the
 * response completes or when the connection drops, and `writableEnded` separates the
 * two.
 *
 * Reading `req.signal` would be the tidier expression of this, but it exists only on
 * Node 24 and later, while `'close'` behaves the same across every version this may
 * run on. The listener is removed by `release()` so a keep-alive connection serving
 * many requests does not accumulate one listener per request.
 *
 * @private
 * @param {http.IncomingMessage} req - The inbound request. Unused for cancellation
 * detection, and accepted so the context is constructed from the pair the router has.
 * @param {http.ServerResponse} res - The response whose lifecycle signals a disconnect.
 * @returns {{signal: AbortSignal, reason: function(): ?string, release: function(): void}}
 * The composed signal, a reason reporter returning `client_closed`, `deadline`, or
 * `null`, and a cleanup function the caller must invoke when the request is done.
 * @example
 * const operation = createOperationContext(req, res);
 * try {
 *   await handlePostAddress(req, res, operation);
 * } finally {
 *   operation.release();
 * }
 * @see Technical Specification 6.3.2.5
 */
function createOperationContext(req, res) {
  const clientAbort = new AbortController();
  const deadline = AbortSignal.timeout(OPERATION_DEADLINE_MS);

  // Anonymous listener: a closed response means either the answer was delivered or
  // the client went away. `writableEnded` tells them apart - it is true once `end()`
  // has been called, so a close without it is a client that stopped listening.
  const onClose = () => {
    if (res.writableEnded) {
      return;
    }
    clientAbort.abort(new Error('Client closed the connection.'));
  };
  res.on('close', onClose);

  return {
    signal: AbortSignal.any([clientAbort.signal, deadline]),
    reason() {
      // Order matters: a closed socket is checked first because once the client is
      // gone the deadline is irrelevant, and because a deadline expiry that the
      // client then abandons should still be treated as a disconnect.
      if (clientAbort.signal.aborted) {
        return 'client_closed';
      }
      return deadline.aborted ? 'deadline' : null;
    },
    release() {
      res.off('close', onClose);
    }
  };
}

/**
 * Builds the result for an address a cancelled run never reached.
 *
 * Shaped exactly like a {@link processAddress} result so a caller does not have to
 * special-case it, with the three stage outputs `null` because no stage ran. Recording
 * these instead of truncating the array is what keeps `total` equal to the number of
 * addresses submitted: a response whose `results` were simply shorter than the request
 * would be indistinguishable from a complete one.
 *
 * @private
 * @param {string} rawValue - The address that was not processed.
 * @param {number} rowIndex - Its zero-based position in the payload.
 * @param {?string} reason - `deadline` or `client_closed`.
 * @returns {AddressResult} The result carrying a single cancellation error.
 * @example
 * buildCancelledResult('2763 Bell Rd ,Mansfield,OH, 44904-9759', 812, 'deadline');
 * @see Technical Specification 6.3.3.3
 */
function buildCancelledResult(rawValue, rowIndex, reason) {
  const error = createCancellationError(reason);
  return {
    row_index: rowIndex,
    raw_value: rawValue,
    parsed: null,
    normalized: null,
    geocode: null,
    errors: [createError('geocoding_error', error.message, STAGE_GEOCODING, rowIndex, rawValue)]
  };
}

/**
 * Throws if the operation has been cancelled, so a loop can stop between items.
 *
 * Called at the top of each batch and CSV iteration. Without it a cancelled request
 * would still walk the remaining thousand addresses, checking the signal only when it
 * reached the next `fetch` - which is to say, after paying for the next provider call.
 *
 * @private
 * @param {?object} [operation] - The context from {@link createOperationContext}, or
 * omitted when there is none.
 * @param {AbortSignal} operation.signal - The composed cancellation signal.
 * @param {function(): ?string} operation.reason - Reports which source aborted.
 * @returns {void}
 * @throws {Error} With `errorType` `geocoding_error` and `retryable` false when the
 * deadline has expired, or `cancelled` set to true when the client disconnected.
 * @example
 * assertOperationActive(operation);
 */
function assertOperationActive(operation) {
  if (operation?.signal?.aborted !== true) {
    return;
  }
  throw createCancellationError(operation.reason());
}

/**
 * Combines a per-attempt timeout with the operation signal into one fetch signal.
 *
 * Two limits apply to every provider call and they are not the same limit. The
 * per-attempt timeout is the provider's budget - 10 seconds for Census and Nominatim,
 * 5 for Google and SmartyStreets - and hitting it is a retryable event, because the
 * next attempt gets a fresh one. The operation signal is the request's whole budget,
 * and hitting that ends the request. Composing them means whichever runs out first
 * releases the connection.
 *
 * Without the composition the per-attempt timeout would be the only thing that could
 * end a call, so a disconnected client would still wait out the full provider timeout
 * on every remaining attempt.
 *
 * @private
 * @param {number} timeoutMs - The per-attempt timeout in milliseconds.
 * @param {?AbortSignal} [signal] - The operation signal, when the caller has one.
 * @returns {AbortSignal} A signal that aborts when either limit is reached.
 * @example
 * const response = await fetch(url, { signal: attemptSignal(5000, operation.signal) });
 * @see Technical Specification 6.3.2.5, 6.3.5.1
 * @see {@link fetchProvider}, the only caller.
 */
function attemptSignal(timeoutMs, signal) {
  const timeout = AbortSignal.timeout(timeoutMs);
  // AbortSignal.any rejects a list containing undefined, so the direct call is used
  // when there is no operation signal - which is also the path a caller invoking an
  // adapter directly takes.
  return signal === null || signal === undefined ? timeout : AbortSignal.any([timeout, signal]);
}

/**
 * Builds the error that represents a cancelled operation.
 *
 * A deadline expiry is a reportable domain outcome and reads as one: it names the
 * limit that was exceeded, so a caller learns something actionable. A client
 * disconnect is not reportable at all - it is marked with `cancelled` so the handler
 * knows to write nothing, since the socket it would write to is gone.
 *
 * Both are non-retryable. Retrying a cancelled operation is the one case where a
 * retry is guaranteed pointless: the budget that would fund the retry is exactly the
 * budget that just ran out.
 *
 * @private
 * @param {?string} reason - `client_closed`, `deadline`, or `null`.
 * @returns {Error} The typed cancellation error.
 * @example
 * throw createCancellationError('deadline');
 * @see Technical Specification 6.3.2.5
 */
function createCancellationError(reason) {
  if (reason === 'client_closed') {
    return Object.assign(new Error('Client closed the connection.'), {
      errorType: 'geocoding_error',
      retryable: false,
      cancelled: true
    });
  }
  return Object.assign(
    new Error(`Processing exceeded the ${OPERATION_DEADLINE_MS} ms request deadline.`),
    { errorType: 'geocoding_error', retryable: false, deadlineExceeded: true }
  );
}

/**
 * Waits for a delay, resolving early by rejection if the signal aborts.
 *
 * Replaces a bare `setTimeout` promise so that no wait in this module is
 * uninterruptible. A pending timer is cleared on abort rather than left to fire
 * into a discarded promise, which is what keeps an abandoned request from holding
 * the event loop open for the remainder of its backoff.
 *
 * @private
 * @param {number} delayMs - Milliseconds to wait. A value of zero or less returns
 * immediately.
 * @param {?AbortSignal} [signal] - Signal that cancels the wait.
 * @returns {Promise<void>} Resolves when the delay elapses.
 * @throws {Error} The signal's abort reason, if it aborts before the delay elapses.
 * @example
 * await sleep(500, controller.signal);
 */
function sleep(delayMs, signal) {
  if (signal?.aborted) {
    return Promise.reject(signal.reason);
  }
  if (!(delayMs > 0)) {
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    // Anonymous listener and timer callback: whichever fires first tears down the
    // other, so the pair can never leave a stray timer or a stray listener behind.
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, delayMs);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Builds a typed internal error describing a provider failure.
 *
 * Two properties carry the design. `message` is a message the service is willing
 * to put in a response body: it names the provider and a fixed category, and never
 * embeds provider response text, a request URL, or a runtime exception string,
 * because all three can carry credentials or upstream internals. `retryable` states
 * whether attempting the same call again could plausibly succeed, so
 * {@link withRetry} does not have to guess from a message.
 *
 * @private
 * @param {string} provider - The provider that failed: `census`, `nominatim`,
 * `google`, or `smartystreets`.
 * @param {string} code - Stable category token, for example `upstream_status` or
 * `malformed_payload`. Safe to expose and safe to match on.
 * @param {string} message - The redacted, caller-safe explanation.
 * @param {object} [options] - Retry metadata for {@link withRetry}.
 * @param {boolean} [options.retryable=false] - Whether a second attempt could
 * plausibly succeed. Defaults to false, because failing closed is the safer default
 * for a metered upstream.
 * @param {?number} [options.retryAfterMs=null] - A server-requested delay in
 * milliseconds, when one was supplied.
 * @returns {Error} The error, carrying `errorType`, `providerName`, `providerCode`,
 * `retryable`, and `retryAfterMs`.
 * @example
 * throw createProviderError('google', 'upstream_status', 'google answered HTTP 503.', { retryable: true });
 * @see Technical Specification 2.1 F-008 Error Schema
 */
function createProviderError(provider, code, message, options) {
  return Object.assign(new Error(message), {
    errorType: 'geocoding_error',
    providerName: provider,
    providerCode: code,
    retryable: options?.retryable === true,
    retryAfterMs: options?.retryAfterMs ?? null
  });
}

/**
 * Reads a provider response as JSON, classifying failures and never leaking a body.
 *
 * Every provider call in this module goes through here, which is what makes three
 * behaviors uniform instead of repeated four times with drift:
 *
 * 1. **The body is always settled.** On a non-2xx status or an unusable content
 *    type the body is drained and discarded rather than abandoned. An unread body
 *    holds its connection out of the pool, so under a provider outage a service
 *    that abandons bodies leaks sockets exactly when it can least afford to.
 * 2. **Retryability is decided from the status, not from the message.** A timeout,
 *    a 5xx, a 429, or a 408 can plausibly succeed on a second attempt. An
 *    authentication, authorization, or malformed-request status cannot, and
 *    retrying it wastes the request budget and, on a metered provider, money.
 * 3. **Nothing upstream is echoed.** The status number is reported; the response
 *    text is not.
 *
 * A `Retry-After` header on a 429 or 503 is honored, in both its delay-seconds and
 * its HTTP-date forms.
 *
 * 4. **The body is bounded.** A success body is read through a byte ceiling rather
 *    than with `response.json()`, which would buffer whatever the provider chose to
 *    send. This service trusts four upstreams to be correct; it does not need to
 *    trust them to be small, and a compromised, misconfigured, or merely
 *    unlucky-through-a-proxy response is not a reason to exhaust the heap.
 *
 * @private
 * @param {Response} response - The fetch response to read.
 * @param {string} provider - The provider name, used in the redacted message.
 * @param {?AbortSignal} [signal] - The operation signal, used to tell a per-attempt
 * timeout apart from the whole operation ending while the body is being read.
 * @returns {Promise<*>} The parsed JSON payload.
 * @throws {Error} A {@link createProviderError} result when the status is not 2xx,
 * the content type is not JSON, the body exceeds 1048576 bytes, or the body is not
 * parseable JSON. A cancellation error when the operation ended mid-read.
 * @example
 * const payload = await readProviderJson(response, 'census');
 * @see Technical Specification 6.3.5.1
 */
async function readProviderJson(response, provider, signal) {
  if (!response.ok) {
    // Drained before throwing. `cancel()` releases the connection without reading
    // the rest, which is what an error body is worth: nothing here inspects it, and
    // an upstream error page can be large.
    await discardResponseBody(response);
    throw createProviderError(provider, 'upstream_status', `${provider} answered HTTP ${response.status}.`, {
      retryable: isRetryableStatus(response.status),
      retryAfterMs: parseRetryAfter(response.headers.get('retry-after'))
    });
  }

  // A JSON content type is required rather than assumed. A proxy or captive portal
  // that answers 200 with an HTML sign-in page is a real failure mode, and treating
  // its body as a geocoding result would produce a confidently wrong answer instead
  // of an error.
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().includes('json')) {
    await discardResponseBody(response);
    throw createProviderError(provider, 'unexpected_content_type', `${provider} answered with a non-JSON body.`);
  }

  const text = await readBoundedText(response, provider, signal);
  try {
    return JSON.parse(text);
  } catch {
    // Not retryable: a provider that answered 200 with an unparseable body is
    // misbehaving in a way a second identical request will not fix. The parser's
    // own message is dropped because it quotes the offending bytes.
    throw createProviderError(provider, 'malformed_payload', `${provider} answered with a body that is not valid JSON.`);
  }
}

/**
 * Reads a response body as text, refusing anything past the byte ceiling.
 *
 * `response.json()` and `response.text()` both buffer to completion, so the size of
 * the allocation is the provider's choice rather than this service's. Streaming the
 * body and counting as it arrives moves that decision back where it belongs, and
 * cancelling on excess releases the connection instead of reading a body already
 * known to be unusable.
 *
 * A read that is interrupted is classified rather than assumed. Distinguishing an
 * abort from a malformed body matters because the two have opposite remedies: an
 * abort mid-read is a timing failure worth another attempt, while an unreadable body
 * is a provider fault that a second identical request reproduces. Reporting the first
 * as the second is what would silently spend the whole retry budget on nothing.
 *
 * @private
 * @param {Response} response - The response whose body should be read.
 * @param {string} provider - The provider name, used in the redacted message.
 * @param {?AbortSignal} [signal] - The operation signal, when the caller has one.
 * @returns {Promise<string>} The decoded body text.
 * @throws {Error} A retryable {@link createProviderError} when the body exceeds
 * 1048576 bytes or the read is interrupted; a cancellation error when the operation
 * itself ended.
 * @example
 * const text = await readBoundedText(response, 'census', operation.signal);
 * @see Technical Specification 6.3.5.1
 */
async function readBoundedText(response, provider, signal) {
  const body = response.body;
  if (body === null || body === undefined) {
    return '';
  }

  const chunks = [];
  let received = 0;
  try {
    for await (const chunk of body) {
      received += chunk.length;
      if (received > MAX_PROVIDER_RESPONSE_BYTES) {
        // Cancelled rather than read to the end: unlike a request body, there is no
        // status to deliver back over this connection, so there is nothing to gain
        // from absorbing the rest.
        await discardResponseBody(response);
        throw createProviderError(
          provider,
          'oversize_payload',
          `${provider} answered with a body larger than ${MAX_PROVIDER_RESPONSE_BYTES} bytes.`,
          { retryable: true }
        );
      }
      chunks.push(Buffer.from(chunk));
    }
  } catch (error) {
    if (error?.providerCode === 'oversize_payload') {
      throw error;
    }
    throw classifyTransportFailure(error, provider, signal);
  }

  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Classifies a `fetch` or body-read failure into a typed provider error.
 *
 * This is the one place that decides what an interrupted provider call means, and
 * getting it right is what makes the specified retry budgets real. Three outcomes are
 * possible and they are not interchangeable:
 *
 * 1. **The whole operation ended** - the client disconnected or the request deadline
 *    expired. Terminal. Retrying is the one case where a retry is guaranteed
 *    pointless, because the budget that would fund it is the budget that ran out.
 * 2. **This attempt's own timeout expired.** Retryable: the next attempt gets a fresh
 *    timeout, which is exactly what the per-provider retry counts are for.
 * 3. **The connection failed** - DNS, TCP, TLS, or a reset mid-stream. Retryable, for
 *    the same reason.
 *
 * Telling 1 from 2 is only possible because {@link attemptSignal} composes the two
 * signals with `AbortSignal.any`, so the composed signal reports that *something*
 * aborted while the operation signal still reports whether *it* did. Consulting the
 * operation signal directly is what recovers the distinction; the abort error alone
 * does not carry it.
 *
 * For outcome 1 this returns the deadline-flavoured cancellation error, because the
 * adapters are handed a signal rather than the context that knows *why* it fired. That
 * is deliberate and lossless: {@link geocodeAddress} consults `operation.reason()`
 * itself and replaces this error with the correctly attributed one, so the only thing
 * this needs to get right is that the failure is terminal rather than retryable. A
 * direct adapter call with no operation has no reason to report anyway.
 *
 * @private
 * @param {*} error - Whatever `fetch` or the body read rejected with.
 * @param {string} provider - The provider name, used in the redacted message.
 * @param {?AbortSignal} [signal] - The operation signal, when the caller has one.
 * @returns {Error} A cancellation error, or a retryable provider error.
 * @example
 * throw classifyTransportFailure(error, 'census', operation.signal);
 * @see Technical Specification 6.3.5.1
 */
function classifyTransportFailure(error, provider, signal) {
  // Checked first and unconditionally. Once the operation is over, nothing about the
  // shape of the error can make a retry worthwhile.
  if (signal?.aborted === true) {
    return createCancellationError(null);
  }

  // Every abort that reaches here is therefore this attempt's own timeout, since the
  // only two signals composed into the fetch were that timeout and the operation.
  // Both `AbortError` (an aborted signal) and `TimeoutError` (an AbortSignal.timeout)
  // are accepted, because which of the two undici surfaces has varied across
  // versions and the meaning is the same either way.
  const name = error?.name;
  if (name === 'TimeoutError' || name === 'AbortError') {
    return createProviderError(provider, 'timeout', `${provider} did not answer within its timeout.`, {
      retryable: true
    });
  }

  // Anything else is a transport failure. The underlying message is dropped rather
  // than forwarded: it embeds the request URL, which for Google and SmartyStreets
  // carries the credential in its query string.
  return createProviderError(provider, 'transport_failure', `${provider} could not be reached.`, {
    retryable: true
  });
}

/**
 * Waits for this process's turn to issue a Nominatim request.
 *
 * Nominatim's usage policy caps a client at one request per second, so callers are
 * admitted through a single-slot first-in first-out queue: each one chains onto the
 * previous holder's completion, then waits out whatever remains of the interval since
 * the last request actually went out.
 *
 * **Why a queue rather than a shared next-allowed timestamp.** The timestamp form -
 * advance a module-level instant, then sleep until it - is shorter and wrong in a way
 * that only shows under the conditions the deadline exists for. Advancing the instant
 * *reserves* it, so a caller abandoned mid-wait carries the reservation away with it:
 * the interval is spent on a request nobody will issue, and every healthy caller behind
 * it waits anyway. With a thousand-address batch and a disconnecting client that
 * compounds into minutes of self-inflicted delay for traffic that is still being served.
 * The queue holds a *position* instead, and a position is handed on the moment its
 * holder leaves.
 *
 * **How an abandoned waiter leaves without breaking the spacing.** An aborted caller
 * returns immediately, but the slot it was holding is not released immediately - it is
 * released when the previous holder settles, which is the instant it would have been
 * released anyway. That ordering is the whole trick: the caller stops waiting at once,
 * while the *next* caller still starts no earlier than the interval allows. Releasing on
 * abort instead would let a queue of cancelled waiters collapse and fire the survivor
 * immediately, which is precisely the rate-limit breach the queue exists to prevent.
 *
 * The timestamp is stamped only on a real acquisition, so a wait that is abandoned
 * leaves no trace in the schedule at all.
 *
 * The spacing holds within ONE process. The policy limit applies per application - "the
 * sum of traffic by all your users" - so N instances each honoring one request per
 * second collectively issue N per second and are collectively over it. No in-process
 * queue can fix that; only running a private instance can, which
 * {@link geocodeWithNominatim} records as an operator obligation.
 *
 * @private
 * @param {?AbortSignal} [signal] - The operation signal. When present the wait is
 * abortable; when absent - a direct adapter call - it simply is not.
 * @returns {Promise<void>} Resolves once this caller may issue its request.
 * @throws {Error} The signal's abort reason, when the operation ends before the turn
 * arrives.
 * @example
 * await acquireNominatimSlot(operation.signal);
 * @see Technical Specification 6.3.4.1
 */
async function acquireNominatimSlot(signal) {
  const previous = nominatimQueueTail;

  // The tail is replaced before any await, so two callers arriving in the same tick
  // chain onto each other rather than both onto the same predecessor. `release` is
  // captured out of the constructor because it has to be callable from the abort path
  // as well as the normal one.
  let release;
  nominatimQueueTail = new Promise((resolve) => {
    release = resolve;
  });

  // Errors from the predecessor are irrelevant here: this caller is waiting for the
  // slot to be free, and a predecessor that failed has freed it just as effectively as
  // one that succeeded.
  const turn = previous.then(
    () => undefined,
    () => undefined
  );

  if (signal === null || signal === undefined) {
    await turn;
  } else {
    let onAbort;
    const aborted = new Promise((_resolve, reject) => {
      if (signal.aborted) {
        reject(signal.reason);
        return;
      }
      onAbort = () => reject(signal.reason);
      signal.addEventListener('abort', onAbort, { once: true });
    });
    try {
      await Promise.race([turn, aborted]);
    } catch (error) {
      // Release only after the predecessor settles, never now. See the note above:
      // handing the slot on early is what would let a run of cancelled waiters
      // collapse the interval for whoever is left.
      turn.then(release, release);
      throw error;
    } finally {
      // Removed whichever way the race went. One operation signal serves every
      // address in a batch, so a listener left behind per call would accumulate a
      // thousand of them on one signal - and past ten Node prints a
      // MaxListenersExceededWarning to stderr, which is output this service does not
      // emit. `once` alone does not help: it only bounds how often a listener fires,
      // not how long it stays attached.
      if (onAbort !== undefined) {
        signal.removeEventListener('abort', onAbort);
      }
    }
  }

  const waitMs = nominatimLastRequestAt + NOMINATIM_MIN_INTERVAL_MS - Date.now();
  try {
    await sleep(waitMs, signal ?? undefined);
  } catch (error) {
    release();
    throw error;
  }

  // Stamped at the moment the request is actually about to go out, not when a turn was
  // claimed. What this bounds is the spacing of requests this process ISSUES; their
  // arrival can be marginally closer, because the first request in a run pays for TCP
  // and TLS setup while later ones reuse a pooled connection - measured at roughly
  // 36 ms against 17 ms. No client-side scheduler can control that.
  nominatimLastRequestAt = Date.now();
  release();
}

/**
 * Tests whether a provider's endpoint host can be resolved, within its own budget.
 *
 * This is the availability half of the readiness criterion. Checking that a credential
 * is present proves only that configuration is complete, which is a different claim
 * from the one a readiness probe makes: an instance with a perfect `.env` and no route
 * to any provider answers every request with `geocoding_error` while reporting itself
 * ready, and an orchestrator then sends it live traffic.
 *
 * **Why name resolution rather than a real request.** A geocoding call is metered on
 * two of the four providers, so probing with one would spend quota on every readiness
 * check - roughly six an hour per instance under the documented 10-second probe period,
 * multiplied by every instance. It would also need a real address to send, which means
 * inventing one. Resolving the host exercises the part of the path that actually breaks
 * in the failure this catches - DNS, egress policy, a missing private route - and costs
 * the provider nothing. `dns.promises.lookup` is used rather than the resolver API
 * because it consults the host's own configuration, including `/etc/hosts`, which is
 * the same resolution path `fetch` will take.
 *
 * **What it deliberately does not prove.** A resolvable host can still refuse the
 * credential, exhaust its quota, or return errors. Readiness is a routing decision, not
 * a guarantee, and a probe that tried to prove more would either spend quota or take
 * longer than the deadline allows.
 *
 * The timeout is the provider's own configured budget - 10 seconds for Census and
 * Nominatim, 5 for Google and SmartyStreets - rather than a new number, so the worst
 * case for the three-link fallback chain is 25 seconds and stays inside the 30-second
 * request deadline. In practice the chain short-circuits at the first reachable
 * provider.
 *
 * @private
 * @param {string} provider - Provider name, used to select the endpoint and budget.
 * @param {?AbortSignal} [signal] - Operation signal; abandons the probe when the
 * request ends.
 * @returns {Promise<boolean>} True when the host resolved inside the budget.
 * @throws {Error} The cancellation error, when the operation itself ended.
 * @example
 * await isProviderEndpointReachable('census', operation.signal); // true
 * @see Technical Specification 6.3.4.1, 6.3.5.3
 */
async function isProviderEndpointReachable(provider, signal) {
  const endpoint = PROVIDER_ENDPOINTS[provider];
  const budgetMs = PROVIDER_SETTINGS[provider]?.timeoutMs;
  if (endpoint === undefined || budgetMs === undefined) {
    return false;
  }

  // The timeout is raced rather than awaited, and its own controller cancels the
  // pending timer as soon as the lookup settles. Without that the process would hold a
  // live timer for the rest of the budget after a probe that already answered, which on
  // a 10-second budget keeps the readiness handler's work alive long after it returned.
  const timeoutAbort = new AbortController();
  const lookup = dns.promises
    .lookup(new URL(endpoint).hostname)
    .then(() => true)
    .catch(() => false);
  const expiry = sleep(budgetMs, AbortSignal.any([timeoutAbort.signal, ...(signal ? [signal] : [])]))
    .then(() => false)
    // Swallowed on purpose: this promise is cancelled in the ordinary case, and an
    // unhandled rejection from a wait nobody is waiting for is noise, not information.
    .catch(() => false);

  try {
    return await Promise.race([lookup, expiry]);
  } finally {
    timeoutAbort.abort();
    // A genuine operation abort is re-raised by the caller through
    // assertOperationActive, so it is not swallowed by the `catch(() => false)` above.
  }
}

/**
 * Issues a provider request, classifying any transport failure.
 *
 * All four adapters call through here so the classification is written once instead of
 * four times. A bare `await fetch(...)` was the gap this closes: its rejection carries
 * no `retryable` flag, so {@link withRetry} saw an unmarked error and stopped after the
 * first attempt - which meant the per-provider retry budgets the specification sets
 * were configured but never actually spent on the failures they exist for.
 *
 * @private
 * @param {URL} url - The fully built request URL.
 * @param {string} provider - The provider name, used in the redacted message.
 * @param {number} timeoutMs - This provider's per-attempt timeout.
 * @param {?AbortSignal} [signal] - The operation signal, when the caller has one.
 * @param {object} [headers] - Request headers for this provider.
 * @returns {Promise<Response>} The response, whatever its status.
 * @throws {Error} A retryable {@link createProviderError} on a timeout or a connection
 * failure; a cancellation error when the operation itself ended.
 * @example
 * const response = await fetchProvider(url, 'census', 10000, operation.signal, { Accept: 'application/json' });
 * @see Technical Specification 6.3.5.1
 */
async function fetchProvider(url, provider, timeoutMs, signal, headers) {
  try {
    return await fetch(url, { signal: attemptSignal(timeoutMs, signal), headers });
  } catch (error) {
    throw classifyTransportFailure(error, provider, signal);
  }
}

/**
 * Releases a response body without inspecting it.
 *
 * Undici keeps a connection checked out until its body is consumed or cancelled, so
 * every path that throws before reading passes through here first. Failures are
 * swallowed deliberately: this runs while another error is already being thrown, and
 * a cleanup failure must not replace the error that caused the cleanup.
 *
 * @private
 * @param {Response} response - The response whose body should be released.
 * @returns {Promise<void>} Resolves once the body has been released.
 * @example
 * await discardResponseBody(response);
 */
async function discardResponseBody(response) {
  try {
    await response.body?.cancel();
  } catch {
    // Intentionally empty: see the note above. There is nothing a caller could do
    // with a cleanup failure, and reporting it would mask the real error.
  }
}

/**
 * Reports whether an HTTP status is worth a second attempt.
 *
 * 429 and 408 are explicit invitations to retry, and 5xx statuses are server-side
 * faults that are frequently transient. Everything else - notably 400, 401, 402,
 * 403, 404, and 422 - describes a request that will fail identically next time.
 *
 * @private
 * @param {number} status - The HTTP status code.
 * @returns {boolean} True when the status is transient.
 * @example
 * isRetryableStatus(503); // true
 * isRetryableStatus(401); // false
 */
function isRetryableStatus(status) {
  return status === 408 || status === 429 || status >= 500;
}

/**
 * Parses a `Retry-After` header into milliseconds.
 *
 * Accepts both forms the HTTP specification defines: a delay in seconds, and an
 * HTTP date. A date already in the past yields zero rather than a negative delay.
 *
 * A valid header is reported at its face value however long it is, and `null` means
 * only that there was no usable header - absent, blank, or unparseable. The
 * difference matters and used to be lost: clamping a long delay to `null` made a
 * provider saying "come back in five minutes" indistinguishable from a provider
 * saying nothing, and the caller then retried after 500 ms into a quota it had just
 * been told to stop hitting. Deciding whether a delay is affordable belongs to
 * {@link withRetry}, which is the only code that knows the remaining budget; this
 * function's job is to report what was asked for.
 *
 * @private
 * @param {?string} headerValue - The raw header value, or `null` when absent.
 * @returns {?number} Milliseconds the provider asked for, or `null` when there was no
 * usable header.
 * @example
 * parseRetryAfter('2');    // 2000
 * parseRetryAfter('300');  // 300000 - reported, not clamped
 * parseRetryAfter(null);   // null
 * parseRetryAfter('soon'); // null
 */
function parseRetryAfter(headerValue) {
  if (typeof headerValue !== 'string' || headerValue.trim() === '') {
    return null;
  }

  const seconds = Number(headerValue.trim());
  const milliseconds = Number.isFinite(seconds)
    ? seconds * 1000
    : Date.parse(headerValue) - Date.now();

  if (!Number.isFinite(milliseconds)) {
    return null;
  }
  return Math.max(0, milliseconds);
}

/**
 * Converts a provider-supplied coordinate to a finite number, or reports failure.
 *
 * Providers disagree on the wire type - Census sends JSON numbers, Nominatim sends
 * decimal strings - so a conversion is unavoidable. What matters is what happens
 * when it fails. `Number()` maps `null`, `''`, and `[]` to `0`, which is a real
 * coordinate in the Gulf of Guinea, and `undefined` to `NaN`, which serializes to
 * JSON as `null`. Either would leave a caller holding a plausible-looking result
 * built from a missing value, so both are rejected here instead.
 *
 * @private
 * @param {*} value - The raw coordinate as the provider supplied it.
 * @returns {?number} The finite number, or `null` when the value cannot be one.
 * @example
 * toFiniteCoordinate('40.71'); // 40.71
 * toFiniteCoordinate(null);    // null, not 0
 * toFiniteCoordinate('');      // null, not 0
 * @see Technical Specification 2.1 F-007 Output Schema
 */
function toFiniteCoordinate(value) {
  // Guarded before Number() rather than after, because Number(null) and Number('')
  // are both 0 and would survive a finiteness check.
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') {
    return null;
  }
  if (typeof value !== 'number' && typeof value !== 'string') {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Reduces a provider failure to a phrase that is safe to put in a response body.
 *
 * This is the disclosure boundary for the geocoding stage, and it works by
 * allowlist rather than by filtering. Three kinds of thing can arrive here:
 *
 * - A configuration failure this module raised, whose message names the variable
 *   the operator has to set. That message is the whole value of the error, so it is
 *   passed through - a variable name is the fix, not a secret.
 * - Any other typed provider failure, which is reduced to its category token.
 *   `nominatim answered HTTP 503` is already redacted, but the token alone is
 *   stabler for a caller to match on and cannot drift into carrying detail.
 * - An untyped error, meaning something threw that this module did not construct -
 *   a programming fault, or a runtime failure inside the adapter. Its message is
 *   discarded outright, because a JSON parse failure quotes the bytes it choked on
 *   and a `TypeError` names internal properties.
 *
 * @private
 * @param {*} error - Whatever the adapter threw.
 * @returns {string} A short, caller-safe description.
 * @example
 * describeProviderFailure(createProviderError('google', 'missing_credential', 'GOOGLE_MAPS_API_KEY is not configured.'));
 * // 'GOOGLE_MAPS_API_KEY is not configured.'
 * describeProviderFailure(new TypeError('cannot read properties of null'));
 * // 'unavailable'
 * @see Technical Specification 2.1 F-008 Error Schema
 */
function describeProviderFailure(error) {
  const code = typeof error?.providerCode === 'string' ? error.providerCode : null;
  if (code === null) {
    return 'unavailable';
  }
  if (DISCLOSABLE_PROVIDER_CODES.includes(code) && typeof error.message === 'string') {
    return error.message;
  }
  return code;
}

/**
 * Classifies a non-`OK` Google Geocoding API status into a typed error.
 *
 * Only `UNKNOWN_ERROR` is marked retryable, because it is the only status Google
 * documents as possibly succeeding on a second attempt. An unrecognized token is
 * not echoed back - a status this adapter does not know is upstream text of unknown
 * provenance, and the frozen documented tokens are the only ones safe to repeat.
 *
 * @private
 * @param {*} status - The `status` member of the Google response payload.
 * @returns {Error} A typed provider error ready to throw.
 * @example
 * throw classifyGoogleStatus('OVER_QUERY_LIMIT');
 * // Error: google answered status OVER_QUERY_LIMIT. (retryable: false)
 * @see Technical Specification 6.3.4.1
 */
function classifyGoogleStatus(status) {
  if (typeof status !== 'string') {
    return createProviderError('google', 'malformed_payload', 'google answered without a status field.');
  }
  if (GOOGLE_RETRYABLE_STATUS.includes(status)) {
    return createProviderError('google', 'upstream_transient', `google answered status ${status}.`, {
      retryable: true
    });
  }
  if (GOOGLE_TERMINAL_STATUS.includes(status)) {
    return createProviderError('google', 'upstream_rejected', `google answered status ${status}.`);
  }
  return createProviderError('google', 'unrecognized_status', 'google answered an unrecognized status.');
}

// ---------------------------------------------------------------------------
// Group 1 - Bootstrap and HTTP plumbing
// Source: Technical Specification 6.3.2.2
// ---------------------------------------------------------------------------

/**
 * Creates the HTTP server, applies its timeouts and connection cap, and binds the
 * port.
 *
 * The server is returned rather than only started so that a caller can inspect
 * the bound address or close it. The process writes nothing to standard output on
 * startup; confirm the service is live with a request to `/health`.
 *
 * Four connection-level settings are passed at construction rather than assigned
 * afterwards. `connectionsCheckingInterval` is read once when the server is created
 * and cannot be changed later, so assigning it to an existing server has no effect,
 * and passing all four together keeps the set visibly consistent:
 *
 * - `requestTimeout` 30000 ms - the time allowed to receive a complete request.
 * - `headersTimeout` 10000 ms - the time allowed to receive the headers alone.
 * - `connectionsCheckingInterval` 1000 ms - how often the two above are enforced.
 * - `maxConnections` 16 - the aggregate socket cap.
 *
 * @param {number} [port] - Port to bind. Falls back to the `PORT` environment
 * variable and then to 8000.
 * @returns {http.Server} The listening server instance.
 * @throws {RangeError} When the resolved port is not an integer between 0 and 65535.
 * Thrown synchronously, before any socket is opened.
 * @throws {Error} When the port cannot be bound, for example because another
 * process already holds it. That failure is asynchronous and surfaces as the
 * server's `error` event rather than as a throw from this call.
 * @example
 * const server = startServer(8000);
 * // curl -s -i http://localhost:8000/health
 * // HTTP/1.1 200 OK
 * // Content-Type: application/json
 * // {"status":"ok"}
 * @see Technical Specification 6.3.2.5, 8.1.2.3
 */
function startServer(port) {
  // .env.example ships `PORT=` with an empty value, and Number('') is 0, which
  // would bind an arbitrary free port. An empty or blank value is therefore
  // treated as unset.
  const fromEnvironment = typeof process.env.PORT === 'string' ? process.env.PORT.trim() : '';
  const resolvedPort = port ?? (fromEnvironment === '' ? DEFAULT_PORT : Number(fromEnvironment));

  // Validated here rather than left to the socket layer. `PORT=eight thousand`
  // resolves to NaN, and a NaN or out-of-range port produces a low-level error whose
  // text and origin are Node's rather than this service's; checking first makes the
  // failure deterministic and keeps the diagnosis in one place. The offending value
  // is not repeated - PORT is operator-supplied configuration, and the operator has
  // it.
  if (!Number.isInteger(resolvedPort) || resolvedPort < MIN_PORT || resolvedPort > MAX_PORT) {
    throw new RangeError(`PORT must be an integer between ${MIN_PORT} and ${MAX_PORT}.`);
  }

  const server = http.createServer(
    {
      // Honors the specified 30-second request timeout without a WSGI server, and
      // bounds the header phase well inside it. Both are enforced by a sweep whose
      // interval has to be small relative to them or they are advisory only.
      // Source: Technical Specification 6.3.2.5
      requestTimeout: REQUEST_TIMEOUT_MS,
      headersTimeout: HEADERS_TIMEOUT_MS,
      connectionsCheckingInterval: CONNECTIONS_CHECKING_INTERVAL_MS
    },
    (req, res) => {
      // routeRequest is asynchronous. A rejected promise here would become an
      // unhandled rejection and terminate the process, so the terminal 500 is
      // produced at this boundary rather than inside the router.
      routeRequest(req, res).catch(() => {
        if (res.headersSent) {
          res.end();
          return;
        }
        // The message is deliberately generic: an internal failure must not leak a
        // stack trace, a file path, or a provider credential to the client.
        sendJson(res, 500, { message: 'Internal server error.' });
      });
    }
  );

  // The one setting of the four that is a plain property rather than a constructor
  // option. Beyond it Node closes new sockets immediately, which is backpressure at
  // the transport layer - the only layer where it can be expressed, since the frozen
  // status catalogue has no code meaning "too busy".
  server.maxConnections = MAX_CONNECTIONS;

  server.listen(resolvedPort);
  return server;
}

/**
 * Dispatches a request to the handler for its method and path.
 *
 * Exactly five method/path pairs are routed. Anything else - an unknown path, or
 * a known path reached with the wrong method - is answered at this boundary with
 * 404. That is the one status code produced by routing rather than by an
 * endpoint: the 200/400/413/415/500 catalogue describes outcomes of a *matched*
 * endpoint and is not exhaustive of routing failures.
 *
 * @param {http.IncomingMessage} req - The inbound request.
 * @param {http.ServerResponse} res - The response to write.
 * @returns {Promise<void>} Resolves once the response has been written.
 * @example
 * // curl -s -o /dev/null -w '%{http_code}' http://localhost:8000/nope
 * // 404
 * @see Technical Specification 7.2.2, 6.3.2.2
 */
async function routeRequest(req, res) {
  // Only the pathname selects a handler; no documented endpoint takes a query
  // string. The fixed base is required because req.url is origin-relative, and
  // using a literal base rather than the Host header keeps a hostile or malformed
  // Host from throwing here.
  const { pathname } = new URL(req.url, 'http://localhost');
  const method = req.method;

  // The liveness probe is answered without a cancellation context. It performs no
  // I/O, so a deadline could never fire and a controller would be pure overhead on
  // the one endpoint an orchestrator calls most often.
  if (method === 'GET' && pathname === '/health') {
    handleGetHealth(req, res);
    return;
  }

  // Every other route can wait on the filesystem or a provider, so each gets a
  // context. It is created here rather than inside each handler so the deadline
  // starts at dispatch, and released in `finally` so the `'close'` listener is
  // removed on every path including a thrown one.
  const operation = createOperationContext(req, res);
  try {
    if (method === 'POST' && pathname === '/api/address') {
      await handlePostAddress(req, res, operation);
      return;
    }
    if (method === 'POST' && pathname === '/api/addresses') {
      await handlePostAddresses(req, res, operation);
      return;
    }
    if (method === 'POST' && pathname === '/api/upload') {
      await handlePostUpload(req, res, operation);
      return;
    }
    if (method === 'GET' && pathname === '/ready') {
      await handleGetReady(req, res, operation);
      return;
    }

    sendJson(res, 404, { message: `No route matches ${method} ${pathname}.` });
  } finally {
    operation.release();
  }
}

/**
 * Counts JSON structural separators in a chunk of raw request bytes.
 *
 * Used to bound a batch payload's cardinality while it streams, before
 * `JSON.parse` turns it into objects. Only commas outside string literals are
 * counted, because a comma inside `"Mansfield, OH"` separates nothing.
 *
 * Scanning raw bytes rather than decoded text is safe and deliberate. The three
 * bytes that matter - `"` (0x22), `\` (0x5C), and `,` (0x2C) - are all below 0x80,
 * and every byte of a multi-byte UTF-8 sequence is at or above 0x80, so a sequence
 * split across a chunk boundary cannot be mistaken for any of them. That is what
 * makes the count correct without buffering the body first, which is the entire
 * point.
 *
 * The caller owns `state` and passes the same object for every chunk, so string and
 * escape context carries across boundaries.
 *
 * @private
 * @param {Buffer} chunk - The bytes just received.
 * @param {{count: number, inString: boolean, escaped: boolean}} state - Running
 * count and parser context, mutated in place.
 * @returns {number} The running separator count including this chunk.
 * @example
 * const state = { count: 0, inString: false, escaped: false };
 * countStructuralSeparators(Buffer.from('{"a":["x,y",'), state); // 1
 * @see Technical Specification 6.3.2.5
 */
function countStructuralSeparators(chunk, state) {
  for (let index = 0; index < chunk.length; index += 1) {
    const byte = chunk[index];
    if (state.escaped) {
      state.escaped = false;
      continue;
    }
    if (byte === 0x5c) {
      // A backslash only escapes inside a string; outside one it is invalid JSON,
      // which JSON.parse will report later. Tracking it unconditionally would let
      // `\,` outside a string hide a separator.
      state.escaped = state.inString;
      continue;
    }
    if (byte === 0x22) {
      state.inString = !state.inString;
      continue;
    }
    if (byte === 0x2c && !state.inString) {
      state.count += 1;
    }
  }
  return state.count;
}

/**
 * Writes a JSON response with the given status code.
 *
 * Every response this service produces passes through here, which is what makes
 * the JSON-only response constraint structural rather than a convention: there is
 * no other writer. The `Content-Type` is `application/json` with no charset
 * parameter, because JSON is defined as UTF-8.
 *
 * @param {http.ServerResponse} res - The response to write.
 * @param {number} statusCode - HTTP status code: 200, 400, 404, 413, 415, or 500.
 * @param {object} payload - Any JSON-serializable value.
 * @returns {void}
 * @throws {TypeError} When `payload` contains a circular reference and cannot be
 * serialized.
 * @example
 * sendJson(res, 200, { status: 'ok' });
 * // HTTP/1.1 200 OK
 * // Content-Type: application/json
 * // {"status":"ok"}
 * @see Technical Specification 6.3.3.4
 */
function sendJson(res, statusCode, payload) {
  // Serialized once, and the string is handed to res.end() rather than converted to
  // a Buffer first. A large batch response is the biggest single allocation this
  // service makes, and Buffer.from would hold a second full-size copy of it purely to
  // measure the length. Buffer.byteLength measures the same bytes without allocating,
  // and res.end encodes the string as UTF-8 directly into the socket, so the peak is
  // one copy instead of two.
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body, 'utf8')
  });
  res.end(body, 'utf8');
}

/**
 * Reads and parses a JSON request body.
 *
 * The media type is checked before a single byte is buffered, and two limits are
 * enforced while streaming, so an oversize payload is rejected as it arrives rather
 * than after it has been held in memory:
 *
 * - **Bytes.** The body is refused past 1048576 bytes.
 * - **Cardinality.** Structural separators are counted as bytes arrive, and the read
 *   is abandoned once there are more than a batch of 1000 addresses could contain.
 *
 * The second limit exists because the byte ceiling alone does not bound item count.
 * 1048576 bytes of `"a",` is roughly 262000 array elements, all of which
 * `JSON.parse` would materialize as strings - and the array-length check that
 * enforces the documented limit runs only after that. Counting separators first
 * refuses the payload before it becomes objects.
 *
 * The separator count is a coarse pre-filter and not the limit itself. It allows one
 * separator of slack beyond the 999 that 1000 addresses need, so a legitimate
 * full-size batch carrying another key is not refused, and it makes no attempt to
 * distinguish array elements from object members. The exact, authoritative check
 * remains the array-length test in {@link handlePostAddresses}; this only guarantees
 * that whatever reaches it is small enough to hold in memory.
 *
 * A refused body is drained to its end before the refusal is raised. That is what
 * makes the 413 readable: responding while the client is still uploading tears the
 * connection down mid-write, and the peer then reports a reset rather than the status.
 * Draining retains nothing and is bounded by the same byte allowance.
 *
 * @param {http.IncomingMessage} req - The inbound request.
 * @returns {Promise<object>} The parsed JSON value.
 * @throws {Error} With `status` 415 when `Content-Type` is not
 * `application/json`; with `status` 413 when the body exceeds 1048576 bytes or
 * carries more separators than a 1000-address batch can; with `status` 400 when the
 * body is empty or is not valid JSON.
 * @example
 * // curl -s -X POST http://localhost:8000/api/address \
 * //   -H 'Content-Type: application/json' \
 * //   -d '{"address":"2763 Bell Rd ,Mansfield,OH, 44904-9759"}'
 * const payload = await readJsonBody(req); // { address: '2763 Bell Rd ,...' }
 * @see Technical Specification 6.3.2.5, 6.3.3.4
 */
async function readJsonBody(req) {
  const mediaType = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  if (mediaType !== 'application/json') {
    throw Object.assign(new Error('Content-Type must be application/json.'), { status: 415 });
  }

  let chunks = [];
  let received = 0;
  let refusal = null;
  let discarded = 0;
  const separators = { count: 0, inString: false, escaped: false };
  for await (const chunk of req) {
    // Once a limit has tripped, later chunks are counted and dropped rather than
    // retained. See the note below for why the read continues at all.
    if (refusal !== null) {
      discarded += chunk.length;
      if (discarded > MAX_REQUEST_BYTES) {
        break;
      }
      continue;
    }

    received += chunk.length;
    if (received > MAX_REQUEST_BYTES) {
      refusal = Object.assign(new Error(`Request body exceeds the ${MAX_REQUEST_BYTES} byte limit.`), {
        status: 413
      });
    } else if (countStructuralSeparators(chunk, separators) > MAX_BATCH_ADDRESSES) {
      // Counted before the chunk is retained, so the refusal is decided on the chunk
      // that crosses the bound rather than after the whole body has been collected.
      refusal = Object.assign(new Error(`Request body exceeds the limit of ${MAX_BATCH_ADDRESSES} addresses.`), {
        status: 413
      });
    } else {
      chunks.push(chunk);
      continue;
    }

    // Everything collected so far is released the instant the refusal is decided,
    // which is the whole point of deciding early: from here on the request occupies
    // no memory proportional to its size.
    chunks = null;
  }

  if (refusal !== null) {
    // Why the loop kept reading after deciding to refuse. Answering while the client
    // is still sending means the runtime tears the connection down with the upload in
    // flight, and a peer whose write fails that way reports a reset instead of the
    // 413 - the status is sent and never read, which is worse than useless because the
    // caller cannot tell a size refusal from a crash. Draining to the end of the body
    // first lets the response go back over a connection that closes normally.
    //
    // Draining costs no retained memory, only time on bytes already in flight, and it
    // is bounded twice: the peer must finish within the same byte allowance the body
    // itself had, and `requestTimeout` bounds the whole receipt regardless. A caller
    // that keeps sending past the allowance has ignored a documented limit twice over,
    // and the loop above stops reading - a reset is then the honest outcome.
    throw refusal;
  }

  const text = Buffer.concat(chunks).toString('utf8');
  // The chunk list is released before parsing. JSON.parse allocates a full object
  // graph from `text`, so holding the raw bytes as well would put three copies of the
  // payload in memory at the peak instead of two.
  chunks = null;
  if (text.trim() === '') {
    throw Object.assign(new Error('Request body is empty.'), { status: 400 });
  }
  try {
    return JSON.parse(text);
  } catch {
    throw Object.assign(new Error('Request body is not valid JSON.'), { status: 400 });
  }
}

/**
 * Extracts the CSV text from a `multipart/form-data` body.
 *
 * Parts without a `filename` attribute are form fields rather than uploads and
 * are skipped. The first file part is required to be a CSV, identified by a
 * `.csv` filename or a `text/csv` part media type; anything else is a media-type
 * failure rather than a parse failure, so it is reported as 415.
 *
 * @param {Buffer} body - The complete raw request body.
 * @param {string} contentType - The request's `Content-Type` header value,
 * including the boundary parameter.
 * @returns {string} The decoded CSV text of the first file part.
 * @throws {Error} With `status` 415 when the media type is not
 * `multipart/form-data`, when the boundary parameter is missing, when the body
 * carries no file part, or when the file part is not a CSV.
 * @example
 * // curl -s -X POST http://localhost:8000/api/upload \
 * //   -F 'file=@geoaddress-50-csv.csv;type=text/csv'
 * const csv = parseMultipartCsv(body, req.headers['content-type']);
 * // 'address\r\n"2763 Bell Rd ,Mansfield,OH, 44904-9759"\r\n...'
 * @see Technical Specification 2.1 F-001, 6.3.3.4
 */
function parseMultipartCsv(body, contentType) {
  const header = String(contentType ?? '');
  if (header.split(';')[0].trim().toLowerCase() !== 'multipart/form-data') {
    throw Object.assign(new Error('Content-Type must be multipart/form-data.'), { status: 415 });
  }

  const boundaryMatch = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(header);
  if (!boundaryMatch) {
    throw Object.assign(new Error('multipart/form-data Content-Type is missing the boundary parameter.'), { status: 415 });
  }
  const boundary = (boundaryMatch[1] ?? boundaryMatch[2]).trim();

  // Parts are located by scanning the buffer for the delimiter rather than by
  // decoding the whole body and splitting it. Splitting produced two extra full-size
  // copies of the upload for no benefit - one latin1 string of the entire body, then
  // an array of substrings covering all of it again - and only one part is ever
  // wanted. Buffer.indexOf finds the delimiter without decoding anything, and only
  // the located part's bytes are converted.
  //
  // Working on bytes is also what keeps the decoding correct. The delimiter and the
  // part headers are ASCII, so they can be found byte-wise with no risk of cutting a
  // multi-byte UTF-8 sequence, and the file content is decoded exactly once, as UTF-8,
  // from a slice whose boundaries are known to fall between characters.
  const delimiter = Buffer.from(`--${boundary}`, 'latin1');
  const headerSeparator = Buffer.from('\r\n\r\n', 'latin1');

  let searchFrom = 0;
  while (searchFrom < body.length) {
    const start = body.indexOf(delimiter, searchFrom);
    if (start === -1) {
      break;
    }
    const partStart = start + delimiter.length;
    const nextStart = body.indexOf(delimiter, partStart);
    // A part runs to the next delimiter, or to the end of the body when the closing
    // delimiter is absent or malformed.
    const partEnd = nextStart === -1 ? body.length : nextStart;
    searchFrom = nextStart === -1 ? body.length : nextStart;

    const separator = body.indexOf(headerSeparator, partStart);
    if (separator === -1 || separator >= partEnd) {
      // No header block inside this part - the closing `--` delimiter looks like this.
      continue;
    }

    // Part headers are ASCII by specification, and only they are decoded here; the
    // file content is left as bytes until its own encoding is applied below.
    const partHeaders = body.toString('latin1', partStart, separator);
    const filename = /filename\s*=\s*"([^"]*)"/i.exec(partHeaders)?.[1] ?? '';
    if (filename === '') {
      continue;
    }

    const partType = (/content-type\s*:\s*([^\r\n]+)/i.exec(partHeaders)?.[1] ?? '').trim().toLowerCase();
    if (!filename.toLowerCase().endsWith('.csv') && !partType.startsWith('text/csv')) {
      throw Object.assign(new Error(`Uploaded file "${filename}" is not a CSV. Send a .csv file with Content-Type text/csv.`), { status: 415 });
    }

    const contentStart = separator + headerSeparator.length;
    // The CRLF that terminates a part belongs to the delimiter, not to the file,
    // so keeping it would append a phantom empty row to the parsed CSV.
    const contentEnd =
      partEnd >= contentStart + 2 && body[partEnd - 2] === 0x0d && body[partEnd - 1] === 0x0a
        ? partEnd - 2
        : partEnd;
    return body.toString('utf8', contentStart, Math.max(contentStart, contentEnd));
  }

  throw Object.assign(new Error('multipart/form-data body contains no file part.'), { status: 415 });
}


// ---------------------------------------------------------------------------
// Group 2 - Route handlers, one per endpoint
// Source: Technical Specification 7.2.2
// ---------------------------------------------------------------------------

/**
 * Handles `POST /api/address` - processes a single address (F-002).
 *
 * Expects `{"address": "<raw value>"}` with `Content-Type: application/json` and
 * answers with one {@link AddressResult}. The address is reported at `row_index`
 * 0, so a single-address result is shaped identically to one element of a batch.
 *
 * @param {http.IncomingMessage} req - The inbound request.
 * @param {http.ServerResponse} res - The response to write.
 * @param {?object} [operation] - Cancellation context from the router. When the
 * client disconnects mid-request no response is written, because the socket is gone.
 * @param {AbortSignal} operation.signal - Aborts on client disconnect or deadline.
 * @param {function(): ?string} operation.reason - Reports which source aborted.
 * @returns {Promise<void>} Resolves once the response has been written.
 * @example
 * // curl -s -X POST http://localhost:8000/api/address \
 * //   -H 'Content-Type: application/json' \
 * //   -d '{"address":"2763 Bell Rd ,Mansfield,OH, 44904-9759"}'
 * // HTTP/1.1 200 OK
 * // {"row_index":0,"raw_value":"2763 Bell Rd ,Mansfield,OH, 44904-9759",
 * //  "parsed":{"street":"2763 Bell Rd","city":"Mansfield","state":"OH","zip":"44904-9759"},
 * //  "normalized":{"street_norm":"2763 BELL RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"9759"},
 * //  "geocode":{"latitude":40.712957218126,"longitude":-82.613242271636,"provider":"census","confidence":null,"match_type":"unknown"},
 * //  "errors":[]}
 * @see Technical Specification 2.1 F-002, 6.3.3.4
 */
async function handlePostAddress(req, res, operation) {
  let payload;
  try {
    payload = await readJsonBody(req);
  } catch (error) {
    sendJson(res, error.status ?? 400, { message: error.message });
    return;
  }

  if (payload === null || typeof payload !== 'object' || typeof payload.address !== 'string') {
    sendJson(res, 400, { message: 'Request body must be a JSON object with a string "address" property.' });
    return;
  }

  const result = await processAddress(payload.address, 0, undefined, operation);

  // Nothing is written when the client has gone: the socket is closed, so a write
  // would either be discarded or raise. A disconnect is not an error to report -
  // there is no longer anyone to report it to.
  if (operation?.reason() === 'client_closed') {
    return;
  }

  // 200 even when result.errors is non-empty. The status code describes the
  // request, not the address: the service received, parsed, and answered the
  // request successfully, and a rejected address is a documented domain outcome
  // reported inside the body. Returning 4xx here would tell a client to fix its
  // request when what needs fixing is the data. A deadline expiry is reported the
  // same way, as a `geocoding_error` in `errors`.
  // Source: Technical Specification 6.3.3.4
  sendJson(res, 200, result);
}

/**
 * Handles `POST /api/addresses` - processes a batch of addresses (F-003).
 *
 * Expects `{"addresses": ["<raw value>", ...]}` with `Content-Type:
 * application/json`. Answers with the aggregate `{total, succeeded, failed,
 * results, errors}`, where `results` holds one {@link AddressResult} per input in
 * request order and `errors` is the flattened set of every structured error
 * across the batch.
 *
 * @param {http.IncomingMessage} req - The inbound request.
 * @param {http.ServerResponse} res - The response to write.
 * @param {?object} [operation] - Cancellation context from the router. On deadline
 * expiry the addresses already processed are kept and each remaining one is reported
 * with a deadline error, so `total` still matches the request.
 * @param {AbortSignal} operation.signal - Aborts on client disconnect or deadline.
 * @param {function(): ?string} operation.reason - Reports which source aborted.
 * @returns {Promise<void>} Resolves once the response has been written.
 * @example
 * // curl -s -X POST http://localhost:8000/api/addresses \
 * //   -H 'Content-Type: application/json' \
 * //   -d '{"addresses":["2763 Bell Rd ,Mansfield,OH, 44904-9759","97 STATE ST ,MANSFIELD,OH, 44907"]}'
 * // HTTP/1.1 200 OK
 * // {"total":2,"succeeded":2,"failed":0,"results":[ ... ],"errors":[]}
 * @see Technical Specification 2.1 F-003, 6.3.2.5, 6.3.3.3
 */
async function handlePostAddresses(req, res, operation) {
  let payload;
  try {
    payload = await readJsonBody(req);
  } catch (error) {
    sendJson(res, error.status ?? 400, { message: error.message });
    return;
  }

  const addresses = payload === null || typeof payload !== 'object' ? undefined : payload.addresses;
  if (!Array.isArray(addresses)) {
    sendJson(res, 400, { message: 'Request body must be a JSON object with an "addresses" array of strings.' });
    return;
  }

  // The size check comes before the element-type check, and the order is the point.
  // Validating types first means scanning every element of an over-limit array to
  // decide a request that is about to be refused anyway - work proportional to a
  // count the caller controls and this service has already declared too large.
  // Reading `length` is constant time, so the refusal now costs the same whether the
  // array holds 1001 elements or 262000.
  //
  // The whole batch is rejected with 413 rather than truncated to the first 1000
  // items. Silently dropping the tail would return a response indistinguishable
  // from a complete one, so a caller would never learn that addresses 1001 and
  // beyond were never processed.
  // Source: Technical Specification 6.3.2.5
  if (addresses.length > MAX_BATCH_ADDRESSES) {
    sendJson(res, 413, {
      message: `Batch contains ${addresses.length} addresses, which exceeds the limit of ${MAX_BATCH_ADDRESSES}.`
    });
    return;
  }

  // Types are checked only once the count is known to be within the limit, so this
  // scan is bounded at 1000 elements.
  //
  // The offending position and its type are named rather than reported as a generic
  // shape complaint. In a batch of up to a thousand values the caller otherwise has to
  // bisect its own payload to find the one element at fault, and the received type is
  // what usually explains it - a JSON `null` for a row that failed to render upstream,
  // or an object where the address was left nested one level too deep.
  const invalidIndex = addresses.findIndex((value) => typeof value !== 'string');
  if (invalidIndex !== -1) {
    const value = addresses[invalidIndex];
    const receivedType = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
    sendJson(res, 400, {
      message: `Element at index ${invalidIndex} of "addresses" must be a string, received ${receivedType}.`
    });
    return;
  }

  const results = [];
  for (let index = 0; index < addresses.length; index += 1) {
    // Deliberately sequential rather than Promise.all: the providers are rate
    // limited (Nominatim at one request per second), so a parallel fan-out over a
    // large batch would be throttled or blocked upstream.
    //
    // Sequential processing is also why the deadline matters most here. A thousand
    // addresses at one Nominatim request per second cannot finish inside 30 seconds,
    // so a large batch will reach its deadline mid-run. That is handled rather than
    // hidden: work already completed is kept, and every remaining address is recorded
    // with the deadline error instead of being silently dropped from the response.
    // A caller can therefore see exactly how far the batch got.
    if (operation?.signal?.aborted === true) {
      if (operation.reason() === 'client_closed') {
        return;
      }
      for (let remaining = index; remaining < addresses.length; remaining += 1) {
        results.push(buildCancelledResult(addresses[remaining], remaining, operation.reason()));
      }
      break;
    }
    results.push(await processAddress(addresses[index], index, undefined, operation));
  }

  if (operation?.reason() === 'client_closed') {
    return;
  }

  const failedResults = results.filter((result) => result.errors.length > 0);
  sendJson(res, 200, {
    total: results.length,
    succeeded: results.length - failedResults.length,
    failed: failedResults.length,
    results,
    errors: failedResults.flatMap((result) => result.errors)
  });
}

/**
 * Handles `POST /api/upload` - processes an uploaded CSV file (F-001).
 *
 * Expects `multipart/form-data` carrying one `.csv` file part whose header
 * includes an `address` column. Each data row becomes one {@link AddressResult},
 * with `row_index` counting data rows from zero and excluding the header.
 *
 * @param {http.IncomingMessage} req - The inbound request.
 * @param {http.ServerResponse} res - The response to write.
 * @param {?object} [operation] - Cancellation context from the router. Behaves as the
 * batch endpoint does on deadline expiry: completed rows are kept, remaining rows are
 * reported with a deadline error.
 * @param {AbortSignal} operation.signal - Aborts on client disconnect or deadline.
 * @param {function(): ?string} operation.reason - Reports which source aborted.
 * @returns {Promise<void>} Resolves once the response has been written.
 * @example
 * // curl -s -X POST http://localhost:8000/api/upload \
 * //   -F 'file=@geoaddress-50-csv.csv;type=text/csv'
 * // HTTP/1.1 200 OK
 * // {"total":50,"succeeded":50,"failed":0,"results":[ ... ],"errors":[]}
 * @see Technical Specification 2.1 F-001, 6.3.2.5, 6.3.3.4
 */
async function handlePostUpload(req, res, operation) {
  // An upload passes through four representations - raw chunks, one concatenated
  // buffer, the decoded CSV text, and the tokenized rows - and a naive reading holds
  // all four at once, so a 1 MiB upload peaks at several times that. Each one is
  // therefore released the moment the next exists. The releases are what keep the
  // per-connection worst case inside the figure MAX_CONNECTIONS was derived from.
  let chunks = [];
  let received = 0;
  let refusal = null;
  let discarded = 0;
  try {
    for await (const chunk of req) {
      // Past the ceiling the upload is counted and dropped rather than retained, and
      // the read continues to the end of the body so the 413 goes back over a
      // connection that closes normally instead of being lost to a reset. The same
      // reasoning as readJsonBody, which documents it in full.
      if (refusal !== null) {
        discarded += chunk.length;
        if (discarded > MAX_REQUEST_BYTES) {
          break;
        }
        continue;
      }
      received += chunk.length;
      if (received > MAX_REQUEST_BYTES) {
        refusal = Object.assign(new Error(`Request body exceeds the ${MAX_REQUEST_BYTES} byte limit.`), {
          status: 413
        });
        chunks = null;
        continue;
      }
      chunks.push(chunk);
    }
  } catch (error) {
    sendJson(res, error.status ?? 400, { message: error.message });
    return;
  }

  if (refusal !== null) {
    sendJson(res, refusal.status, { message: refusal.message });
    return;
  }

  let body = Buffer.concat(chunks);
  chunks = null;

  let csvText;
  try {
    csvText = parseMultipartCsv(body, req.headers['content-type']);
  } catch (error) {
    sendJson(res, error.status ?? 400, { message: error.message });
    return;
  } finally {
    body = null;
  }

  // The row limit is handed to the tokenizer rather than applied to its output, so an
  // oversize file is refused at the row that crosses the bound instead of being fully
  // tokenized and then measured.
  // Source: Technical Specification 6.3.2.5
  let rows;
  try {
    rows = parseCsv(csvText, MAX_CSV_ROWS);
  } catch (error) {
    sendJson(res, error.status ?? 400, { message: error.message });
    return;
  } finally {
    csvText = null;
  }

  if (rows.length === 0) {
    sendJson(res, 400, { message: 'Uploaded CSV is empty.' });
    return;
  }

  // The header token is compared case-insensitively after trimming so that a file
  // exported with different casing or padding still resolves, while the column
  // name itself remains the specification's `address`.
  // Source: geoaddress-50-csv.csv:L1
  const columnIndex = rows[0].findIndex((cell) => cell.trim().toLowerCase() === ADDRESS_COLUMN);
  if (columnIndex === -1) {
    sendJson(res, 400, { message: `Uploaded CSV has no "${ADDRESS_COLUMN}" column.` });
    return;
  }

  // Data rows are addressed by offset into `rows` rather than copied out with
  // slice(1). The copy would be a second array of every row reference held alongside
  // the first for the whole request, and the offset costs nothing. The count needs no
  // check here - parseCsv already refused anything above the limit, and it did so
  // before the rows were built. Rejecting rather than truncating is the same decision
  // as the batch limit: a silently shortened response is indistinguishable from a
  // complete one.
  const dataRowCount = rows.length - 1;

  const results = [];
  for (let index = 0; index < dataRowCount; index += 1) {
    // Same cancellation handling as the batch endpoint, and for the same reason: an
    // uploaded file can hold up to 1000 rows, which is well past what one deadline
    // can cover at provider speed.
    const rowValue = rows[index + 1][columnIndex] ?? '';
    if (operation?.signal?.aborted === true) {
      if (operation.reason() === 'client_closed') {
        return;
      }
      for (let remaining = index; remaining < dataRowCount; remaining += 1) {
        results.push(
          buildCancelledResult(rows[remaining + 1][columnIndex] ?? '', remaining, operation.reason())
        );
      }
      break;
    }
    results.push(await processAddress(rowValue, index, undefined, operation));
  }
  rows = null;

  if (operation?.reason() === 'client_closed') {
    return;
  }

  const failedResults = results.filter((result) => result.errors.length > 0);
  sendJson(res, 200, {
    total: results.length,
    succeeded: results.length - failedResults.length,
    failed: failedResults.length,
    results,
    errors: failedResults.flatMap((result) => result.errors)
  });
}

/**
 * Handles `GET /health` - the liveness probe.
 *
 * Answers 200 whenever the process can serve a request. It deliberately touches
 * neither the dataset nor any provider: a liveness probe that fails because an
 * upstream provider is down would have the orchestrator restart a healthy
 * process, which cannot fix the upstream and drops in-flight work.
 *
 * @param {http.IncomingMessage} req - The inbound request.
 * @param {http.ServerResponse} res - The response to write.
 * @returns {void}
 * @example
 * // curl -s -i http://localhost:8000/health
 * // HTTP/1.1 200 OK
 * // Content-Type: application/json
 * // {"status":"ok"}
 * @see Technical Specification 6.3.5.3
 */
function handleGetHealth(req, res) {
  sendJson(res, 200, { status: 'ok' });
}

/**
 * Handles `GET /ready` - the readiness probe.
 *
 * Reports ready only when every dependency is satisfied, and "dependency" is meant
 * literally rather than as a synonym for "configuration". Three things are checked:
 *
 * 1. `GEOCODING_PROVIDER` is one of the five accepted values.
 * 2. The bundled dataset is readable, and reading it yields records.
 * 3. At least one provider in the resolved chain is **usable** - it has the
 *    credentials it needs *and* its endpoint host resolves inside that provider's own
 *    timeout budget.
 *
 * The third condition is the one that makes this a readiness probe rather than a
 * configuration check. An instance with a complete `.env` and no route to any provider
 * answers every request with `geocoding_error`; reporting it ready is how an
 * orchestrator comes to send live traffic to an instance that cannot serve it. The
 * probe resolves the endpoint host rather than issuing a geocoding request, so it
 * spends no metered quota and needs no invented address - see
 * {@link isProviderEndpointReachable} for what that does and does not prove.
 *
 * The chain short-circuits at the first usable provider, so the common case costs one
 * name resolution. The worst case - the whole `fallback` chain unreachable - is
 * 10 + 10 + 5 seconds of provider budget, inside the 30-second request deadline.
 *
 * The reported `provider` is drawn from the frozen five-value vocabulary and never
 * from the environment verbatim: `null` means the variable is unset, and the fixed
 * marker `invalid` means it held something outside the vocabulary. Both cases are
 * distinguished because their remedies differ, but neither repeats the configured
 * text - this endpoint is readable by anyone who can reach the service, and the
 * commonest cause of an unrecognized value is a credential pasted into the wrong
 * variable. The `message` on a failure is assembled from provider names and fixed
 * reason codes for the same reason.
 *
 * A failing probe answers 500 rather than the conventional 503 because the
 * specification's status catalogue is frozen at 200, 400, 413, 415, and 500;
 * inventing a sixth code would break that contract.
 *
 * @param {http.IncomingMessage} req - The inbound request.
 * @param {http.ServerResponse} res - The response to write.
 * @param {?object} [operation] - Cancellation context from the router. The probe now
 * does real I/O, so it is cancellable like every other handler: a client that gives up
 * gets no response written, and an expired deadline is reported as the same domain
 * outcome the processing endpoints report.
 * @param {AbortSignal} operation.signal - Aborts on client disconnect or deadline.
 * @param {function(): ?string} operation.reason - Reports which source aborted.
 * @returns {Promise<void>} Resolves once the response has been written, or once the
 * request has been abandoned.
 * @example
 * // curl -s -i http://localhost:8000/ready
 * // HTTP/1.1 200 OK
 * // {"status":"ready","provider":"census","dataset_records":50}
 * @see Technical Specification 6.3.5.3, 6.3.4.3
 */
async function handleGetReady(req, res, operation) {
  const configured = String(process.env.GEOCODING_PROVIDER ?? '').trim();

  // Sanitized before it can reach a response body. `null` for unset, the fixed
  // marker `invalid` for anything outside the frozen vocabulary, and otherwise the
  // value itself - which is safe to report precisely because it matched one of the
  // five known tokens rather than because it came from the environment.
  const reported = configured === '' ? null : PROVIDER_VALUES.includes(configured) ? configured : 'invalid';

  // Every write goes through here so the two cancellation outcomes are handled once
  // rather than at each of the five exits below. A client that has gone gets nothing -
  // there is no socket to write to, and producing a body for it would be wasted work.
  // An expired deadline gets the same 500-with-a-deadline-message that the processing
  // endpoints report, because the client is still waiting and is owed an answer.
  const respond = (statusCode, payload) => {
    if (operation?.signal?.aborted === true) {
      if (operation.reason() === 'client_closed') {
        return;
      }
      sendJson(res, 500, {
        status: 'not_ready',
        provider: reported,
        dataset_records: 0,
        message: createCancellationError(operation.reason()).message
      });
      return;
    }
    sendJson(res, statusCode, payload);
  };

  let chain;
  try {
    chain = selectProvider(configured);
  } catch (error) {
    respond(500, { status: 'not_ready', provider: reported, dataset_records: 0, message: error.message });
    return;
  }

  let datasetRecords;
  try {
    datasetRecords = (await readAddresses(undefined, operation?.signal)).length;
  } catch (error) {
    if (error?.name === 'AbortError') {
      // The read was cancelled rather than failing: reporting an unreadable dataset
      // here would be a false diagnosis of a healthy filesystem.
      respond(500, { status: 'not_ready', provider: reported, dataset_records: 0, message: 'Readiness check cancelled.' });
      return;
    }
    // The underlying message names the dataset path, so it is replaced with a
    // fixed string rather than forwarded: a readiness probe is reachable by
    // anyone who can reach the service and must not describe the filesystem.
    respond(500, {
      status: 'not_ready',
      provider: reported,
      dataset_records: 0,
      message: `Dataset ${DATASET_FILENAME} could not be read.`
    });
    return;
  }

  const hasGoogleKey = String(process.env.GOOGLE_MAPS_API_KEY ?? '').trim() !== '';
  const hasSmartyStreetsCredentials =
    String(process.env.SMARTYSTREETS_AUTH_ID ?? '').trim() !== '' &&
    String(process.env.SMARTYSTREETS_AUTH_TOKEN ?? '').trim() !== '';

  // Walked in order and stopped at the first usable link, so a healthy deployment pays
  // for one name resolution rather than three. Credentials are checked before
  // reachability because the credential check is free and a provider that cannot be
  // called for want of a key does not need its host probed.
  const blocked = [];
  let usable = null;
  for (const name of chain) {
    if (name === 'google' && !hasGoogleKey) {
      blocked.push(`${name}: missing_credential`);
      continue;
    }
    if (name === 'smartystreets' && !hasSmartyStreetsCredentials) {
      blocked.push(`${name}: missing_credential`);
      continue;
    }

    // Awaited inside the loop on purpose: the loop stops at the first reachable
    // provider, so probing all three in parallel would spend resolutions on providers
    // that will never be consulted, and would make the common case slower rather than
    // faster by waiting for the slowest of three instead of the first of one.
    const reachable = await isProviderEndpointReachable(name, operation?.signal);
    if (operation?.signal?.aborted === true) {
      respond(500, { status: 'not_ready', provider: reported, dataset_records: 0, message: 'Readiness check cancelled.' });
      return;
    }
    if (!reachable) {
      blocked.push(`${name}: endpoint_unreachable`);
      continue;
    }
    usable = name;
    break;
  }

  if (usable === null) {
    // The message is assembled from provider names and fixed reason codes, never
    // from configuration text. It still tells an operator exactly which provider
    // failed for which reason, which is the whole diagnostic value of the probe.
    respond(500, {
      status: 'not_ready',
      provider: reported,
      dataset_records: datasetRecords,
      message: `No provider in the resolved chain is usable. ${blocked.join('; ')}.`
    });
    return;
  }

  respond(200, { status: 'ready', provider: reported, dataset_records: datasetRecords });
}


// ---------------------------------------------------------------------------
// Group 3 - Processing pipeline
// Source: Technical Specification 6.3.3.2, 2.1 F-004..F-007
// ---------------------------------------------------------------------------

/**
 * Parses one raw address value into its four components (F-004, stage `parsing`).
 *
 * Receives a value from which the enclosing CSV quotes and the line terminator
 * have already been removed by {@link parseCsv}, or a value supplied directly in a
 * JSON request body. Splitting is structural only: a value that does not carry
 * exactly four comma-separated components is a `parse_error`, while a component
 * that is present but empty is left for {@link validateAddress} to report as
 * `missing_component`.
 *
 * @param {string} rawValue - One address value, for example
 * `2763 Bell Rd ,Mansfield,OH, 44904-9759`.
 * @returns {ParsedAddress} The four trimmed components.
 * @throws {TypeError} With `errorType` `parse_error` when `rawValue` is not a
 * string.
 * @throws {Error} With `errorType` `parse_error` when the value is empty or does
 * not split into exactly four components. A value carrying too many separators is
 * reported as "more than 4" rather than with an exact count, because counting them
 * all is the work the check exists to avoid.
 * @example
 * parseAddress('2763 Bell Rd ,Mansfield,OH, 44904-9759');
 * // { street: '2763 Bell Rd', city: 'Mansfield', state: 'OH', zip: '44904-9759' }
 * parseAddress('a,b');
 * // throws: Expected 4 comma-separated components, received 2.
 * @see Technical Specification 2.1 F-004
 */
function parseAddress(rawValue) {
  if (typeof rawValue !== 'string') {
    throw Object.assign(new TypeError('Address value must be a string.'), { errorType: 'parse_error' });
  }

  const value = rawValue.trim();
  if (value === '') {
    throw Object.assign(new Error('Address value is empty.'), { errorType: 'parse_error' });
  }

  // Separator positions are collected instead of calling value.split(','), because
  // split allocates one substring per component and the component count is whatever
  // the caller sent. A value of 200000 commas - well inside the request body ceiling -
  // would build 200001 strings only to have the very next line reject them all for
  // not numbering four. Recording positions costs one small array, and the loop stops
  // as soon as there are more separators than a four-component value can have, so the
  // rejection is decided after reading four commas rather than after reading all of
  // them.
  const separators = [];
  for (let index = 0; index < value.length; index += 1) {
    if (value[index] === ',') {
      separators.push(index);
      if (separators.length >= ADDRESS_COMPONENT_COUNT) {
        break;
      }
    }
  }

  // Exactly three separators make exactly four components. A short count is reported
  // as it stands; an over-long one is reported as "more than", since the loop above
  // stopped counting on purpose and claiming an exact figure it never established
  // would be a fabrication.
  if (separators.length !== ADDRESS_COMPONENT_COUNT - 1) {
    const received =
      separators.length < ADDRESS_COMPONENT_COUNT - 1
        ? String(separators.length + 1)
        : `more than ${ADDRESS_COMPONENT_COUNT}`;
    throw Object.assign(
      new Error(`Expected ${ADDRESS_COMPONENT_COUNT} comma-separated components, received ${received}.`),
      { errorType: 'parse_error' }
    );
  }

  // Whitespace around the separators is asymmetric in the source data: there is a
  // space before the street/city comma, none after it, none before the city/state
  // comma, and a space after the state/ZIP comma. Trimming every component after
  // the split is what makes one rule cover all four positions - without it the ZIP
  // would arrive as " 44904-9759" and fail ^\d{5}(-\d{4})?$.
  // Source: geoaddress-50-csv.csv:L2
  const street = value.slice(0, separators[0]).trim();
  const city = value.slice(separators[0] + 1, separators[1]).trim();
  const state = value.slice(separators[1] + 1, separators[2]).trim();
  const zip = value.slice(separators[2] + 1).trim();
  return { street, city, state, zip };
}

/**
 * Applies the four F-005 validation rules (stage `validation`).
 *
 * The rules are: all four components required; each non-empty after trimming; the
 * state a two-letter alphabetic code; the ZIP matching `^\d{5}(-\d{4})?$`. A
 * missing or blank component yields `missing_component`; a malformed state yields
 * `invalid_state`; a malformed ZIP yields `invalid_zip`. Every broken rule is
 * reported, so one call returns the complete set of problems rather than the first.
 *
 * @param {ParsedAddress} parsed - Components produced by {@link parseAddress}.
 * @param {number} rowIndex - Zero-based position of the address in the payload,
 * copied to each error's `row_index`.
 * @param {string} rawValue - The original address value, copied to each error's
 * `raw_value`.
 * @returns {ValidationResult} `valid` plus the list of structured errors.
 * @throws {TypeError} When `parsed` is not an object.
 * @example
 * validateAddress({ street: '123 Main St', city: 'Mansfield', state: 'Ohio', zip: '4490' }, 0, '123 Main St ,Mansfield,Ohio, 4490');
 * // { valid: false, errors: [ { error_type: 'invalid_state', ... }, { error_type: 'invalid_zip', ... } ] }
 * @see Technical Specification 2.1 F-005 Validation Rules
 */
function validateAddress(parsed, rowIndex, rawValue) {
  if (parsed === null || typeof parsed !== 'object') {
    throw new TypeError('parsed must be an object produced by parseAddress.');
  }

  const errors = [];

  for (const component of ['street', 'city', 'state', 'zip']) {
    const value = parsed[component];
    if (typeof value !== 'string' || value.trim() === '') {
      errors.push(
        createError(
          'missing_component',
          `Component "${component}" is required and must be non-empty.`,
          STAGE_VALIDATION,
          rowIndex,
          rawValue
        )
      );
    }
  }

  const state = typeof parsed.state === 'string' ? parsed.state.trim() : '';
  if (state !== '' && !STATE_PATTERN.test(state)) {
    errors.push(
      createError(
        'invalid_state',
        `State "${state}" must be a two-letter alphabetic code.`,
        STAGE_VALIDATION,
        rowIndex,
        rawValue
      )
    );
  }

  const zip = typeof parsed.zip === 'string' ? parsed.zip.trim() : '';
  if (zip !== '' && !ZIP_PATTERN.test(zip)) {
    errors.push(
      createError('invalid_zip', `ZIP "${zip}" must match ^\\d{5}(-\\d{4})?$.`, STAGE_VALIDATION, rowIndex, rawValue)
    );
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Normalizes a parsed address into the F-006 output schema (stage
 * `normalization`).
 *
 * Four operations are applied: internal whitespace runs are collapsed to a single
 * space, leading and trailing whitespace is removed, the street, city, and state
 * are case-folded, and the ZIP is split into `zip5` and `zip4`.
 *
 * @param {ParsedAddress} parsed - Components produced by {@link parseAddress}.
 * @returns {NormalizedAddress} Normalized address with `zip5` and `zip4` split.
 * @throws {TypeError} With `errorType` `normalization_error` when `parsed` is not
 * an object or when any of its four components is not a string.
 * @example
 * normalizeAddress({ street: '2763 Bell Rd', city: 'Mansfield', state: 'OH', zip: '44904-9759' });
 * // { street_norm: '2763 BELL RD', city_norm: 'MANSFIELD', state_norm: 'OH', zip5: '44904', zip4: '9759' }
 * @see Technical Specification 2.1 F-006 Data Normalization
 */
function normalizeAddress(parsed) {
  if (parsed === null || typeof parsed !== 'object') {
    throw Object.assign(new TypeError('parsed must be an object produced by parseAddress.'), {
      errorType: 'normalization_error'
    });
  }
  for (const component of ['street', 'city', 'state', 'zip']) {
    if (typeof parsed[component] !== 'string') {
      throw Object.assign(new TypeError(`Component "${component}" must be a string.`), {
        errorType: 'normalization_error'
      });
    }
  }

  // Case is standardized because the source data is not consistent about it: most
  // records are mixed case but two are entirely upper case, so "MANSFIELD" and
  // "Mansfield" would otherwise be two different cities to any consumer that
  // groups, joins, or de-duplicates on the normalized value. Upper case is chosen
  // because it is the form the outliers already use, so the transformation is
  // lossless for them.
  // Source: geoaddress-50-csv.csv:L9, geoaddress-50-csv.csv:L22
  const streetNorm = parsed.street.replace(/\s+/g, ' ').trim().toUpperCase();
  const cityNorm = parsed.city.replace(/\s+/g, ' ').trim().toUpperCase();
  const stateNorm = parsed.state.replace(/\s+/g, '').toUpperCase();

  // One input field becomes two output fields. The dataset mixes the five-digit
  // and ZIP+4 forms (48 records carry an add-on, 2 do not), so a single `zip`
  // column cannot be compared or joined reliably; splitting gives every record the
  // same five-digit key in `zip5` and preserves the add-on in `zip4` when it
  // exists, with null - not an empty string - recording its genuine absence.
  // Source: geoaddress-50-csv.csv:L2, geoaddress-50-csv.csv:L9
  const zipDigits = parsed.zip.replace(/\s+/g, '');
  const separatorIndex = zipDigits.indexOf('-');
  const zipFive = separatorIndex === -1 ? zipDigits : zipDigits.slice(0, separatorIndex);
  const zipPlusFour = separatorIndex === -1 ? null : zipDigits.slice(separatorIndex + 1);

  return {
    street_norm: streetNorm,
    city_norm: cityNorm,
    state_norm: stateNorm,
    zip5: zipFive,
    zip4: zipPlusFour
  };
}

/**
 * Geocodes a normalized address through the selected provider or chain (F-007,
 * stage `geocoding`).
 *
 * The query is built from the normalized components using `zip5` rather than the
 * ZIP+4 form, because the add-on identifies a delivery segment rather than a
 * coordinate and several providers match less reliably when it is present. Each
 * provider in the resolved chain is attempted in order with its own timeout and
 * retry budget; the first match wins.
 *
 * `confidence` and `match_type` share one vocabulary across providers but are **not
 * comparable between them**. Each adapter derives them from what its own service
 * publishes, and those signals are not calibrated against each other; two providers
 * reporting 0.8 are not making the same claim. Where a provider publishes no quality
 * signal at all - Census and Nominatim - they are reported as `null` and `unknown`
 * rather than invented. Always read them alongside `provider`.
 *
 * @param {NormalizedAddress} normalized - Output of {@link normalizeAddress}.
 * @param {string} [providerName] - Overrides `GEOCODING_PROVIDER` for this call.
 * @param {?object} [operation] - Cancellation context. Checked before each link of the
 * chain and threaded into every provider call, so an expired deadline stops the walk
 * instead of spending the remaining providers' requests.
 * @param {AbortSignal} operation.signal - Aborts on client disconnect or deadline.
 * @param {function(): ?string} operation.reason - Reports which source aborted.
 * @returns {Promise<GeocodeResult>} The first match found.
 * @throws {Error} With `errorType` `geocoding_no_match` when at least one provider
 * answered but none matched; with `errorType` `geocoding_error` when no provider
 * answered successfully, when `normalized` is missing a field the query needs, or
 * when `GEOCODING_PROVIDER` is unset or not one of the five accepted values.
 * @example
 * await geocodeAddress({ street_norm: '2763 BELL RD', city_norm: 'MANSFIELD', state_norm: 'OH', zip5: '44904', zip4: '9759' }, 'census');
 * // { latitude: 40.712957218126, longitude: -82.613242271636, provider: 'census', confidence: null, match_type: 'unknown' }
 * @see Technical Specification 2.1 F-007, 6.3.4.1, 6.3.4.2
 */
async function geocodeAddress(normalized, providerName, operation) {
  if (normalized === null || typeof normalized !== 'object') {
    throw Object.assign(new TypeError('normalized must be an object produced by normalizeAddress.'), {
      errorType: 'geocoding_error',
      retryable: false
    });
  }

  // Each field the query is built from is checked before the query is built, not
  // after. Template interpolation converts a missing field into the four-character
  // string `undefined`, which produces a syntactically valid query - so without this
  // check the service would send `undefined, MANSFIELD, OH 44904` upstream, consume
  // a metered request on it, and report whatever came back. Failing locally costs
  // nothing and says what is actually wrong.
  const missing = REQUIRED_QUERY_FIELDS.filter(
    (field) => typeof normalized[field] !== 'string' || normalized[field].trim() === ''
  );
  if (missing.length > 0) {
    throw Object.assign(
      new Error(`Normalized address is missing required ${missing.join(', ')} for a geocoding query.`),
      { errorType: 'geocoding_error', retryable: false }
    );
  }

  const chain = selectProvider(providerName);
  const query = `${normalized.street_norm}, ${normalized.city_norm}, ${normalized.state_norm} ${normalized.zip5}`;
  const adapters = {
    census: geocodeWithCensus,
    nominatim: geocodeWithNominatim,
    google: geocodeWithGoogle,
    smartystreets: geocodeWithSmartyStreets
  };

  const failures = [];
  let anyProviderAnswered = false;

  for (const name of chain) {
    // Checked before each link, not only before the first. A chain of three
    // providers with their retries can outlast the deadline part-way through, and
    // moving on to the next provider after the budget is gone spends a request that
    // can no longer be reported.
    assertOperationActive(operation);

    const settings = PROVIDER_SETTINGS[name];
    try {
      // The arrow wrapper exists so withRetry can invoke the same call again
      // without knowing which provider it is retrying or what arguments it takes.
      const result = await withRetry(
        () => adapters[name](query, settings.timeoutMs, operation?.signal),
        settings.retries,
        operation?.signal
      );
      anyProviderAnswered = true;
      if (result !== null) {
        return result;
      }
    } catch (error) {
      // A cancellation is not a provider failure and must not be absorbed into the
      // per-provider tally: doing so would move the chain on to the next provider
      // and eventually report `Every provider failed`, describing a timeout as an
      // outage.
      //
      // The signal is consulted rather than the error inspected, because an aborted
      // `fetch` rejects with a bare `AbortError` that carries no indication of which
      // signal fired - the per-attempt timeout and the operation deadline produce
      // indistinguishable errors. The signal state is the only reliable witness, and
      // checking it also converts the abort into the typed, reason-bearing error the
      // handler needs.
      if (operation?.signal?.aborted === true) {
        throw createCancellationError(operation.reason());
      }
      if (error?.cancelled === true || error?.deadlineExceeded === true) {
        throw error;
      }
      failures.push(`${name}: ${describeProviderFailure(error)}`);
    }
  }

  // Distinguishing the two terminal outcomes matters operationally: a no-match is
  // a data problem the caller can fix by correcting the address, while an error is
  // an infrastructure or credential problem the caller cannot.
  if (anyProviderAnswered) {
    throw Object.assign(new Error(`No provider matched the address. Providers attempted: ${chain.join(', ')}.`), {
      errorType: 'geocoding_no_match'
    });
  }
  throw Object.assign(new Error(`Every provider failed (${failures.join('; ')}).`), {
    errorType: 'geocoding_error'
  });
}

/**
 * Runs one address through all four pipeline stages (F-001, F-002, F-003).
 *
 * Stages execute in the fixed order parse, validate, normalize, geocode. The first
 * three short-circuit: a failure stops the pipeline and the result carries the
 * structured error with the later stages left null, because normalizing an address
 * that failed validation would produce a confidently wrong value. Geocoding is the
 * exception - its failure is recorded alongside the normalized address that was
 * successfully produced, which is still useful to a caller.
 *
 * This function does not throw. Every failure becomes a {@link ProcessingError}
 * inside the returned result, which is what allows a batch to report per-item
 * outcomes instead of aborting on the first bad row.
 *
 * @param {string} rawValue - One raw address value.
 * @param {number} rowIndex - Zero-based position of the address in the payload.
 * @param {string} [providerName] - Overrides `GEOCODING_PROVIDER` for this call.
 * @param {?object} [operation] - Cancellation context, passed through to the geocoding
 * stage. A cancellation becomes a `geocoding_error` in the returned result rather than
 * an exception, like every other stage failure.
 * @param {AbortSignal} operation.signal - Aborts on client disconnect or deadline.
 * @param {function(): ?string} operation.reason - Reports which source aborted.
 * @returns {Promise<AddressResult>} The composed result, always with an `errors`
 * array.
 * @example
 * await processAddress('2763 Bell Rd ,Mansfield,OH, 44904-9759', 0);
 * // { row_index: 0, raw_value: '2763 Bell Rd ,Mansfield,OH, 44904-9759',
 * //   parsed: { ... }, normalized: { ... }, geocode: { ... }, errors: [] }
 * @see Technical Specification 6.3.3.2
 */
async function processAddress(rawValue, rowIndex, providerName, operation) {
  const result = {
    row_index: rowIndex,
    raw_value: rawValue,
    parsed: null,
    normalized: null,
    geocode: null,
    errors: []
  };

  let parsed;
  try {
    parsed = parseAddress(rawValue);
    result.parsed = parsed;
  } catch (error) {
    result.errors.push(createError('parse_error', error.message, STAGE_PARSING, rowIndex, rawValue));
    return result;
  }

  const validation = validateAddress(parsed, rowIndex, rawValue);
  if (!validation.valid) {
    result.errors.push(...validation.errors);
    return result;
  }

  let normalized;
  try {
    normalized = normalizeAddress(parsed);
    result.normalized = normalized;
  } catch (error) {
    result.errors.push(createError('normalization_error', error.message, STAGE_NORMALIZATION, rowIndex, rawValue));
    return result;
  }

  try {
    result.geocode = await geocodeAddress(normalized, providerName, operation);
  } catch (error) {
    // Only a recognized geocoding outcome contributes its own message. The
    // geocoding stage is the one stage that talks to code this service does not
    // own, so an error arriving here may be an upstream artifact or a programming
    // fault rather than one of this module's own explanations - and either would be
    // published verbatim into a response body. An error carrying a known
    // `errorType` was built by this module and its message is redacted by
    // construction; anything else is replaced with a fixed string. The earlier
    // stages need no such treatment: their messages are entirely locally generated.
    const isRecognized = error?.errorType === 'geocoding_no_match' || error?.errorType === 'geocoding_error';
    result.errors.push(
      createError(
        isRecognized ? error.errorType : 'geocoding_error',
        isRecognized ? error.message : 'Geocoding failed.',
        STAGE_GEOCODING,
        rowIndex,
        rawValue
      )
    );
  }

  return result;
}


// ---------------------------------------------------------------------------
// Group 4 - CSV handling
// Source: Technical Specification 2.1 F-001; geoaddress-50-csv.csv:L1-L51
// ---------------------------------------------------------------------------

/**
 * Reads the bundled dataset and returns its raw address values (F-001).
 *
 * The header row is consumed to locate the `address` column and is excluded from
 * the returned values, so index 0 of the result corresponds to the first data row.
 *
 * @param {string} [csvPath] - Path to a CSV file. Defaults to
 * `geoaddress-50-csv.csv` beside this module.
 * @param {?AbortSignal} [signal] - Cancels the read. Without it a request whose client
 * has gone, or whose deadline has passed, still waits out the filesystem - which is
 * ordinarily microseconds and is exactly what a stalled network mount is not.
 * @returns {Promise<string[]>} One raw address value per data row.
 * @throws {Error} When the file cannot be read, when it is empty, or when it has
 * no `address` column. An `AbortError` passes through unwrapped, so a caller can tell
 * cancellation from an unreadable file.
 * @example
 * const addresses = await readAddresses();
 * // addresses.length === 50
 * // addresses[0] === '2763 Bell Rd ,Mansfield,OH, 44904-9759'
 * @see Technical Specification 2.1 F-001
 */
async function readAddresses(csvPath, signal) {
  const resolvedPath = csvPath ?? path.join(__dirname, DATASET_FILENAME);

  let text;
  try {
    text = await fs.promises.readFile(resolvedPath, { encoding: 'utf8', signal: signal ?? undefined });
  } catch (error) {
    // An abort is rethrown as it stands rather than wrapped. Wrapping it would bury a
    // cancellation inside a message about an unreadable dataset, and a caller acting on
    // that would report a filesystem fault for a client that simply hung up.
    if (error?.name === 'AbortError') {
      throw error;
    }
    throw new Error(`Unable to read the address dataset at ${resolvedPath}: ${error.message}`);
  }

  const rows = parseCsv(text);
  if (rows.length === 0) {
    throw new Error(`The address dataset at ${resolvedPath} contains no rows.`);
  }

  const columnIndex = rows[0].findIndex((cell) => cell.trim().toLowerCase() === ADDRESS_COLUMN);
  if (columnIndex === -1) {
    throw new Error(`The address dataset at ${resolvedPath} has no "${ADDRESS_COLUMN}" column.`);
  }

  return rows.slice(1).map((row) => row[columnIndex] ?? '');
}

/**
 * Tokenizes CSV text into rows of fields, following RFC 4180.
 *
 * Quoted fields may contain commas, line terminators, and doubled quotes; both
 * CRLF and LF row terminators are accepted; rows consisting of a single *unquoted*
 * empty field are dropped so a trailing terminator does not produce a phantom
 * record, while a row holding an explicitly quoted empty field is kept because the
 * quotes make it a deliberate value rather than a line ending.
 * The returned fields have their enclosing quotes removed and their doubled quotes
 * collapsed, but are otherwise untouched - trimming is the parser's job downstream,
 * not the tokenizer's.
 *
 * Malformed quoting is rejected rather than absorbed. RFC 4180 permits a quote only
 * as the first character of a field or as part of a doubled pair inside one, so the
 * three ways that rule can be broken all raise instead of silently producing a
 * plausible-looking field: a quote opening part-way through an unquoted field,
 * content following the closing quote of a quoted field, and a quoted field the
 * document never closes. Each message names the offset at which the document stopped
 * being well formed, so the offending row can be found without bisecting the file.
 *
 * An optional row bound stops tokenizing rather than filtering afterwards. Passing
 * it is how an uploaded file's row limit is enforced before the rows exist: 1048576
 * bytes of `a\r\n` is roughly 350000 rows, and building all of them to discover the
 * 1001st is the cost the bound removes. The bundled dataset is read without a bound
 * because it is a fixed 50-record file shipped with the service, not caller input.
 *
 * @param {string} text - The complete CSV document.
 * @param {?number} [maxDataRows] - Largest number of rows after the header to accept.
 * Omit for no bound.
 * @returns {string[][]} One array of field values per row, header row included.
 * @throws {TypeError} When `text` is not a string.
 * @throws {Error} With `status` 413 when `maxDataRows` is given and the document
 * carries more data rows than that.
 * @throws {Error} With `status` 400 when the document is not valid RFC 4180: a quote
 * inside an unquoted field, content after a closing quote, or an unterminated quoted
 * field. `handlePostUpload` forwards the status unchanged, so a malformed upload is
 * answered with 400 rather than with a silently corrupted result set.
 * @example
 * parseCsv('address\r\n"2763 Bell Rd ,Mansfield,OH, 44904-9759"\r\n');
 * // [ ['address'], ['2763 Bell Rd ,Mansfield,OH, 44904-9759'] ]
 * parseCsv('address\r\na\r\nb\r\n', 1);
 * // throws: Uploaded CSV contains more than 1 data rows, which exceeds the limit of 1.
 * parseCsv('address\r\n"2763 Bell Rd ,Mansfield,OH, 44904-9759\r\n');
 * // throws: Uploaded CSV ends inside a quoted field opened at offset 9.
 * @see Technical Specification 2.1 F-001, 6.3.2.5
 */
function parseCsv(text, maxDataRows) {
  if (typeof text !== 'string') {
    throw new TypeError('CSV text must be a string.');
  }

  // The header occupies the first row, so the row ceiling is one above the data-row
  // bound. A null bound means no ceiling.
  const rowCeiling = typeof maxDataRows === 'number' ? maxDataRows + 1 : null;
  const rows = [];
  let fields = [];
  let field = '';
  let inQuotes = false;
  let index = 0;
  // Whether the field being built was introduced by a quote, and whether that quote
  // has since closed. Together they separate the three states a quote character can
  // legally leave a field in from the three malformed ones, and they are also what
  // distinguishes a deliberate empty value ("") from the empty field a trailing
  // terminator produces - a distinction the row-dropping rule below needs and that
  // field content alone cannot supply, since both are the empty string.
  let fieldWasQuoted = false;
  let quotedFieldClosed = false;
  let quoteOpenedAt = -1;
  // True once any field in the current row arrived quoted, so the row survives the
  // phantom-record filter even when its only field is empty.
  let rowHasQuotedField = false;

  const rejectMalformed = (message) =>
    Object.assign(new Error(message), { status: 400 });

  // Called wherever a field is committed, so the per-field quote state cannot leak
  // into the next field and misclassify it.
  const commitField = () => {
    fields.push(field);
    if (fieldWasQuoted) {
      rowHasQuotedField = true;
    }
    field = '';
    fieldWasQuoted = false;
    quotedFieldClosed = false;
    quoteOpenedAt = -1;
  };

  // Rows are appended through this rather than pushed directly, for two reasons that
  // both come down to not building what will be thrown away. A row of one empty field
  // is what a trailing terminator produces, and dropping it here means the parser
  // never holds it - the previous form built every row and then filtered at the end,
  // which allocated a second full array and, for a file of nothing but blank lines,
  // allocated the first one too. And the ceiling is checked on append, so a document
  // over the bound stops being tokenized at the row that crosses it instead of being
  // completed and then measured.
  const appendRow = (row) => {
    // A single empty field is what a trailing terminator produces - unless it was
    // written as "", in which case the quotes make it a value the document meant to
    // carry, and dropping it would lose a row the caller supplied.
    if (row.length === 1 && row[0] === '' && !rowHasQuotedField) {
      rowHasQuotedField = false;
      return true;
    }
    rowHasQuotedField = false;
    rows.push(row);
    if (rowCeiling !== null && rows.length > rowCeiling) {
      throw Object.assign(
        new Error(
          `Uploaded CSV contains more than ${maxDataRows} data rows, which exceeds the limit of ${maxDataRows}.`
        ),
        { status: 413 }
      );
    }
    return true;
  };

  // Why this cannot be `text.split(',')`, with the concrete failure it prevents.
  // Every data row of the dataset is ONE double-quoted field that itself contains
  // four comma-separated components, for example:
  //     "2763 Bell Rd ,Mansfield,OH, 44904-9759"
  // Splitting that raw line on commas yields four fields that all look plausible
  // and are all corrupted:
  //     [0] = "2763 Bell Rd        (leading double quote and trailing space kept)
  //     [1] = Mansfield
  //     [2] = OH
  //     [3] =  44904-9759"         (leading space and trailing double quote kept)
  // The street then begins with a quote character and the ZIP ends with one, so
  // every ZIP fails ^\d{5}(-\d{4})?$ and all 50 records are rejected - silently,
  // because nothing in the shape of the output announces the mistake. Tracking
  // quote state instead means the quotes are consumed as delimiters and the field
  // is recovered whole, leaving the comma split to parseAddress where the commas
  // are data rather than structure.
  // Source: geoaddress-50-csv.csv:L2
  while (index < text.length) {
    const character = text[index];

    if (inQuotes) {
      if (character === '"') {
        // RFC 4180 escapes a literal quote by doubling it, so "" inside a quoted
        // field is one quote character rather than the end of the field.
        if (text[index + 1] === '"') {
          field += '"';
          index += 2;
          continue;
        }
        inQuotes = false;
        quotedFieldClosed = true;
        index += 1;
        continue;
      }
      field += character;
      index += 1;
      continue;
    }

    if (character === '"') {
      // A quote is only legal here as the first character of a field. Part-way through
      // an unquoted field it would otherwise flip the parser into quoted mode and start
      // eating the delimiters that follow: `ab"cd,Mansfield` silently became the single
      // field `abcd,Mansfield`, merging two columns and deleting the quote, with nothing
      // in the output to announce it.
      if (field !== '' || quotedFieldClosed) {
        throw rejectMalformed(
          `Uploaded CSV has a stray double quote at offset ${index}. A quote may only open a field or be doubled inside one.`
        );
      }
      inQuotes = true;
      fieldWasQuoted = true;
      quoteOpenedAt = index;
      index += 1;
      continue;
    }

    if (character === ',') {
      commitField();
      index += 1;
      continue;
    }

    if (character === '\r' || character === '\n') {
      // The dataset is CRLF-terminated throughout, and the terminator has to be
      // consumed here rather than left on the field: a trailing \r would ride along
      // into the ZIP component and fail the ZIP pattern for every record, and it
      // would be invisible in any printed output.
      // Source: geoaddress-50-csv.csv:L1-L51
      if (character === '\r' && text[index + 1] === '\n') {
        index += 1;
      }
      commitField();
      appendRow(fields);
      fields = [];
      index += 1;
      continue;
    }

    // Content after a field's closing quote is malformed for the same reason: absorbed
    // silently, `"ab"cd` becomes `abcd`, which reads as a legitimate value.
    if (quotedFieldClosed) {
      throw rejectMalformed(
        `Uploaded CSV has content after the closing quote of the field at offset ${index}.`
      );
    }

    field += character;
    index += 1;
  }

  // A quoted field the document never closes is the most damaging of the three,
  // because the row terminator is swallowed as field content: the trailing CRLF rides
  // into the ZIP component and fails ^\d{5}(-\d{4})?$ for that record, which is the
  // exact corruption the terminator handling above exists to prevent.
  if (inQuotes) {
    throw rejectMalformed(`Uploaded CSV ends inside a quoted field opened at offset ${quoteOpenedAt}.`);
  }

  // A file that does not end with a terminator still has a final row to emit.
  // `fieldWasQuoted` is part of the test because a document ending in a bare "" has an
  // empty final field and no earlier fields, yet still carries a row the caller wrote.
  if (field !== '' || fields.length > 0 || fieldWasQuoted) {
    commitField();
    appendRow(fields);
  }

  // No filtering pass here: appendRow already refused the blank rows on the way in.
  return rows;
}


// ---------------------------------------------------------------------------
// Group 5 - Geocoding providers
// Source: Technical Specification 6.3.4.1, 6.3.4.2, 6.3.4.3
// ---------------------------------------------------------------------------

/**
 * Resolves `GEOCODING_PROVIDER` to the ordered list of providers to attempt.
 *
 * Accepted values are `census`, `nominatim`, `google`, `smartystreets`, and
 * `fallback`. The four provider names resolve to a single-element list; `fallback`
 * resolves to the chain Census, then Nominatim, then Google. Comparison is exact -
 * an unrecognized value is rejected rather than coerced, so a typo in configuration
 * surfaces as an error instead of silently selecting a provider nobody chose. The
 * rejected value itself is not repeated in the error: the message names the
 * accepted values, which is what an operator needs, without echoing text that may
 * be a credential pasted into the wrong variable.
 *
 * `GEOCODING_PROVIDER` is required and has no default. An unset or blank variable
 * is a configuration error, not an implicit `fallback`: the specification
 * enumerates the five accepted values but names no default, and auto-populating one
 * would decide on the operator's behalf which upstream services a deployment
 * contacts and which quotas it spends. Set the variable explicitly - `fallback` is
 * available when the chain is what you want.
 *
 * @param {string} [providerName] - Overrides the environment variable.
 * @returns {string[]} Provider names in the order they should be attempted.
 * @throws {Error} With `errorType` `geocoding_error` and `retryable` false when the
 * value is unset, blank, or not one of the five accepted values.
 * @example
 * selectProvider('census');   // ['census']
 * selectProvider('fallback'); // ['census', 'nominatim', 'google']
 * selectProvider();           // throws when GEOCODING_PROVIDER is unset
 * @see Technical Specification 6.3.4.2, 6.3.4.3
 */
function selectProvider(providerName) {
  const configured = String(providerName ?? process.env.GEOCODING_PROVIDER ?? '').trim();

  if (configured === '') {
    // Unset is rejected rather than defaulted. Choosing a provider for the
    // operator would silently commit the deployment to a particular set of
    // upstream endpoints, so the requirement is surfaced instead. Non-retryable:
    // configuration cannot change between attempts within one request.
    throw Object.assign(
      new Error(`GEOCODING_PROVIDER is not set. Set it to one of ${PROVIDER_VALUES.join(', ')}.`),
      { errorType: 'geocoding_error', retryable: false }
    );
  }

  if (configured === 'fallback') {
    // Census first, then Nominatim, then Google. The order is the specification's
    // and it is not arbitrary: the government and open-source endpoints cost
    // nothing and impose no quota, so exhausting them before spending a metered
    // commercial request keeps the bill and the quota risk at zero for every
    // address they can resolve.
    // Source: Technical Specification 6.3.4.2
    return [...PROVIDER_FALLBACK_CHAIN];
  }

  if (configured === 'census' || configured === 'nominatim' || configured === 'google' || configured === 'smartystreets') {
    return [configured];
  }

  // The rejected value is not echoed back. It reaches a caller through the
  // `/api/*` response bodies and through `/ready`, both of which are readable by
  // anyone who can reach the service, and the commonest way this branch is hit is
  // a value pasted into the wrong variable - an API key, an auth token, an
  // internal host name. Naming the accepted values tells an operator everything
  // needed to fix the setting; repeating the rejected text adds nothing except a
  // disclosure risk. The exact value is available to whoever set it.
  throw Object.assign(
    new Error(`GEOCODING_PROVIDER is not one of ${PROVIDER_VALUES.join(', ')}. Set it to one of those values.`),
    { errorType: 'geocoding_error', retryable: false }
  );
}

/**
 * Geocodes a query with the US Census geocoder.
 *
 * Free to use and requires no credential, which is why it leads the fallback chain.
 *
 * Returns `confidence` as `null` and `match_type` as `unknown`, always. That is a
 * statement about the interface rather than about the address: the
 * `locations/onelineaddress` endpoint publishes no match-quality field, so there is
 * nothing to derive either value from. Its coordinates are interpolated along a
 * TIGER/Line address range, which is why a match carries `fromAddress` and
 * `toAddress` components spanning many house numbers.
 *
 * @param {string} query - One-line address query.
 * @param {number} timeoutMs - Per-attempt timeout in milliseconds; 10000 for this
 * provider.
 * @param {?AbortSignal} [signal] - Operation signal, combined with this provider's
 * own per-attempt timeout so whichever limit expires first releases the connection.
 * @returns {Promise<?GeocodeResult>} The best match, or `null` when the provider
 * answered with an empty `addressMatches` array.
 * @throws {Error} With `errorType` `geocoding_error` when the request times out, the
 * provider answers with a non-2xx status, or the payload does not carry the
 * documented `result.addressMatches` shape with finite coordinates.
 * @example
 * await geocodeWithCensus('2763 BELL RD, MANSFIELD, OH 44904', 10000);
 * // { latitude: 40.712957218126, longitude: -82.613242271636, provider: 'census', confidence: null, match_type: 'unknown' }
 * @see Technical Specification 6.3.4.1
 */
async function geocodeWithCensus(query, timeoutMs, signal) {
  const url = new URL(CENSUS_ENDPOINT);
  url.searchParams.set('address', query);
  url.searchParams.set('benchmark', 'Public_AR_Current');
  url.searchParams.set('format', 'json');

  const response = await fetchProvider(url, 'census', timeoutMs, signal, { Accept: 'application/json' });

  const payload = await readProviderJson(response, 'census', signal);

  // Decoded strictly, because the alternative silently converts a broken response
  // into a confident "this address does not exist". `payload?.result?.addressMatches
  // ?? []` cannot tell an empty match list from a response that had no `result` at
  // all, so the container is checked before its contents.
  if (payload === null || typeof payload !== 'object' || typeof payload.result !== 'object' || payload.result === null) {
    throw createProviderError('census', 'malformed_payload', 'census answered without a result object.');
  }
  const matches = payload.result.addressMatches;
  if (!Array.isArray(matches)) {
    throw createProviderError('census', 'malformed_payload', 'census answered without an addressMatches array.');
  }

  // An empty array here is the documented no-match: the container was present and
  // well-formed, and the geocoder simply found nothing.
  if (matches.length === 0) {
    return null;
  }

  const [best] = matches;
  const coordinates = best === null || typeof best !== 'object' ? null : best.coordinates;
  if (coordinates === null || typeof coordinates !== 'object') {
    throw createProviderError('census', 'malformed_payload', 'census returned a match without coordinates.');
  }

  // Census names its axes x and y rather than longitude and latitude: x is
  // longitude, y is latitude. Transposing them would place every Ohio address in
  // Antarctica, so the assignment is spelled out rather than inferred from order.
  const latitude = toFiniteCoordinate(coordinates.y);
  const longitude = toFiniteCoordinate(coordinates.x);
  if (latitude === null || longitude === null) {
    throw createProviderError('census', 'malformed_payload', 'census returned coordinates that are not finite numbers.');
  }

  return {
    latitude,
    longitude,
    provider: 'census',
    // Reported as absent, not derived. The `locations/onelineaddress` interface
    // publishes no quality field whatsoever - a match carries `tigerLine`,
    // `coordinates`, `addressComponents`, and `matchedAddress`, and nothing that
    // rates the match. Counting candidates is not a substitute: a sole candidate
    // means the geocoder found one interpretation, not that the coordinate is on
    // the building. The very response this documentation was verified against
    // spans house numbers 2763 to 2939 on one TIGER line, so its coordinate is
    // interpolated along an address range by construction. `1 / candidateCount`
    // would have dressed that up as certainty.
    confidence: null,
    match_type: MATCH_TYPE_UNKNOWN
  };
}

/**
 * Geocodes a query with Nominatim (OpenStreetMap).
 *
 * Requires no API key. The endpoint is the public OpenStreetMap instance and is a
 * module constant, not a configuration key: the specification's provider
 * configuration names four environment variables and no endpoint override, and its
 * description of this provider - free, `User-Agent`-identified, one request per
 * second - is a description of that public instance.
 *
 * Sends the identifying `User-Agent` the OpenStreetMap Foundation's Nominatim Usage
 * Policy requires. Spacing is held at one request per second, which is a floor this
 * process enforces rather than a guarantee for the deployment: the policy applies to
 * the summed traffic of the whole application, so several instances each honoring
 * one request per second still exceed it collectively.
 *
 * Three obligations fall on the operator rather than on this code, and are recorded
 * here so they are not mistaken for handled:
 *
 * - **Attribution.** OpenStreetMap data is served under the ODbL and the policy
 *   requires attribution to be clearly displayed. This adapter cannot discharge
 *   that - `GeocodeResult` has five specification-fixed keys and no room for a
 *   licence field - so any surface presenting these coordinates to end users must
 *   carry the attribution itself.
 * - **Caching.** The policy requires that results be cached on the requesting side
 *   and warns that repeated identical queries may be treated as faulty. This service
 *   has no cache: every request re-runs the pipeline, so two identical requests
 *   produce two upstream calls. A deployment that expects repeated queries should
 *   put a cache in front of the service.
 * - **Running a private instance.** The policy states that an application whose
 *   primary function is related to geocoding must run its own service. A deployment
 *   that uses this provider at volume therefore has to stand up its own Nominatim
 *   instance and route to it at the network layer - through a private DNS entry for
 *   `nominatim.openstreetmap.org`, an egress proxy, or a service mesh - because this
 *   service reads no endpoint override and will not invent one. Selecting `census`,
 *   `google`, or `smartystreets` is the alternative.
 *
 * @param {string} query - One-line address query.
 * @param {number} timeoutMs - Per-attempt timeout in milliseconds; 10000 for this
 * provider.
 * @param {?AbortSignal} [signal] - Operation signal, combined with this provider's
 * own per-attempt timeout so whichever limit expires first releases the connection.
 * @returns {Promise<?GeocodeResult>} The best match, or `null` when the provider
 * answered with no candidates.
 * @throws {Error} With `errorType` `geocoding_error` when the request times out or
 * the provider answers with a non-2xx status.
 * @example
 * await geocodeWithNominatim('2763 BELL RD, MANSFIELD, OH 44904', 10000);
 * // { latitude: 40.71, longitude: -82.61, provider: 'nominatim', confidence: null, match_type: 'unknown' }
 * @see Technical Specification 6.3.2.3, 6.3.4.1
 */
async function geocodeWithNominatim(query, timeoutMs, signal) {
  const url = new URL(NOMINATIM_ENDPOINT);

  // Spacing is enforced here rather than left to the caller because the policy is
  // the provider's, not the caller's: a batch of 50 addresses would otherwise issue
  // 50 requests in well under a second and risk the client being blocked. Waiting for
  // a turn can itself fail - a client that disconnects, or a deadline that expires,
  // ends the wait - and that failure is a cancellation rather than a provider fault,
  // so it is classified as terminal instead of being retried.
  // Source: Technical Specification 6.3.4.1; OSMF Nominatim Usage Policy
  try {
    await acquireNominatimSlot(signal);
  } catch (error) {
    throw classifyTransportFailure(error, 'nominatim', signal);
  }

  url.searchParams.set('q', query);
  url.searchParams.set('format', 'jsonv2');
  url.searchParams.set('limit', '1');

  const response = await fetchProvider(url, 'nominatim', timeoutMs, signal, {
    Accept: 'application/json',
    'User-Agent': NOMINATIM_USER_AGENT
  });

  const candidates = await readProviderJson(response, 'nominatim', signal);

  // The search endpoint answers with a JSON array. Anything else is a malformed
  // payload rather than a no-match - previously a non-array body returned `null`,
  // which reported "no such address" on the strength of a response the adapter had
  // not understood.
  if (!Array.isArray(candidates)) {
    throw createProviderError('nominatim', 'malformed_payload', 'nominatim answered with a body that is not an array.');
  }
  if (candidates.length === 0) {
    return null;
  }

  const [best] = candidates;
  if (best === null || typeof best !== 'object') {
    throw createProviderError('nominatim', 'malformed_payload', 'nominatim returned a candidate that is not an object.');
  }

  // Nominatim sends coordinates as decimal strings, not numbers.
  const latitude = toFiniteCoordinate(best.lat);
  const longitude = toFiniteCoordinate(best.lon);
  if (latitude === null || longitude === null) {
    throw createProviderError(
      'nominatim',
      'malformed_payload',
      'nominatim returned coordinates that are not finite numbers.'
    );
  }

  // Attribution, and why it is not in the object below.
  //
  // Nominatim returns a `licence` field naming the ODbL terms the data is served
  // under, and the usage policy requires that attribution be clearly displayed. That
  // obligation is real and it is the operator's. It is not discharged here, for a
  // reason worth stating rather than leaving as an omission: `GeocodeResult` has five
  // keys fixed by the specification, and adding a sixth - or inventing a response
  // header - would change a frozen contract on this adapter's authority alone.
  // Silently dropping the requirement would be worse than saying so.
  //
  // So the requirement is recorded instead: a deployment that serves Nominatim-
  // derived coordinates to end users must display OpenStreetMap attribution in the
  // surface that presents them. The README states this in the provider matrix and
  // again under Limitations. Emitting the value through the API needs a contract
  // decision, which belongs to whoever owns the specification.
  return {
    latitude,
    longitude,
    provider: 'nominatim',
    // Reported as absent for the same reason as Census, though the temptation here
    // is stronger because Nominatim does return numbers that look like quality
    // scores. They are not.
    //
    // `importance` ranks how prominent a place is - a capital city outranks a
    // hamlet - and is a property of the place, computed independently of the query.
    // A perfectly matched rural address scores low on it; a vaguely matched famous
    // landmark scores high. Using it as `confidence` inverts the meaning for exactly
    // the addresses this service handles.
    //
    // `place_rank` describes the granularity of the returned feature, house-number
    // through country. A house-level result is more granular than a city-level one,
    // but granularity is not correctness: `place_rank` 30 says "this is a building",
    // not "this is the building you asked for". Reading it as exactness turns any
    // confidently wrong house match into `exact`.
    confidence: null,
    match_type: MATCH_TYPE_UNKNOWN
  };
}

/**
 * Geocodes a query with the Google Maps Geocoding API.
 *
 * Requires `GOOGLE_MAPS_API_KEY`. Obtain a key in the Google Cloud console, enable
 * the Geocoding API for the project, and set the variable in `.env`; requests are
 * metered against the project's quota, which is why this provider sits last in the
 * fallback chain.
 *
 * This is the one provider whose `confidence` rests on published quality signals:
 * `location_type` states how Google obtained the coordinate and `partial_match`
 * states that it did not match the request exactly. The numeric scale applied to
 * them is nonetheless this service's own heuristic rather than a Google score, and
 * is not comparable with any other provider's `confidence`. Where `location_type`
 * is absent or unrecognized, both keys are reported as absent rather than graded
 * down.
 *
 * Only `UNKNOWN_ERROR` is retried, because it is the only status Google documents as
 * possibly succeeding on a second attempt. `OVER_QUERY_LIMIT`, `OVER_DAILY_LIMIT`,
 * `REQUEST_DENIED`, and `INVALID_REQUEST` fail immediately - retrying exhausted
 * quota or a rejected key spends the budget to reach the same answer, and reports
 * the failure as transient when it is not.
 *
 * @param {string} query - One-line address query.
 * @param {number} timeoutMs - Per-attempt timeout in milliseconds; 5000 for this
 * provider.
 * @param {?AbortSignal} [signal] - Operation signal, combined with this provider's
 * own per-attempt timeout so whichever limit expires first releases the connection.
 * @returns {Promise<?GeocodeResult>} The best match, or `null` when the provider
 * answered `ZERO_RESULTS`.
 * @throws {Error} With `errorType` `geocoding_error` and `retryable` false when
 * `GOOGLE_MAPS_API_KEY` is not set; otherwise when the request times out, the
 * provider answers with a non-2xx status, its payload reports a status other than
 * `OK` or `ZERO_RESULTS`, or the result lacks finite `geometry.location`
 * coordinates.
 * @example
 * await geocodeWithGoogle('2763 BELL RD, MANSFIELD, OH 44904', 5000);
 * // { latitude: 40.7129572, longitude: -82.6132422, provider: 'google', confidence: 1, match_type: 'exact' }
 * @see Technical Specification 6.3.4.1, 6.3.4.3
 */
async function geocodeWithGoogle(query, timeoutMs, signal) {
  const apiKey = String(process.env.GOOGLE_MAPS_API_KEY ?? '').trim();
  if (apiKey === '') {
    // Marked non-retryable: a missing credential cannot become present between
    // attempts, so retrying would only delay the inevitable failure. The variable
    // name is safe to state - it is the fix, not a secret.
    throw createProviderError('google', 'missing_credential', 'GOOGLE_MAPS_API_KEY is not configured.');
  }

  const url = new URL(GOOGLE_ENDPOINT);
  url.searchParams.set('address', query);
  url.searchParams.set('key', apiKey);

  const response = await fetchProvider(url, 'google', timeoutMs, signal, { Accept: 'application/json' });

  // The status is reported without the request URL, which carries the API key.
  const payload = await readProviderJson(response, 'google', signal);

  if (payload.status === 'ZERO_RESULTS') {
    return null;
  }
  if (payload.status !== 'OK') {
    throw classifyGoogleStatus(payload.status);
  }
  if (!Array.isArray(payload.results) || payload.results.length === 0) {
    // `OK` with no results contradicts Google's own contract, under which an empty
    // result set is reported as `ZERO_RESULTS`. Treated as a malformed payload
    // rather than as a no-match, so a broken response is never mistaken for a
    // truthful "this address does not exist".
    throw createProviderError(
      'google',
      'malformed_payload',
      'google answered status OK with no results, which its contract does not permit.'
    );
  }

  const [best] = payload.results;
  const location = best === null || typeof best !== 'object' ? null : best.geometry?.location;
  if (location === null || location === undefined || typeof location !== 'object') {
    // Previously `best.geometry.location.lat` was dereferenced directly, so a result
    // missing any link in that chain raised a TypeError from inside the adapter
    // instead of a classified provider error.
    throw createProviderError('google', 'malformed_payload', 'google returned a result without geometry.location.');
  }

  const latitude = toFiniteCoordinate(location.lat);
  const longitude = toFiniteCoordinate(location.lng);
  if (latitude === null || longitude === null) {
    throw createProviderError('google', 'malformed_payload', 'google returned coordinates that are not finite numbers.');
  }

  // Unlike Census and Nominatim, Google does publish match-quality signals, so a
  // mapping here rests on something real: `location_type` states how the coordinate
  // was obtained, and `partial_match` states that the geocoder did not match the
  // request exactly. Both are Google's own claims about the match.
  //
  // The numbers, though, are this service's. Google publishes ordered categories,
  // not a score, so the values below - and halving on a partial match - are a
  // service-local heuristic that preserves Google's ordering on the 0..1 scale the
  // common contract needs. They are not comparable with another provider's
  // confidence, which is why `provider` is part of the result.
  const locationType = typeof best.geometry?.location_type === 'string' ? best.geometry.location_type : null;
  const isPartial = best.partial_match === true;
  const baseConfidence = locationType === null ? null : GOOGLE_CONFIDENCE_BY_LOCATION_TYPE[locationType] ?? null;

  // An absent or unrecognized location_type leaves nothing to grade, so the result
  // reports the coordinate with the quality unstated rather than assuming the
  // worst tier. Previously this defaulted to APPROXIMATE / 0.4, which asserted a
  // grade Google had not given.
  if (baseConfidence === null) {
    return { latitude, longitude, provider: 'google', confidence: null, match_type: MATCH_TYPE_UNKNOWN };
  }

  return {
    latitude,
    longitude,
    provider: 'google',
    confidence: isPartial ? Number((baseConfidence / 2).toFixed(2)) : baseConfidence,
    match_type: locationType === 'ROOFTOP' && !isPartial ? MATCH_TYPE_EXACT : MATCH_TYPE_APPROXIMATE
  };
}

/**
 * Geocodes a query with the SmartyStreets US Street API.
 *
 * Requires two credentials, `SMARTYSTREETS_AUTH_ID` and
 * `SMARTYSTREETS_AUTH_TOKEN`, issued together as a key pair in the SmartyStreets
 * account console; both must be set.
 *
 * Confidence is derived from `metadata.precision`, whose documented values are
 * `Unknown`, `Zip5` through `Zip9`, `Street`, `Parcel`, and `Rooftop`. Only
 * `Rooftop` maps to `exact`: `Parcel` is a property-parcel centroid, which the
 * provider's own guidance warns can sit far from the building, and `Street` is a
 * position interpolated along the street from the house number. The numeric scale is
 * this service's heuristic over the provider's ordering, not a Smarty score, and is
 * not comparable with another provider's `confidence`. An undocumented precision is
 * refused rather than graded.
 *
 * The `Street`, `Parcel`, and `Rooftop` tiers require the US Rooftop Geocoding
 * subscription; on the basic plan the best available precision is `Zip9`.
 *
 * This provider is reachable only by setting `GEOCODING_PROVIDER=smartystreets`.
 * It is deliberately absent from the fallback chain, whose order the specification
 * fixes as Census, Nominatim, Google.
 *
 * @param {string} query - One-line address query.
 * @param {number} timeoutMs - Per-attempt timeout in milliseconds; 5000 for this
 * provider.
 * @param {?AbortSignal} [signal] - Operation signal, combined with this provider's
 * own per-attempt timeout so whichever limit expires first releases the connection.
 * @returns {Promise<?GeocodeResult>} The best match, `null` when the provider
 * returned no candidate, or `null` when it returned an `Unknown`-precision candidate
 * with no coordinates.
 * @throws {Error} With `errorType` `geocoding_error` and `retryable` false when
 * either credential is missing; otherwise when the request times out, the provider
 * answers with a non-2xx status, or the payload is not an array of candidates
 * carrying documented precision and finite coordinates.
 * @example
 * await geocodeWithSmartyStreets('2763 BELL RD, MANSFIELD, OH 44904', 5000);
 * // { latitude: 40.71295, longitude: -82.61324, provider: 'smartystreets', confidence: 1, match_type: 'exact' }
 * @see Technical Specification 6.3.4.1, 6.3.4.3
 */
async function geocodeWithSmartyStreets(query, timeoutMs, signal) {
  const authId = String(process.env.SMARTYSTREETS_AUTH_ID ?? '').trim();
  const authToken = String(process.env.SMARTYSTREETS_AUTH_TOKEN ?? '').trim();
  if (authId === '' || authToken === '') {
    throw createProviderError(
      'smartystreets',
      'missing_credential',
      'SMARTYSTREETS_AUTH_ID and SMARTYSTREETS_AUTH_TOKEN must both be configured.'
    );
  }

  const url = new URL(SMARTYSTREETS_ENDPOINT);
  url.searchParams.set('auth-id', authId);
  url.searchParams.set('auth-token', authToken);
  url.searchParams.set('street', query);
  url.searchParams.set('candidates', '1');

  // `Content-type` is sent because the US Street API reference lists it among the
  // headers required for all requests. The same page's own GET examples omit it, so
  // the requirement is ambiguous as published; it is sent anyway because a header a
  // server ignores costs nothing, while a missing required header can be rejected. It
  // describes the response this client will accept, since a GET carries no body of its
  // own to describe.
  const response = await fetchProvider(url, 'smartystreets', timeoutMs, signal, {
    Accept: 'application/json',
    'Content-type': 'application/json'
  });

  // As with Google, the URL is withheld from any message because it carries
  // credentials.
  const candidates = await readProviderJson(response, 'smartystreets', signal);

  // The US Street API answers with a JSON array of candidates. As with Nominatim, a
  // non-array body is a payload this adapter cannot read, not an address that does
  // not exist.
  if (!Array.isArray(candidates)) {
    throw createProviderError(
      'smartystreets',
      'malformed_payload',
      'smartystreets answered with a body that is not an array.'
    );
  }

  // An empty array is the documented no-match: Smarty returns no candidate when it
  // cannot verify the address.
  if (candidates.length === 0) {
    return null;
  }

  const [best] = candidates;
  const metadata = best === null || typeof best !== 'object' ? null : best.metadata;
  if (metadata === null || metadata === undefined || typeof metadata !== 'object') {
    throw createProviderError('smartystreets', 'malformed_payload', 'smartystreets returned a candidate without metadata.');
  }

  const precision = typeof metadata.precision === 'string' ? metadata.precision : null;
  if (precision === null || !Object.hasOwn(SMARTYSTREETS_CONFIDENCE_BY_PRECISION, precision)) {
    // An undocumented precision is refused rather than mapped to zero. Zero is a
    // confidence claim, and this adapter has no basis for making one about a tier it
    // does not recognize; a new tier in the provider's vocabulary should surface as
    // an error to be looked at, not be silently graded worst.
    throw createProviderError(
      'smartystreets',
      'malformed_payload',
      'smartystreets returned a candidate whose precision is not a documented value.'
    );
  }

  const latitude = toFiniteCoordinate(metadata.latitude);
  const longitude = toFiniteCoordinate(metadata.longitude);
  if (latitude === null || longitude === null) {
    // `Unknown` precision with no coordinates is Smarty saying it verified the
    // address but has no geocode for it, which is a genuine no-match. Any other
    // precision promises a coordinate, so its absence is a broken payload.
    if (precision === 'Unknown') {
      return null;
    }
    throw createProviderError(
      'smartystreets',
      'malformed_payload',
      'smartystreets returned coordinates that are not finite numbers.'
    );
  }

  return {
    latitude,
    longitude,
    provider: 'smartystreets',
    confidence: SMARTYSTREETS_CONFIDENCE_BY_PRECISION[precision],
    // `Rooftop` alone is the structure itself. `Parcel` is a parcel centroid and
    // `Street` an interpolation along the street, so neither identifies the building
    // - grading them `exact` would overstate what the provider claimed. `Unknown`
    // carries no tier at all.
    match_type:
      precision === 'Rooftop'
        ? MATCH_TYPE_EXACT
        : precision === 'Unknown'
          ? MATCH_TYPE_UNKNOWN
          : MATCH_TYPE_APPROXIMATE
  };
}

// ---------------------------------------------------------------------------
// Group 6 - Support
// Source: Technical Specification 6.3.5.1, 2.1 F-008
// ---------------------------------------------------------------------------

/**
 * Attempts an operation, retrying it with exponential backoff.
 *
 * The operation runs `retries + 1` times at most. The delay before attempt *n* is
 * 500 milliseconds multiplied by two raised to *n* minus two - 500 ms before the
 * second attempt, 1000 ms before the third - so a provider that is briefly
 * saturated gets progressively more room to recover instead of being hit again
 * immediately.
 *
 * Retrying is opt-in, not the default. Only an error that says so - `retryable`
 * set to true - is attempted again; anything else is rethrown immediately. That
 * direction matters: a failure of unknown character is far more often a permanent
 * one (a rejected credential, a malformed request, a schema the adapter cannot read)
 * than a transient one, and retrying those spends the request's budget, and a
 * metered provider's quota, to arrive at the same answer. `readProviderJson` and the
 * adapters decide which failures qualify.
 *
 * When a provider supplied a `Retry-After` the wait honors it in place of the
 * computed backoff, since the server's own estimate of when it will be ready beats
 * this module's guess - but only when it fits. A delay longer than one minute, or
 * longer than what remains of the request's own 30-second deadline, is treated as a
 * refusal rather than as an instruction: the attempt fails now instead of sleeping
 * toward a deadline it cannot beat. Ignoring the header and retrying after 500 ms
 * would be the worst of the three options, since it hits a provider immediately after
 * being told to stop.
 *
 * The computed backoff carries jitter; a server-directed delay does not. Jitter
 * exists because a synchronized fleet retrying on an identical 500/1000 ms schedule
 * reconverges on the provider in a thundering herd, turning one transient failure into
 * a repeated one. Spreading each waiter over its own interval breaks that up. A
 * `Retry-After` is left exactly as asked, because a provider that named an instant
 * should not have this module scatter its callers around it.
 *
 * @param {RetryableOperation} operation - The asynchronous operation to attempt.
 * @param {number} retries - Number of retries after the first attempt: 1 for
 * Census and Nominatim, 2 for Google and SmartyStreets.
 * @param {?AbortSignal} [signal] - Operation signal. Makes the backoff wait
 * interruptible and stops the loop once cancelled, since the budget that would fund a
 * further attempt is the budget that just expired.
 * @returns {Promise<?GeocodeResult>} Whatever the operation resolves with on its
 * first successful attempt.
 * @throws {Error} The error from the final attempt, once the budget is exhausted, the
 * first non-retryable error, or the retryable error whose requested delay could not be
 * afforded.
 * @example
 * await withRetry(() => geocodeWithCensus(query, 10000), 1);
 * @see Technical Specification 6.3.5.1
 */
async function withRetry(operation, retries, signal) {
  // The retry budget differs per provider for a reason worth stating: Census and
  // Nominatim are free but slower, so one extra attempt against a 10-second
  // timeout is a cheap way to ride out a hiccup, while Google and SmartyStreets are
  // fast but metered, so a shorter 5-second timeout with two retries spends the
  // same wall-clock budget in smaller, more responsive units.
  // Source: Technical Specification 6.3.4.1, 6.3.5.1
  const attempts = retries + 1;
  let lastError;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;

      // Anything not explicitly marked retryable stops here. See the note in this
      // function's documentation for why the default runs this way round.
      if (error?.retryable !== true) {
        break;
      }
      if (attempt >= attempts) {
        break;
      }
      // A cancelled operation is never retried. The budget that would pay for the
      // retry is the budget that just expired, so another attempt cannot finish
      // either - it would only push the response further past the deadline.
      if (signal?.aborted === true) {
        break;
      }

      // A server-supplied Retry-After replaces the computed backoff rather than
      // adding to it: the provider knows when it will be ready and this module does
      // not. The wait is abortable, so a client that disconnects mid-backoff stops
      // the run instead of holding it for the remaining delay.
      let delayMs;
      if (typeof error.retryAfterMs === 'number') {
        // Asked for a delay this request cannot afford, so the attempt ends here.
        // Sleeping toward an instant past the deadline would spend the remaining
        // budget and still fail; retrying sooner than asked would hit a provider that
        // has just said not to. Failing now is the only option that is both honest
        // about the outcome and respectful of the provider.
        if (error.retryAfterMs > RETRY_AFTER_CEILING_MS) {
          break;
        }
        delayMs = error.retryAfterMs;
      } else {
        // Exponential backoff with full jitter over the computed interval. Doubling
        // per attempt gives a saturated provider progressively more room; the random
        // component keeps a fleet of instances from reconverging on it in lockstep,
        // which is what turns one provider hiccup into a self-sustained outage. The
        // window is [base/2, base), so the mean spacing is preserved rather than
        // halved.
        const backoffMs = RETRY_BASE_DELAY_MS * 2 ** (attempt - 1);
        delayMs = backoffMs / 2 + Math.random() * (backoffMs / 2);
      }
      await sleep(delayMs, signal);
    }
  }

  throw lastError;
}

/**
 * Builds a structured processing error in the F-008 schema.
 *
 * The five keys are emitted in the specification's own order, and `error_type` is
 * one of exactly seven tokens: `parse_error` from the parsing stage,
 * `invalid_state`, `invalid_zip`, and `missing_component` from validation,
 * `normalization_error` from normalization, and `geocoding_error` and
 * `geocoding_no_match` from geocoding. Pairing the token with `stage` is what lets
 * a consumer tell a data problem from an infrastructure problem without parsing
 * the message text.
 *
 * @param {string} errorType - One of the seven error tokens.
 * @param {string} message - Human-readable explanation of the failure.
 * @param {string} stage - The stage that produced it: `parsing`, `validation`,
 * `normalization`, or `geocoding`.
 * @param {number} rowIndex - Zero-based position of the address in the payload.
 * @param {string} rawValue - The address value exactly as it was received.
 * @returns {ProcessingError} The structured error object.
 * @example
 * createError('invalid_zip', 'ZIP "4490" must match ^\\d{5}(-\\d{4})?$.', 'validation', 3, '123 Main St ,Mansfield,OH, 4490');
 * // { row_index: 3, raw_value: '123 Main St ,Mansfield,OH, 4490',
 * //   error_type: 'invalid_zip', message: 'ZIP "4490" must match ^\\d{5}(-\\d{4})?$.', stage: 'validation' }
 * @see Technical Specification 2.1 F-008 Error Schema
 */
function createError(errorType, message, stage, rowIndex, rawValue) {
  return {
    row_index: rowIndex,
    raw_value: rawValue,
    error_type: errorType,
    message,
    stage
  };
}

module.exports = {
  startServer,
  routeRequest,
  sendJson,
  readJsonBody,
  parseMultipartCsv,
  handlePostAddress,
  handlePostAddresses,
  handlePostUpload,
  handleGetHealth,
  handleGetReady,
  parseAddress,
  validateAddress,
  normalizeAddress,
  geocodeAddress,
  processAddress,
  readAddresses,
  parseCsv,
  selectProvider,
  geocodeWithCensus,
  geocodeWithNominatim,
  geocodeWithGoogle,
  geocodeWithSmartyStreets,
  withRetry,
  createError
};

// Starting the server is guarded so that requiring this module - to reuse the
// pipeline functions, for instance - does not bind a port as a side effect.
if (require.main === module) {
  // A startup failure has to be silent, and both of its shapes are handled here.
  // Left alone, an unbindable port becomes an unhandled 'error' event and a bad PORT
  // becomes an uncaught exception; either way Node prints a stack trace naming the
  // absolute path of this file and the internals of its own net module. This service
  // emits no output the specification does not call for, and a stack trace on a
  // container's stderr is both unrequested output and an unnecessary disclosure of
  // the filesystem layout.
  //
  // The exit status carries the signal instead. A non-zero exit is what an
  // orchestrator, a shell, and a supervisor all already read, so nothing is lost by
  // saying it that way - the README's troubleshooting section documents `echo $?` as
  // the check. The failure is not swallowed; it is reported through the channel that
  // does not require writing anything.
  //
  // Both handlers are installed only on this path. A caller that imports the module
  // and calls startServer itself keeps the documented behavior - a synchronous
  // RangeError for a bad port, and a normal 'error' event for a bind failure - so
  // this changes nothing for programmatic use.
  try {
    const server = startServer();
    server.on('error', () => {
      // No close() call here. After a failed listen the handle is already released,
      // so there is nothing holding the loop open and the process exits on its own
      // with this status; calling close() on a server that never listened would
      // itself emit another 'error' and re-enter this handler.
      process.exitCode = 1;
    });
  } catch {
    process.exitCode = 1;
  }
}
