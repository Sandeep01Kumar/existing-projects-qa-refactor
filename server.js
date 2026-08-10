'use strict';

/**
 * @file Address Geocoding Service - a dependency-free Node.js HTTP service that
 * parses, validates, normalizes, and geocodes US postal addresses supplied one at
 * a time, in batches, or as an uploaded CSV file.
 *
 * The five endpoints - `/api/address`, `/api/addresses`, `/api/upload`, `/health`,
 * and `/ready` - put every address through the same four-stage pipeline: parsing
 * (F-004), validation (F-005), normalization (F-006), geocoding (F-007). A stage
 * that cannot complete produces a structured error (F-008) inside the response
 * body rather than an exception on the wire, so a request that was itself
 * processed successfully returns HTTP 200 even when individual addresses failed.
 *
 * Runtime dependencies: none. Node core modules and the global `fetch` only.
 *
 * Configuration is five environment variables read from the process environment,
 * and only `PORT` has a default. `GEOCODING_PROVIDER` is required and must be one
 * of `census`, `nominatim`, `google`, `smartystreets`, or `fallback`; `google`
 * requires `GOOGLE_MAPS_API_KEY`, and `smartystreets` requires both
 * `SMARTYSTREETS_AUTH_ID` and `SMARTYSTREETS_AUTH_TOKEN`. See `.env.example`.
 *
 * Provider endpoints, and the identifying `User-Agent` Nominatim's usage policy
 * requires, are module constants rather than configuration keys: the
 * specification's provider configuration names four environment variables and no
 * endpoint override, so introducing one would invent a key the interface never
 * names. What follows from that for Nominatim - whose public instance a service
 * like this one may not use - is documented on {@link geocodeWithNominatim} and in
 * README.md.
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
const { URL } = require('node:url');

// ---------------------------------------------------------------------------
// Module constants. Each value is transcribed from the specification, or derived
// from it by an inference the comment states, so nothing here is a convenience
// default the specification never named.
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

// How often Node sweeps incomplete requests looking for ones that have outlived
// REQUEST_TIMEOUT_MS, applied to the http.Server as `connectionsCheckingInterval`. This is
// not a second limit; it is the granularity at which the one limit above is enforced, and
// it has to be set because the default granularity is coarser than the limit it enforces.
//
// The mechanism is a periodic sweep rather than a per-request timer, so a stalled request
// is reaped at the first tick whose time already exceeds the request's age plus the
// timeout - never earlier. Left at Node's 30000 ms default that makes the tick as long as
// the timeout itself, and the effective bound becomes the half-open interval (30 s, 60 s]:
// a request that stalls just after a tick survives that tick, is 30 s old only midway
// through the next interval, and is therefore not reaped until the tick after that.
// Measured before this value was set: a client sending one body byte every two seconds was
// released at a request age of 59.99 s - 199.9 % of the documented limit - and always at
// 60.00 s since the process began listening, which is the second tick and the proof of the
// mechanism. At 5000 ms the bound is 30 s plus at most one tick, so the documented figure
// is enforced to within 5 s while the sweep still costs one pass per five seconds.
//
// Nothing a client can observe changes: the response is still the `408 Request Timeout`
// Node writes for itself, and no request that completes inside 30 s is affected.
// Source: Technical Specification 6.3.2.5
const TIMEOUT_SWEEP_INTERVAL_MS = 5000;

// The end-to-end deadline for answering a request, enforced with an AbortSignal that
// reaches every provider call, retry wait, and batch iteration: REQUEST_TIMEOUT_MS
// bounds receiving the request, this bounds answering it. The same 30-second figure
// is reused rather than a second one invented, because the specification states one
// request timeout and a caller experiences it as one number whichever phase spent it.
// Source: Technical Specification 6.3.2.5
const OPERATION_DEADLINE_MS = REQUEST_TIMEOUT_MS;

// The inclusive range of a bindable TCP port. Port 0 is included deliberately - it
// asks the operating system for an ephemeral port, which is how a caller passing
// startServer(0) gets a free port - but a value outside the range is a configuration
// error rather than something to coerce.
const MIN_PORT = 0;
const MAX_PORT = 65535;

// The five request-target paths this service answers, held as a Set so routing can be
// a byte-for-byte membership test against the specification's own literals.
//
// Why a literal Set rather than a parsed path. The router used to select on
// `new URL(req.url, 'http://localhost').pathname`, which is WHATWG-normalized: it
// resolves dot segments, percent-decodes `%2e`, and rewrites `\` to `/` before the
// comparison happens. Five distinct request targets therefore reached canonical
// handlers under names the service never published - `/api/../health`,
// `/%2e%2e/health`, `/x/../api/address`, `/api\address`, and the absolute-form target
// `http://host/health` all normalized onto an endpoint. Any component in front that
// authorizes, rate-limits, or routes on the target as sent then disagrees with what
// this process executed, and the disagreement is exploitable in the direction that
// matters: the front says "this is not /health" and the service says "this is
// /health". Comparing the unmodified bytes closes the gap by construction, because
// there is no transformation left for two spellings to converge through.
// Source: Technical Specification 7.2.2, 6.3.2.2
const CANONICAL_PATHS = Object.freeze(
  new Set(['/api/address', '/api/addresses', '/api/upload', '/health', '/ready'])
);

// Batch and CSV limits are stated directly by the specification.
// Source: Technical Specification 6.3.2.5
const MAX_BATCH_ADDRESSES = 1000;
const MAX_CSV_ROWS = 1000;

// Ceiling on a provider's response body, and the only byte ceiling in this file:
// nothing bounds an inbound request by size, because the specification caps a request
// by items and rows and names no byte limit, so inventing one would change which
// contract-valid requests are refused. A geocoding answer for one address is a few
// kilobytes at most, so 1 MiB still only catches a body that is wrong rather than
// large - a proxy error page, a misrouted bulk response, a compromised endpoint.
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
// providers do: the free government and open-source endpoints are slower but carry
// no per-request charge, so they get a longer timeout and a single retry, while the
// commercial endpoints are faster but metered, so they get a shorter timeout and one
// extra attempt.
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
// deliberately absent: adding a fourth link would invent precedence.
// Source: Technical Specification 6.3.4.2
const PROVIDER_FALLBACK_CHAIN = Object.freeze(['census', 'nominatim', 'google']);

// Derived, not stated: the specification fixes retry counts but no backoff
// interval. This is the base of an interval that doubles per attempt, and each wait
// is drawn from the lower half of it (see withRetry), which spaces a retry far
// enough to clear a transient provider hiccup while keeping the worst case inside
// the same order of magnitude as the per-provider timeout.
const RETRY_BASE_DELAY_MS = 500;

// The normalized fields a geocoding query is built from. `zip4` is absent
// deliberately: it is nullable by contract, and the query uses `zip5` because the
// add-on identifies a delivery segment rather than a coordinate.
// Source: Technical Specification 2.1 F-006 Output Schema
const REQUIRED_QUERY_FIELDS = Object.freeze(['street_norm', 'city_norm', 'state_norm', 'zip5']);

// Provider failure categories whose fixed message may appear in a response body.
// The only member is a configuration problem whose message names an environment
// variable and nothing else, and naming it is the point - a caller told
// `missing_credential` still has to learn which credential. Every other category is
// reported as its token alone, so no provider or runtime text reaches a caller here.
const DISCLOSABLE_PROVIDER_CODES = Object.freeze(['missing_credential']);

// Upper bound on a honored `Retry-After`. Derived, not stated: a provider may ask for a
// delay longer than any request here could survive, and waiting it out inside a request
// that will be abandoned at 30 seconds only postpones a failure the caller is already
// owed. One minute is above any plausible transient throttle and twice the whole
// request budget, so a larger value is treated as not worth waiting for and the attempt
// fails immediately instead. It is a fixed ceiling rather than a comparison against the
// time the request has left; see withRetry for why that is sufficient.
const RETRY_AFTER_CEILING_MS = 60000;

// Nominatim's usage policy requires a User-Agent identifying the application. It is
// a module constant rather than an environment variable, because the specification
// never names such a variable and inventing a configuration key is forbidden.
// Source: Technical Specification 6.3.2.3, 6.3.4.1; OSMF Nominatim Usage Policy
const NOMINATIM_USER_AGENT = 'address-geocoding-service/1.0.0';

// The one-request-per-second maximum the policy sets, held here as a per-process
// floor. Honoring it is not compliance for a deployment: the limit applies to an
// application's summed traffic, and the policy separately bars a service whose
// primary function is geocoding from the public instance at all. See
// geocodeWithNominatim.
// Source: OSMF Nominatim Usage Policy
const NOMINATIM_MIN_INTERVAL_MS = 1000;

// Provider endpoints - upstream URLs, not part of this service's own frozen URL surface.
// All four are module constants because the specification's provider configuration names
// four environment variables and no endpoint override, so an endpoint is a property of the
// provider rather than a setting, and making one configurable would invent a key the
// interface never names. The Nominatim constant names the public OpenStreetMap instance,
// which this service is not permitted to use; reaching a private one is a deployment-level
// substitution described on geocodeWithNominatim.
// Source: Technical Specification 6.3.4.1, 6.3.4.3
const CENSUS_ENDPOINT = 'https://geocoding.geo.census.gov/geocoder/locations/onelineaddress';
const NOMINATIM_ENDPOINT = 'https://nominatim.openstreetmap.org/search';
const GOOGLE_ENDPOINT = 'https://maps.googleapis.com/maps/api/geocode/json';
const SMARTYSTREETS_ENDPOINT = 'https://us-street.api.smarty.com/street-address';

// The valid range of each geographic axis, in decimal degrees. Not stated by the
// specification, and necessary anyway: `latitude` and `longitude` are declared as
// numbers, and a number is not a coordinate. A provider that answers 200 with
// `lat: 999` - a proxy error page rendered as JSON, a units mix-up, a field read from
// the wrong key - passes a finiteness test and is then emitted as a geocode, so a
// caller receives a plausible-looking result for a point that does not exist. Bounding
// the axes is what makes `GeocodeResult` mean what its documentation says.
// Source: Technical Specification 2.1 F-007 Output Schema
const LATITUDE_MIN = -90;
const LATITUDE_MAX = 90;
const LONGITUDE_MIN = -180;
const LONGITUDE_MAX = 180;

// The two axis names accepted by toFiniteCoordinate, so a caller cannot pass a third
// and silently receive no range check at all.
const AXIS_LATITUDE = 'latitude';
const AXIS_LONGITUDE = 'longitude';

// The `match_type` vocabulary. The specification pins the key but not its range, so each
// adapter maps its provider's native signal onto these three tokens. Three rather than
// two, because two would require inventing evidence: Census publishes no quality field at
// all, and Nominatim's `importance` and `place_rank` measure prominence and granularity
// rather than match quality, so `unknown` states that absence - as `confidence` does with
// `null` - instead of manufacturing a claim a consumer would filter on. Widening the range
// contradicts nothing frozen, the specification never enumerating its values.
// Source: Technical Specification 2.1 F-007 Output Schema, 6.3.4.5
const MATCH_TYPE_EXACT = 'exact';
const MATCH_TYPE_APPROXIMATE = 'approximate';
const MATCH_TYPE_UNKNOWN = 'unknown';

// The Google Geocoding API status tokens this adapter recognizes, and whether each is
// worth a second attempt. Only `UNKNOWN_ERROR` is: Google documents it as a server
// error and states that "the request may succeed if you try again". The others are
// terminal for this request - exhausted quota, a key or project problem, a malformed
// query - so retrying them spends the budget, and money on a metered provider,
// without changing the outcome, while reporting it as the wrong kind of failure.
// Source: Google Maps Platform Geocoding API, status codes
const GOOGLE_RETRYABLE_STATUS = Object.freeze(['UNKNOWN_ERROR']);
const GOOGLE_TERMINAL_STATUS = Object.freeze([
  'OVER_QUERY_LIMIT',
  'OVER_DAILY_LIMIT',
  'REQUEST_DENIED',
  'INVALID_REQUEST'
]);

// Google's `location_type` and `partial_match` are documented match-quality signals,
// so a mapping from them is grounded in something the provider publishes. The numbers
// below are this service's own: Google publishes an ordered set of location types
// rather than a numeric score, so the 1 / 0.8 / 0.6 / 0.4 spacing is a service-local
// heuristic preserving that ordering on the 0..1 scale the common contract requires.
// The ordering is Google's; the arithmetic is ours, and is not calibrated against any
// other provider's confidence.
// Source: Technical Specification 6.3.4.5; Google Geocoding API, location_type
const GOOGLE_CONFIDENCE_BY_LOCATION_TYPE = Object.freeze({
  ROOFTOP: 1,
  RANGE_INTERPOLATED: 0.8,
  GEOMETRIC_CENTER: 0.6,
  APPROXIMATE: 0.4
});

// SmartyStreets reports match quality as `metadata.precision`. These are the values its US
// Street API reference documents, in full and in order: Unknown, then Zip5 through Zip9,
// then Street, Parcel, and Rooftop. A value outside the set is a malformed payload rather
// than something to map, because guessing at an unrecognized tier would invent a quality
// claim. As with Google, the ordering is the provider's and the numbers are ours - and only
// `Rooftop` maps to `exact`, the naming of the rest being misleading: `Parcel` is a centroid
// Smarty's own guidance warns can sit hundreds of feet from the building, `Street` is
// interpolated from the house number, and the `Zip*` tiers average neighbouring ZIPs.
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
// currently holding the slot has finished waiting out its share of the interval. Each
// arriving caller chains onto it, which makes admission first-in first-out rather
// than a scramble. A queue rather than a shared "next allowed time" because a
// timestamp is a reservation that an abandoned caller carries away with it; see
// acquireNominatimSlot.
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
 * What is required is **retry-safety**, not freedom from side effects: every
 * implementation is a provider adapter that issues a network request, and a second
 * attempt sends the same query again - and pays again where the provider charges per
 * request. Retry-safety means repeating the call must not depend on state left by a
 * failed attempt.
 *
 * @callback RetryableOperation
 * @returns {Promise<?GeocodeResult>} Resolves with a geocoding result, or with
 * `null` when the provider answered but matched nothing.
 * @see Technical Specification 6.3.5.1
 */

/**
 * The cancellation context one request is processed under.
 *
 * @private
 * @typedef {object} OperationContext
 * @property {AbortSignal} signal - Aborts when the client disconnects or the request
 * deadline expires.
 * @property {function(): ?string} reason - Reports which source aborted:
 * `client_closed`, `deadline`, or `null` while the request is still live.
 * @property {function(): void} release - Removes the disconnect listener. The caller
 * must invoke it once the request is done.
 * @see Technical Specification 6.3.2.5
 */

/**
 * Retry metadata carried by a provider error.
 *
 * @private
 * @typedef {object} ProviderErrorOptions
 * @property {boolean} [retryable=false] - Whether a second attempt could plausibly
 * succeed. Defaults to false, because failing closed is safer for a metered upstream.
 * @property {?number} [retryAfterMs=null] - A server-requested delay in
 * milliseconds, when one was supplied.
 * @see Technical Specification 6.3.5.1
 */

/**
 * Request headers for one provider call, keyed by header name.
 *
 * @private
 * @typedef {Object<string, string>} ProviderHeaders
 * @see Technical Specification 6.3.4.1
 */

/**
 * Any value `JSON.parse` can produce: an object, an array, a string, a number, a
 * boolean, or `null`. A JSON document is not required to be an object, so a function
 * that parses one cannot promise more than this.
 *
 * @private
 * @typedef {(object|Array|string|number|boolean|null)} JsonValue
 * @see Technical Specification 6.3.3.4
 */

// ---------------------------------------------------------------------------
// Internal helpers
//
// These are marked @private and are absent from module.exports, so the 21 private
// helpers stay out of the generated reference: it documents the 24 specified
// functions, the 6 wire-schema typedefs, and the RetryableOperation callback that
// withRetry's signature refers to. They are details several public functions share,
// and factoring them out keeps that shared behavior identical everywhere instead of
// re-derived per call site.
// ---------------------------------------------------------------------------

/**
 * Builds the cancellation context for one request.
 *
 * Two things can end an in-flight request early and they call for opposite responses, so
 * both are represented and kept distinguishable: a client that went away leaves nobody to
 * answer, so the work stops and nothing is written, while an expired deadline leaves a
 * client still waiting, so the work stops and the timeout *is* written as a domain
 * outcome. `signal` fires for either and `reason()` says which, composed with
 * `AbortSignal.any` so one signal threads through the pipeline.
 *
 * The disconnect is detected on the **response** stream rather than the request stream,
 * and the distinction is load-bearing: `'close'` on an `IncomingMessage` fires once the
 * request stream is destroyed, which happens as soon as its body has been read, so every
 * request with a body would appear to disconnect the instant `readJsonBody` finished with
 * it. `'close'` on the `ServerResponse` fires when the response completes or the
 * connection drops, and `writableEnded` separates the two. `release()` removes the
 * listener so a keep-alive connection does not accumulate one per request.
 *
 * @private
 * @param {http.IncomingMessage} req - The inbound request. Unused for cancellation
 * detection, and accepted so the context is built from the pair the router has.
 * @param {http.ServerResponse} res - The response whose lifecycle signals a disconnect.
 * @returns {OperationContext} The composed signal, the reason reporter, and the
 * cleanup function the caller must invoke when the request is done.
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
 * @param {?OperationContext} [operation] - The context from
 * {@link createOperationContext}, or omitted when there is none.
 * @returns {void}
 * @throws {Error} With `errorType` `geocoding_error` and `retryable` false when the
 * deadline has expired, or `cancelled` set to true when the client disconnected.
 * @example
 * assertOperationActive(operation);
 * @see Technical Specification 6.3.2.5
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
 * uninterruptible. A pending timer is cleared on abort rather than left to fire into
 * a discarded promise, which keeps an abandoned request from holding the event loop
 * open for the remainder of its backoff.
 *
 * @private
 * @param {number} delayMs - Milliseconds to wait. A value of zero or less returns
 * immediately.
 * @param {?AbortSignal} [signal] - Signal that cancels the wait.
 * @returns {Promise<void>} Resolves when the delay elapses.
 * @throws {Error} The signal's abort reason, if it aborts before the delay elapses.
 * @example
 * await sleep(500, controller.signal);
 * @see Technical Specification 6.3.5.1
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
 * Two properties carry the design. `message` is one the service is willing to put in
 * a response body: it names the provider and a fixed category, and never embeds
 * provider response text, a request URL, or a runtime exception string, because all
 * three can carry credentials or upstream internals. `retryable` states whether the
 * same call could plausibly succeed again, so {@link withRetry} need not guess from a
 * message.
 *
 * @private
 * @param {string} provider - The provider that failed: `census`, `nominatim`,
 * `google`, or `smartystreets`.
 * @param {string} code - Stable category token, for example `upstream_status` or
 * `malformed_payload`. Safe to expose and safe to match on.
 * @param {string} message - The redacted, caller-safe explanation.
 * @param {ProviderErrorOptions} [options] - Retry metadata for {@link withRetry}.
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
 * Every provider call goes through here, which makes four behaviors uniform instead of
 * repeated four times with drift:
 *
 * 1. **The body is always settled.** An unread body holds its connection out of the
 *    pool, so a service that abandons bodies leaks sockets during a provider outage.
 * 2. **Retryability is decided from the status, not the message.** A 5xx, 429 or 408
 *    can plausibly succeed next time; an authentication or malformed-request status
 *    cannot, and retrying it wastes the request budget and, on a metered provider,
 *    money. A `Retry-After` header is honored in both its documented forms.
 * 3. **Nothing upstream is echoed.** The status number is reported, the response text
 *    is not.
 * 4. **The body is bounded.** A success body is read through a byte ceiling rather than
 *    with `response.json()`, which would buffer whatever the provider chose to send.
 *
 * @private
 * @param {Response} response - The fetch response to read.
 * @param {string} provider - The provider name, used in the redacted message.
 * @param {?AbortSignal} [signal] - The operation signal, used to tell a per-attempt
 * timeout apart from the whole operation ending while the body is being read.
 * @returns {Promise<JsonValue>} The parsed JSON payload.
 * @throws {Error} A {@link createProviderError} result when the status is not 2xx,
 * the content type does not mention JSON, the response body exceeds 1048576 bytes, or
 * the body is not parseable JSON. A cancellation error when the operation ended
 * mid-read. That byte ceiling bounds what an upstream sends to this service and is
 * unrelated to an inbound request, which has no size limit.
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

  // The content type has to mention JSON rather than being assumed. This is a
  // substring test, not media-type parsing: it admits `application/json`,
  // `application/geo+json` and any vendor JSON type, and it also admits a malformed
  // header that merely contains the word. What it rejects is the failure mode worth
  // rejecting - a proxy or captive portal answering 200 with an HTML sign-in page,
  // whose body read as a geocoding result would be a confidently wrong answer rather
  // than an error.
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
 * body and counting as it arrives moves that decision back, and cancelling on excess
 * releases the connection instead of reading a body already known to be unusable.
 *
 * An interrupted read is classified rather than assumed, because an abort and a
 * malformed body have opposite remedies: an abort mid-read is a timing failure worth
 * another attempt, while an unreadable body is a provider fault a second identical
 * request reproduces.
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
 * This is the one place that decides what an interrupted provider call means, which is what
 * makes the specified retry budgets real. Three outcomes are possible and are not
 * interchangeable: the whole operation ended, which is terminal because the budget that
 * would fund a retry is the budget that ran out; this attempt's own timeout expired, which
 * is retryable because the next attempt gets a fresh one; or the connection failed - DNS,
 * TCP, TLS, a reset mid-stream - retryable for the same reason. Telling the first from the
 * second is possible only because {@link attemptSignal} composes the two signals with
 * `AbortSignal.any`, so the operation signal still reports whether *it* aborted; the abort
 * error alone does not carry the distinction.
 *
 * A terminal outcome returns the deadline-flavoured cancellation error because the adapters
 * hold a signal rather than the context that knows *why* it fired. That is lossless:
 * {@link geocodeAddress} consults `operation.reason()` and substitutes the correctly
 * attributed error, so all this has to get right is terminal versus retryable.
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
 * Nominatim's usage policy caps a client at one request per second, so callers are admitted
 * through a single-slot first-in first-out queue: each chains onto the previous holder's
 * completion, then waits out whatever remains of the interval since the last request went
 * out. A queue rather than a shared next-allowed timestamp, because advancing a
 * module-level instant *reserves* it and a caller abandoned mid-wait carries the
 * reservation away, spending the interval on a request nobody will issue. A queue holds a
 * *position*, handed on when its holder leaves - though not before its predecessor settles,
 * which is when the slot would have come free anyway; releasing on abort would let a run of
 * cancelled waiters collapse and fire the survivor immediately, the exact breach the queue
 * prevents. The timestamp is written only on a real acquisition, so an abandoned wait
 * leaves no trace.
 *
 * The spacing holds within ONE process: the limit applies per application, so N instances
 * each honoring it are collectively over it, and the policy in any case bars a service like
 * this one from the public instance - see {@link geocodeWithNominatim}.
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

  // Stamped when the request is about to go out, not when a turn was claimed. This
  // bounds the spacing of requests this process ISSUES; their arrival can be marginally
  // closer, because the first request in a run pays for TCP and TLS setup while later
  // ones reuse a pooled connection, and no client-side scheduler controls that.
  nominatimLastRequestAt = Date.now();
  release();
}

/**
 * Issues a provider request, classifying any transport failure.
 *
 * All four adapters call through here so the classification is written once instead of
 * four times. It is what makes the specified retry budgets reachable: a bare
 * `await fetch(...)` rejects without a `retryable` flag, and {@link withRetry} stops on
 * the first unmarked error, so the per-provider retries would be configured yet never
 * spent on the failures they exist for.
 *
 * **Redirects are refused, not followed.** `fetch` defaults to `redirect: 'follow'`,
 * which means the four compiled-in HTTPS endpoints bound only the *first* hop: a `30x`
 * from a provider, or from anything able to answer in its place, moves the request to a
 * host, scheme, and path of the responder's choosing, and the request is reissued there
 * with its headers. For this client those headers can carry a `Authorization: Basic`
 * credential, so following a redirect is how a credential leaves the host it was issued
 * for. `redirect: 'error'` makes the stated fixed-host guarantee actually hold rather
 * than describe only the opening hop. None of the four provider APIs redirects in normal
 * operation, so a `30x` here is a signal that something is in the path - which is worth
 * surfacing as a failure rather than quietly obeying.
 *
 * A refused redirect is classified as non-retryable: reissuing the identical request
 * would receive the identical redirect, so a retry only spends the budget.
 *
 * @private
 * @param {URL} url - The fully built request URL.
 * @param {string} provider - The provider name, used in the redacted message.
 * @param {number} timeoutMs - This provider's per-attempt timeout.
 * @param {?AbortSignal} [signal] - The operation signal, when the caller has one.
 * @param {ProviderHeaders} [headers] - Request headers for this provider.
 * @returns {Promise<Response>} The response, whatever its status.
 * @throws {Error} A retryable {@link createProviderError} on a timeout or a connection
 * failure; a non-retryable one with code `redirect_refused` when the provider answered
 * with a redirect; a cancellation error when the operation itself ended.
 * @example
 * const response = await fetchProvider(url, 'census', 10000, operation.signal, { Accept: 'application/json' });
 * @see Technical Specification 6.3.5.1
 */
async function fetchProvider(url, provider, timeoutMs, signal, headers) {
  try {
    return await fetch(url, { signal: attemptSignal(timeoutMs, signal), headers, redirect: 'error' });
  } catch (error) {
    // `redirect: 'error'` rejects with a TypeError that carries no status, so it would
    // otherwise be classified as an unrecognized transport fault. Naming it gives the
    // condition its own stable token and keeps it out of the retry budget. The location
    // the provider tried to send us to is deliberately not repeated: it is upstream-
    // controlled text, and this service's messages carry no upstream content.
    if (isRedirectRefusal(error, signal)) {
      return Promise.reject(
        createProviderError(provider, 'redirect_refused', `${provider} answered with a redirect, which is not followed.`)
      );
    }
    throw classifyTransportFailure(error, provider, signal);
  }
}

/**
 * Reports whether a failed `fetch` failed because it refused to follow a redirect.
 *
 * There is no error code to test for - `redirect: 'error'` surfaces as a generic
 * `TypeError` whose `cause` names the reason - so the check is a narrow inspection of
 * that cause, guarded so a genuine abort is never misread as a redirect.
 *
 * @private
 * @param {*} error - Whatever `fetch` rejected with.
 * @param {?AbortSignal} [signal] - The signal in force, used to rule out a cancellation.
 * @returns {boolean} True when the rejection was a refused redirect.
 * @example
 * isRedirectRefusal(new TypeError('fetch failed', { cause: new Error('unexpected redirect') })); // true
 * @see Technical Specification 6.3.4.1
 */
function isRedirectRefusal(error, signal) {
  if (error?.name === 'AbortError' || signal?.aborted === true) {
    return false;
  }
  const causeMessage = String(error?.cause?.message ?? '');
  return /redirect/i.test(causeMessage) || /redirect/i.test(String(error?.message ?? ''));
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
 * @see Technical Specification 6.3.5.1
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
 * @see Technical Specification 6.3.5.1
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
 * A valid header is reported at face value however long it is, and `null` means only
 * that there was no usable header - absent, blank, or unparseable. Keeping those apart
 * is the point: clamping a long delay to `null` would make a provider saying "come
 * back in five minutes" indistinguishable from one saying nothing, and the caller
 * would then retry after a few hundred milliseconds into a quota it had just been told
 * to stop hitting. Whether a delay is affordable is {@link withRetry}'s decision.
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
 * @see Technical Specification 6.3.5.1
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
 * Converts a provider-supplied coordinate to a number inside its axis range, or reports
 * failure.
 *
 * Providers disagree on the wire type - Census sends JSON numbers, Nominatim sends
 * decimal strings - so a conversion is unavoidable. What matters is what happens
 * when it fails. `Number()` maps `null`, `''`, and `[]` to `0`, which is a real
 * coordinate in the Gulf of Guinea, and `undefined` to `NaN`, which serializes to
 * JSON as `null`. Either would leave a caller holding a plausible-looking result
 * built from a missing value, so both are rejected here instead.
 *
 * Finiteness alone is not enough, which is why the axis is a required argument.
 * `latitude: 999` is finite and is not a place, so a finiteness test on its own would
 * emit it as a geocode. The range is therefore checked against the axis the value belongs
 * to - latitude within ±90, longitude within ±180 - so an out-of-range value is
 * refused here and classified upstream as a malformed payload rather than published.
 * The bounds are inclusive: ±90 latitude are the poles and ±180 longitude is the
 * antimeridian, all of which are real coordinates.
 *
 * @private
 * @param {*} value - The raw coordinate as the provider supplied it.
 * @param {string} axis - Which axis this value is, `latitude` or `longitude`. Selects
 * the range; an unrecognized axis returns `null` rather than skipping the check.
 * @returns {?number} The number, or `null` when the value cannot be a coordinate on
 * that axis.
 * @example
 * toFiniteCoordinate('40.71', 'latitude');  // 40.71
 * toFiniteCoordinate(null, 'latitude');     // null, not 0
 * toFiniteCoordinate('', 'longitude');      // null, not 0
 * toFiniteCoordinate(999, 'latitude');      // null - finite, but not a latitude
 * toFiniteCoordinate(-82.61, 'longitude');  // -82.61
 * @see Technical Specification 2.1 F-007 Output Schema
 */
function toFiniteCoordinate(value, axis) {
  // Guarded before Number() rather than after, because Number(null) and Number('')
  // are both 0 and would survive a finiteness check.
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') {
    return null;
  }
  if (typeof value !== 'number' && typeof value !== 'string') {
    return null;
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return null;
  }

  // Failing closed on an unknown axis rather than returning the unchecked number. A
  // typo in a call site would otherwise disable the range check for that axis silently,
  // which is the same class of defect this function exists to prevent.
  if (axis === AXIS_LATITUDE) {
    return parsed >= LATITUDE_MIN && parsed <= LATITUDE_MAX ? parsed : null;
  }
  if (axis === AXIS_LONGITUDE) {
    return parsed >= LONGITUDE_MIN && parsed <= LONGITUDE_MAX ? parsed : null;
  }
  return null;
}

/**
 * Reduces a provider failure to a phrase that is safe to put in a response body.
 *
 * This is the disclosure boundary for the geocoding stage, and it works by allowlist
 * rather than by filtering. Three kinds of thing arrive here:
 *
 * - A configuration failure this module raised, whose message names the variable the
 *   operator has to set. That message is passed through: a variable name is the fix,
 *   not a secret.
 * - Any other typed provider failure, reduced to its category token. The token is
 *   stabler for a caller to match on and cannot drift into carrying detail.
 * - An untyped error - something threw that this module did not construct. Its message
 *   is discarded outright, because a JSON parse failure quotes the bytes it choked on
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
 * documents as possibly succeeding on a second attempt. An unrecognized token is not
 * echoed back: a status this adapter does not know is upstream text of unknown
 * provenance, and the documented tokens are the only ones safe to repeat.
 *
 * @private
 * @param {*} status - The `status` member of the Google response payload.
 * @returns {Error} A typed provider error, returned rather than thrown, for the caller
 * to throw.
 * @example
 * const error = classifyGoogleStatus('OVER_QUERY_LIMIT');
 * // error.message      === 'google answered status OVER_QUERY_LIMIT.'
 * // error.errorType    === 'geocoding_error'
 * // error.providerCode === 'upstream_rejected'
 * // error.retryable    === false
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
 * Creates the HTTP server, applies the request timeout, and binds the port.
 *
 * The server is returned rather than only started so that a caller can inspect
 * the bound address or close it. The process writes nothing to standard output on
 * startup; confirm the service is live with a request to `/health`.
 *
 * **Two transport settings are applied, and together they express one limit.**
 * `requestTimeout` is 30000 ms, the time allowed to receive a complete request, and it is
 * the only *limit* the specification states. `connectionsCheckingInterval` is 5000 ms, and
 * it is not a second limit but the granularity at which the first one is enforced: Node
 * reaps an incomplete request during a periodic sweep, so the interval decides how much
 * later than 30 s a stalled request may be released. Its own default is 30000 ms - as long
 * as the timeout it enforces - which makes the effective bound (30 s, 60 s]; setting it to
 * 5000 ms makes that bound (30 s, 35 s]. No status code, message, or response shape
 * changes, and no request that completes inside 30 s is affected either way. Node derives
 * `headersTimeout` from `requestTimeout` - both read 30000 ms on the created server - and
 * every other setting is left at its own default; `maxConnections` is therefore unset, so
 * this process caps no number of sockets.
 *
 * A failure to bind - another process holds the port, the address is unavailable - is
 * **not** raised by this call: `listen()` has been called when the server is returned but
 * the socket is not yet bound, so that failure arrives asynchronously as the server's
 * `error` event, and a caller who needs to know listens for it, and for `'listening'` to
 * learn that binding succeeded.
 *
 * **The socket accepts on every interface, and narrowing that is a deployment control
 * rather than a code setting.** `listen()` is called with the port alone and no host
 * argument, so Node binds the wildcard address in both families. Measured on a running
 * instance: `netstat -an` reports `0.0.0.0:<PORT>` and `[::]:<PORT>` LISTENING, and
 * `/health` answers 200 on loopback and on every non-loopback address the host holds.
 * No bind address is read here on purpose - `PORT` is the only network configuration key
 * the governing specification defines, so a `HOST` or `BIND_ADDRESS` variable would be a
 * key this service invented rather than one it implements. Restricting reachability
 * therefore belongs to the deployment: a host firewall admitting only the proxy, a
 * loopback-only container publish (`docker run -p 127.0.0.1:8000:8000`), a private
 * network, or the platform's own ingress setting. README.md states it as a required
 * operator action under "Mandatory edge controls", row 9. Note in particular that a
 * reverse proxy in front does not take this port off the network - it sits beside it, so
 * a caller who connects here directly meets none of the edge controls.
 *
 * **The responses this service does not author.** Node's HTTP parser answers some
 * requests itself, before any handler runs. None of those reaches {@link routeRequest}
 * or {@link sendJson}, so three things documented elsewhere do not hold for any of
 * them: they are not JSON, they do not carry `Content-Type: application/json`, and they
 * do not carry the `Cache-Control` and `X-Content-Type-Options` headers `sendJson` sets.
 * Measured against the running service over a raw socket, byte counts included:
 *
 * - `408 Request Timeout` + `Connection: close`, 51 bytes - when `requestTimeout`
 *   expires, or the `headersTimeout` Node derives from it. Outside the specification's
 *   200/400/413/415/500 catalogue.
 * - `400 Bad Request` + `Connection: close`, 47 bytes, no body and no `Date` - a method
 *   token the parser will not accept: an unknown token, a lowercase `get`, or a
 *   64-character token.
 * - `400 Bad Request` + `Connection: close` + `Date` + `Transfer-Encoding: chunked` and
 *   an empty chunk, 117 bytes - an HTTP/1.1 request with no `Host` header. The same
 *   status as the previous entry in a different shape.
 * - `431 Request Header Fields Too Large` + `Connection: close`, 67 bytes - a header
 *   block over the runtime's own `http.maxHeaderSize`, 16 KiB on Node.js 24.19.0.
 *   Measured 200 at 8 KB and 431 from 16 KB through 64 KB. Also outside the catalogue,
 *   and nothing here produces or suppresses it.
 * - Nothing at all - at header sizes far beyond that limit the 431 is written but races
 *   the socket teardown, so the outcome is non-deterministic. Repeated trials delivered
 *   it 5 of 6 times at 100 KB, and at 512 KB the split moved between runs (2 of 4, then
 *   1 of 4); every other attempt read zero bytes.
 *
 * This is a deliberate trade rather than an oversight. The alternative is to abandon
 * Node's own timeout and header-size enforcement and re-implement both per socket -
 * and, for the two 400s, to intercept messages the parser rejects before a request
 * object exists - which would replace runtime-maintained guarantees with hand-rolled
 * ones for the sake of the response format on requests that were never well formed.
 * The exceptions are therefore documented, and they are one of the reasons the security
 * headers a deployment depends on belong at the TLS or authenticating proxy in front of
 * this process as well as here - a proxy asserts them on every byte that leaves the
 * edge, including these. README.md carries the full table under "Responses the
 * application does not write".
 *
 * One neighbouring parser behaviour, for anyone reading this alongside a proxy chain: a
 * request carrying two `Host` headers is *not* rejected - it answers 200 with the full
 * header set. Nothing here reads `Host`; {@link routeRequest} compares the method and
 * the raw path only.
 *
 * @param {number} [port] - Port to bind. Falls back to the `PORT` environment
 * variable and then to 8000.
 * @returns {http.Server} The server, with `listen()` already called. It is not yet
 * listening: `'listening'` fires once the port is bound.
 * @throws {RangeError} When the resolved port is not an integer between 0 and 65535.
 * Thrown synchronously, before any socket is opened. This is the only failure this
 * call raises.
 * @example
 * const server = startServer(8000);
 * server.on('error', () => { process.exitCode = 1; });
 * // curl -s -i http://localhost:8000/health
 * // HTTP/1.1 200 OK
 * // Content-Type: application/json
 * // Content-Length: 15
 * // Cache-Control: no-store
 * // X-Content-Type-Options: nosniff
 * // {"status":"ok"}
 * @see Technical Specification 6.3.2.5, 8.1.2.3
 */
function startServer(port) {
  // .env.example ships `PORT=` with an empty value, and Number('') is 0, which
  // would bind an arbitrary free port. An empty or blank value is therefore
  // treated as unset.
  const fromEnvironment = typeof process.env.PORT === 'string' ? process.env.PORT.trim() : '';
  const resolvedPort = port ?? (fromEnvironment === '' ? DEFAULT_PORT : Number(fromEnvironment));

  // Validated here rather than left to the socket layer: `PORT=eight thousand` resolves
  // to NaN, and a NaN or out-of-range port produces a low-level error whose text and
  // origin are Node's rather than this service's. The offending value is not repeated -
  // PORT is operator-supplied configuration, and the operator has it.
  if (!Number.isInteger(resolvedPort) || resolvedPort < MIN_PORT || resolvedPort > MAX_PORT) {
    throw new RangeError(`PORT must be an integer between ${MIN_PORT} and ${MAX_PORT}.`);
  }

  const server = http.createServer(
    {
      // Honors the specified 30-second request timeout without a WSGI server. Node derives
      // `headersTimeout` from it, so the header phase is bounded by the same 30 s without a
      // second number being invented here - and when either expires the 408 Node writes is
      // its own, not one sendJson authored.
      // Source: Technical Specification 6.3.2.5
      requestTimeout: REQUEST_TIMEOUT_MS,

      // Passed because `requestTimeout` alone does not deliver the figure above. Node
      // enforces it by sweeping incomplete requests on this interval, and the interval's
      // own default is the same 30000 ms - so a stalled request could survive one tick and
      // be released only at the next, at up to 60 s. This is the enforcement granularity of
      // the documented limit, not a limit of its own: it refuses nothing that 30 s does not
      // already refuse, and it changes no emitted status, message, or shape.
      // See TIMEOUT_SWEEP_INTERVAL_MS for the measurement that produced the value.
      connectionsCheckingInterval: TIMEOUT_SWEEP_INTERVAL_MS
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

  // No host argument, so this binds the wildcard address in both families - 0.0.0.0 and
  // [::] - and the service is reachable on every interface the host holds, not only on
  // loopback. Deliberate rather than overlooked: PORT is the only network key the
  // specification defines, and accepting a bind address here would add a configuration
  // key this service was never given. Restricting who can reach the port is therefore a
  // deployment obligation, and README.md carries it as a required control rather than a
  // suggestion - "Mandatory edge controls", row 9.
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
 * Selection is a byte-for-byte comparison of the **unmodified** request target
 * against {@link CANONICAL_PATHS}, after removing only the query or fragment. No
 * normalization of any kind is applied, so a target is routed under exactly the name
 * it arrived as. Dot segments, percent-encoded dot segments, backslashes, absolute-form
 * targets, the asterisk-form target, and a trailing separator are all simply
 * non-members and get 404 - not because each is special-cased, but because none of
 * them is one of the five published literals.
 *
 * @param {http.IncomingMessage} req - The inbound request.
 * @param {http.ServerResponse} res - The response to write.
 * @returns {Promise<void>} Resolves once the response has been written.
 * @example
 * // curl -s -o /dev/null -w '%{http_code}' http://localhost:8000/nope
 * // 404
 * @example
 * // A dot-segment alias of a real endpoint is not the endpoint:
 * // curl -s -o /dev/null -w '%{http_code}' --path-as-is http://localhost:8000/api/../health
 * // 404
 * @see Technical Specification 7.2.2, 6.3.2.2
 */
async function routeRequest(req, res) {
  // The request target exactly as the client sent it. `req.url` is Node's
  // origin-form target and is deliberately not passed through `new URL(...)`: that
  // constructor is a normalizer, and normalizing here is what let five spellings alias
  // an endpoint. See CANONICAL_PATHS for the aliases this closes.
  const target = typeof req.url === 'string' ? req.url : '';

  // Only the query or fragment is separated off, because no documented endpoint takes
  // one and `/health?x=1` is still a request for `/health`. `search` finds whichever
  // delimiter appears first, so a `#` inside a query string cannot truncate it early.
  // Everything to the left is compared as-is - no decoding, no segment resolution.
  const delimiterAt = target.search(/[?#]/);
  const rawPath = delimiterAt === -1 ? target : target.slice(0, delimiterAt);

  const method = req.method;

  // A target that is not one of the five published literals is refused here, before
  // any per-request state exists. Doing it in one place rather than as a fallthrough is
  // what makes the byte-for-byte rule single-sourced: the individual comparisons below
  // are exact too, but this is the check that can be read and audited on its own.
  //
  // The refused target is reported as itself rather than as a canonicalized guess, so
  // the body names what the client actually sent. That is the diagnostic value of the
  // message, and it is safe to reflect: sendJson JSON-encodes it and sets
  // `X-Content-Type-Options: nosniff`, so a reflected target cannot be re-interpreted
  // as anything but JSON.
  if (!CANONICAL_PATHS.has(rawPath)) {
    sendJson(res, 404, { message: `No route matches ${method} ${rawPath}.` });
    return;
  }

  // The liveness probe is answered without a cancellation context. It performs no
  // I/O, so a deadline could never fire and a controller would be pure overhead on
  // the one endpoint an orchestrator calls most often.
  if (method === 'GET' && rawPath === '/health') {
    handleGetHealth(req, res);
    return;
  }

  // Every other route can wait on the filesystem or a provider, so each gets a
  // context. It is created here rather than inside each handler so the deadline
  // starts at dispatch, and released in `finally` so the `'close'` listener is
  // removed on every path including a thrown one.
  const operation = createOperationContext(req, res);
  try {
    if (method === 'POST' && rawPath === '/api/address') {
      await handlePostAddress(req, res, operation);
      return;
    }
    if (method === 'POST' && rawPath === '/api/addresses') {
      await handlePostAddresses(req, res, operation);
      return;
    }
    if (method === 'POST' && rawPath === '/api/upload') {
      await handlePostUpload(req, res, operation);
      return;
    }
    if (method === 'GET' && rawPath === '/ready') {
      await handleGetReady(req, res, operation);
      return;
    }

    // A canonical path reached with a method it does not serve - `GET /api/address`,
    // for instance. Same status and same message shape as an unknown path, because
    // from a caller's side both are "no endpoint answers this".
    sendJson(res, 404, { message: `No route matches ${method} ${rawPath}.` });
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
 * Every response this service's *application* code produces passes through here,
 * which is what makes the JSON-only response constraint structural rather than a
 * convention: there is no other application writer. The `Content-Type` is
 * `application/json` with no charset parameter, because JSON is defined as UTF-8.
 *
 * Two response headers beyond the content description are set here rather than at
 * each call site, so no endpoint can be added later that forgets them:
 *
 * - **`Cache-Control: no-store`.** Request and response bodies carry postal addresses
 *   and precise coordinates, which is location data about identifiable premises. Absent
 *   an explicit directive, an intermediary or client is entitled to retain a `200`
 *   response, so the directive is what keeps that data out of shared caches and
 *   on-disk histories.
 * - **`X-Content-Type-Options: nosniff`.** Several response bodies reflect
 *   caller-supplied text - `raw_value`, the unmatched request target in a 404 - and
 *   without this a browser may disregard `application/json` and re-interpret the body
 *   as a type of its own choosing.
 *
 * Both of those header names are additions: the governing specification names neither,
 * and it fixes the response surface. They are set anyway, on the security grounds above,
 * and the addition is stated here and in README.md rather than left to be discovered -
 * keeping them is a decision for whoever owns that contract to ratify or reverse, and
 * removing them reintroduces the two exposures described.
 *
 * **One documented exception, and it is not reachable from here.** Node's own
 * `requestTimeout`, and the `headersTimeout` it derives from that value, are enforced by
 * the HTTP layer below this function: when either expires, Node writes a minimal
 * `408 Request Timeout` itself
 * and closes the socket. That response does not pass through `sendJson`, so it carries
 * neither a JSON body nor either header above. It cannot be intercepted without
 * abandoning Node's timeout enforcement, so it is documented rather than papered
 * over - and it is a further reason the headers a deployment relies on should also be
 * asserted at the TLS or authenticating proxy in front. See {@link startServer}.
 *
 * @param {http.ServerResponse} res - The response to write.
 * @param {number} statusCode - HTTP status code: 200, 400, 404, 413, 415, or 500.
 * @param {JsonValue} payload - Any JSON-serializable value.
 * @returns {void}
 * @throws {TypeError} When `payload` contains a circular reference and cannot be
 * serialized.
 * @example
 * sendJson(res, 200, { status: 'ok' });
 * // HTTP/1.1 200 OK
 * // Content-Type: application/json
 * // Content-Length: 15
 * // Cache-Control: no-store
 * // X-Content-Type-Options: nosniff
 * // {"status":"ok"}
 * @see Technical Specification 6.3.3.4
 */
function sendJson(res, statusCode, payload) {
  // The string is handed to res.end() rather than converted to a Buffer first. A large
  // batch response is the biggest single allocation this service makes, and Buffer.from
  // would hold a second full-size copy of it purely to measure the length, which
  // Buffer.byteLength measures without allocating.
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body, 'utf8'),
    // Applied to every status, not only to 200. An error body names the address that
    // failed, so a 400 or a 500 is as sensitive as a success, and a 404 reflects the
    // target that was asked for.
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(body, 'utf8');
}

/**
 * Reads and parses a JSON request body.
 *
 * The media type is checked before a byte is buffered, and the one documented limit a
 * streaming read can apply is applied as the bytes arrive: structural separators are
 * counted while they stream, and the body stops being retained once there are more than a
 * batch of 1000 addresses could contain. Counting during the read is what keeps an
 * over-limit batch from being materialized first - `JSON.parse` would turn a hundred
 * thousand elements into strings before the array-length check could refuse them. It is a
 * coarse pre-filter that allows a separator of slack and does not distinguish array
 * elements from object members; the authoritative check is the array-length test in
 * {@link handlePostAddresses}.
 *
 * The pre-filter is deliberately **not** scoped per route. This reader serves every JSON
 * endpoint, so a `POST /api/address` body is bounded by the same batch-shaped ceiling as
 * a batch is, and a single-address request carrying more separators than that ceiling
 * allows is refused with the batch limit's message even though the endpoint takes one
 * address. One reader with one bound is the property that can be read and audited in a
 * single place, and the specification names no per-request size limit that a narrower
 * per-route bound would be implementing.
 *
 * There is no byte ceiling, because the specification limits a request by items and rows
 * and names no size in bytes. What bounds the read is the specified 30-second
 * `requestTimeout`. A refused body is drained before the refusal is raised, which is what
 * makes the 413 readable: answering mid-upload tears the connection down and the peer
 * reports a reset rather than the status.
 *
 * @param {http.IncomingMessage} req - The inbound request.
 * @returns {Promise<JsonValue>} Whatever the body parsed to. A JSON document need not
 * be an object, so a caller expecting one has to check: the handlers do.
 * @throws {Error} With `status` 415 when `Content-Type` is not
 * `application/json`; with `status` 413 when the body carries more separators than a
 * 1000-address batch can; with `status` 400 when the body is empty or is not valid
 * JSON.
 * @example
 * // For a request whose body is
 * //   {"address":"2763 Bell Rd ,Mansfield,OH, 44904-9759"}
 * // sent with Content-Type: application/json
 * const payload = await readJsonBody(req);
 * // { address: '2763 Bell Rd ,Mansfield,OH, 44904-9759' }
 * @see Technical Specification 6.3.2.5, 6.3.3.4
 */
async function readJsonBody(req) {
  const mediaType = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  if (mediaType !== 'application/json') {
    throw Object.assign(new Error('Content-Type must be application/json.'), { status: 415 });
  }

  let chunks = [];
  let refusal = null;
  const separators = { count: 0, inString: false, escaped: false };
  for await (const chunk of req) {
    // Once the limit has tripped, later chunks are dropped rather than retained. See
    // the note below for why the read continues at all.
    if (refusal !== null) {
      continue;
    }

    // Counted before the chunk is retained, so the refusal is decided on the chunk
    // that crosses the bound rather than after the whole body has been collected.
    if (countStructuralSeparators(chunk, separators) > MAX_BATCH_ADDRESSES) {
      refusal = Object.assign(new Error(`Request body exceeds the limit of ${MAX_BATCH_ADDRESSES} addresses.`), {
        status: 413
      });
      // Released the instant the refusal is decided, which is the point of deciding
      // early: from here on the request occupies no memory proportional to its size.
      chunks = null;
      continue;
    }

    chunks.push(chunk);
  }

  if (refusal !== null) {
    // Why the loop kept reading after deciding to refuse: answering while the client is
    // still sending tears the connection down mid-upload, and a peer whose write fails
    // that way reports a reset rather than the 413, so the caller cannot tell a size
    // refusal from a crash. Draining first lets the response go back over a connection
    // that closes normally, retains nothing, and is bounded by `requestTimeout`.
    throw refusal;
  }

  const text = Buffer.concat(chunks).toString('utf8');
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
 * Splits a header value's parameter list into name/value pairs.
 *
 * Written rather than regexed because `;` and `=` are only separators outside a quoted
 * string, and a header that exploits that is exactly the header this matters for. The
 * scan therefore tracks quoting and backslash escaping, lowercases attribute names -
 * which are case-insensitive - and leaves values as written, since a boundary is
 * case-sensitive. Duplicate names are returned as separate entries rather than
 * collapsed, so a caller can refuse an ambiguous header instead of silently picking one.
 *
 * @private
 * @param {string} value - A complete header value, media type and parameters.
 * @returns {Array<Array<string>>} One two-element `[name, value]` array per parameter,
 * in the order the header wrote them.
 * @example
 * readHeaderParameters('multipart/form-data; name="x; boundary=evil"; boundary=real');
 * // [['name', 'x; boundary=evil'], ['boundary', 'real']]
 * @see Technical Specification 6.3.3.4
 */
function readHeaderParameters(value) {
  const parameters = [];
  let index = value.indexOf(';');
  if (index === -1) {
    return parameters;
  }
  index += 1;

  while (index <= value.length) {
    while (index < value.length && (value[index] === ' ' || value[index] === '\t')) {
      index += 1;
    }

    // An attribute name runs to the `=` that introduces its value, or to the `;` that
    // ends a valueless parameter.
    const nameStart = index;
    while (index < value.length && value[index] !== '=' && value[index] !== ';') {
      index += 1;
    }
    const name = value.slice(nameStart, index).trim().toLowerCase();

    let parameterValue = '';
    if (value[index] === '=') {
      index += 1;
      while (index < value.length && (value[index] === ' ' || value[index] === '\t')) {
        index += 1;
      }

      if (value[index] === '"') {
        index += 1;
        while (index < value.length && value[index] !== '"') {
          // A backslash quotes the next character inside a quoted string, which is how a
          // literal `"` reaches the value without ending it.
          if (value[index] === '\\' && index + 1 < value.length) {
            parameterValue += value[index + 1];
            index += 2;
            continue;
          }
          parameterValue += value[index];
          index += 1;
        }
        if (value[index] === '"') {
          index += 1;
        }
        // Anything between the closing quote and the next separator is not part of the
        // value and is discarded rather than appended.
        while (index < value.length && value[index] !== ';') {
          index += 1;
        }
      } else {
        const valueStart = index;
        while (index < value.length && value[index] !== ';') {
          index += 1;
        }
        parameterValue = value.slice(valueStart, index).trim();
      }
    }

    if (name !== '') {
      parameters.push([name, parameterValue]);
    }
    if (index >= value.length) {
      break;
    }
    index += 1;
  }

  return parameters;
}

/**
 * Extracts the CSV text from a `multipart/form-data` body.
 *
 * Parts without a `filename` attribute are form fields rather than uploads and
 * are skipped; the attribute is recognized in both its quoted-string and its bare
 * RFC 2045 `token` spelling, so a client that sends `filename=data.csv` unquoted is
 * understood as having sent a file. Exactly one file part is accepted, and it is
 * required to be a CSV, identified by a `.csv` filename or a `text/csv` part media
 * type; anything else is a media-type failure rather than a parse failure, so it is
 * reported as 415.
 *
 * **The framing is validated rather than searched, which is the substance of this
 * function.** An earlier form located parts by scanning the whole body for the
 * delimiter bytes wherever they appeared, accepted any `boundary=` value, treated a
 * missing closing delimiter as "part runs to the end", and decoded content with UTF-8
 * replacement. Each of those is a way for a well-formed-looking upload to be read as
 * something other than what was sent, and the worst outcome is silent: a CSV whose own
 * content happens to contain the boundary bytes was truncated at that point, so rows
 * after it were dropped and the response reported a smaller `total` with no error at
 * all. Four rules now make the framing unambiguous:
 *
 * 1. **The boundary is a validated token.** RFC 2046 fixes the alphabet and a length of
 *    1 to 70 characters, and forbids a trailing space. A parameter outside that is a
 *    malformed header, not a boundary to search for.
 * 2. **A delimiter is only a delimiter at a line boundary.** It counts at offset 0 or
 *    immediately after a CRLF, and must be followed by `--` (the close) or by optional
 *    linear whitespace and a CRLF. Boundary bytes in the middle of a line - which is
 *    where CSV content would carry them - are content.
 * 3. **The closing delimiter is required.** Its absence means the upload was truncated
 *    in transit, and a truncated upload is refused instead of being processed as though
 *    it were whole.
 * 4. **Every part must declare `Content-Disposition`.** RFC 7578 makes it mandatory in
 *    `multipart/form-data`, and requiring it is what closes the remaining truncation
 *    window: content that contains a complete `--boundary` line looks like a delimiter,
 *    but the CSV rows after it are not part headers, so the upload is refused rather
 *    than accepted as though it had ended there.
 * 5. **Content is decoded strictly as UTF-8.** Invalid bytes are refused rather than
 *    replaced with `U+FFFD`, because a replacement character inside an address is a
 *    corrupted value that would then be parsed, validated, and geocoded as if it were
 *    the caller's data.
 *
 * @param {Buffer} body - The complete raw request body.
 * @param {string} contentType - The request's `Content-Type` header value,
 * including the boundary parameter.
 * @returns {string} The decoded CSV text of the single file part.
 * @throws {Error} With `status` 415 when the media type is not
 * `multipart/form-data`, when the boundary parameter is missing, declared twice, or is
 * not a legal boundary token, when the body carries no file part, or when the file part
 * is not a CSV.
 * @throws {Error} With `status` 400 when the body is not well-formed
 * `multipart/form-data`: no opening delimiter, no closing delimiter, a part whose header
 * block is unterminated, a part with no `Content-Disposition`, more than one file part,
 * or file content that is not valid UTF-8.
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

  const rejectMediaType = (message) => Object.assign(new Error(message), { status: 415 });
  const rejectFraming = (message) => Object.assign(new Error(message), { status: 400 });

  // The boundary is read as a header *parameter*, by scanning the parameter list with
  // quoted-string awareness, rather than found as a substring.
  //
  // Why not a regex. An unanchored `/boundary=([^;]+)/` also matches inside another
  // parameter's quoted value, so `name="x; boundary=evil"; boundary=real` hands over
  // `evil"` - the sender's own spelling loses to a value it embedded in a different
  // parameter. Splitting on `;` first has the same flaw for the same reason: `;` is
  // legal inside a quoted value, so it is not reliably a parameter separator. Tracking
  // the quoting is the only way to know which `boundary=` is the real parameter.
  const parameters = readHeaderParameters(header);
  const boundaryValues = parameters.filter(([name]) => name === 'boundary').map(([, value]) => value);
  if (boundaryValues.length === 0) {
    throw rejectMediaType('multipart/form-data Content-Type is missing the boundary parameter.');
  }
  if (boundaryValues.length > 1) {
    // Two boundary parameters leave which one delimits the body undecidable, and any
    // choice made here could differ from the choice made by a component in front. There
    // is no legitimate sender that does this.
    throw rejectMediaType('multipart/form-data Content-Type declares more than one boundary parameter.');
  }
  const boundary = boundaryValues[0];

  // RFC 2046 defines `boundary := 0*69<bchars> bcharsnospace`: 1 to 70 characters from
  // a fixed alphabet, the last of which may not be a space. The value is validated
  // rather than trimmed, because trimming would silently accept a boundary the sender
  // did not write and then look for delimiter bytes that differ from the ones in the
  // body. An empty value is the worst case of all - `--` alone matches the leading
  // dashes of every delimiter line - so it is refused here rather than searched for.
  // The offending value is not echoed: it is attacker-controlled header text.
  if (!/^[0-9A-Za-z'()+_,\-./:=? ]{1,70}$/.test(boundary) || boundary.endsWith(' ')) {
    throw rejectMediaType('multipart/form-data boundary parameter is not a legal boundary token.');
  }

  // Parts are located by scanning the buffer for the delimiter rather than by decoding
  // the whole body and splitting it: only one part is ever wanted, and splitting would
  // build two more full-size copies of the upload to find it. Working on bytes also
  // keeps the decoding correct - the delimiter and part headers are ASCII, so they can
  // be found byte-wise with no risk of cutting a multi-byte UTF-8 sequence, and the
  // file content is decoded exactly once from a slice whose boundaries are known to
  // fall between characters.
  const delimiter = Buffer.from(`--${boundary}`, 'latin1');
  const headerSeparator = Buffer.from('\r\n\r\n', 'latin1');

  // Classifies a candidate `--boundary` occurrence, returning null when it is content
  // rather than structure, and otherwise whether it closes the body and where its line
  // ends.
  //
  // A delimiter is only structural where the grammar puts one: at the very start of the
  // body, or immediately after a CRLF. Everything else - including the same bytes
  // appearing mid-line inside a CSV cell, which is the case the old scan got wrong - is
  // content. The suffix then says which kind of delimiter it is: `--` closes the body,
  // and optional linear whitespace followed by CRLF opens the next part.
  const classifyDelimiter = (at) => {
    // Line-boundary rule. Offset 0 is a legal position for the opening `dash-boundary`;
    // anywhere else the two bytes before it must be CRLF.
    if (at !== 0 && !(at >= 2 && body[at - 2] === 0x0d && body[at - 1] === 0x0a)) {
      return null;
    }

    let cursor = at + delimiter.length;
    if (body[cursor] === 0x2d && body[cursor + 1] === 0x2d) {
      // `--boundary--`: the close-delimiter. Transport padding and a final CRLF may
      // follow, and an epilogue may follow that; none of it is inspected, because
      // nothing after the close belongs to any part.
      return { closing: true, lineEnd: cursor + 2 };
    }

    // Transport padding: linear whitespace is permitted between the delimiter and the
    // CRLF that ends its line, and some clients emit it.
    while (body[cursor] === 0x20 || body[cursor] === 0x09) {
      cursor += 1;
    }
    if (!(body[cursor] === 0x0d && body[cursor + 1] === 0x0a)) {
      // Bytes that are neither `--` nor a line ending mean this is a longer token that
      // merely starts with the boundary, so it is not this boundary's delimiter.
      return null;
    }
    return { closing: false, lineEnd: cursor + 2 };
  };

  // Finds the next structural delimiter at or after an offset, skipping occurrences
  // that classifyDelimiter rejects as content.
  const nextDelimiter = (from) => {
    let searchFrom = from;
    while (searchFrom <= body.length) {
      const at = body.indexOf(delimiter, searchFrom);
      if (at === -1) {
        return null;
      }
      const classified = classifyDelimiter(at);
      if (classified !== null) {
        return { at, ...classified };
      }
      // Advance by one rather than by the delimiter length: overlapping occurrences are
      // possible when a boundary is a repetition of a shorter string, and skipping the
      // whole token could step over the real delimiter.
      searchFrom = at + 1;
    }
    return null;
  };

  const opening = nextDelimiter(0);
  if (opening === null) {
    throw rejectFraming('multipart/form-data body has no delimiter line for its boundary.');
  }
  if (opening.closing) {
    // `--boundary--` with nothing before it is a syntactically complete body carrying no
    // parts at all, which is a media-type failure rather than a framing one.
    throw rejectMediaType('multipart/form-data body contains no file part.');
  }

  let csvText = null;
  let cursor = opening.lineEnd;
  let sawClosingDelimiter = false;

  while (cursor <= body.length) {
    const next = nextDelimiter(cursor);
    if (next === null) {
      // No closing delimiter. The body ended mid-stream, so what arrived is a prefix of
      // the upload rather than the upload. Accepting it would let a truncated transfer
      // be reported as a complete, smaller result set.
      break;
    }

    // The part's bytes run from the end of the delimiter line that opened it to the
    // CRLF that introduces the next delimiter. That CRLF belongs to the delimiter, not
    // to the part, so keeping it would append a phantom empty row to the parsed CSV.
    const partStart = cursor;
    const partEnd = next.at >= 2 ? next.at - 2 : next.at;

    // Where this part's headers end and its content begins. A part whose header block
    // is empty is handled here rather than crashing on the search, and is then refused
    // by the `Content-Disposition` requirement below; anything else must terminate its
    // header block with CRLFCRLF inside its own extent, and a part that does not is
    // malformed.
    let headersEnd;
    let contentStart;
    if (body[partStart] === 0x0d && body[partStart + 1] === 0x0a) {
      headersEnd = partStart;
      contentStart = partStart + 2;
    } else {
      const separator = body.indexOf(headerSeparator, partStart);
      if (separator === -1 || separator > partEnd) {
        throw rejectFraming('multipart/form-data body contains a part whose header block is not terminated.');
      }
      headersEnd = separator;
      contentStart = separator + headerSeparator.length;
    }

    // Part headers are ASCII by specification, and only they are decoded here; the
    // file content is left as bytes until its own encoding is applied below.
    const partHeaders = body.toString('latin1', partStart, headersEnd);

    // `Content-Disposition` is mandatory on every part of a `multipart/form-data` body,
    // and requiring it is what closes the last silent-truncation window. A boundary
    // that appears as a complete delimiter line inside the CSV itself is
    // indistinguishable from a real delimiter - RFC 2046 makes choosing an absent
    // boundary the sender's obligation - so the bytes after such a line would otherwise
    // be read as another part and the CSV accepted as though it had ended there, with a
    // smaller `total` and no error. Those bytes are CSV rows, not part headers, so they
    // carry no `Content-Disposition`, and the upload is refused instead.
    if (!/(^|\r\n)content-disposition\s*:/i.test(partHeaders)) {
      throw rejectFraming('multipart/form-data body contains a part with no Content-Disposition header.');
    }

    // Both legal spellings of the parameter are recognized: the quoted-string form every
    // common client sends, and the bare RFC 2045 `token` form, which is equally valid.
    // Accepting only the quoted form would classify `filename=data.csv` as a form field,
    // and the upload would then be refused as carrying no file part at all - a 415 whose
    // message points the sender at the wrong problem. The token alphabet is RFC 2045's:
    // any US-ASCII character except space, controls, and tspecials.
    const filenameMatch = /filename\s*=\s*(?:"([^"]*)"|([!#$%&'*+\-.^_`|~0-9A-Za-z]+))/i.exec(partHeaders);
    const filename = filenameMatch?.[1] ?? filenameMatch?.[2] ?? '';

    if (filename !== '') {
      if (csvText !== null) {
        // A second file part is ambiguous rather than harmless: the endpoint's contract
        // is one CSV, so silently keeping the first would process one file and discard
        // another the caller believed it had sent.
        throw rejectFraming('multipart/form-data body contains more than one file part. Send exactly one CSV file part.');
      }

      const partType = (/content-type\s*:\s*([^\r\n]+)/i.exec(partHeaders)?.[1] ?? '').trim().toLowerCase();
      if (!filename.toLowerCase().endsWith('.csv') && !partType.startsWith('text/csv')) {
        throw rejectMediaType(`Uploaded file "${filename}" is not a CSV. Send a .csv file with Content-Type text/csv.`);
      }

      // Clamped rather than assumed ordered: a part with an empty body has its header
      // terminator sitting past the point where the next delimiter's CRLF begins, so
      // contentStart can legitimately exceed partEnd and the slice must be empty.
      const content = body.subarray(contentStart, Math.max(contentStart, partEnd));
      try {
        // `fatal: true` is the whole reason for using TextDecoder over
        // Buffer#toString('utf8'), which substitutes U+FFFD for an invalid sequence and
        // reports nothing. A replacement character inside a street name is a corrupted
        // address that would go on to be parsed, validated, and geocoded as though the
        // caller had sent it, so the decode is required to succeed or fail outright.
        csvText = new TextDecoder('utf-8', { fatal: true }).decode(content);
      } catch {
        throw rejectFraming('Uploaded file content is not valid UTF-8.');
      }
    }

    if (next.closing) {
      sawClosingDelimiter = true;
      break;
    }
    cursor = next.lineEnd;
  }

  if (!sawClosingDelimiter) {
    throw rejectFraming('multipart/form-data body is missing its closing delimiter, so the upload is incomplete.');
  }
  if (csvText === null) {
    throw rejectMediaType('multipart/form-data body contains no file part.');
  }
  return csvText;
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
 * @param {?OperationContext} [operation] - Cancellation context from the router. When
 * the client disconnects mid-request no response is written, because the socket is gone.
 * @returns {Promise<void>} Resolves once the response has been written.
 * @example
 * // With GEOCODING_PROVIDER=census in the environment; the body is one line on the
 * // wire and is wrapped here for width:
 * // curl -s -i -X POST http://localhost:8000/api/address \
 * //   -H 'Content-Type: application/json' \
 * //   -d '{"address":"2763 Bell Rd ,Mansfield,OH, 44904-9759"}'
 * // HTTP/1.1 200 OK
 * // Content-Type: application/json
 * // Content-Length: 410
 * // Cache-Control: no-store
 * // X-Content-Type-Options: nosniff
 * //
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
 * @param {?OperationContext} [operation] - Cancellation context from the router. On
 * deadline expiry the addresses already processed are kept and each remaining one is
 * reported with a deadline error, so `total` still matches the request.
 * @returns {Promise<void>} Resolves once the response has been written.
 * @example
 * // Two addresses, the second unparseable, so the per-item disposition and the
 * // flattened `errors` array are both visible. With GEOCODING_PROVIDER=census; the
 * // body is one line on the wire and is wrapped here for width:
 * // curl -s -i -X POST http://localhost:8000/api/addresses \
 * //   -H 'Content-Type: application/json' \
 * //   -d '{"addresses":["2763 Bell Rd ,Mansfield,OH, 44904-9759","a,b"]}'
 * // HTTP/1.1 200 OK
 * // Content-Type: application/json
 * // Content-Length: 846
 * // Cache-Control: no-store
 * // X-Content-Type-Options: nosniff
 * //
 * // {"total":2,"succeeded":1,"failed":1,"results":[
 * //   {"row_index":0,"raw_value":"2763 Bell Rd ,Mansfield,OH, 44904-9759",
 * //    "parsed":{"street":"2763 Bell Rd","city":"Mansfield","state":"OH","zip":"44904-9759"},
 * //    "normalized":{"street_norm":"2763 BELL RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"9759"},
 * //    "geocode":{"latitude":40.712957218126,"longitude":-82.613242271636,"provider":"census","confidence":null,"match_type":"unknown"},
 * //    "errors":[]},
 * //   {"row_index":1,"raw_value":"a,b","parsed":null,"normalized":null,"geocode":null,
 * //    "errors":[{"row_index":1,"raw_value":"a,b","error_type":"parse_error",
 * //      "message":"Expected 4 comma-separated components, received 2.","stage":"parsing"}]}],
 * //  "errors":[{"row_index":1,"raw_value":"a,b","error_type":"parse_error",
 * //    "message":"Expected 4 comma-separated components, received 2.","stage":"parsing"}]}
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

  // The size check comes before the element-type check, and the order is the point:
  // validating types first would scan every element of an array this service has
  // already declared too large, while reading `length` is constant time.
  //
  // The whole batch is rejected with 413 rather than truncated to the first 1000 items.
  // Silently dropping the tail would return a response indistinguishable from a
  // complete one, so a caller would never learn that addresses 1001 and beyond were
  // never processed.
  // Source: Technical Specification 6.3.2.5
  if (addresses.length > MAX_BATCH_ADDRESSES) {
    sendJson(res, 413, {
      message: `Batch contains ${addresses.length} addresses, which exceeds the limit of ${MAX_BATCH_ADDRESSES}.`
    });
    return;
  }

  // Types are checked only once the count is within the limit, so this scan is bounded
  // at 1000 elements. The offending position and its type are named rather than
  // reported as a generic shape complaint: in a batch of a thousand values the caller
  // would otherwise have to bisect its own payload, and the received type usually
  // explains it - a JSON `null` for a row that failed to render upstream, or an object
  // where the address was left nested one level too deep.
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
    // Deliberately sequential rather than Promise.all: the providers are rate limited
    // (Nominatim at one request per second), so a parallel fan-out over a large batch
    // would be throttled or blocked upstream. That is also why the deadline matters
    // most here - a thousand addresses cannot finish inside 30 seconds, so a large
    // batch reaches its deadline mid-run. Completed work is kept and every remaining
    // address is recorded with the deadline error rather than dropped, so a caller can
    // see exactly how far the batch got.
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
 * @param {?OperationContext} [operation] - Cancellation context from the router.
 * Behaves as the batch endpoint does on deadline expiry: completed rows are kept,
 * remaining rows are reported with a deadline error.
 * @returns {Promise<void>} Resolves once the response has been written.
 * @example
 * // A one-row file keeps the response short enough to show whole. With
 * // GEOCODING_PROVIDER=census; the body is one line on the wire, wrapped for width:
 * // printf 'address\r\n"2763 Bell Rd ,Mansfield,OH, 44904-9759"\r\n' > one.csv
 * // curl -s -i -X POST http://localhost:8000/api/upload -F 'file=@one.csv;type=text/csv'
 * // HTTP/1.1 200 OK
 * // Content-Type: application/json
 * // Content-Length: 471
 * // Cache-Control: no-store
 * // X-Content-Type-Options: nosniff
 * //
 * // {"total":1,"succeeded":1,"failed":0,"results":[
 * //   {"row_index":0,"raw_value":"2763 Bell Rd ,Mansfield,OH, 44904-9759",
 * //    "parsed":{"street":"2763 Bell Rd","city":"Mansfield","state":"OH","zip":"44904-9759"},
 * //    "normalized":{"street_norm":"2763 BELL RD","city_norm":"MANSFIELD","state_norm":"OH","zip5":"44904","zip4":"9759"},
 * //    "geocode":{"latitude":40.712957218126,"longitude":-82.613242271636,"provider":"census","confidence":null,"match_type":"unknown"},
 * //    "errors":[]}],"errors":[]}
 * @example
 * // The bundled 50-record dataset. Only the headers are shown here, because the body is
 * // one AddressResult per row: `total` is 50, `succeeded` 49 and `failed` 1, and the
 * // single entry in `errors` is row_index 28, "6072 Possum Run Rd ,Bellville,OH,
 * // 44813-9196", which Census reports as geocoding_no_match. README.md, section
 * // POST /api/upload, reproduces the whole 21362-byte body verbatim.
 * // curl -s -i -X POST http://localhost:8000/api/upload \
 * //   -F 'file=@geoaddress-50-csv.csv;type=text/csv'
 * // HTTP/1.1 200 OK
 * // Content-Type: application/json
 * // Content-Length: 21362
 * // Cache-Control: no-store
 * // X-Content-Type-Options: nosniff
 * @see Technical Specification 2.1 F-001, 6.3.2.5, 6.3.3.4
 */
async function handlePostUpload(req, res, operation) {
  // An upload passes through four representations - raw chunks, one concatenated
  // buffer, the decoded CSV text, the tokenized rows - and holding all four at once
  // peaks at several times its own size, so each is released the moment the next
  // exists. The receipt itself is bounded by the specified 30-second `requestTimeout`.
  let chunks = [];
  try {
    for await (const chunk of req) {
      chunks.push(chunk);
    }
  } catch (error) {
    sendJson(res, error.status ?? 400, { message: error.message });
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

  const dataRowCount = rows.length - 1;

  const results = [];
  for (let index = 0; index < dataRowCount; index += 1) {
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
 * // Content-Length: 15
 * // Cache-Control: no-store
 * // X-Content-Type-Options: nosniff
 * //
 * // {"status":"ok"}
 * @see Technical Specification 6.3.5.3
 */
function handleGetHealth(req, res) {
  sendJson(res, 200, { status: 'ok' });
}

/**
 * Handles `GET /ready` - the readiness probe.
 *
 * Reports ready only when every dependency the service actually reads is satisfied.
 * Three things are checked:
 *
 * 1. `GEOCODING_PROVIDER` is one of the five accepted values.
 * 2. The bundled dataset is readable, and reading it yields records.
 * 3. At least one provider in the resolved chain has the credentials it needs.
 *
 * All three are checks this process can make without calling anything: probing a provider
 * would spend metered quota on every readiness check and would need an address to send,
 * which means inventing one. What that leaves unproven is stated rather than papered over -
 * a credentialed provider may still be unreachable from this instance, which surfaces per
 * address as `geocoding_error` on the first real request.
 *
 * The reported `provider` comes from the frozen five-value vocabulary, never from the
 * environment verbatim: `null` means unset, the fixed marker `invalid` means a value
 * outside the vocabulary, and neither that nor a failure `message` repeats the configured
 * text, because this endpoint is readable by anyone who can reach the service and the
 * commonest cause of an unrecognized value is a credential pasted into the wrong variable.
 * A failing probe answers 500 rather than the conventional 503 because the specification's
 * status catalogue is frozen at 200, 400, 413, 415, and 500.
 *
 * @param {http.IncomingMessage} req - The inbound request.
 * @param {http.ServerResponse} res - The response to write.
 * @param {?OperationContext} [operation] - Cancellation context from the router. The
 * probe reads the dataset, so it is cancellable like every other handler that does I/O:
 * a client that gives up gets no response written, and an expired deadline is reported
 * as the same domain outcome the processing endpoints report.
 * @returns {Promise<void>} Resolves once the response has been written, or once the
 * request has been abandoned.
 * @example
 * // With GEOCODING_PROVIDER=census:
 * // curl -s -i http://localhost:8000/ready
 * // HTTP/1.1 200 OK
 * // Content-Type: application/json
 * // Content-Length: 59
 * // Cache-Control: no-store
 * // X-Content-Type-Options: nosniff
 * //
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
  // rather than at each of the five exits below: a client that has gone gets nothing,
  // while an expired deadline gets the same 500-with-a-deadline-message the processing
  // endpoints report, because that client is still waiting and is owed an answer.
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

  // Walked in the order the chain fixes and stopped at the first usable link, so the
  // verdict names the provider a request would actually reach first. Census and
  // Nominatim need no credential, so a chain beginning with either is usable as soon as
  // it is selected.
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

  // Separator positions are collected instead of calling value.split(','), because split
  // allocates one substring per component and the component count is whatever the caller
  // sent: a value of 200000 commas would build 200001 strings only for the next line to
  // reject them all for not numbering four. The loop stops as soon as there are more
  // separators than four components allow.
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
 * const raw = '123 Main St ,Mansfield,Ohio, 4490';
 * validateAddress({ street: '123 Main St', city: 'Mansfield', state: 'Ohio', zip: '4490' }, 0, raw);
 * // {
 * //   valid: false,
 * //   errors: [
 * //     { row_index: 0, raw_value: raw, error_type: 'invalid_state',
 * //       message: 'State "Ohio" must be a two-letter alphabetic code.', stage: 'validation' },
 * //     { row_index: 0, raw_value: raw, error_type: 'invalid_zip',
 * //       message: 'ZIP "4490" must match ^\\d{5}(-\\d{4})?$.', stage: 'validation' }
 * //   ]
 * // }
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
 * @param {?OperationContext} [operation] - Cancellation context. Checked before each
 * link of the chain and threaded into every provider call, so an expired deadline stops
 * the walk instead of spending the remaining providers' requests.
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
      // A cancellation is not a provider failure and must not join the per-provider
      // tally, which would move the chain on and eventually report `Every provider
      // failed`, describing a timeout as an outage. The signal is consulted rather than
      // the error inspected, because an aborted `fetch` rejects with a bare `AbortError`
      // that cannot say which signal fired; the signal state is the only witness, and
      // checking it also produces the typed, reason-bearing error the handler needs.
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
 * @param {?OperationContext} [operation] - Cancellation context, passed through to the
 * geocoding stage. A cancellation becomes a `geocoding_error` in the returned result
 * rather than an exception, like every other stage failure.
 * @returns {Promise<AddressResult>} The composed result, always with an `errors`
 * array.
 * @example
 * // The provider is named explicitly here, so the call needs no environment: without
 * // either, `GEOCODING_PROVIDER` is unset and the geocoding stage reports
 * // `geocoding_error`.
 * await processAddress('2763 Bell Rd ,Mansfield,OH, 44904-9759', 0, 'census');
 * // {
 * //   row_index: 0,
 * //   raw_value: '2763 Bell Rd ,Mansfield,OH, 44904-9759',
 * //   parsed: { street: '2763 Bell Rd', city: 'Mansfield', state: 'OH', zip: '44904-9759' },
 * //   normalized: { street_norm: '2763 BELL RD', city_norm: 'MANSFIELD', state_norm: 'OH',
 * //     zip5: '44904', zip4: '9759' },
 * //   geocode: { latitude: 40.712957218126, longitude: -82.613242271636,
 * //     provider: 'census', confidence: null, match_type: 'unknown' },
 * //   errors: []
 * // }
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
    // Only a recognized geocoding outcome contributes its own message. Geocoding is the
    // one stage that talks to code this service does not own, so an error arriving here
    // may be an upstream artifact or a programming fault rather than one of this
    // module's own explanations - and either would be published verbatim into a response
    // body. A known `errorType` means this module built it and its message is redacted
    // by construction; anything else is replaced with a fixed string. The earlier stages
    // need no such treatment, their messages being entirely locally generated.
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
 * Quoted fields may contain commas, line terminators, and doubled quotes; both CRLF and LF
 * row terminators are accepted; a row of a single *unquoted* empty field is dropped so a
 * trailing terminator produces no phantom record, while an explicitly quoted empty field
 * is kept, its quotes making it a deliberate value. Returned fields have their enclosing
 * quotes removed and doubled quotes collapsed but are otherwise untouched: trimming
 * belongs to {@link parseAddress} downstream.
 *
 * Malformed quoting is rejected rather than absorbed. RFC 4180 permits a quote only as the
 * first character of a field or as part of a doubled pair inside one, so all three ways of
 * breaking that rule raise instead of silently producing a plausible-looking field, and
 * each message names the offset at which the document stopped being well formed.
 *
 * The optional row bound stops tokenizing rather than filtering afterwards, which is how
 * an upload's row limit is enforced before the rows exist: a document of `a\r\n` lines
 * carries one row per three bytes, so building all of them to find the 1001st is the cost
 * the bound removes. The bundled dataset is read unbounded, being a fixed 50-record file.
 *
 * The bound counts **physical** rows, including blank lines, and counts them before the
 * phantom-record filter runs. A blank line is tokenizer work whether or not a row
 * survives it, so exempting it would leave the limit bounding the output rather than
 * the input - and a body well inside the byte ceiling can hold several hundred thousand
 * blank lines. A file of 1000 data rows plus its normal trailing terminator is
 * unaffected, because that terminator closes the last row rather than opening another.
 *
 * @param {string} text - The complete CSV document.
 * @param {?number} [maxDataRows] - Largest number of rows after the header to accept.
 * Blank lines count. Omit for no bound.
 * @returns {string[][]} One array of field values per row, header row included.
 * @throws {TypeError} When `text` is not a string.
 * @throws {Error} With `status` 413 when `maxDataRows` is given and the document
 * carries more physical rows after the header than that, blank lines included.
 * @throws {Error} With `status` 400 when the document is not valid RFC 4180: a quote
 * inside an unquoted field, content after a closing quote, or an unterminated quoted
 * field. `handlePostUpload` forwards the status unchanged, so a malformed upload is
 * answered with 400 rather than with a silently corrupted result set.
 * @example
 * parseCsv('address\r\n"2763 Bell Rd ,Mansfield,OH, 44904-9759"\r\n');
 * // [ ['address'], ['2763 Bell Rd ,Mansfield,OH, 44904-9759'] ]
 * parseCsv('address\r\na\r\nb\r\n', 1);
 * // throws: Uploaded CSV contains more than 1 data rows, which exceeds the limit of 1.
 * parseCsv('address\r\na\r\n\r\n\r\n', 1);
 * // throws: blank lines are physical rows and count against the bound.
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
  // Every physical row the document contains, counted whether or not the row is
  // retained. Kept separately from `rows.length` because the two differ precisely for
  // blank lines, and it is the physical count the limit has to bound - see appendRow.
  let physicalRows = 0;
  const rows = [];
  let fields = [];
  // The pieces of the current field that have already been taken out of `text`, and the
  // start of the run of characters that has not. A field is built by copying whole runs
  // rather than one character at a time, and the reason is memory rather than speed.
  //
  // `field += text[index]` inside the loop below reads as the obvious way to accumulate a
  // field, and it was what this tokenizer did. Each `+=` makes V8 allocate a cons-string
  // node joining what was there to the one new character, so a field of n characters costs
  // n nodes - roughly thirty bytes each - and they are all retained until something forces
  // the rope flat. Measured on a contract-legal upload of 1000 rows carrying a 16 KiB
  // quoted field each, 15.63 MiB of input, that came to **500 MB of heap for the tokenizer
  // alone** and a peak working set of 757 MB, against a documented 512 MiB envelope; the
  // byte-identical payload delivered as a JSON batch cost 167 MB, so the tokenizer was the
  // whole of the difference. It also ran at 9 MiB/s and blocked the event loop for 1.7 s of
  // the request's 2.6 s, which is why `/health` answered in seconds during large uploads.
  //
  // Copying runs instead allocates once per structural character - a comma, a quote, a row
  // terminator - not once per character of content. A field that is one contiguous run,
  // which is every field of this dataset's shape, becomes a single `String.prototype.slice`
  // of the document: V8 represents that as a view onto the string it came from rather than
  // as a copy, so a thousand field values share the one decoded document instead of each
  // owning a rope. Same rows out, same messages, same offsets - only the allocation
  // strategy differs.
  // Source: geoaddress-50-csv.csv:L2
  let field = '';
  let runStart = 0;
  let inQuotes = false;
  let index = 0;
  // Whether the field being built was introduced by a quote, and whether that quote has
  // since closed. Together they separate legal quote placement from the three malformed
  // cases, and they distinguish a deliberate empty value ("") from the empty field a
  // trailing terminator produces, which field content alone cannot do since both are the
  // empty string.
  let fieldWasQuoted = false;
  let quotedFieldClosed = false;
  let quoteOpenedAt = -1;
  // True once any field in the current row arrived quoted, so the row survives the
  // phantom-record filter even when its only field is empty.
  let rowHasQuotedField = false;

  const rejectMalformed = (message) =>
    Object.assign(new Error(message), { status: 400 });

  // Moves the characters from `runStart` up to `end` into the field being built. Nothing is
  // allocated when the run is empty, which is the common case at a delimiter that directly
  // follows another, and the first non-empty run of a field is taken as the field itself so
  // that a single-run field is one view rather than a concatenation.
  const takeRun = (end) => {
    if (end > runStart) {
      const run = text.slice(runStart, end);
      field = field === '' ? run : field + run;
    }
  };

  // Whether the field currently being built is still empty. Both halves are needed now that
  // content can be sitting uncopied in `text`: `field` holds only the pieces already taken,
  // so the field is empty when nothing has been taken AND the current run is zero-length,
  // which is what `at === runStart` says.
  const fieldIsEmpty = (at) => field === '' && at === runStart;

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

  // Rows are appended through this rather than pushed directly, so that nothing which
  // will be thrown away is ever built: the empty row a trailing terminator produces is
  // dropped before the parser holds it, and the ceiling is checked on append, so a
  // document over the bound stops being tokenized at the row that crosses it instead of
  // being completed and then measured.
  const appendRow = (row) => {
    // The ceiling counts every physical row the document contains, and it is counted
    // and checked BEFORE the blank-row elision below. The ordering is the whole point.
    //
    // Counting `rows.length` instead - the retained rows - meant a blank physical line
    // cost nothing against the limit, because it was elided before it was ever counted.
    // A one-line CSV cell is around three bytes, so a body inside the 1048576-byte
    // ceiling could carry several hundred thousand blank lines and still report as
    // being within a 1000-row limit. Each of those lines is real tokenizer work, which
    // is exactly the work the limit exists to bound, so the limit was not bounding it.
    //
    // The specification caps the upload at 1000 rows and says nothing that would exempt
    // an empty one, so a blank line counts as a row here. A file of 1000 data rows plus
    // its normal trailing terminator is unaffected: the terminator closes the last row
    // rather than opening another, so such a file appends exactly a header plus 1000
    // rows.
    // Source: Technical Specification 6.3.2.5
    physicalRows += 1;
    if (rowCeiling !== null && physicalRows > rowCeiling) {
      throw Object.assign(
        new Error(
          `Uploaded CSV contains more than ${maxDataRows} data rows, which exceeds the limit of ${maxDataRows}.`
        ),
        { status: 413 }
      );
    }

    // A single empty field is what a trailing terminator produces - unless it was
    // written as "", in which case the quotes make it a value the document meant to
    // carry, and dropping it would lose a row the caller supplied. Elision only decides
    // whether the row is *kept*; it no longer decides whether the row was *counted*.
    if (row.length === 1 && row[0] === '' && !rowHasQuotedField) {
      rowHasQuotedField = false;
      return true;
    }
    rowHasQuotedField = false;
    rows.push(row);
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
        // The content between the last structural character and this quote is field
        // content and is taken before the quote is interpreted, either way it goes.
        takeRun(index);
        // RFC 4180 escapes a literal quote by doubling it, so "" inside a quoted
        // field is one quote character rather than the end of the field. The pair
        // contributes exactly one character, and the run restarts after it - which is what
        // makes an escaped quote the one place a field is built from more than one piece.
        if (text[index + 1] === '"') {
          field = field === '' ? '"' : `${field}"`;
          index += 2;
          runStart = index;
          continue;
        }
        inQuotes = false;
        quotedFieldClosed = true;
        index += 1;
        runStart = index;
        continue;
      }
      // Ordinary content inside a quoted field, including commas and row terminators.
      // It stays in the run and is copied in one piece when the field ends.
      index += 1;
      continue;
    }

    if (character === '"') {
      // A quote is only legal here as the first character of a field. Part-way through
      // an unquoted field it would otherwise flip the parser into quoted mode and start
      // eating the delimiters that follow: `ab"cd,Mansfield` silently became the single
      // field `abcd,Mansfield`, merging two columns and deleting the quote, with nothing
      // in the output to announce it.
      if (!fieldIsEmpty(index) || quotedFieldClosed) {
        throw rejectMalformed(
          `Uploaded CSV has a stray double quote at offset ${index}. A quote may only open a field or be doubled inside one.`
        );
      }
      inQuotes = true;
      fieldWasQuoted = true;
      quoteOpenedAt = index;
      index += 1;
      // The opening quote is a delimiter rather than content, so the field's first run
      // begins after it.
      runStart = index;
      continue;
    }

    if (character === ',') {
      takeRun(index);
      commitField();
      index += 1;
      runStart = index;
      continue;
    }

    if (character === '\r' || character === '\n') {
      takeRun(index);
      // The dataset is CRLF-terminated throughout, so a terminator is consumed here as a
      // row delimiter rather than being committed as field content: handling only \n
      // would leave the \r inside the last field of every row, an invisible control
      // character travelling with the address value. The lookahead makes \r\n ONE
      // boundary, so a CRLF document does not build an empty row between every record
      // for the filter in appendRow to discard again.
      // Source: geoaddress-50-csv.csv:L1-L51
      if (character === '\r' && text[index + 1] === '\n') {
        index += 1;
      }
      commitField();
      appendRow(fields);
      fields = [];
      index += 1;
      runStart = index;
      continue;
    }

    // Content after a field's closing quote is malformed for the same reason: absorbed
    // silently, `"ab"cd` becomes `abcd`, which reads as a legitimate value.
    if (quotedFieldClosed) {
      throw rejectMalformed(
        `Uploaded CSV has content after the closing quote of the field at offset ${index}.`
      );
    }

    // Ordinary content in an unquoted field: left in the run, copied when the field ends.
    index += 1;
  }

  // A quoted field the document never closes is the most damaging of the three, which is
  // why it is rejected here rather than absorbed: inside an open quote a row terminator
  // is field content, so the rest of the document collapses into that one field. Absorbed
  // silently it would reach parseAddress as a single value carrying far more than four
  // components, losing every remaining record in one parse_error. The offset reported is
  // where the quote opened, which is where the document stopped being well formed.
  if (inQuotes) {
    throw rejectMalformed(`Uploaded CSV ends inside a quoted field opened at offset ${quoteOpenedAt}.`);
  }

  // Whatever remains after the last structural character belongs to the final field. The
  // document ran out rather than delimiting it, so the run is closed here instead.
  takeRun(text.length);

  // A file that does not end with a terminator still has a final row to emit.
  // `fieldWasQuoted` is part of the test because a document ending in a bare "" has an
  // empty final field and no earlier fields, yet still carries a row the caller wrote.
  if (field !== '' || fields.length > 0 || fieldWasQuoted) {
    commitField();
    appendRow(fields);
  }

  // No filtering pass here: appendRow already dropped the blank rows on the way in,
  // having first counted them against the bound.
  return rows;
}


// ---------------------------------------------------------------------------
// Group 5 - Geocoding providers
// Source: Technical Specification 6.3.4.1, 6.3.4.2, 6.3.4.3
// ---------------------------------------------------------------------------

/**
 * Resolves `GEOCODING_PROVIDER` to the ordered list of providers to attempt.
 *
 * Accepted values are `census`, `nominatim`, `google`, `smartystreets`, and `fallback`.
 * The four provider names resolve to a single-element list; `fallback` resolves to the
 * chain Census, then Nominatim, then Google. Comparison is exact, so a typo surfaces as
 * an error instead of silently selecting a provider nobody chose, and the rejected value
 * is not repeated in the message - which names the accepted values instead - because it
 * may be a credential pasted into the wrong variable.
 *
 * `GEOCODING_PROVIDER` is required and has no default. An unset or blank variable is a
 * configuration error rather than an implicit `fallback`: the specification enumerates
 * five values but names no default, and auto-populating one would decide on the
 * operator's behalf which upstream services a deployment contacts and whose quota it
 * spends. `fallback` is available when the chain is what you want.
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
    // Census first, then Nominatim, then Google. The order is the specification's and it
    // is not arbitrary: neither of the first two charges per request, so trying them
    // before spending a metered commercial request keeps the bill at zero for every
    // address they can resolve. Free is not the same as unrestricted - Nominatim's usage
    // policy caps a client at one request per second and reserves the public instance for
    // applications whose primary function is not geocoding, which is why reaching that
    // link at all is an operator decision documented on geocodeWithNominatim.
    // Source: Technical Specification 6.3.4.2; OSMF Nominatim Usage Policy
    return [...PROVIDER_FALLBACK_CHAIN];
  }

  if (configured === 'census' || configured === 'nominatim' || configured === 'google' || configured === 'smartystreets') {
    return [configured];
  }

  // The rejected value is not echoed back. It would reach a caller through the `/api/*`
  // bodies and `/ready`, both readable by anyone who can reach the service, and the
  // commonest way this branch is hit is a value pasted into the wrong variable - an API
  // key, an auth token, an internal host name. Naming the accepted values tells an
  // operator everything needed to fix the setting; the rejected text adds only risk.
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
 * nothing to derive either from. Its coordinates are interpolated along a TIGER/Line
 * address range, which is why a match carries `fromAddress` and `toAddress` components
 * spanning many house numbers.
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
 * // No credential and no configuration are needed for this provider.
 * await geocodeWithCensus('2763 BELL RD, MANSFIELD, OH 44904', 10000);
 * // { latitude: 40.712957218126, longitude: -82.613242271636, provider: 'census',
 * //   confidence: null, match_type: 'unknown' }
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
  const latitude = toFiniteCoordinate(coordinates.y, AXIS_LATITUDE);
  const longitude = toFiniteCoordinate(coordinates.x, AXIS_LONGITUDE);
  if (latitude === null || longitude === null) {
    throw createProviderError(
      'census',
      'malformed_payload',
      'census returned coordinates that are not finite numbers within the valid latitude and longitude range.'
    );
  }

  return {
    latitude,
    longitude,
    provider: 'census',
    // Reported as absent, not derived. The `locations/onelineaddress` interface publishes
    // no quality field at all - a match carries `tigerLine`, `coordinates`,
    // `addressComponents` and `matchedAddress`, none of which rates it. Counting
    // candidates is no substitute: the response this documentation was verified against
    // returns one candidate spanning house numbers 2763 to 2939 on a single TIGER line,
    // so its coordinate is interpolated along an address range by construction, and
    // `1 / candidateCount` would have dressed that up as certainty.
    confidence: null,
    match_type: MATCH_TYPE_UNKNOWN
  };
}

/**
 * Geocodes a query with Nominatim (OpenStreetMap).
 *
 * Requires no API key, which is why this provider has to be read about before it is
 * selected rather than after.
 *
 * **The compiled-in endpoint is not a deployable target for this service.** The
 * OpenStreetMap Foundation's Nominatim Usage Policy requires applications whose primary
 * function is related to geocoding to run their own service, and that is exactly what this
 * service is, so the public instance `NOMINATIM_ENDPOINT` names is for local trial only. A
 * deployment either points that hostname at an instance it runs or selects `census`,
 * `google`, or `smartystreets`. The endpoint is a module constant because the
 * specification names four environment variables and no endpoint override, which makes
 * substitution a deployment-level act rather than a setting this service reads.
 *
 * **And substituting an instance is not only a DNS change.** The call is HTTPS to a fixed
 * hostname, so TLS still demands a certificate valid for `nominatim.openstreetmap.org`: an
 * instance presenting its own fails the handshake, reported here as `transport_failure` and
 * indistinguishable from an unreachable host. A workable substitution terminates TLS where
 * a certificate this process trusts for that name is held. This service neither disables
 * verification nor reads a CA setting.
 *
 * Attribution and caching stay the operator's: `GeocodeResult` has five
 * specification-fixed keys and no room for the ODbL licence field, and this service has no
 * cache. What the adapter does do is send the identifying `User-Agent` and space the
 * requests it issues at no less than one per second - a per-process floor rather than
 * deployment compliance, the limit being on summed traffic. README.md, section Running the
 * nominatim provider, carries the full policy summary and the routing options.
 *
 * @param {string} query - One-line address query.
 * @param {number} timeoutMs - Per-attempt timeout in milliseconds; 10000 for this
 * provider.
 * @param {?AbortSignal} [signal] - Operation signal, combined with this provider's
 * own per-attempt timeout so whichever limit expires first releases the connection.
 * @returns {Promise<?GeocodeResult>} The best match, or `null` when the provider
 * answered with an empty candidate array.
 * @throws {Error} With `errorType` `geocoding_error` when the request times out, the
 * connection fails, the provider answers with a non-2xx status or a non-JSON content
 * type, or its payload is malformed - not an array, a candidate that is not an object, or
 * coordinates that are not finite numbers. A cancellation error when the client
 * disconnected or the request deadline expired, including while waiting for a turn in the
 * rate-limit queue.
 * @example
 * // Against an instance you run, reached as described above. The coordinates are
 * // whatever that instance answers with, so they are not reproduced here; the other
 * // three keys are fixed by this adapter.
 * const result = await geocodeWithNominatim('2763 BELL RD, MANSFIELD, OH 44904', 10000);
 * // result.provider   === 'nominatim'
 * // result.confidence === null      // no quality signal is derivable, see below
 * // result.match_type === 'unknown'
 * // result.latitude and result.longitude are finite numbers
 * @see Technical Specification 6.3.2.3, 6.3.4.1; OSMF Nominatim Usage Policy
 */
async function geocodeWithNominatim(query, timeoutMs, signal) {
  const url = new URL(NOMINATIM_ENDPOINT);

  // Spacing is enforced here rather than left to the caller because the obligation is
  // the provider's, not the caller's: a batch of 50 addresses would otherwise issue 50
  // requests in well under a second and risk being blocked. Waiting for a turn can
  // itself fail - a disconnected client or an expired deadline ends the wait - and that
  // is a cancellation rather than a provider fault, so it is classified as terminal
  // instead of retried.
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

  // The search endpoint answers with a JSON array. Anything else is a malformed payload
  // rather than a no-match: returning `null` for it would report "no such address" on the
  // strength of a response this adapter had not understood.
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
  const latitude = toFiniteCoordinate(best.lat, AXIS_LATITUDE);
  const longitude = toFiniteCoordinate(best.lon, AXIS_LONGITUDE);
  if (latitude === null || longitude === null) {
    throw createProviderError(
      'nominatim',
      'malformed_payload',
      'nominatim returned coordinates that are not finite numbers within the valid latitude and longitude range.'
    );
  }

  // Why the `licence` field Nominatim returns is not carried into the object below:
  // `GeocodeResult` has five keys fixed by the specification, and adding a sixth - or
  // inventing a response header - would change a frozen contract on this adapter's
  // authority alone. The ODbL attribution the policy requires is therefore the operator's
  // to display in whatever surface presents these coordinates; emitting it through the
  // API needs a contract decision, which belongs to whoever owns the specification.
  return {
    latitude,
    longitude,
    provider: 'nominatim',
    // Reported as absent for the same reason as Census, though the temptation is stronger
    // here because Nominatim returns numbers that look like quality scores and are not.
    // `importance` ranks a place's prominence independently of the query, so a perfectly
    // matched rural address scores low while a vaguely matched landmark scores high -
    // using it as `confidence` inverts the meaning for exactly the addresses this service
    // handles. `place_rank` describes the granularity of the returned feature: rank 30
    // says "this is a building", not "this is the building you asked for", so reading it
    // as exactness would grade any confidently wrong house match `exact`.
    confidence: null,
    match_type: MATCH_TYPE_UNKNOWN
  };
}

/**
 * Geocodes a query with the Google Maps Geocoding API.
 *
 * Requires `GOOGLE_MAPS_API_KEY`. Obtain a key in the Google Cloud console, enable the
 * Geocoding API for the project, and put the key in the environment this process reads:
 * this service reads `process.env` only and parses no `.env` file, so export it, have
 * your platform inject it, or start Node with `--env-file`. Requests are metered against
 * the project's quota, which is why this provider sits last in the fallback chain.
 *
 * This is the one provider whose `confidence` rests on published quality signals:
 * `location_type` states how Google obtained the coordinate and `partial_match` that it did
 * not match the request exactly. The numeric scale applied to them is this service's own
 * heuristic rather than a Google score, and where `location_type` is absent or unrecognized
 * both keys are reported as absent rather than graded down. Only `UNKNOWN_ERROR` is
 * retried, being the only status Google documents as possibly succeeding next time;
 * exhausted quota and a rejected key fail immediately, since retrying them spends the
 * budget to reach the same answer while reporting it as transient.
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
 * provider answers with a non-2xx status, its body is not the documented JSON
 * object, its payload reports a status other than `OK` or `ZERO_RESULTS`, or the
 * result lacks finite `geometry.location` coordinates.
 * @example
 * // With GOOGLE_MAPS_API_KEY set in the process environment. The coordinates and the
 * // grade depend on the answer for the address, so they are not reproduced here:
 * // `confidence` and `match_type` follow `location_type` and `partial_match` through the
 * // mapping documented above, and a ROOFTOP result that is not partial is the only one
 * // graded `exact`.
 * const result = await geocodeWithGoogle('2763 BELL RD, MANSFIELD, OH 44904', 5000);
 * // result.provider === 'google'
 * // result.latitude and result.longitude are finite numbers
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

  // The container is checked before `status` is read, as it is in the three sibling
  // adapters. `readProviderJson` hands back whatever JSON arrived, and `null` is valid
  // JSON: dereferencing it raises a `TypeError` this module did not construct, which the
  // disclosure boundary can only reduce to `unavailable` - the token reserved for a
  // failure this service could not classify. A provider that answered with the wrong
  // shape would then be reported as an unexplained internal fault, and the same input
  // class would be diagnosed one way here and another for every other provider. An array
  // is refused for the same reason rather than allowed to fall through as a body with no
  // `status`: the Geocoding API documents a JSON object, so anything else is a payload
  // this adapter cannot read.
  // Source: Technical Specification 6.3.4.5
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    throw createProviderError('google', 'malformed_payload', 'google answered with a body that is not an object.');
  }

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
    // Each link of `best.geometry.location` is checked rather than dereferenced, so a
    // result missing any of them produces a classified provider error instead of a
    // TypeError thrown from inside the adapter.
    throw createProviderError('google', 'malformed_payload', 'google returned a result without geometry.location.');
  }

  const latitude = toFiniteCoordinate(location.lat, AXIS_LATITUDE);
  const longitude = toFiniteCoordinate(location.lng, AXIS_LONGITUDE);
  if (latitude === null || longitude === null) {
    throw createProviderError(
      'google',
      'malformed_payload',
      'google returned coordinates that are not finite numbers within the valid latitude and longitude range.'
    );
  }

  // Unlike Census and Nominatim, Google publishes match-quality signals, so the mapping
  // rests on something real: `location_type` states how the coordinate was obtained and
  // `partial_match` states that the geocoder did not match the request exactly. The
  // numbers, though, are this service's - Google publishes ordered categories rather than
  // a score - so the values here, and halving on a partial match, are a service-local
  // heuristic preserving that ordering on the common 0..1 scale, not comparable with
  // another provider's confidence. That is why `provider` is part of the result.
  const locationType = typeof best.geometry?.location_type === 'string' ? best.geometry.location_type : null;
  const isPartial = best.partial_match === true;
  const baseConfidence = locationType === null ? null : GOOGLE_CONFIDENCE_BY_LOCATION_TYPE[locationType] ?? null;

  // An absent or unrecognized location_type leaves nothing to grade, so the result reports
  // the coordinate with its quality unstated rather than defaulting to the worst tier,
  // which would assert a grade Google had not given.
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
 * **Both are sent as an `Authorization: Basic` header, never as query parameters.**
 * Smarty accepts either and documents Basic for server-to-server use; the difference is
 * what each form leaves at rest. A query string is copied into proxy access logs,
 * provider-side request logs, and tracing spans as a matter of routine, and
 * `SMARTYSTREETS_AUTH_TOKEN` is a secret, so every copy is the secret in plain text
 * somewhere nobody reviews. A deployment should still confirm that whatever fronts this
 * service redacts `Authorization` rather than logging it.
 *
 * Confidence is derived from `metadata.precision`, whose documented values are `Unknown`,
 * `Zip5` through `Zip9`, `Street`, `Parcel`, and `Rooftop`. Only `Rooftop` maps to `exact`:
 * `Parcel` is a property-parcel centroid the provider's own guidance warns can sit far from
 * the building, and `Street` is interpolated along the street from the house number. The
 * numeric scale is this service's heuristic over that ordering rather than a Smarty score,
 * and an undocumented precision is refused rather than graded. The `Street`, `Parcel`, and
 * `Rooftop` tiers require the US Rooftop Geocoding subscription; the basic plan tops out at
 * `Zip9`. This provider is reachable only by setting `GEOCODING_PROVIDER=smartystreets`,
 * being deliberately absent from the specification's Census, Nominatim, Google chain.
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
 * answers with a non-2xx status or a redirect, or the payload is not an array of
 * candidates carrying documented precision and coordinates that are finite and inside
 * the valid latitude and longitude range.
 * @example
 * // With SMARTYSTREETS_AUTH_ID and SMARTYSTREETS_AUTH_TOKEN both set in the process
 * // environment. The coordinates and the grade follow `metadata.precision`, which
 * // depends on the address and on the plan the credentials belong to, so they are not
 * // reproduced here: only a `Rooftop` precision is graded `exact`, and on the basic plan
 * // the best available precision is `Zip9`.
 * const result = await geocodeWithSmartyStreets('2763 BELL RD, MANSFIELD, OH 44904', 5000);
 * // result.provider === 'smartystreets'
 * // result.latitude and result.longitude are finite numbers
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
  url.searchParams.set('street', query);
  url.searchParams.set('candidates', '1');

  // The credentials travel in an `Authorization` header, not in the query string.
  //
  // Both forms authenticate, and Smarty documents HTTP Basic as the server-to-server
  // option, but they do not leak alike. A URL is retained in far more places than a
  // request header: proxy and load-balancer access logs, provider-side request logs,
  // APM and tracing spans, and any `Referer` a subsequent request carries. `auth-token`
  // is a secret, so every one of those is a copy of it sitting in plain text somewhere
  // nobody audits. A header is at least redactable by convention and by default in most
  // log tooling. The transport is HTTPS either way, so this is about what survives at
  // rest after a request nobody thought about again.
  //
  // `Content-type` is sent because the US Street API reference lists it among the headers
  // required for all requests. It is redundant by HTTP semantics: `Content-Type`
  // describes the representation being SENT, and this GET has no body to describe -
  // negotiating the response is `Accept`'s job, which is why both headers are here. The
  // provider's own GET examples omit it, so the requirement is ambiguous as published; it
  // is sent anyway because a header the server ignores costs nothing while a missing
  // required header can be rejected.
  const response = await fetchProvider(url, 'smartystreets', timeoutMs, signal, {
    Accept: 'application/json',
    'Content-type': 'application/json',
    Authorization: `Basic ${Buffer.from(`${authId}:${authToken}`, 'utf8').toString('base64')}`
  });

  // The URL no longer carries the credentials, but it is still withheld from every
  // message this adapter raises - as it is for every provider - because a message that
  // quotes a request URL is one refactor away from quoting one that does.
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

  const latitude = toFiniteCoordinate(metadata.latitude, AXIS_LATITUDE);
  const longitude = toFiniteCoordinate(metadata.longitude, AXIS_LONGITUDE);
  if (latitude === null || longitude === null) {
    // `Unknown` precision with no coordinates is Smarty saying it verified the
    // address but has no geocode for it, which is a genuine no-match. Any other
    // precision promises a coordinate, so its absence is a broken payload. Note this
    // treats an out-of-range coordinate under `Unknown` precision as a no-match too,
    // which is the conservative reading: the provider has already said it has no
    // usable geocode, so there is nothing to salvage either way.
    if (precision === 'Unknown') {
      return null;
    }
    throw createProviderError(
      'smartystreets',
      'malformed_payload',
      'smartystreets returned coordinates that are not finite numbers within the valid latitude and longitude range.'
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
 * The operation runs `retries + 1` times at most. Each computed wait is drawn uniformly
 * from the lower half of an interval that doubles per attempt - `[250, 500)` ms before
 * the second attempt and `[500, 1000)` ms before the third - so a briefly saturated
 * provider gets progressively more room while no two callers wait the same amount. That
 * is equal jitter: half the interval fixed, half random, which preserves the mean
 * spacing instead of halving it as full jitter over `[0, interval)` would.
 *
 * Retrying is opt-in. Only an error marked `retryable` is attempted again; anything else
 * is rethrown immediately, because a failure of unknown character is far more often
 * permanent - a rejected credential, a malformed request, a schema the adapter cannot
 * read - and retrying those spends the request's budget, and a metered provider's quota,
 * to arrive at the same answer. `readProviderJson` and the adapters decide what qualifies.
 *
 * A provider-supplied `Retry-After` replaces the computed backoff and is not jittered,
 * since a server that named an instant should not have its callers scattered around it -
 * but only up to a one-minute ceiling, twice the whole request budget, above which the
 * attempt ends at once with the provider's error intact. A delay under the ceiling is
 * waited out and is *not* weighed against the time the request has left, because this
 * function holds a cancellation signal rather than a deadline; the abortable sleep is what
 * ends a wait the request cannot afford, propagating that cancellation instead of trying
 * again. Measured: `Retry-After: 1` produces a second attempt 1002 to 1014 ms later;
 * `Retry-After: 300` ends the attempt in about a millisecond; a 30-second delay under a
 * signal expiring at 500 ms ends at 502 to 512 ms.
 *
 * @param {RetryableOperation} operation - The asynchronous operation to attempt.
 * @param {number} retries - Number of retries after the first attempt: 1 for Census and
 * Nominatim, 2 for Google and SmartyStreets.
 * @param {?AbortSignal} [signal] - Operation signal. Makes the backoff wait interruptible
 * and stops the loop once cancelled, since the budget that would fund a further attempt
 * is the budget that just expired.
 * @returns {Promise<?GeocodeResult>} Whatever the operation resolves with on its first
 * successful attempt.
 * @throws {Error} The error from the final attempt once the budget is exhausted, the
 * first non-retryable error, or the retryable error whose requested delay exceeded the
 * one-minute ceiling. When the operation is cancelled during a backoff wait, the signal's
 * own abort reason propagates in place of any of those.
 * @example
 * // Census gets one retry, so the operation runs at most twice; a retryable failure on
 * // the first attempt is followed by a wait in [250, 500) ms.
 * await withRetry(() => geocodeWithCensus(query, 10000), 1);
 * @see Technical Specification 6.3.5.1
 */
async function withRetry(operation, retries, signal) {
  // The retry budget differs per provider for a reason worth stating: Census and Nominatim
  // carry no per-request charge but are slower, so one extra attempt against a 10-second
  // timeout is a cheap way to ride out a hiccup, while Google and SmartyStreets are fast
  // but charge per request, so a shorter 5-second timeout with two retries spends the same
  // wall-clock budget in smaller, more responsive units.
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

      // A server-supplied Retry-After replaces the computed backoff rather than adding to
      // it: the provider knows when it will be ready and this module does not.
      let delayMs;
      if (typeof error.retryAfterMs === 'number') {
        // Above the ceiling the attempt ends here rather than sleeping toward an instant
        // this request cannot reach, and rather than retrying sooner than asked, which
        // would hit a provider that has just said not to. Below it the delay is waited out
        // as asked, unweighed against the time left, because the abortable sleep already
        // ends it if the deadline fires - see this function's documentation.
        if (error.retryAfterMs > RETRY_AFTER_CEILING_MS) {
          break;
        }
        delayMs = error.retryAfterMs;
      } else {
        // Equal jitter over the doubling interval: half of it is fixed and half random, so
        // the window is [base/2, base) and the mean spacing is preserved rather than halved
        // as it would be under full jitter. The random component is what keeps a fleet of
        // instances from reconverging on a recovering provider in lockstep, which is how
        // one hiccup becomes a self-sustained outage.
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
  // A startup failure has to be silent, and both of its shapes are handled here: left
  // alone, an unbindable port becomes an unhandled 'error' event and a bad PORT an uncaught
  // exception, and either way Node prints a stack trace naming this file's absolute path
  // and its own net internals - unrequested output, and a needless disclosure of the
  // filesystem layout. The exit status carries the signal instead, which an orchestrator,
  // a shell and a supervisor all already read; the README documents `echo $?` as the check.
  // Both handlers are installed only on this path, so a caller that imports the module and
  // calls startServer itself keeps the documented behavior.
  try {
    const server = startServer();
    server.on('error', () => {
      // No close() call: after a failed listen the handle is already released, so nothing
      // holds the loop open and the process exits on its own with this status, whereas
      // close() on a server that never listened would emit another 'error' and re-enter
      // this handler.
      process.exitCode = 1;
    });
  } catch {
    process.exitCode = 1;
  }
}
