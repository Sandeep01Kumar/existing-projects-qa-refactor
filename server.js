/**
 * @file Address Geocoding Service - an HTTP service that parses, validates,
 * normalizes, and geocodes US postal addresses supplied as single values,
 * as JSON batches, or as an uploaded CSV file.
 *
 * The service exposes five endpoints and runs a four-stage pipeline over every
 * address it receives: parsing, validation, normalization, and geocoding. Each
 * stage either produces the schema the next stage consumes or contributes a
 * structured {@link module:server~ProcessingError} describing why it could not.
 *
 * Built on Node core only - `node:http` and `node:fs` plus the global `fetch`.
 * There are no runtime dependencies.
 *
 * Source: Technical Specification §7.2.2 (endpoint surface)
 * Source: Technical Specification §2.1 F-001..F-008 (features and schemas)
 * Source: Technical Specification §6.3.4.1 (provider configuration matrix)
 * Source: geoaddress-50-csv.csv:L1-L51 (data contract)
 *
 * @module server
 */

'use strict';

const http = require('node:http');
const fs = require('node:fs');

/**
 * Default TCP port the service binds when `PORT` is not set in the environment.
 *
 * This is the one and only default the service supplies for a configuration
 * value, and it exists because the specification names the local development
 * target explicitly.
 *
 * Source: Technical Specification §8.1.2.3 (local development target localhost:8000)
 *
 * @constant {number}
 */
const DEFAULT_PORT = 8000;

/**
 * Per-request timeout in milliseconds, applied to the `node:http` server.
 *
 * Node's `server.requestTimeout` is how the specification's 30 second request
 * timeout is honored without a WSGI server in front of the process.
 *
 * Source: Technical Specification §6.3.2.5 (request timeout 30 seconds)
 *
 * @constant {number}
 */
const REQUEST_TIMEOUT_MS = 30000;

/**
 * Maximum number of addresses accepted by a single batch request.
 *
 * Source: Technical Specification §6.3.2.5 (batch size 1000 addresses)
 *
 * @constant {number}
 */
const MAX_BATCH_SIZE = 1000;

/**
 * Maximum number of data rows accepted from an uploaded CSV file.
 *
 * Counted after the header row, so a conforming upload may contain up to 1001
 * physical lines.
 *
 * Source: Technical Specification §6.3.2.5 (CSV row limit 1000 rows)
 *
 * @constant {number}
 */
const MAX_CSV_ROWS = 1000;

/**
 * Maximum accepted request body size in bytes.
 *
 * The specification states element counts - 1000 addresses and 1000 CSV rows -
 * but no byte ceiling, so this value is *derived* from those stated counts
 * rather than chosen arbitrarily: 1000 records at 1 KiB each. For scale, the
 * longest value in the reference dataset is 57 bytes, so 1 KiB per record is
 * roughly eighteen times the observed maximum.
 *
 * Source: Technical Specification §6.3.2.5 (batch size 1000 addresses, CSV row limit 1000 rows)
 * Source: geoaddress-50-csv.csv:L4 (longest record in the reference dataset, 57 bytes)
 *
 * @constant {number}
 */
const MAX_REQUEST_BYTES = MAX_BATCH_SIZE * 1024;

/**
 * Number of comma-separated components every address value must contain:
 * street, city, state, and ZIP.
 *
 * Source: Technical Specification §2.1 F-004 (expected data elements)
 * Source: geoaddress-50-csv.csv:L2-L51 (all 50 records carry exactly four components)
 *
 * @constant {number}
 */
const ADDRESS_COMPONENT_COUNT = 4;

/**
 * Pattern a ZIP value must match: five digits, optionally followed by a hyphen
 * and the four digit ZIP+4 add-on.
 *
 * The pattern is reproduced from the specification exactly as `^\d{5}(-\d{4})?$`.
 *
 * Source: Technical Specification §2.1 F-005 (validation rules)
 *
 * @constant {RegExp}
 */
const ZIP_PATTERN = /^\d{5}(-\d{4})?$/;

/**
 * Pattern a state value must match: exactly two alphabetic characters.
 *
 * Both cases are accepted here because validation runs on the *parsed* value,
 * before normalization has had a chance to upper-case it. The reference dataset
 * contains `OH` and `oh` would be equally valid input.
 *
 * Source: Technical Specification §2.1 F-005 (two-letter alpha state code)
 *
 * @constant {RegExp}
 */
const STATE_PATTERN = /^[A-Za-z]{2}$/;

/**
 * Relative path of the reference dataset shipped with the repository.
 *
 * Source: geoaddress-50-csv.csv:L1-L51
 *
 * @constant {string}
 */
const DATASET_PATH = 'geoaddress-50-csv.csv';

/**
 * Value identifying this service to the Nominatim geocoding provider.
 *
 * Nominatim requires callers to identify themselves with a descriptive
 * User-Agent. This is held as a module constant rather than as a sixth
 * environment variable, deliberately: the specification enumerates exactly four
 * geocoding environment variables and inventing a fifth would extend a frozen
 * configuration surface.
 *
 * Source: Technical Specification §6.3.2.3 (Nominatim User-Agent identification)
 * Source: Technical Specification §6.3.4.3 (the four geocoding environment variables)
 *
 * @constant {string}
 */
const NOMINATIM_USER_AGENT = 'address-geocoding-service/1.0.0';

/**
 * Base delay in milliseconds for the exponential backoff applied between retry
 * attempts.
 *
 * The specification fixes retry *counts* per provider but not the delay, so
 * this value is derived from the strictest documented provider constraint:
 * Nominatim permits 1 request per second, which makes 1000 ms the smallest
 * delay that cannot violate any documented rate limit.
 *
 * Source: Technical Specification §6.3.4.1 (Nominatim rate limit 1 request/second)
 * Source: Technical Specification §6.3.5.1 (retry configuration)
 *
 * @constant {number}
 */
const RETRY_BASE_DELAY_MS = 1000;

/**
 * The five valid values of the `GEOCODING_PROVIDER` environment variable.
 *
 * Reproduced verbatim and in the order the specification lists them. Four name
 * a single provider; `fallback` names the chain in {@link module:server~FALLBACK_PROVIDER_CHAIN}.
 *
 * Source: Technical Specification §6.3.4.3 (GEOCODING_PROVIDER valid values)
 *
 * @constant {string[]}
 */
const VALID_PROVIDERS = ['census', 'nominatim', 'google', 'smartystreets', 'fallback'];

/**
 * Provider attempt order used when the fallback chain is selected.
 *
 * Census first, then Nominatim, then Google. This order is the specification's,
 * not an implementation convenience, and {@link module:server~selectProvider}
 * reproduces it rather than re-deriving it.
 *
 * Source: Technical Specification §6.3.4.2 (fallback order Census -> Nominatim -> Google)
 *
 * @constant {string[]}
 */
const FALLBACK_PROVIDER_CHAIN = ['census', 'nominatim', 'google'];

/**
 * Per-provider request timeout and retry budget.
 *
 * The two credential-free providers get the longer 10 second timeout and a
 * single retry; the two commercial providers get a 5 second timeout and two
 * retries.
 *
 * Source: Technical Specification §6.3.4.1 (provider configuration matrix)
 * Source: Technical Specification §6.3.5.1 (retry configuration)
 *
 * @constant {Object<string, {timeoutMs: number, retries: number}>}
 */
const PROVIDER_SETTINGS = {
  census: { timeoutMs: 10000, retries: 1 },
  nominatim: { timeoutMs: 10000, retries: 1 },
  google: { timeoutMs: 5000, retries: 2 },
  smartystreets: { timeoutMs: 5000, retries: 2 }
};

/**
 * The four pipeline stage names used for error attribution.
 *
 * Every {@link module:server~ProcessingError} carries one of these in its
 * `stage` property so a consumer can tell where in the pipeline a value failed.
 *
 * Source: Technical Specification §6.3.3.2 (pipeline stage model)
 *
 * @constant {Object<string, string>}
 */
const STAGES = {
  parsing: 'parsing',
  validation: 'validation',
  normalization: 'normalization',
  geocoding: 'geocoding'
};

/**
 * The seven error type tokens the service can report.
 *
 * These are the complete, frozen error vocabulary: `parse_error`,
 * `invalid_state`, `invalid_zip`, `missing_component`, `normalization_error`,
 * `geocoding_error`, and `geocoding_no_match`. No other token is ever placed in
 * a {@link module:server~ProcessingError}'s `error_type` property.
 *
 * Source: Technical Specification §2.1 F-008 (error types)
 *
 * @constant {Object<string, string>}
 */
const ERROR_TYPES = {
  parse_error: 'parse_error',
  invalid_state: 'invalid_state',
  invalid_zip: 'invalid_zip',
  missing_component: 'missing_component',
  normalization_error: 'normalization_error',
  geocoding_error: 'geocoding_error',
  geocoding_no_match: 'geocoding_no_match'
};

/**
 * Address components recovered from a raw address value, before normalization.
 *
 * Property names are the plain component names the specification uses for
 * F-004's expected data elements. They are deliberately *not* the `*_norm`
 * names, which belong to {@link module:server~NormalizedAddress}.
 *
 * @typedef {object} ParsedAddress
 * @property {string} street - Street component, trimmed. For example `2763 Bell Rd`.
 * @property {string} city - City component, trimmed. For example `Mansfield`.
 * @property {string} state - State component, trimmed and not yet upper-cased. For example `OH`.
 * @property {string} zip - ZIP component, trimmed, five digit or ZIP+4. For example `44904-9759`.
 * @see Technical Specification §2.1 F-004 Address Parsing, expected data elements
 */

/**
 * Outcome of validating a {@link module:server~ParsedAddress}.
 *
 * `valid` is true only when every one of F-005's four rules passes. When it is
 * false, `errors` holds one entry per failed rule, so a caller sees every
 * problem at once rather than only the first.
 *
 * @typedef {object} ValidationResult
 * @property {boolean} valid - True when all four F-005 validation rules pass.
 * @property {ProcessingError[]} errors - One entry per failed rule; empty when `valid` is true.
 * @see Technical Specification §2.1 F-005 Address Validation, validation rules
 */

/**
 * Normalized address in the F-006 output schema.
 *
 * The five property names are wire keys and are reproduced in snake_case
 * exactly as the specification declares them. Note that the single input `zip`
 * becomes two output fields, `zip5` and `zip4`.
 *
 * @typedef {object} NormalizedAddress
 * @property {string} street_norm - Street with whitespace collapsed and casing standardized.
 * @property {string} city_norm - City with whitespace collapsed and casing standardized.
 * @property {string} state_norm - Two-letter state code, upper-cased.
 * @property {string} zip5 - The five digit portion of the ZIP.
 * @property {string} zip4 - The ZIP+4 add-on, or the empty string when the input carried none.
 * @see Technical Specification §2.1 F-006 Data Normalization, output schema
 */

/**
 * Geocoding result in the F-007 output schema, which is also the common
 * contract every provider adapter returns.
 *
 * `confidence` and `match_type` are populated only from values the provider
 * actually supplies. Providers that publish no comparable field yield `null`
 * rather than a fabricated score, so a consumer can distinguish "the provider
 * did not say" from "the provider said zero".
 *
 * @typedef {object} GeocodeResult
 * @property {number|null} latitude - Latitude in decimal degrees, or null when unavailable.
 * @property {number|null} longitude - Longitude in decimal degrees, or null when unavailable.
 * @property {string} provider - The provider token that produced this result: `census`, `nominatim`, `google`, or `smartystreets`.
 * @property {number|null} confidence - Provider-supplied confidence score, or null when the provider publishes none.
 * @property {string|null} match_type - Provider-supplied match classification, or null when the provider publishes none.
 * @see Technical Specification §2.1 F-007 Geocoding Integration, output schema
 * @see Technical Specification §6.3.4.5 common provider contract
 */

/**
 * Structured error record in the F-008 error schema.
 *
 * Every failure the pipeline reports takes this shape, whichever stage produced
 * it. `error_type` is always one of the seven tokens in
 * {@link module:server~ERROR_TYPES} and `stage` is always one of the four names
 * in {@link module:server~STAGES}.
 *
 * @typedef {object} ProcessingError
 * @property {number|null} row_index - Zero-based index of the offending row within its batch or CSV, or null for a single-address request.
 * @property {string} raw_value - The unmodified input value that failed, reproduced so the caller can correlate it.
 * @property {string} error_type - One of the seven error tokens.
 * @property {string} message - Human-readable explanation of the failure.
 * @property {string} stage - The pipeline stage that produced the error.
 * @see Technical Specification §2.1 F-008 Error Reporting, error schema
 */

/**
 * Composed result of running one address through the whole pipeline.
 *
 * The specification references this composition without enumerating its keys,
 * so the container names `parsed`, `normalized`, `geocode`, and `errors` are an
 * inference stated here explicitly; every *leaf* key inside them is a frozen
 * wire key. A stage that did not run - because an earlier stage failed - leaves
 * its container `null` rather than an empty object, so "did not run" and
 * "ran and found nothing" stay distinguishable.
 *
 * @typedef {object} AddressResult
 * @property {number|null} row_index - Zero-based index within the batch or CSV, or null for a single-address request.
 * @property {string} raw_value - The unmodified input value.
 * @property {ParsedAddress|null} parsed - Components from the parsing stage, or null when parsing failed.
 * @property {NormalizedAddress|null} normalized - Result of the normalization stage, or null when that stage did not run or failed.
 * @property {GeocodeResult|null} geocode - Result of the geocoding stage, or null when that stage did not run or failed.
 * @property {ProcessingError[]} errors - Every error raised while processing this value; empty on full success.
 * @see Technical Specification §6.3.3.2 single address result composition
 */

/**
 * An asynchronous operation that {@link module:server~withRetry} can re-invoke.
 *
 * The callback is invoked **asynchronously** and its returned promise is
 * awaited. It takes no arguments: everything it needs must already be captured
 * in its closure, which keeps the retry wrapper indifferent to what it is
 * retrying.
 *
 * @callback RetryableOperation
 * @returns {Promise<*>} Resolves with the operation's result, or rejects to request a retry.
 */

/**
 * Tokenizes CSV text into rows of fields according to RFC 4180.
 *
 * Quoted fields may contain commas, and a doubled quote inside a quoted field
 * denotes one literal quote character. Both CRLF and LF row terminators are
 * accepted, and the surrounding quotes of a quoted field are consumed rather
 * than returned.
 *
 * @param {string} text - Raw CSV text, typically read straight from a file or request body.
 * @returns {string[][]} One array of field values per row, in file order.
 * @throws {TypeError} When `text` is not a string.
 * @example
 * parseCsv('address\r\n"2763 Bell Rd ,Mansfield,OH, 44904-9759"\r\n');
 * // => [['address'], ['2763 Bell Rd ,Mansfield,OH, 44904-9759']]
 * @see Technical Specification §2.1 F-001 CSV File Upload and Parsing
 */
function parseCsv(text) {
  if (typeof text !== 'string') {
    throw new TypeError('parseCsv expects CSV text as a string.');
  }

  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let sawContent = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];

    if (inQuotes) {
      // Inside a quoted field the delimiter loses its meaning entirely. This is
      // the whole reason a tokenizer is required instead of String.prototype.split:
      // every record in the reference dataset is ONE quoted field that itself
      // contains three commas. Splitting the raw line
      //   "2763 Bell Rd ,Mansfield,OH, 44904-9759"
      // on commas yields four parts, but the first keeps the opening quote and
      // the last keeps the closing one, so the ZIP becomes `44904-9759"` - which
      // fails ^\d{5}(-\d{4})?$ for all 50 records, silently and identically.
      // Source: geoaddress-50-csv.csv:L2
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
      sawContent = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
      sawContent = true;
    } else if (char === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      sawContent = false;
    } else if (char === '\r') {
      // Terminators are dropped here, at tokenization time, rather than later.
      // The dataset is CRLF throughout, and a surviving \r would ride along on
      // the final component of every record - turning the ZIP into "44904-9759\r"
      // and failing validation for reasons no error message would explain.
      // Source: geoaddress-50-csv.csv:L1-L51 (CRLF line terminators throughout)
      continue;
    } else {
      field += char;
      sawContent = true;
    }
  }

  // A file that ends with a terminator leaves no pending field, so only flush
  // when the final line actually carried content.
  if (sawContent || field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

/**
 * Reads a single-column address CSV from disk and returns its raw values.
 *
 * The first row is the header and is discarded; the specification's dataset
 * names that single column `address`. Blank trailing rows are dropped so a file
 * that ends with a terminator does not yield a phantom empty address.
 *
 * @param {string} filePath - Path to the CSV file to read, relative to the process working directory or absolute.
 * @returns {Promise<string[]>} The raw address values in file order, header excluded.
 * @throws {Error} When the file is missing or cannot be read.
 * @example
 * const values = await readAddresses('geoaddress-50-csv.csv');
 * // values.length === 50
 * // values[0] === '2763 Bell Rd ,Mansfield,OH, 44904-9759'
 * @see Technical Specification §2.1 F-001 CSV File Upload and Parsing
 * @see geoaddress-50-csv.csv:L1 header token `address`
 */
async function readAddresses(filePath) {
  if (typeof filePath !== 'string' || filePath === '') {
    throw new TypeError('readAddresses expects a non-empty file path string.');
  }

  let text;
  try {
    text = await fs.promises.readFile(filePath, 'utf8');
  } catch (cause) {
    throw new Error(`Unable to read address dataset at ${filePath}: ${cause.message}`);
  }

  const rows = parseCsv(text);
  return rows
    .slice(1)
    .map((fields) => fields[0])
    .filter((value) => typeof value === 'string' && value.trim() !== '');
}

/**
 * Splits one raw address value into its four components.
 *
 * The input is the value a CSV field or a JSON request supplies, already free of
 * its surrounding quotes. Exactly four comma-separated components are required;
 * anything else is a parsing failure rather than a partially usable address.
 *
 * @param {string} rawValue - One raw address value, for example `2763 Bell Rd ,Mansfield,OH, 44904-9759`.
 * @returns {ParsedAddress} The four components, each trimmed.
 * @throws {TypeError} When `rawValue` is not a string.
 * @throws {Error} When the value does not contain exactly four comma-separated components; carries `errorType` `parse_error`.
 * @example
 * parseAddress('2763 Bell Rd ,Mansfield,OH, 44904-9759');
 * // => { street: '2763 Bell Rd', city: 'Mansfield', state: 'OH', zip: '44904-9759' }
 * @see Technical Specification §2.1 F-004 Address Parsing
 */
function parseAddress(rawValue) {
  if (typeof rawValue !== 'string') {
    throw new TypeError('parseAddress expects a raw address value as a string.');
  }

  // Whitespace around the delimiters is asymmetric in the source data - there is
  // a space BEFORE the street/city comma, none after it, none before the
  // city/state comma, and a space AFTER the state/ZIP comma. Trimming each
  // component after the split is therefore not tidiness: without it `street`
  // keeps a trailing space and `zip` keeps a leading one, and the leading space
  // alone is enough to fail ^\d{5}(-\d{4})?$.
  // Source: geoaddress-50-csv.csv:L2 ("2763 Bell Rd ,Mansfield,OH, 44904-9759")
  const components = rawValue.split(',').map((component) => component.trim());

  if (components.length !== ADDRESS_COMPONENT_COUNT) {
    const error = new Error(
      `Expected ${ADDRESS_COMPONENT_COUNT} comma-separated components, found ${components.length}.`
    );
    error.errorType = ERROR_TYPES.parse_error;
    error.stage = STAGES.parsing;
    throw error;
  }

  const [street, city, state, zip] = components;
  return { street, city, state, zip };
}

/**
 * Applies the four F-005 validation rules to a parsed address.
 *
 * All four rules are evaluated on every call, so the returned `errors` array
 * reports every problem at once instead of stopping at the first. The rules are:
 * all four components present, each non-empty after trimming, a two-letter alpha
 * state code, and a ZIP matching `^\d{5}(-\d{4})?$`. A missing or blank
 * component yields `missing_component`, a bad state yields `invalid_state`, and
 * a bad ZIP yields `invalid_zip`.
 *
 * @param {ParsedAddress} parsed - Components produced by parseAddress.
 * @param {string} rawValue - The unmodified input value, recorded on each error as `raw_value`.
 * @param {number|null} rowIndex - Zero-based row index for batch and CSV input, or null for a single address.
 * @returns {ValidationResult} `valid` plus one ProcessingError per failed rule.
 * @throws {TypeError} When `parsed` is not an object.
 * @example
 * validateAddress({ street: '97 STATE ST', city: 'MANSFIELD', state: 'OH', zip: '44907' }, '97 STATE ST ,MANSFIELD,OH, 44907', 20);
 * // => { valid: true, errors: [] }
 * @example
 * validateAddress({ street: '2763 Bell Rd', city: 'Mansfield', state: 'OHIO', zip: '4490' }, '2763 Bell Rd ,Mansfield,OHIO, 4490', 0);
 * // => { valid: false, errors: [ { error_type: 'invalid_state', ... }, { error_type: 'invalid_zip', ... } ] }
 * @see Technical Specification §2.1 F-005 Address Validation, validation rules
 */
function validateAddress(parsed, rawValue, rowIndex) {
  if (parsed === null || typeof parsed !== 'object') {
    throw new TypeError('validateAddress expects a ParsedAddress object.');
  }

  const errors = [];
  const componentNames = ['street', 'city', 'state', 'zip'];

  // Rule 1 and Rule 2: all four components are required, and each must still
  // hold something once surrounding whitespace is removed.
  componentNames.forEach((name) => {
    const value = parsed[name];
    if (typeof value !== 'string' || value.trim() === '') {
      errors.push(
        createError(
          rowIndex,
          rawValue,
          ERROR_TYPES.missing_component,
          `Component "${name}" is required and must not be empty after trimming.`,
          STAGES.validation
        )
      );
    }
  });

  // Rule 3: the state must be a two-letter alpha code.
  if (typeof parsed.state === 'string' && parsed.state.trim() !== '' && !STATE_PATTERN.test(parsed.state.trim())) {
    errors.push(
      createError(
        rowIndex,
        rawValue,
        ERROR_TYPES.invalid_state,
        `State "${parsed.state}" is not a two-letter alpha state code.`,
        STAGES.validation
      )
    );
  }

  // Rule 4: the ZIP must be five digits, optionally plus the four digit add-on.
  if (typeof parsed.zip === 'string' && parsed.zip.trim() !== '' && !ZIP_PATTERN.test(parsed.zip.trim())) {
    errors.push(
      createError(
        rowIndex,
        rawValue,
        ERROR_TYPES.invalid_zip,
        `ZIP "${parsed.zip}" does not match ^\\d{5}(-\\d{4})?$.`,
        STAGES.validation
      )
    );
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Normalizes a parsed address into the F-006 output schema.
 *
 * Four operations are applied: whitespace is collapsed, street and city casing is
 * standardized, the state is upper-cased, and the ZIP is split into `zip5` and
 * `zip4`.
 *
 * @param {ParsedAddress} parsed - Components produced by parseAddress.
 * @returns {NormalizedAddress} Normalized address with zip5 and zip4 split.
 * @throws {TypeError} When parsed is not an object, or when any component is not a string.
 * @example
 * normalizeAddress({ street: '2763 Bell Rd', city: 'Mansfield', state: 'OH', zip: '44904-9759' });
 * // => { street_norm: '2763 BELL RD', city_norm: 'MANSFIELD', state_norm: 'OH', zip5: '44904', zip4: '9759' }
 * @example
 * normalizeAddress({ street: '97 STATE ST', city: 'MANSFIELD', state: 'OH', zip: '44907' });
 * // => { street_norm: '97 STATE ST', city_norm: 'MANSFIELD', state_norm: 'OH', zip5: '44907', zip4: '' }
 * @see Technical Specification §2.1 F-006 Data Normalization
 */
function normalizeAddress(parsed) {
  if (parsed === null || typeof parsed !== 'object') {
    throw new TypeError('normalizeAddress expects a ParsedAddress object.');
  }

  const { street, city, state, zip } = parsed;
  if ([street, city, state, zip].some((component) => typeof component !== 'string')) {
    throw new TypeError('normalizeAddress expects street, city, state and zip to be strings.');
  }

  // Operation 1: collapse runs of internal whitespace to a single space. The
  // source data varies its spacing around delimiters, so two records naming the
  // same street can differ only in whitespace and would otherwise never compare
  // equal downstream.
  const collapse = (value) => value.trim().replace(/\s+/g, ' ');

  // Operations 2 and 3: standardize casing by upper-casing. Casing in the source
  // data is inconsistent - the majority are mixed case, but two records arrive
  // fully capitalized, so "MANSFIELD" and "Mansfield" both denote one city and
  // must not be treated as two. Upper case is chosen because it is the USPS
  // convention for standardized addresses, and it also makes the two-letter
  // state code canonical.
  // Source: geoaddress-50-csv.csv:L9 ("2960 LEXINGTON STEAM CORNERS RD ,LEXINGTON,OH, 44904")
  // Source: geoaddress-50-csv.csv:L22 ("97 STATE ST ,MANSFIELD,OH, 44907")
  const street_norm = collapse(street).toUpperCase();
  const city_norm = collapse(city).toUpperCase();
  const state_norm = collapse(state).toUpperCase();

  // Operation 4: one input field becomes two output fields. ZIP format is
  // inconsistent in the source - 48 records carry the ZIP+4 add-on and 2 carry
  // only five digits - so consumers cannot rely on a single `zip` string having
  // a stable shape. Splitting it makes `zip5` uniformly present and confines the
  // variability to `zip4`, which is the empty string when the input carried no
  // add-on. It is left empty rather than padded or guessed, because inventing an
  // add-on would fabricate postal data.
  // Source: geoaddress-50-csv.csv:L9 and L22 (the only two five-digit records)
  const normalizedZip = collapse(zip);
  const separatorIndex = normalizedZip.indexOf('-');
  const zip5 = separatorIndex === -1 ? normalizedZip : normalizedZip.slice(0, separatorIndex);
  const zip4 = separatorIndex === -1 ? '' : normalizedZip.slice(separatorIndex + 1);

  return { street_norm, city_norm, state_norm, zip5, zip4 };
}

/**
 * Resolves a configured provider name into the ordered list of providers to try.
 *
 * The five valid values of `GEOCODING_PROVIDER` are `census`, `nominatim`,
 * `google`, `smartystreets`, and `fallback`. The first four each resolve to a
 * single-element list naming that provider. `fallback` resolves to the chain
 * Census, then Nominatim, then Google.
 *
 * Any value outside the enumeration - including an absent one, since
 * `GEOCODING_PROVIDER` has no documented default - resolves to the same chain as
 * `fallback`. That inference is stated here rather than left implicit: the
 * specification does not name a default provider, and the chain is the only
 * option that needs no credential and so cannot fail for want of configuration.
 *
 * @param {string|undefined} configuredProvider - The value of `GEOCODING_PROVIDER`, or undefined when it is unset.
 * @returns {string[]} Provider tokens in the order they should be attempted; never empty.
 * @example
 * selectProvider('census');   // => ['census']
 * @example
 * selectProvider('fallback'); // => ['census', 'nominatim', 'google']
 * @example
 * selectProvider(undefined);  // => ['census', 'nominatim', 'google']
 * @see Technical Specification §6.3.4.3 GEOCODING_PROVIDER valid values
 * @see Technical Specification §6.3.4.2 fallback order
 */
function selectProvider(configuredProvider) {
  const requested = typeof configuredProvider === 'string' ? configuredProvider.trim() : '';

  if (VALID_PROVIDERS.includes(requested) && requested !== 'fallback') {
    return [requested];
  }

  // The chain attempts the free US Census geocoder first and the free
  // OpenStreetMap-backed Nominatim second, reaching commercial Google only when
  // both have failed. The ordering is the specification's and is reproduced
  // rather than re-derived, but it is also the order that spends nothing until it
  // has to: the first two providers need no credential and incur no per-request
  // charge, so a request that any of them can answer never consumes paid quota.
  // Source: Technical Specification §6.3.4.2 (Census -> Nominatim -> Google)
  return FALLBACK_PROVIDER_CHAIN.slice();
}

/**
 * Geocodes a normalized address with the US Census geocoder.
 *
 * The Census geocoder is free and requires no credential, which is why it leads
 * the fallback chain. It publishes neither a numeric confidence score nor a match
 * classification, so `confidence` and `match_type` are both null rather than
 * fabricated values.
 *
 * @param {NormalizedAddress} normalized - Address produced by normalizeAddress.
 * @returns {Promise<GeocodeResult>} Coordinates attributed to provider `census`.
 * @throws {Error} When the HTTP request fails or returns a non-success status; carries `errorType` `geocoding_error`.
 * @throws {Error} When the provider responds successfully but matches nothing; carries `errorType` `geocoding_no_match`.
 * @example
 * const result = await geocodeWithCensus({ street_norm: '2763 BELL RD', city_norm: 'MANSFIELD', state_norm: 'OH', zip5: '44904', zip4: '9759' });
 * // => { latitude: 40.68..., longitude: -82.55..., provider: 'census', confidence: null, match_type: null }
 * @see Technical Specification §2.1 F-007 Geocoding Integration
 * @see Technical Specification §6.3.4.1 provider configuration matrix
 */
async function geocodeWithCensus(normalized) {
  const query = new URLSearchParams({
    street: normalized.street_norm,
    city: normalized.city_norm,
    state: normalized.state_norm,
    zip: normalized.zip5,
    benchmark: 'Public_AR_Current',
    format: 'json'
  });
  const url = `https://geocoding.geo.census.gov/geocoder/locations/address?${query.toString()}`;

  const response = await fetch(url, {
    signal: AbortSignal.timeout(PROVIDER_SETTINGS.census.timeoutMs)
  });
  if (!response.ok) {
    const error = new Error(`Census geocoder responded with HTTP ${response.status}.`);
    error.errorType = ERROR_TYPES.geocoding_error;
    error.stage = STAGES.geocoding;
    throw error;
  }

  const payload = await response.json();
  const matches = payload && payload.result ? payload.result.addressMatches : null;
  if (!Array.isArray(matches) || matches.length === 0) {
    const error = new Error('Census geocoder returned no address matches.');
    error.errorType = ERROR_TYPES.geocoding_no_match;
    error.stage = STAGES.geocoding;
    throw error;
  }

  const coordinates = matches[0].coordinates;
  return {
    latitude: coordinates ? coordinates.y : null,
    longitude: coordinates ? coordinates.x : null,
    provider: 'census',
    confidence: null,
    match_type: null
  };
}

/**
 * Geocodes a normalized address with the Nominatim geocoder.
 *
 * Nominatim requires no API key but does require callers to identify themselves
 * with a descriptive User-Agent, sent here from
 * {@link module:server~NOMINATIM_USER_AGENT}. Its public instance also enforces a
 * rate limit of 1 request per second; callers issuing batches are responsible for
 * respecting it, and the retry backoff is sized so that a retry never breaches it.
 *
 * The provider's `importance` score is carried through as `confidence` and its
 * `type` as `match_type`.
 *
 * @param {NormalizedAddress} normalized - Address produced by normalizeAddress.
 * @returns {Promise<GeocodeResult>} Coordinates attributed to provider `nominatim`.
 * @throws {Error} When the HTTP request fails or returns a non-success status; carries `errorType` `geocoding_error`.
 * @throws {Error} When the provider responds successfully but matches nothing; carries `errorType` `geocoding_no_match`.
 * @example
 * const result = await geocodeWithNominatim({ street_norm: '64 E MAIN ST', city_norm: 'LEXINGTON', state_norm: 'OH', zip5: '44904', zip4: '1264' });
 * // => { latitude: 40.67..., longitude: -82.58..., provider: 'nominatim', confidence: 0.2, match_type: 'house' }
 * @see Technical Specification §6.3.2.3 Nominatim User-Agent identification
 * @see Technical Specification §6.3.4.1 provider configuration matrix
 */
async function geocodeWithNominatim(normalized) {
  const query = new URLSearchParams({
    street: normalized.street_norm,
    city: normalized.city_norm,
    state: normalized.state_norm,
    postalcode: normalized.zip5,
    format: 'json',
    limit: '1'
  });
  const url = `https://nominatim.openstreetmap.org/search?${query.toString()}`;

  const response = await fetch(url, {
    headers: { 'User-Agent': NOMINATIM_USER_AGENT },
    signal: AbortSignal.timeout(PROVIDER_SETTINGS.nominatim.timeoutMs)
  });
  if (!response.ok) {
    const error = new Error(`Nominatim responded with HTTP ${response.status}.`);
    error.errorType = ERROR_TYPES.geocoding_error;
    error.stage = STAGES.geocoding;
    throw error;
  }

  const payload = await response.json();
  if (!Array.isArray(payload) || payload.length === 0) {
    const error = new Error('Nominatim returned no matches.');
    error.errorType = ERROR_TYPES.geocoding_no_match;
    error.stage = STAGES.geocoding;
    throw error;
  }

  const match = payload[0];
  return {
    latitude: match.lat === undefined ? null : Number(match.lat),
    longitude: match.lon === undefined ? null : Number(match.lon),
    provider: 'nominatim',
    confidence: match.importance === undefined ? null : Number(match.importance),
    match_type: match.type === undefined ? null : match.type
  };
}

/**
 * Geocodes a normalized address with the Google Maps Geocoding API.
 *
 * Requires `GOOGLE_MAPS_API_KEY` in the environment; without it the request is
 * refused locally rather than sent, so a missing credential fails immediately
 * instead of consuming a request and a retry. Google bills per request and
 * enforces per-project quota, which is why this provider sits last in the
 * fallback chain.
 *
 * Google publishes no numeric confidence score, so `confidence` is null; its
 * `location_type` is carried through as `match_type`.
 *
 * @param {NormalizedAddress} normalized - Address produced by normalizeAddress.
 * @returns {Promise<GeocodeResult>} Coordinates attributed to provider `google`.
 * @throws {Error} When `GOOGLE_MAPS_API_KEY` is unset, or the request fails, or the API reports an error status; carries `errorType` `geocoding_error`.
 * @throws {Error} When the API reports `ZERO_RESULTS` or returns an empty result set; carries `errorType` `geocoding_no_match`.
 * @example
 * process.env.GOOGLE_MAPS_API_KEY = 'REDACTED_GOOGLE_MAPS_API_KEY';
 * const result = await geocodeWithGoogle({ street_norm: '2763 BELL RD', city_norm: 'MANSFIELD', state_norm: 'OH', zip5: '44904', zip4: '9759' });
 * // => { latitude: 40.68..., longitude: -82.55..., provider: 'google', confidence: null, match_type: 'ROOFTOP' }
 * @see Technical Specification §6.3.4.3 GOOGLE_MAPS_API_KEY
 * @see Technical Specification §6.3.4.1 provider configuration matrix
 */
async function geocodeWithGoogle(normalized) {
  const apiKey = process.env.GOOGLE_MAPS_API_KEY;
  if (!apiKey) {
    const error = new Error('GOOGLE_MAPS_API_KEY is not set; the google provider cannot be used.');
    error.errorType = ERROR_TYPES.geocoding_error;
    error.stage = STAGES.geocoding;
    throw error;
  }

  const zip = normalized.zip4 === '' ? normalized.zip5 : `${normalized.zip5}-${normalized.zip4}`;
  const query = new URLSearchParams({
    address: `${normalized.street_norm}, ${normalized.city_norm}, ${normalized.state_norm} ${zip}`,
    key: apiKey
  });
  const url = `https://maps.googleapis.com/maps/api/geocode/json?${query.toString()}`;

  const response = await fetch(url, {
    signal: AbortSignal.timeout(PROVIDER_SETTINGS.google.timeoutMs)
  });
  if (!response.ok) {
    const error = new Error(`Google Maps Geocoding API responded with HTTP ${response.status}.`);
    error.errorType = ERROR_TYPES.geocoding_error;
    error.stage = STAGES.geocoding;
    throw error;
  }

  const payload = await response.json();
  if (payload.status === 'ZERO_RESULTS' || !Array.isArray(payload.results) || payload.results.length === 0) {
    const error = new Error('Google Maps Geocoding API returned no results.');
    error.errorType = ERROR_TYPES.geocoding_no_match;
    error.stage = STAGES.geocoding;
    throw error;
  }
  if (payload.status !== 'OK') {
    const error = new Error(`Google Maps Geocoding API reported status ${payload.status}.`);
    error.errorType = ERROR_TYPES.geocoding_error;
    error.stage = STAGES.geocoding;
    throw error;
  }

  const geometry = payload.results[0].geometry;
  const location = geometry ? geometry.location : null;
  return {
    latitude: location ? location.lat : null,
    longitude: location ? location.lng : null,
    provider: 'google',
    confidence: null,
    match_type: geometry && geometry.location_type !== undefined ? geometry.location_type : null
  };
}

/**
 * Geocodes a normalized address with the SmartyStreets US Street Address API.
 *
 * Requires two credentials rather than one - `SMARTYSTREETS_AUTH_ID` and
 * `SMARTYSTREETS_AUTH_TOKEN` - and both must be present; either one alone is
 * refused locally rather than sent.
 *
 * SmartyStreets publishes no numeric confidence score, so `confidence` is null;
 * its `metadata.precision` is carried through as `match_type`.
 *
 * @param {NormalizedAddress} normalized - Address produced by normalizeAddress.
 * @returns {Promise<GeocodeResult>} Coordinates attributed to provider `smartystreets`.
 * @throws {Error} When either credential is unset, or the request fails, or the API returns a non-success status; carries `errorType` `geocoding_error`.
 * @throws {Error} When the API returns an empty candidate list; carries `errorType` `geocoding_no_match`.
 * @example
 * process.env.SMARTYSTREETS_AUTH_ID = 'REDACTED_SMARTYSTREETS_AUTH_ID';
 * process.env.SMARTYSTREETS_AUTH_TOKEN = 'REDACTED_SMARTYSTREETS_AUTH_TOKEN';
 * const result = await geocodeWithSmartyStreets({ street_norm: '2763 BELL RD', city_norm: 'MANSFIELD', state_norm: 'OH', zip5: '44904', zip4: '9759' });
 * // => { latitude: 40.68..., longitude: -82.55..., provider: 'smartystreets', confidence: null, match_type: 'Zip9' }
 * @see Technical Specification §6.3.4.3 SMARTYSTREETS_AUTH_ID and SMARTYSTREETS_AUTH_TOKEN
 * @see Technical Specification §6.3.4.1 provider configuration matrix
 */
async function geocodeWithSmartyStreets(normalized) {
  const authId = process.env.SMARTYSTREETS_AUTH_ID;
  const authToken = process.env.SMARTYSTREETS_AUTH_TOKEN;
  if (!authId || !authToken) {
    const error = new Error(
      'SMARTYSTREETS_AUTH_ID and SMARTYSTREETS_AUTH_TOKEN must both be set; the smartystreets provider cannot be used.'
    );
    error.errorType = ERROR_TYPES.geocoding_error;
    error.stage = STAGES.geocoding;
    throw error;
  }

  const query = new URLSearchParams({
    'auth-id': authId,
    'auth-token': authToken,
    street: normalized.street_norm,
    city: normalized.city_norm,
    state: normalized.state_norm,
    zipcode: normalized.zip5,
    candidates: '1'
  });
  const url = `https://us-street.api.smarty.com/street-address?${query.toString()}`;

  const response = await fetch(url, {
    signal: AbortSignal.timeout(PROVIDER_SETTINGS.smartystreets.timeoutMs)
  });
  if (!response.ok) {
    const error = new Error(`SmartyStreets responded with HTTP ${response.status}.`);
    error.errorType = ERROR_TYPES.geocoding_error;
    error.stage = STAGES.geocoding;
    throw error;
  }

  const payload = await response.json();
  if (!Array.isArray(payload) || payload.length === 0) {
    const error = new Error('SmartyStreets returned no candidates.');
    error.errorType = ERROR_TYPES.geocoding_no_match;
    error.stage = STAGES.geocoding;
    throw error;
  }

  const metadata = payload[0].metadata;
  return {
    latitude: metadata && metadata.latitude !== undefined ? metadata.latitude : null,
    longitude: metadata && metadata.longitude !== undefined ? metadata.longitude : null,
    provider: 'smartystreets',
    confidence: null,
    match_type: metadata && metadata.precision !== undefined ? metadata.precision : null
  };
}

/**
 * Invokes an asynchronous operation, retrying it with exponential backoff.
 *
 * The operation is attempted once and then up to `retries` more times, so the
 * total number of attempts is `retries + 1`. The delay before attempt *n* is
 * `baseDelayMs * 2 ** (n - 2)`, giving 1000 ms then 2000 ms for a base delay of
 * 1000 ms. The rejection from the final attempt is the one that propagates, so
 * the caller sees the most recent failure rather than the first.
 *
 * A `geocoding_no_match` rejection is not retried: the provider answered
 * successfully and said there is no match, so repeating the request would return
 * the same answer while spending another request against the provider's quota.
 *
 * @param {RetryableOperation} operation - Zero-argument asynchronous operation to invoke; awaited on every attempt.
 * @param {number} retries - Number of additional attempts after the first; 0 means attempt exactly once.
 * @param {number} baseDelayMs - Delay in milliseconds before the second attempt; doubled for each attempt after that.
 * @returns {Promise<*>} Whatever the operation resolves with on its first successful attempt.
 * @throws {TypeError} When `operation` is not a function.
 * @throws {Error} The rejection from the final attempt, once every attempt has been exhausted.
 * @example
 * const result = await withRetry(() => geocodeWithCensus(normalized), 1, 1000);
 * // Attempts twice at most, waiting 1000 ms before the second attempt.
 * @see Technical Specification §6.3.5.1 retry configuration
 */
async function withRetry(operation, retries, baseDelayMs) {
  if (typeof operation !== 'function') {
    throw new TypeError('withRetry expects operation to be a function.');
  }

  const totalAttempts = retries + 1;
  let lastError;

  for (let attempt = 1; attempt <= totalAttempts; attempt += 1) {
    try {
      return await operation();
    } catch (cause) {
      lastError = cause;

      // A definitive "no match" is an answer, not a failure to obtain one, so it
      // short-circuits the retry loop.
      if (cause && cause.errorType === ERROR_TYPES.geocoding_no_match) {
        throw cause;
      }

      if (attempt < totalAttempts) {
        // Retry counts differ per provider rather than being uniform because the
        // budget follows the cost of being wrong. The two credential-free
        // providers get 1 retry: they are rate limited and free, so hammering
        // them buys nothing and risks a block. The two commercial providers get 2
        // because a paid request that fails on transport is worth re-attempting
        // before the chain gives up and the address goes unresolved. Doubling the
        // delay keeps a struggling provider from being retried faster than it can
        // recover, and the 1000 ms base is itself sized so that even the first
        // retry cannot breach Nominatim's 1 request per second limit.
        // Source: Technical Specification §6.3.5.1 (Census/Nominatim 1 retry, Google/SmartyStreets 2 retries)
        const delayMs = baseDelayMs * 2 ** (attempt - 1);
        await new Promise((resolve) => {
          setTimeout(resolve, delayMs);
        });
      }
    }
  }

  throw lastError;
}

/**
 * Builds a structured error record in the F-008 error schema.
 *
 * The five properties are assembled in the order the specification declares them
 * - `row_index`, `raw_value`, `error_type`, `message`, `stage` - because that
 * order is part of the serialized response shape.
 *
 * `error_type` must be one of the seven tokens `parse_error`, `invalid_state`,
 * `invalid_zip`, `missing_component`, `normalization_error`, `geocoding_error`,
 * or `geocoding_no_match`, and `stage` one of `parsing`, `validation`,
 * `normalization`, or `geocoding`. Passing anything else is a programming error
 * and is rejected rather than silently serialized, so an unknown token can never
 * reach a consumer.
 *
 * @param {number|null} rowIndex - Zero-based index of the offending row, or null for a single-address request.
 * @param {string} rawValue - The unmodified input value that failed.
 * @param {string} errorType - One of the seven error tokens.
 * @param {string} message - Human-readable explanation of the failure.
 * @param {string} stage - One of the four pipeline stage names.
 * @returns {ProcessingError} The structured error record.
 * @throws {TypeError} When `errorType` is not one of the seven tokens, or `stage` is not one of the four stage names.
 * @example
 * createError(0, '2763 Bell Rd ,Mansfield,OH, 4490', 'invalid_zip', 'ZIP "4490" does not match ^\\d{5}(-\\d{4})?$.', 'validation');
 * // => { row_index: 0, raw_value: '2763 Bell Rd ,Mansfield,OH, 4490', error_type: 'invalid_zip', message: '...', stage: 'validation' }
 * @see Technical Specification §2.1 F-008 Error Reporting
 */
function createError(rowIndex, rawValue, errorType, message, stage) {
  if (!Object.prototype.hasOwnProperty.call(ERROR_TYPES, errorType)) {
    throw new TypeError(`Unknown error_type "${errorType}".`);
  }
  if (!Object.prototype.hasOwnProperty.call(STAGES, stage)) {
    throw new TypeError(`Unknown stage "${stage}".`);
  }

  return {
    row_index: rowIndex,
    raw_value: rawValue,
    error_type: errorType,
    message: message,
    stage: stage
  };
}

/**
 * Geocodes a normalized address, honoring provider selection and the fallback chain.
 *
 * The configured provider is resolved through {@link module:server~selectProvider}
 * and each provider in the resulting order is attempted through
 * {@link module:server~withRetry} with that provider's own timeout and retry
 * budget. The first provider to succeed wins and no later provider is contacted.
 *
 * When a provider answers definitively that it has no match, that answer ends the
 * whole attempt: asking a second provider about an address the first could not
 * find is a different question from retrying a failed request. When every
 * provider fails for any other reason, the terminal condition is
 * `geocoding_error`.
 *
 * @param {NormalizedAddress} normalized - Address produced by normalizeAddress.
 * @param {string|undefined} configuredProvider - The value of `GEOCODING_PROVIDER`, or undefined when it is unset.
 * @returns {Promise<GeocodeResult>} The first successful provider result.
 * @throws {Error} When a provider reports no match; carries `errorType` `geocoding_no_match`.
 * @throws {Error} When every provider in the resolved order fails; carries `errorType` `geocoding_error`.
 * @example
 * const result = await geocodeAddress({ street_norm: '2763 BELL RD', city_norm: 'MANSFIELD', state_norm: 'OH', zip5: '44904', zip4: '9759' }, 'census');
 * // => { latitude: 40.68..., longitude: -82.55..., provider: 'census', confidence: null, match_type: null }
 * @see Technical Specification §2.1 F-007 Geocoding Integration
 * @see Technical Specification §6.3.4.2 provider fallback order
 */
async function geocodeAddress(normalized, configuredProvider) {
  const adapters = {
    census: geocodeWithCensus,
    nominatim: geocodeWithNominatim,
    google: geocodeWithGoogle,
    smartystreets: geocodeWithSmartyStreets
  };

  const order = selectProvider(configuredProvider);
  const failures = [];

  for (const name of order) {
    const adapter = adapters[name];
    const settings = PROVIDER_SETTINGS[name];
    try {
      return await withRetry(() => adapter(normalized), settings.retries, RETRY_BASE_DELAY_MS);
    } catch (cause) {
      if (cause && cause.errorType === ERROR_TYPES.geocoding_no_match) {
        throw cause;
      }
      failures.push(`${name}: ${cause.message}`);
    }
  }

  const error = new Error(`All geocoding providers failed (${failures.join('; ')}).`);
  error.errorType = ERROR_TYPES.geocoding_error;
  error.stage = STAGES.geocoding;
  throw error;
}

/**
 * Runs one raw address value through the whole four-stage pipeline.
 *
 * The stages run strictly in order - parsing, validation, normalization,
 * geocoding - and each consumes what the previous produced. A failure short-
 * circuits the remainder: a value that will not parse is never validated, and a
 * value that fails validation is never normalized or geocoded, because sending a
 * known-bad address to a rate-limited external provider spends a request that
 * cannot succeed. Containers for stages that did not run stay null.
 *
 * This function never rejects. Every failure becomes a
 * {@link module:server~ProcessingError} in the returned `errors` array, which is
 * what allows a batch to report per-row outcomes instead of failing wholesale.
 *
 * @param {string} rawValue - One raw address value, as supplied by a request or a CSV row.
 * @param {number|null} rowIndex - Zero-based index within the batch or CSV, or null for a single-address request.
 * @returns {Promise<AddressResult>} The composed result, including any errors raised along the way.
 * @example
 * const result = await processAddress('2763 Bell Rd ,Mansfield,OH, 44904-9759', null);
 * // result.parsed.city === 'Mansfield'
 * // result.normalized.zip5 === '44904'
 * @example
 * const bad = await processAddress('2763 Bell Rd ,Mansfield,OHIO, 4490', 0);
 * // bad.errors.map((e) => e.error_type) => ['invalid_state', 'invalid_zip']
 * // bad.normalized === null
 * @see Technical Specification §6.3.3.2 pipeline stage model
 */
async function processAddress(rawValue, rowIndex) {
  const result = {
    row_index: rowIndex,
    raw_value: rawValue,
    parsed: null,
    normalized: null,
    geocode: null,
    errors: []
  };

  // Stage 1: parsing.
  try {
    result.parsed = parseAddress(rawValue);
  } catch (cause) {
    result.errors.push(
      createError(rowIndex, String(rawValue), ERROR_TYPES.parse_error, cause.message, STAGES.parsing)
    );
    return result;
  }

  // Stage 2: validation. A failure here stops the pipeline.
  const validation = validateAddress(result.parsed, rawValue, rowIndex);
  if (!validation.valid) {
    result.errors.push(...validation.errors);
    return result;
  }

  // Stage 3: normalization.
  try {
    result.normalized = normalizeAddress(result.parsed);
  } catch (cause) {
    result.errors.push(
      createError(rowIndex, rawValue, ERROR_TYPES.normalization_error, cause.message, STAGES.normalization)
    );
    return result;
  }

  // Stage 4: geocoding.
  try {
    result.geocode = await geocodeAddress(result.normalized, process.env.GEOCODING_PROVIDER);
  } catch (cause) {
    const errorType =
      cause && cause.errorType === ERROR_TYPES.geocoding_no_match
        ? ERROR_TYPES.geocoding_no_match
        : ERROR_TYPES.geocoding_error;
    result.errors.push(createError(rowIndex, rawValue, errorType, cause.message, STAGES.geocoding));
  }

  return result;
}

/**
 * Writes a JSON response with the given status code.
 *
 * Every response this service produces goes through here, which is what makes the
 * JSON-only response contract structural rather than a convention: there is no
 * other code path that writes a body, so no endpoint can accidentally answer with
 * HTML or plain text. `Content-Type` is always `application/json` and the byte
 * length is computed from the encoded body so the header is never a guess.
 *
 * @param {http.ServerResponse} res - The response to write to.
 * @param {number} statusCode - HTTP status code: one of 200, 400, 413, 415, 500, or 404 for an unmatched route.
 * @param {Object<string, *>} payload - Body to serialize: an {@link module:server~AddressResult}, a batch envelope carrying `count` and `results`, a probe body carrying `status`, or an error envelope carrying `errors`.
 * @returns {void}
 * @example
 * sendJson(res, 200, { status: 'ok' });
 * // HTTP/1.1 200 OK
 * // Content-Type: application/json
 * // {"status":"ok"}
 * @see Technical Specification §6.3.3.4 HTTP status mapping
 */
function sendJson(res, statusCode, payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(statusCode, {
    'Content-Type': 'application/json',
    'Content-Length': body.length
  });
  res.end(body);
}

/**
 * Reads a request body and parses it as JSON.
 *
 * The body is accumulated in chunks and the running total is checked against
 * `maxBytes` as each chunk arrives, so an oversize payload is rejected while it is
 * still arriving rather than after the whole of it has been buffered. The request
 * must declare `Content-Type: application/json`.
 *
 * @param {http.IncomingMessage} req - The request to read.
 * @param {number} maxBytes - Maximum number of body bytes to accept.
 * @returns {Promise<*>} The parsed JSON value.
 * @throws {Error} When `Content-Type` is not `application/json`; carries `statusCode` 415.
 * @throws {Error} When the body exceeds `maxBytes`; carries `statusCode` 413.
 * @throws {Error} When the body is empty or is not valid JSON; carries `statusCode` 400.
 * @example
 * const body = await readJsonBody(req, 1024000);
 * // For a request body of {"address":"2763 Bell Rd ,Mansfield,OH, 44904-9759"}
 * // body.address === '2763 Bell Rd ,Mansfield,OH, 44904-9759'
 * @see Technical Specification §6.3.2.5 request limits
 * @see Technical Specification §6.3.3.4 HTTP status mapping
 */
async function readJsonBody(req, maxBytes) {
  const contentType = req.headers['content-type'] || '';
  if (!contentType.toLowerCase().includes('application/json')) {
    const error = new Error('Content-Type must be application/json.');
    error.statusCode = 415;
    throw error;
  }

  const chunks = [];
  let total = 0;

  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      const error = new Error(`Request body exceeds the ${maxBytes} byte limit.`);
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }

  const text = Buffer.concat(chunks).toString('utf8');
  if (text.trim() === '') {
    const error = new Error('Request body is empty; a JSON object is required.');
    error.statusCode = 400;
    throw error;
  }

  try {
    return JSON.parse(text);
  } catch (cause) {
    const error = new Error(`Request body is not valid JSON: ${cause.message}`);
    error.statusCode = 400;
    throw error;
  }
}

/**
 * Reads a `multipart/form-data` request and returns the CSV part's text.
 *
 * The boundary is taken from the `Content-Type` header, the body is split on it,
 * and the first part carrying a `filename` is treated as the uploaded file. Only
 * that part's payload is returned; the multipart framing, the part headers, and
 * the trailing CRLF that belongs to the boundary rather than to the data are all
 * removed.
 *
 * @param {http.IncomingMessage} req - The request to read.
 * @param {number} maxBytes - Maximum number of body bytes to accept.
 * @returns {Promise<string>} The uploaded file's contents, decoded as UTF-8 text.
 * @throws {Error} When `Content-Type` is not `multipart/form-data` or declares no boundary; carries `statusCode` 415.
 * @throws {Error} When the body exceeds `maxBytes`; carries `statusCode` 413.
 * @throws {Error} When no file part is present in the body; carries `statusCode` 400.
 * @example
 * const csv = await parseMultipartCsv(req, 1024000);
 * // For an upload of geoaddress-50-csv.csv
 * // csv.startsWith('address') === true
 * @see Technical Specification §2.1 F-001 CSV File Upload and Parsing
 * @see Technical Specification §6.3.3.4 HTTP status mapping
 */
async function parseMultipartCsv(req, maxBytes) {
  const contentType = req.headers['content-type'] || '';
  if (!contentType.toLowerCase().includes('multipart/form-data')) {
    const error = new Error('Content-Type must be multipart/form-data.');
    error.statusCode = 415;
    throw error;
  }

  const boundaryMatch = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType);
  const boundary = boundaryMatch ? (boundaryMatch[1] || boundaryMatch[2]).trim() : '';
  if (boundary === '') {
    const error = new Error('Content-Type multipart/form-data declares no boundary.');
    error.statusCode = 415;
    throw error;
  }

  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      const error = new Error(`Request body exceeds the ${maxBytes} byte limit.`);
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }

  const body = Buffer.concat(chunks).toString('binary');
  const parts = body.split(`--${boundary}`);

  for (const part of parts) {
    const separatorIndex = part.indexOf('\r\n\r\n');
    if (separatorIndex === -1) {
      continue;
    }
    const headerBlock = part.slice(0, separatorIndex);
    if (!/filename=/i.test(headerBlock)) {
      continue;
    }
    // The CRLF immediately before the next boundary delimiter belongs to the
    // multipart framing, not to the uploaded file. Leaving it attached would append
    // a spurious blank line to every upload.
    const payload = part.slice(separatorIndex + 4).replace(/\r\n$/, '');
    return Buffer.from(payload, 'binary').toString('utf8');
  }

  const error = new Error('No file part found in the multipart/form-data body.');
  error.statusCode = 400;
  throw error;
}

/**
 * Dispatches a request to the handler for its method and path.
 *
 * The five routed endpoints are `POST /api/address`, `POST /api/addresses`,
 * `POST /api/upload`, `GET /health`, and `GET /ready`. Anything else - an unknown
 * path, or a known path with the wrong method - is answered 404.
 *
 * The query string is discarded before matching so that `/health?probe=1` routes
 * exactly as `/health` does, which matters because orchestrators routinely append
 * cache-busting parameters to probe URLs.
 *
 * Every handler invocation is wrapped, so an unexpected throw becomes a 500 with a
 * JSON body rather than a socket that hangs until the request timeout fires.
 *
 * @param {http.IncomingMessage} req - The incoming request.
 * @param {http.ServerResponse} res - The response to write to.
 * @returns {Promise<void>} Resolves once a response has been written.
 * @example
 * const server = http.createServer((req, res) => routeRequest(req, res));
 * @see Technical Specification §7.2.2 endpoint surface
 * @see Technical Specification §6.3.3.4 HTTP status mapping
 */
async function routeRequest(req, res) {
  const path = (req.url || '').split('?')[0];
  const method = req.method;

  try {
    if (method === 'POST' && path === '/api/address') {
      await handlePostAddress(req, res);
      return;
    }
    if (method === 'POST' && path === '/api/addresses') {
      await handlePostAddresses(req, res);
      return;
    }
    if (method === 'POST' && path === '/api/upload') {
      await handlePostUpload(req, res);
      return;
    }
    if (method === 'GET' && path === '/health') {
      handleGetHealth(res);
      return;
    }
    if (method === 'GET' && path === '/ready') {
      await handleGetReady(res);
      return;
    }

    sendJson(res, 404, {
      errors: [
        createError(
          null,
          `${method} ${path}`,
          ERROR_TYPES.parse_error,
          `No route matches ${method} ${path}.`,
          STAGES.parsing
        )
      ]
    });
  } catch (cause) {
    // A throw that escapes a handler is a defect rather than a client error, so it
    // maps to 500 - but it is still reported in the same error envelope every other
    // failure uses, so a consumer needs only one parser.
    if (!res.headersSent) {
      sendJson(res, 500, {
        errors: [
          createError(
            null,
            `${method} ${path}`,
            ERROR_TYPES.geocoding_error,
            `Unhandled server error: ${cause.message}`,
            STAGES.geocoding
          )
        ]
      });
    } else {
      res.end();
    }
  }
}

/**
 * Creates the HTTP server, applies the request timeout, and binds the port.
 *
 * The lifecycle is: create the `node:http` server with
 * {@link module:server~routeRequest} as its handler, set `requestTimeout` to
 * 30000 ms, then listen. `requestTimeout` is how the specification's 30 second
 * request timeout is honored on Node core, with no WSGI server or reverse proxy
 * involved.
 *
 * The port is `port` when supplied, otherwise `PORT` from the environment,
 * otherwise 8000. The function returns as soon as `listen` has been called; the
 * returned server emits `listening` when the socket is actually bound.
 *
 * @param {number|string} [port] - Port to bind; falls back to `process.env.PORT`, then to 8000.
 * @returns {http.Server} The created server, already listening or in the act of binding.
 * @example
 * const server = startServer();
 * server.on('listening', () => {
 *   // The service is now answering on http://localhost:8000
 * });
 * @example
 * const server = startServer(3000);
 * // Binds port 3000 instead of the default.
 * @see Technical Specification §6.3.2.5 request timeout 30 seconds
 * @see Technical Specification §8.1.2.3 local development target localhost:8000
 */
function startServer(port) {
  const resolvedPort = Number(port || process.env.PORT || DEFAULT_PORT);
  const server = http.createServer((req, res) => routeRequest(req, res));
  server.requestTimeout = REQUEST_TIMEOUT_MS;
  server.listen(resolvedPort);
  return server;
}

/**
 * Handles `POST /api/address`, processing a single address.
 *
 * Expects `Content-Type: application/json` and a body of the form
 * `{ "address": "<raw value>" }`. The key is `address` because that is the name of
 * the single column in the reference dataset, so one vocabulary covers both the
 * JSON and the CSV entry points. The response body is an
 * {@link module:server~AddressResult}.
 *
 * @param {http.IncomingMessage} req - The incoming request.
 * @param {http.ServerResponse} res - The response to write to.
 * @returns {Promise<void>} Resolves once a response has been written.
 * @example
 * // curl -s -i -X POST http://localhost:8000/api/address \
 * //   -H 'Content-Type: application/json' \
 * //   -d '{"address":"2763 Bell Rd ,Mansfield,OH, 44904-9759"}'
 * //
 * // HTTP/1.1 200 OK
 * // Content-Type: application/json
 * // {"row_index":null,"raw_value":"2763 Bell Rd ,Mansfield,OH, 44904-9759","parsed":{...},"normalized":{...},"geocode":{...},"errors":[]}
 * @see Technical Specification §2.1 F-002 Single Address API
 * @see geoaddress-50-csv.csv:L1 header token `address`
 */
async function handlePostAddress(req, res) {
  let body;
  try {
    body = await readJsonBody(req, MAX_REQUEST_BYTES);
  } catch (cause) {
    sendJson(res, cause.statusCode || 400, {
      errors: [
        createError(null, '', ERROR_TYPES.parse_error, cause.message, STAGES.parsing)
      ]
    });
    return;
  }

  if (body === null || typeof body !== 'object' || typeof body.address !== 'string') {
    sendJson(res, 400, {
      errors: [
        createError(
          null,
          '',
          ERROR_TYPES.missing_component,
          'Request body must be a JSON object with a string "address" property.',
          STAGES.validation
        )
      ]
    });
    return;
  }

  const result = await processAddress(body.address, null);

  // A request that was received, understood, and processed end to end is a
  // successful request even when the address inside it turned out to be
  // unusable. The distinction the status code carries is "did the HTTP exchange
  // work", and the distinction the `errors` array carries is "was the data any
  // good"; conflating them would make a malformed ZIP indistinguishable from a
  // malformed request, and a client could no longer tell a retry-worthy failure
  // from a permanently bad input.
  // Source: Technical Specification §6.3.3.4 (HTTP status mapping)
  sendJson(res, 200, result);
}

/**
 * Handles `POST /api/addresses`, processing a batch of addresses.
 *
 * Expects `Content-Type: application/json` and a body of the form
 * `{ "addresses": ["<raw value>", ...] }` holding at most 1000 entries. Addresses
 * are processed sequentially, in the order supplied, so per-row indices in the
 * response line up with request positions.
 *
 * The response body is `{ "count": <number>, "results": [ ... ] }` where each
 * element is an {@link module:server~AddressResult} carrying its own `row_index`.
 * One unusable address does not fail the batch; it simply carries its own errors.
 *
 * @param {http.IncomingMessage} req - The incoming request.
 * @param {http.ServerResponse} res - The response to write to.
 * @returns {Promise<void>} Resolves once a response has been written.
 * @example
 * // curl -s -i -X POST http://localhost:8000/api/addresses \
 * //   -H 'Content-Type: application/json' \
 * //   -d '{"addresses":["2763 Bell Rd ,Mansfield,OH, 44904-9759","97 STATE ST ,MANSFIELD,OH, 44907"]}'
 * //
 * // HTTP/1.1 200 OK
 * // Content-Type: application/json
 * // {"count":2,"results":[{"row_index":0,...},{"row_index":1,...}]}
 * @see Technical Specification §2.1 F-003 Batch Address API
 * @see Technical Specification §6.3.2.5 batch size 1000 addresses
 */
async function handlePostAddresses(req, res) {
  let body;
  try {
    body = await readJsonBody(req, MAX_REQUEST_BYTES);
  } catch (cause) {
    sendJson(res, cause.statusCode || 400, {
      errors: [
        createError(null, '', ERROR_TYPES.parse_error, cause.message, STAGES.parsing)
      ]
    });
    return;
  }

  if (body === null || typeof body !== 'object' || !Array.isArray(body.addresses)) {
    sendJson(res, 400, {
      errors: [
        createError(
          null,
          '',
          ERROR_TYPES.missing_component,
          'Request body must be a JSON object with an "addresses" array.',
          STAGES.validation
        )
      ]
    });
    return;
  }

  if (body.addresses.length > MAX_BATCH_SIZE) {
    // An oversize batch is refused whole rather than trimmed to the first 1000.
    // Truncating would return 200 with a plausible-looking body, and the caller
    // would have no way to notice that the tail of its batch was silently
    // discarded - the response would be indistinguishable from a batch that
    // really did contain only 1000 addresses. 413 tells the caller exactly what
    // happened and leaves it in control of how to split the work.
    // Source: Technical Specification §6.3.2.5 (batch size 1000 addresses)
    sendJson(res, 413, {
      errors: [
        createError(
          null,
          '',
          ERROR_TYPES.parse_error,
          `Batch contains ${body.addresses.length} addresses; the limit is ${MAX_BATCH_SIZE}.`,
          STAGES.parsing
        )
      ]
    });
    return;
  }

  const results = [];
  for (let index = 0; index < body.addresses.length; index += 1) {
    results.push(await processAddress(body.addresses[index], index));
  }

  sendJson(res, 200, { count: results.length, results: results });
}

/**
 * Handles `POST /api/upload`, processing an uploaded CSV file.
 *
 * Expects `Content-Type: multipart/form-data` with a file part; any other media
 * type is answered 415. The uploaded file is tokenized per RFC 4180, its header
 * row is discarded, and each remaining row's first column is processed as one
 * address. At most 1000 data rows are accepted.
 *
 * The response body is `{ "count": <number>, "results": [ ... ] }`, matching the
 * batch endpoint so a client can consume both with one code path.
 *
 * @param {http.IncomingMessage} req - The incoming request.
 * @param {http.ServerResponse} res - The response to write to.
 * @returns {Promise<void>} Resolves once a response has been written.
 * @example
 * // curl -s -i -X POST http://localhost:8000/api/upload \
 * //   -F 'file=@geoaddress-50-csv.csv'
 * //
 * // HTTP/1.1 200 OK
 * // Content-Type: application/json
 * // {"count":50,"results":[{"row_index":0,...}, ... ]}
 * @see Technical Specification §2.1 F-001 CSV File Upload and Parsing
 * @see Technical Specification §6.3.2.5 CSV row limit 1000 rows
 */
async function handlePostUpload(req, res) {
  let csvText;
  try {
    csvText = await parseMultipartCsv(req, MAX_REQUEST_BYTES);
  } catch (cause) {
    sendJson(res, cause.statusCode || 400, {
      errors: [
        createError(null, '', ERROR_TYPES.parse_error, cause.message, STAGES.parsing)
      ]
    });
    return;
  }

  let values;
  try {
    values = parseCsv(csvText)
      .slice(1)
      .map((fields) => fields[0])
      .filter((value) => typeof value === 'string' && value.trim() !== '');
  } catch (cause) {
    sendJson(res, 400, {
      errors: [
        createError(null, '', ERROR_TYPES.parse_error, cause.message, STAGES.parsing)
      ]
    });
    return;
  }

  if (values.length > MAX_CSV_ROWS) {
    sendJson(res, 413, {
      errors: [
        createError(
          null,
          '',
          ERROR_TYPES.parse_error,
          `Upload contains ${values.length} data rows; the limit is ${MAX_CSV_ROWS}.`,
          STAGES.parsing
        )
      ]
    });
    return;
  }

  const results = [];
  for (let index = 0; index < values.length; index += 1) {
    results.push(await processAddress(values[index], index));
  }

  sendJson(res, 200, { count: results.length, results: results });
}

/**
 * Handles `GET /health`, the liveness probe.
 *
 * Succeeds whenever the process is running and able to serve a request, and checks
 * nothing else. That narrowness is the point: a liveness probe that consulted the
 * dataset or a geocoding provider would report the process as dead during an
 * outage it had no part in, and an orchestrator would restart a healthy container
 * to no effect. Dependency checking belongs to
 * {@link module:server~handleGetReady}.
 *
 * Because the check is constant work, it is safe to probe on a short period - an
 * interval of a few seconds with a one second timeout is ample.
 *
 * @param {http.ServerResponse} res - The response to write to.
 * @returns {void}
 * @example
 * // curl -s -i http://localhost:8000/health
 * //
 * // HTTP/1.1 200 OK
 * // Content-Type: application/json
 * // {"status":"ok"}
 * @see Technical Specification §6.3.5.3 health probe criteria
 */
function handleGetHealth(res) {
  sendJson(res, 200, { status: 'ok' });
}

/**
 * Handles `GET /ready`, the readiness probe.
 *
 * Reports whether the service can actually do useful work, which requires two
 * things: the address dataset must be readable, and the selected geocoding provider
 * must have whatever credentials it needs. A provider selection that cannot
 * possibly succeed - `google` with no `GOOGLE_MAPS_API_KEY`, or `smartystreets`
 * missing either of its two credentials - is reported as not ready here rather
 * than discovered one failed request at a time.
 *
 * No network call is made: the probe verifies that credentials are present, not
 * that they are valid, because contacting a rate-limited external provider on
 * every readiness check would itself become the outage.
 *
 * On success the response is 200 with the provider that will be attempted first.
 * On failure it is 500 with one {@link module:server~ProcessingError} per unmet
 * dependency.
 *
 * @param {http.ServerResponse} res - The response to write to.
 * @returns {Promise<void>} Resolves once a response has been written.
 * @example
 * // curl -s -i http://localhost:8000/ready
 * //
 * // HTTP/1.1 200 OK
 * // Content-Type: application/json
 * // {"status":"ready","provider":"census"}
 * @see Technical Specification §6.3.5.3 readiness probe criteria
 * @see Technical Specification §6.3.4.3 provider credentials
 */
async function handleGetReady(res) {
  const errors = [];

  try {
    await fs.promises.access(DATASET_PATH, fs.constants.R_OK);
  } catch (cause) {
    errors.push(
      createError(
        null,
        DATASET_PATH,
        ERROR_TYPES.parse_error,
        `Address dataset is not readable: ${cause.message}`,
        STAGES.parsing
      )
    );
  }

  const order = selectProvider(process.env.GEOCODING_PROVIDER);
  if (order.includes('google') && order.length === 1 && !process.env.GOOGLE_MAPS_API_KEY) {
    errors.push(
      createError(
        null,
        'google',
        ERROR_TYPES.geocoding_error,
        'GEOCODING_PROVIDER is google but GOOGLE_MAPS_API_KEY is not set.',
        STAGES.geocoding
      )
    );
  }
  if (
    order.includes('smartystreets') &&
    (!process.env.SMARTYSTREETS_AUTH_ID || !process.env.SMARTYSTREETS_AUTH_TOKEN)
  ) {
    errors.push(
      createError(
        null,
        'smartystreets',
        ERROR_TYPES.geocoding_error,
        'GEOCODING_PROVIDER is smartystreets but SMARTYSTREETS_AUTH_ID and SMARTYSTREETS_AUTH_TOKEN are not both set.',
        STAGES.geocoding
      )
    );
  }

  if (errors.length > 0) {
    sendJson(res, 500, { status: 'not_ready', errors: errors });
    return;
  }

  sendJson(res, 200, { status: 'ready', provider: order[0] });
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

// Start listening only when this file is executed directly, so that requiring it
// for documentation generation or programmatic use does not bind a port.
if (require.main === module) {
  startServer();
}
