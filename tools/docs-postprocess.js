'use strict';

/**
 * @file Post-processes the HTML that `jsdoc` writes into the directory named by
 * `jsdoc.json`'s `opts.destination`, so that the generated documentation is
 * navigable, responsive and accessible.
 *
 * The JSDoc 4.0.5 default template is a fixed HTML shell. It emits no viewport
 * meta tag, no `<main>` landmark, no skip link, no media queries, and it places
 * `<nav>` last in the document. It also renders `README.md` verbatim through
 * `opts.readme`, which silently re-bases every repository-root-relative link
 * against `docs/api/`. None of that is configurable, and the project
 * deliberately ships no third-party JSDoc template - so the shell is corrected
 * here instead, after the generator has run and before anyone opens the output.
 *
 * This step is idempotent: every page it rewrites is stamped with
 * {@link module:tools/docs-postprocess~MARKER}, and a stamped page is skipped.
 *
 * Run it through `npm run docs`, which invokes `jsdoc` first. Running it against
 * a destination that does not exist is an error, not a no-op.
 *
 * @module tools/docs-postprocess
 * @see README.md, section "Generating API Documentation"
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

/**
 * Repository root, derived from this file's location rather than from
 * `process.cwd()`, so the script behaves the same however it is invoked.
 *
 * @type {string}
 */
const REPO_ROOT = path.resolve(__dirname, '..');

/**
 * Absolute path to the generator configuration. The output directory is read
 * from it rather than hard-coded, so `opts.destination` stays the single source
 * of truth for where the documentation lives.
 *
 * @type {string}
 */
const JSDOC_CONFIG_PATH = path.join(REPO_ROOT, 'jsdoc.json');

/**
 * Idempotency stamp inserted immediately after the doctype of every rewritten
 * page. Its presence is the only thing that distinguishes an already-processed
 * page from a freshly generated one.
 *
 * @type {string}
 */
const MARKER = '<!-- docs-postprocess: generated shell corrected for navigation, responsiveness and accessibility -->';

/**
 * Stylesheet written into the output tree and linked after the template's own
 * stylesheets, so its rules win on document order at equal specificity.
 *
 * @type {string}
 */
const STYLESHEET_HREF = 'styles/docs-enhancements.css';

/**
 * Browser script written into the output tree that initialises Mermaid and
 * renders the fenced diagram blocks. Kept out of the HTML as an external file so
 * the pages remain servable under a Content-Security-Policy that forbids inline
 * script.
 *
 * @type {string}
 */
const MERMAID_INIT_HREF = 'scripts/mermaid-init.js';

/**
 * Path, relative to the output directory, where the Mermaid bundle is cached.
 *
 * @type {string}
 */
const MERMAID_BUNDLE_HREF = 'scripts/mermaid.min.js';

/**
 * Pinned Mermaid release. Diagram rendering is reproducible only if the exact
 * bundle is pinned, so the version, the URL and the digest are all fixed here
 * and the digest is enforced before the bundle is ever written or referenced.
 *
 * @type {string}
 */
const MERMAID_VERSION = '11.16.1';

/**
 * Canonical download location for the pinned bundle. This is the UMD build on
 * purpose: it is self-contained (it performs no dynamic `import()`), so it can
 * be loaded with a classic `<script src>` tag. An ES module would be blocked by
 * the same-origin rules that apply to `file://`, which is the workflow the
 * README recommends for reading the generated documentation.
 *
 * @type {string}
 */
const MERMAID_URL = `https://cdn.jsdelivr.net/npm/mermaid@${MERMAID_VERSION}/dist/mermaid.min.js`;

/**
 * Subresource Integrity digest of the pinned bundle. A bundle whose digest does
 * not match is never written and never referenced - the build fails instead.
 *
 * @type {string}
 */
const MERMAID_INTEGRITY = 'sha384-aBQXj4hK6Jm05i7aQAsUV3bLdSUrHX1BGYfMB0166TtWt/RRaw+h0Eelme9OCOvy';

/**
 * Environment variable naming a local copy of the pinned bundle. Set it to
 * build the documentation on a machine with no network access; the digest is
 * still enforced.
 *
 * @type {string}
 */
const MERMAID_BUNDLE_ENV = 'DOCS_MERMAID_BUNDLE';

/**
 * Repository files that `README.md` links to by their repository-root-relative
 * path and that have no counterpart in the generated tree. They are copied
 * beside the generated pages so those authored links resolve both under a
 * static server rooted at the output directory and under `file://`. Rewriting
 * them to `../../<file>` would work only under `file://`, because `../../`
 * escapes a server root.
 *
 * Every entry is a non-secret tracked file: `.env.example` carries empty
 * placeholders, and the other three are already public repository content.
 *
 * @type {string[]}
 */
const REFERENCE_FILES = ['geoaddress-50-csv.csv', 'package.json', 'jsdoc.json', '.env.example'];

/**
 * Rewrites for the repository-root-relative links that `README.md` carries into
 * `docs/api/index.html`, where a documentation page is the better destination
 * than the raw file. `server.js` becomes the template's own annotated,
 * line-numbered source view, and the `docs/api/...` links become siblings of the
 * page they are read on instead of doubling the directory.
 *
 * The authored README is left alone: those paths are correct relative to the
 * repository root, which is where the README itself is read.
 *
 * @type {Array<{pattern: RegExp, replacement: string}>}
 */
const LINK_REWRITES = [
  { pattern: /href="server\.js"/g, replacement: 'href="server.js.html"' },
  { pattern: /href="docs\/api\/server\.js\.html"/g, replacement: 'href="server.js.html"' },
  { pattern: /href="docs\/api\/module-server\.html(#[^"]*)?"/g, replacement: 'href="module-server.html$1"' },
  { pattern: /href="docs\/api\/index\.html"/g, replacement: 'href="index.html"' }
];

/**
 * URI schemes and forms that are resolved by the browser rather than by the
 * output tree, and are therefore excluded from local link verification.
 *
 * @type {RegExp}
 */
const EXTERNAL_HREF = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

/**
 * Fragment form that the template's own `scripts/linenumber.js` creates in the
 * browser. The source view links a symbol to its line as `server.js.html#line42`,
 * but the identifier is attached to the line element on load rather than written
 * into the file, so these fragments cannot be confirmed against static markup.
 *
 * @type {RegExp}
 */
const RUNTIME_FRAGMENT = /^line\d+$/;

/**
 * Script that creates {@link module:tools/docs-postprocess~RUNTIME_FRAGMENT}
 * targets. A page that loads it is trusted to have those identifiers at runtime.
 *
 * @type {string}
 */
const LINE_NUMBER_SCRIPT = 'scripts/linenumber.js';

/**
 * Reads the generator's output directory from `jsdoc.json`.
 *
 * `opts.destination` is the one place the output location is declared - it is
 * also the path `.gitignore` excludes - so it is read rather than duplicated.
 *
 * @returns {string} Absolute path to the directory `jsdoc` writes into.
 * @throws {Error} When `jsdoc.json` is missing, is not valid JSON, or declares
 *   no `opts.destination`.
 * @example
 * readOutputDirectory();
 * // 'C:\\repo\\docs\\api'
 * @see jsdoc.json, opts.destination
 */
function readOutputDirectory() {
  let config;

  try {
    config = JSON.parse(fs.readFileSync(JSDOC_CONFIG_PATH, 'utf8'));
  } catch (cause) {
    throw new Error(`Cannot read the generator configuration at ${JSDOC_CONFIG_PATH}: ${cause.message}`);
  }

  const destination = config.opts && config.opts.destination;

  if (typeof destination !== 'string' || destination.length === 0) {
    throw new Error(`${JSDOC_CONFIG_PATH} declares no opts.destination, so there is no output tree to post-process.`);
  }

  return path.resolve(REPO_ROOT, destination);
}

/**
 * Decodes the five HTML character references that the generator's Markdown
 * renderer emits, recovering the original source text.
 *
 * The ampersand is decoded last, so an escaped escape such as `&amp;lt;` decodes
 * to the literal text `&lt;` rather than to `<`.
 *
 * @param {string} text - Escaped HTML text content.
 * @returns {string} The decoded text.
 * @example
 * decodeEntities('A[&quot;x&lt;br/&gt;y&quot;]');
 * // 'A["x<br/>y"]'
 */
function decodeEntities(text) {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

/**
 * Escapes the three characters that must not appear literally in HTML text
 * content.
 *
 * Mermaid reads a diagram's source with `element.innerHTML` and then decodes
 * character references out of it, so the source has to reach the browser
 * escaped. A literal `<br/>` would be parsed as a `<br>` element and then lost
 * when Mermaid takes the element's text, which is precisely how a diagram ends
 * up rendered without its line breaks.
 *
 * @param {string} text - Raw text to place in HTML text content.
 * @returns {string} The escaped text.
 * @example
 * escapeEntities('A["x<br/>y"]');
 * // 'A["x&lt;br/&gt;y"]'
 */
function escapeEntities(text) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Computes the Subresource Integrity digest of a buffer.
 *
 * @param {Buffer} buffer - Bytes to digest.
 * @returns {string} An `sha384-` prefixed, base64-encoded digest.
 * @example
 * integrityOf(Buffer.from('x'));
 * // 'sha384-nDmpWr...'
 */
function integrityOf(buffer) {
  return `sha384-${crypto.createHash('sha384').update(buffer).digest('base64')}`;
}

/**
 * Adds the viewport declaration, an empty icon declaration and the enhancement
 * stylesheet to a page's `<head>`.
 *
 * Without a viewport meta tag a mobile browser lays the page out at roughly
 * 980 CSS pixels and then scales the result down, which is what reduces the
 * body text to a few effective pixels and every link to a sub-touch-size
 * target. The stylesheet is linked last in `<head>` so that its rules override
 * the template's at equal specificity.
 *
 * The empty-data icon declaration is there to stop a browser probing for
 * `/favicon.ico`, which a documentation tree does not contain: served over HTTP
 * that probe answers 404 and logs a console error that has nothing to do with
 * the page. Declaring an empty icon is the standards-defined way to say "this
 * document has no icon" without shipping one.
 *
 * @param {string} html - A generated page.
 * @returns {string} The page with all three additions made before `</head>`.
 * @throws {Error} When the page has no `</head>`, which would mean the template
 *   shell is not the one this script was written against.
 * @example
 * addHeadDeclarations('<html><head><title>x</title></head><body></body></html>');
 * // '<html><head><title>x</title>\n    <meta name="viewport" ...'
 */
function addHeadDeclarations(html) {
  if (!html.includes('</head>')) {
    throw new Error('Generated page has no </head>; the template shell is not the one this script targets.');
  }

  const additions = [
    '    <meta name="viewport" content="width=device-width, initial-scale=1">',
    '    <link rel="icon" href="data:,">',
    `    <link type="text/css" rel="stylesheet" href="${STYLESHEET_HREF}">`,
    ''
  ].join('\n');

  return html.replace('</head>', `${additions}</head>`);
}

/**
 * Rebuilds the document body so that it exposes the landmarks assistive
 * technology and keyboard users need.
 *
 * Three things change. Skip links become the first focusable elements.
 * `<nav>` moves ahead of the content, which is what removes the two-hundred-odd
 * tab presses previously needed to reach it - the sidebar keeps its visual
 * position on the right because the template floats it there, and float order
 * does not follow source order. The content wrapper becomes a `<main>` element,
 * keeping `id="main"` so every layout rule the template already writes against
 * `#main` continues to apply.
 *
 * @param {string} html - A generated page.
 * @returns {string} The page with skip links, a named `<nav>` and a `<main>`
 *   landmark.
 * @throws {Error} When the expected `<div id="main">` / `<nav>` structure is
 *   absent or out of order.
 * @example
 * addLandmarks('<body>\n\n<div id="main">x</div>\n\n<nav>\ny\n</nav>\n</body>');
 * // '<body>\n\n<a class="docs-skip-link" href="#main">Skip to main content</a>...'
 */
function addLandmarks(html) {
  const mainOpenTag = '<div id="main">';
  const navCloseTag = '</nav>';
  const mainOpenIndex = html.indexOf(mainOpenTag);
  const navOpenIndex = html.indexOf('<nav>');
  const navCloseIndex = html.indexOf(navCloseTag);

  if (mainOpenIndex === -1 || navOpenIndex === -1 || navCloseIndex === -1 || navOpenIndex < mainOpenIndex) {
    throw new Error('Generated page does not have the expected <div id="main"> ... </div> <nav> ... </nav> structure.');
  }

  // The content wrapper is closed by the last </div> before <nav>. Headings and
  // sections nest inside it, so counting from the end is what finds its partner.
  const mainCloseIndex = html.lastIndexOf('</div>', navOpenIndex);

  if (mainCloseIndex === -1 || mainCloseIndex < mainOpenIndex) {
    throw new Error('Generated page has no closing </div> for <div id="main">.');
  }

  const head = html.slice(0, mainOpenIndex);
  const content = html.slice(mainOpenIndex + mainOpenTag.length, mainCloseIndex);
  const nav = html
    .slice(navOpenIndex, navCloseIndex + navCloseTag.length)
    .replace('<nav>', '<nav id="site-nav" aria-label="Documentation navigation">');
  const tail = html.slice(navCloseIndex + navCloseTag.length);

  const skipLinks = [
    '<a class="docs-skip-link" href="#main">Skip to main content</a>',
    '<a class="docs-skip-link" href="#site-nav">Skip to documentation navigation</a>',
    ''
  ].join('\n');

  return `${head}${skipLinks}\n${nav}\n\n<main id="main" tabindex="-1">${content}</main>\n${tail}`;
}

/**
 * Removes headings that carry no text.
 *
 * The template emits an unconditional placeholder heading for the module
 * description slot. On the home page that slot is empty, leaving an `<h3>`
 * containing a single space, which both breaks the heading sequence and
 * announces an empty heading to a screen reader.
 *
 * @param {string} html - A generated page.
 * @returns {string} The page with whitespace-only headings removed.
 * @example
 * removeEmptyHeadings('<h1>a</h1>\n\n    <h3> </h3>\n\n<p>b</p>');
 * // '<h1>a</h1>\n<p>b</p>'
 */
function removeEmptyHeadings(html) {
  return html.replace(/\s*<h([1-6])(?:\s[^>]*)?>(?:\s|&nbsp;)*<\/h\1>\s*/g, '\n');
}

/**
 * Removes the template's own page title when the page already supplies an `h1`.
 *
 * On the home page the template writes `<h1 class="page-title">Home</h1>` and
 * then renders the README, whose first line is its own `<h1>`. That is two
 * top-level headings on one page, and the less informative of the two is the
 * template's.
 *
 * @param {string} html - A generated page.
 * @returns {string} The page with at most one `h1`.
 * @example
 * dropRedundantPageTitle('<h1 class="page-title">Home</h1><h1>Real title</h1>');
 * // '<h1>Real title</h1>'
 */
function dropRedundantPageTitle(html) {
  const headingCount = (html.match(/<h1[\s>]/g) || []).length;

  if (headingCount < 2) {
    return html;
  }

  return html.replace(/\s*<h1 class="page-title">[\s\S]*?<\/h1>\s*/, '\n\n    ');
}

/**
 * Renumbers the symbol headings on an API reference page so the levels descend
 * one at a time.
 *
 * The template nests a page title, a section title, a symbol name and a detail
 * label as `h1`, `h3`, `h4`, `h5` - skipping `h2` outright and then skipping
 * again between the section and its details. Shifting the three lower levels up
 * by one produces `h1`, `h2`, `h3`, `h4`.
 *
 * Headings never nest, so a single pass with a stack is enough: each closing tag
 * takes the level that was assigned to the opening tag it belongs to, which is
 * what keeps the tags balanced after renumbering.
 *
 * @param {string} html - A generated page.
 * @returns {string} The page with a contiguous heading hierarchy.
 * @example
 * normaliseHeadingLevels('<h3 class="subsection-title">Methods</h3>');
 * // '<h2 class="subsection-title">Methods</h2>'
 */
function normaliseHeadingLevels(html) {
  // Only the API reference pages carry symbol headings. The home page renders
  // authored Markdown whose hierarchy is already correct and must not be shifted.
  if (!html.includes('<h4 class="name"')) {
    return html;
  }

  /** @type {number[]} */
  const openLevels = [];

  return html.replace(/<(\/?)h([1-6])((?:\s[^>]*)?)>/g, (match, closing, level, attributes) => {
    if (closing) {
      const mapped = openLevels.pop();

      return `</h${mapped === undefined ? level : mapped}>`;
    }

    const current = Number(level);
    let mapped = current;

    if (current === 3 && /class="[^"]*\bsubsection-title\b/.test(attributes)) {
      mapped = 2;
    } else if (current === 4 && /class="[^"]*\bname\b/.test(attributes)) {
      mapped = 3;
    } else if (current === 5) {
      mapped = 4;
    }

    openLevels.push(mapped);

    return `<h${mapped}${attributes}>`;
  });
}

/**
 * Promotes the leading cell of each body row to a row header in matrix tables.
 *
 * A Markdown table cannot express a row header - every cell it emits in the body
 * is a `<td>`. That is fine for a list-shaped table, but a comparison table is
 * written with an empty top-left corner cell and row labels down the first
 * column, and there the leading `<td>`s are headers in everything but markup.
 * The consequence is measurable: the cells in such a table have no header to be
 * associated with, because their only column header is the empty corner one.
 *
 * The empty corner cell is the signal, so no guess about cell content is needed:
 * a table whose first `<thead>` cell has no text is a matrix table, and only in
 * those tables is the first body cell of each row promoted.
 *
 * @param {string} html - A generated page.
 * @returns {string} The page with row headers promoted in matrix tables.
 * @example
 * promoteRowHeaders('<table><thead><tr><th></th><th>A</th></tr></thead><tbody><tr><td>R</td><td>1</td></tr></tbody></table>');
 * // '...<tbody><tr><th>R</th><td>1</td></tr></tbody>...'
 */
function promoteRowHeaders(html) {
  return html.replace(/<table\b[\s\S]*?<\/table>/g, (table) => {
    const headStart = table.indexOf('<thead>');
    const headEnd = table.indexOf('</thead>');
    const bodyStart = table.indexOf('<tbody>');
    const bodyEnd = table.indexOf('</tbody>');

    if (headStart === -1 || headEnd === -1 || bodyStart === -1 || bodyEnd === -1) {
      return table;
    }

    const head = table.slice(headStart + '<thead>'.length, headEnd);
    const firstCell = head.match(/<th(?:\s[^>]*)?>([\s\S]*?)<\/th>/);

    if (firstCell === null || firstCell[1].replace(/&nbsp;/g, '').trim() !== '') {
      return table;
    }

    const body = table
      .slice(bodyStart + '<tbody>'.length, bodyEnd)
      .replace(/<tr>([\s\S]*?)<\/tr>/g, (row, cells) =>
        `<tr>${cells.replace(/^(\s*)<td((?:\s[^>]*)?)>([\s\S]*?)<\/td>/, '$1<th$2>$3</th>')}</tr>`);

    return table.slice(0, bodyStart + '<tbody>'.length) + body + table.slice(bodyEnd);
  });
}

/**
 * Associates every table header cell with the cells it labels.
 *
 * A `<th>` with no `scope` leaves the association to the browser's heuristics,
 * which is what a table-header audit reports against. Header cells in a
 * `<thead>` label their column; header cells in a `<tbody>` row label that row.
 *
 * @param {string} html - A generated page.
 * @returns {string} The page with `scope` on every header cell.
 * @example
 * addTableHeaderScopes('<table><thead><tr><th>Key</th></tr></thead></table>');
 * // '<table><thead><tr><th scope="col">Key</th></tr></thead></table>'
 */
function addTableHeaderScopes(html) {
  const withScope = (section, scope) =>
    section.replace(/<th(?=[\s>])(?![^>]*\bscope=)/g, `<th scope="${scope}"`);

  return html
    .replace(/<thead>([\s\S]*?)<\/thead>/g, (match, inner) => `<thead>${withScope(inner, 'col')}</thead>`)
    .replace(/<tbody>([\s\S]*?)<\/tbody>/g, (match, inner) => `<tbody>${withScope(inner, 'row')}</tbody>`);
}

/**
 * Wraps every table in a horizontally scrollable container.
 *
 * A wide reference table is wider than a narrow viewport, and the template gives
 * it nowhere to go: the overflow spills across the page and cannot be scrolled
 * back. A wrapper that scrolls on its own axis keeps the rest of the layout
 * intact and makes the hidden columns reachable.
 *
 * Tables in this output never nest, so pairing the opening and closing tags
 * positionally is sound.
 *
 * @param {string} html - A generated page.
 * @returns {string} The page with each table inside a `docs-scroll` container.
 * @example
 * wrapTables('<table><tr><td>x</td></tr></table>');
 * // '<div class="docs-scroll"><table><tr><td>x</td></tr></table></div>'
 */
function wrapTables(html) {
  return html
    .replace(/<table(?=[\s>])/g, '<div class="docs-scroll"><table')
    .replace(/<\/table>/g, '</table></div>');
}

/**
 * Rewrites the repository-root-relative links that the README carries into the
 * generated home page.
 *
 * @param {string} html - A generated page.
 * @returns {{html: string, rewritten: number}} The rewritten page and the number
 *   of anchors changed.
 * @example
 * rewriteRepositoryLinks('<a href="server.js">src</a>').rewritten;
 * // 1
 * @see LINK_REWRITES
 */
function rewriteRepositoryLinks(html) {
  let result = html;
  let rewritten = 0;

  for (const { pattern, replacement } of LINK_REWRITES) {
    const matches = result.match(pattern);

    if (matches !== null) {
      rewritten += matches.length;
      result = result.replace(pattern, replacement);
    }
  }

  return { html: result, rewritten };
}

/**
 * Turns the fenced Mermaid blocks the Markdown renderer produced into blocks
 * Mermaid itself will render.
 *
 * The renderer treats ```` ```mermaid ```` like any other language and emits a
 * syntax-highlighted code block, so the diagram arrives as its own source text.
 * Re-tagging the block as `pre.mermaid` is what the browser-side renderer looks
 * for. The source is decoded and then re-escaped because Mermaid reads it back
 * out of `innerHTML` and decodes character references itself.
 *
 * @param {string} html - A generated page.
 * @returns {{html: string, diagrams: number}} The rewritten page and the number
 *   of diagram blocks converted.
 * @example
 * convertMermaidBlocks('<pre class="prettyprint source lang-mermaid"><code>flowchart LR\n A--&gt;B\n</code></pre>').diagrams;
 * // 1
 * @see README.md, diagrams D1 through D6
 */
function convertMermaidBlocks(html) {
  let diagrams = 0;

  const result = html.replace(
    /<pre class="prettyprint source lang-mermaid"><code>([\s\S]*?)<\/code><\/pre>/g,
    (match, source) => {
      diagrams += 1;

      const definition = escapeEntities(decodeEntities(source).trim());

      return `<div class="docs-diagram"><pre class="mermaid">${definition}</pre></div>`;
    }
  );

  return { html: result, diagrams };
}

/**
 * Adds the diagram renderer to a page that contains diagrams.
 *
 * The bundle is loaded with a classic script tag rather than as a module so the
 * page still works when opened directly from disk, and a `<noscript>` note
 * explains what the reader is looking at when scripting is off.
 *
 * @param {string} html - A generated page that contains `pre.mermaid` blocks.
 * @param {{href: string, integrity: (string|null)}} bundle - Where to load
 *   Mermaid from, and the integrity attribute to enforce when it is remote.
 * @returns {string} The page with the renderer wired in before `</body>`.
 * @throws {Error} When the page has no `</body>`.
 * @example
 * addDiagramRenderer(page, { href: 'scripts/mermaid.min.js', integrity: null });
 */
function addDiagramRenderer(html, bundle) {
  if (!html.includes('</body>')) {
    throw new Error('Generated page has no </body>; cannot attach the diagram renderer.');
  }

  const integrity = bundle.integrity === null
    ? ''
    : ` integrity="${bundle.integrity}" crossorigin="anonymous" referrerpolicy="no-referrer"`;

  const scripts = [
    `<script src="${bundle.href}"${integrity}></script>`,
    `<script src="${MERMAID_INIT_HREF}"></script>`,
    ''
  ].join('\n');

  const note = '<noscript><p class="docs-note">Diagrams on this page are drawn in the browser. '
    + 'With scripting disabled, each diagram is shown as its source text instead.</p></noscript>\n';

  return html
    .replace('</body>', `${scripts}</body>`)
    .replace(/(<main id="main" tabindex="-1">)/, `$1\n${note}`);
}

/**
 * Loads the pinned Mermaid bundle and decides how pages should reference it.
 *
 * Three sources are tried in order, and the digest is enforced on all of them:
 * a cached copy already in the output tree, a local copy named by the
 * {@link module:tools/docs-postprocess~MERMAID_BUNDLE_ENV} environment variable,
 * and finally the pinned URL. A cached copy exists on any rebuild because the
 * generator overwrites its own pages without emptying the directory, so a
 * documentation build needs the network at most once.
 *
 * A digest mismatch fails the build - serving unverified third-party script from
 * a documentation page is not something to paper over. A network failure does
 * not: the pages fall back to the pinned URL with an integrity attribute, so the
 * reader's browser performs the same verification.
 *
 * @param {string} outputDirectory - Absolute path to the generated tree.
 * @returns {Promise<{href: string, integrity: (string|null), origin: string}>}
 *   How to reference the bundle, and which of the three sources supplied it.
 * @throws {Error} When a bundle is obtained but its digest does not match
 *   {@link module:tools/docs-postprocess~MERMAID_INTEGRITY}.
 * @example
 * await resolveMermaidBundle('/repo/docs/api');
 * // { href: 'scripts/mermaid.min.js', integrity: null, origin: 'cache' }
 */
async function resolveMermaidBundle(outputDirectory) {
  const cachePath = path.join(outputDirectory, MERMAID_BUNDLE_HREF);
  const local = { href: MERMAID_BUNDLE_HREF, integrity: null };

  if (fs.existsSync(cachePath) && integrityOf(fs.readFileSync(cachePath)) === MERMAID_INTEGRITY) {
    return { ...local, origin: 'cache' };
  }

  const override = process.env[MERMAID_BUNDLE_ENV];

  if (typeof override === 'string' && override.length > 0) {
    const bytes = fs.readFileSync(path.resolve(REPO_ROOT, override));

    if (integrityOf(bytes) !== MERMAID_INTEGRITY) {
      throw new Error(
        `${MERMAID_BUNDLE_ENV} points at ${override}, whose digest is ${integrityOf(bytes)} `
        + `but mermaid@${MERMAID_VERSION} must be ${MERMAID_INTEGRITY}.`
      );
    }

    fs.mkdirSync(path.dirname(cachePath), { recursive: true });
    fs.writeFileSync(cachePath, bytes);

    return { ...local, origin: `${MERMAID_BUNDLE_ENV}=${override}` };
  }

  let downloaded;

  try {
    const response = await fetch(MERMAID_URL);

    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText}`);
    }

    downloaded = Buffer.from(await response.arrayBuffer());
  } catch (cause) {
    process.stdout.write(
      `  ! mermaid@${MERMAID_VERSION} could not be downloaded (${cause.message}).\n`
      + `    Pages will load it from ${MERMAID_URL} with an integrity attribute instead.\n`
      + `    For an offline build, set ${MERMAID_BUNDLE_ENV} to a local copy of that file.\n`
    );

    return { href: MERMAID_URL, integrity: MERMAID_INTEGRITY, origin: 'remote (not cached)' };
  }

  if (integrityOf(downloaded) !== MERMAID_INTEGRITY) {
    throw new Error(
      `${MERMAID_URL} returned ${downloaded.length} bytes with digest ${integrityOf(downloaded)}, `
      + `but mermaid@${MERMAID_VERSION} must be ${MERMAID_INTEGRITY}. Refusing to publish unverified script.`
    );
  }

  fs.mkdirSync(path.dirname(cachePath), { recursive: true });
  fs.writeFileSync(cachePath, downloaded);

  return { ...local, origin: MERMAID_URL };
}

/**
 * Copies the repository files that the README links to by path into the
 * generated tree.
 *
 * @param {string} outputDirectory - Absolute path to the generated tree.
 * @returns {string[]} The file names copied.
 * @throws {Error} When a listed file is missing from the repository, because a
 *   missing copy re-breaks the authored link it exists to satisfy.
 * @example
 * copyReferenceFiles('/repo/docs/api');
 * // ['geoaddress-50-csv.csv', 'package.json', 'jsdoc.json', '.env.example']
 * @see REFERENCE_FILES
 */
function copyReferenceFiles(outputDirectory) {
  return REFERENCE_FILES.map((name) => {
    const source = path.join(REPO_ROOT, name);

    if (!fs.existsSync(source)) {
      throw new Error(`${name} is linked from README.md but is missing from the repository root.`);
    }

    fs.copyFileSync(source, path.join(outputDirectory, name));

    return name;
  });
}

/**
 * Checks that every in-tree reference on every generated page resolves.
 *
 * This is the guard that keeps the home page's authored links honest. A README
 * link that points outside the generated tree renders as a live anchor and only
 * fails when a reader clicks it, so the build asserts up front that each `href`
 * and `src` reaches a file that exists and, where it names a fragment, an
 * element that exists. External and protocol-relative URLs are the browser's
 * business and are skipped.
 *
 * @param {string} outputDirectory - Absolute path to the generated tree.
 * @param {string[]} pages - File names of the generated pages, relative to the
 *   output directory.
 * @returns {{references: number, fragments: number}} How many file references
 *   and fragment targets were confirmed.
 * @throws {Error} When any reference or fragment does not resolve, listing every
 *   failure rather than only the first.
 * @example
 * verifyLocalReferences('/repo/docs/api', ['index.html']);
 * // { references: 28, fragments: 55 }
 */
function verifyLocalReferences(outputDirectory, pages) {
  /** @type {Map<string, string>} */
  const contents = new Map();

  for (const page of pages) {
    contents.set(page, fs.readFileSync(path.join(outputDirectory, page), 'utf8'));
  }

  /** @type {string[]} */
  const failures = [];
  let references = 0;
  let fragments = 0;

  for (const [page, html] of contents) {
    for (const match of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
      const raw = decodeEntities(match[1]).trim();

      if (raw.length === 0 || EXTERNAL_HREF.test(raw)) {
        continue;
      }

      const hashIndex = raw.indexOf('#');
      const target = hashIndex === -1 ? raw : raw.slice(0, hashIndex);
      const fragment = hashIndex === -1 ? '' : raw.slice(hashIndex + 1);
      const targetPage = target.length === 0 ? page : decodeURIComponent(target.split('?')[0]);

      if (target.length > 0) {
        references += 1;

        if (!fs.existsSync(path.join(outputDirectory, targetPage))) {
          failures.push(`${page}: "${raw}" does not resolve - ${targetPage} is not in the generated tree`);
          continue;
        }
      }

      if (fragment.length === 0 || !targetPage.endsWith('.html')) {
        continue;
      }

      const targetHtml = contents.has(targetPage)
        ? contents.get(targetPage)
        : fs.readFileSync(path.join(outputDirectory, targetPage), 'utf8');
      const anchor = decodeURIComponent(fragment);

      // Line anchors in the source view are attached by the template's own
      // linenumber.js when the page loads, so there is nothing static to match.
      if (RUNTIME_FRAGMENT.test(anchor) && targetHtml.includes(LINE_NUMBER_SCRIPT)) {
        continue;
      }

      const quoted = anchor.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

      fragments += 1;

      if (!new RegExp(`(?:id|name)="${quoted}"`).test(targetHtml)) {
        failures.push(`${page}: "${raw}" has no element with id="${anchor}" in ${targetPage}`);
      }
    }
  }

  if (failures.length > 0) {
    throw new Error(`Generated documentation has ${failures.length} unresolved reference(s):\n  - ${failures.join('\n  - ')}`);
  }

  return { references, fragments };
}

/**
 * Writes the stylesheet that corrects the default template's presentation.
 *
 * Everything here is a correction to a measured defect rather than a matter of
 * taste. The template's link colour reaches 3.31:1 against white and carries no
 * underline, its muted metadata reaches 2.32:1, its table and gutter rules reach
 * 1.36:1, its syntax palette drops as low as 2.51:1, its base font size is 14px,
 * and it declares no media query at any width. Each block below names what it
 * addresses.
 *
 * @param {string} outputDirectory - Absolute path to the generated tree.
 * @returns {string} Absolute path of the stylesheet written.
 * @example
 * writeStylesheet('/repo/docs/api');
 * // '/repo/docs/api/styles/docs-enhancements.css'
 */
function writeStylesheet(outputDirectory) {
  const css = `/*
 * docs-enhancements.css
 *
 * Written by tools/docs-postprocess.js on every documentation build. Not
 * authored, not committed - edit the generator, not this file.
 *
 * Loaded after styles/prettify-tomorrow.css and styles/jsdoc-default.css, so
 * rules of equal specificity here win on document order.
 */

/* --- 1. Base typography. 14px base text produced sub-24px link rows; 16px with
       a 1.6 line-height gives ~25.6px rows, and long tokens wrap instead of
       pushing the page sideways. --- */
html { font-size: 16px; }

body {
  color: #26282c;
  line-height: 1.6;
  overflow-wrap: break-word;
}

h1, h2, h3, h4, h5, h6 { font-weight: 600; color: #202124; }
h1 { font-size: 2rem; letter-spacing: -0.5px; line-height: 1.25; }
h2, h2.subsection-title, h3.subsection-title { font-size: 1.5rem; line-height: 1.3; }
h3, h3.name { font-size: 1.15rem; line-height: 1.35; margin: 14px 0 4px; }
h4, h4.subsection-title { font-size: 1.05rem; line-height: 1.4; margin: 10px 0 4px; }

/* --- 2. Links. #0095dd is 3.31:1 against white, and colour was the only cue
       distinguishing a link inside a paragraph. #0b57d0 is 6.39:1, and prose
       links are underlined. Sidebar entries stand alone, so they take the
       underline on interaction instead. --- */
a, a:link, a:active { color: #0b57d0; text-decoration: underline; text-underline-offset: 2px; }
a:visited { color: #6b3fa0; }
a:hover { color: #08429c; text-decoration: underline; }

#site-nav a, #site-nav a:link, #site-nav a:visited { color: #0b57d0; text-decoration: none; }
#site-nav a:hover, #site-nav a:focus { text-decoration: underline; }

/* --- 3. Focus. The template defines no focus style, leaving keyboard users on
       the browser default over a low-contrast palette. --- */
a:focus-visible,
button:focus-visible,
summary:focus-visible,
[tabindex]:focus-visible,
.docs-scroll:focus-visible {
  outline: 3px solid #0b57d0;
  outline-offset: 2px;
}

main#main:focus { outline: none; }

/* --- 4. Muted metadata. #aaa is 2.32:1 and #999 is 2.85:1; #5c5f66 is 6.40:1
       and still reads as secondary. --- */
.signature-attributes, .type-signature, .ancestors, .attribs { color: #5c5f66; }
.ancestors a, .attribs a { color: #5c5f66 !important; }
.disabled { color: #4a4d52; }
footer { color: #4a4d52; border-top: 1px solid #767676; }

/* --- 5. Non-text contrast. Every rule the template draws in #ddd or #ccc sits
       at 1.36:1 or 1.60:1; 3:1 is the floor for a meaningful boundary. --- */
td, th { border-color: #767676; }
th { color: #202124; }
section { border-bottom-color: #767676; }
#site-nav { border-left-color: #767676; }
.details { border-left-color: #767676; }
.prettyprint.linenums li { border-left-color: #767676; }
.source { border-color: #767676; width: 100%; }

/* --- 6. Syntax palette. Comments at 3.22:1, strings at 3.85:1 and literals,
       attribute names and declarations at 2.51:1 all failed; the source view is
       almost entirely comments. --- */
.pln, .pun, .opn, .clo { color: #26282c; }
.com { color: #5f6368; }
.str { color: #3f6212; }
.kwd { color: #6b21a8; }
.typ, .fun { color: #1d4ed8; }
.lit, .dec, .atn { color: #8a4b00; }
.atv { color: #0f6d75; }
.tag, .var { color: #b3261e; }

/* --- 7. Skip links. Off-screen until focused, then the first thing a keyboard
       user lands on. --- */
.docs-skip-link {
  position: absolute;
  left: -10000px;
  top: auto;
  width: 1px;
  height: 1px;
  overflow: hidden;
}

/* Fixed rather than static on focus: returning the link to normal flow would
   push the whole document down as it appears, which is disorienting for the
   keyboard user who just tabbed into it. */
.docs-skip-link:focus {
  position: fixed;
  left: 12px;
  top: 12px;
  width: auto;
  height: auto;
  overflow: visible;
  display: inline-block;
  box-sizing: border-box;
  min-height: 44px;
  padding: 10px 14px;
  background-color: #0b57d0;
  color: #ffffff;
  text-decoration: underline;
  border-radius: 4px;
  z-index: 100;
}

/* --- 8. Overflow. A wide table or example must scroll on its own axis rather
       than widen the document; the module page overflowed by 303px because
       monospace signatures never broke. --- */
.docs-scroll { max-width: 100%; overflow-x: auto; }
.docs-scroll > table { margin-bottom: 0; }
pre { max-width: 100%; overflow-x: auto; }
img, svg { max-width: 100%; height: auto; }
main#main, #main { min-width: 0; }
.name, .signature, h3.name { overflow-wrap: anywhere; }
code, tt, kbd, samp { overflow-wrap: break-word; }

/* --- 9. Target size. Standalone list links were shorter than the 24px minimum;
       touch pointers and narrow viewports get the 44px touch target. --- */
#site-nav h2 a, #site-nav ul a {
  display: inline-block;
  box-sizing: border-box;
  min-height: 44px;
  line-height: 44px;
  padding: 0 4px;
}

#site-nav li { margin-top: 4px; }
li > a { padding: 2px 0; }

@media (pointer: coarse), (max-width: 900px) {
  li > a:only-child {
    display: inline-block;
    box-sizing: border-box;
    min-height: 44px;
    padding: 10px 0;
  }
}

/* --- 10. Responsive layout. The template floats a 70%/30% pair at every width
       with no breakpoint, so a narrow viewport got a 980px layout scaled down.
       Below 900px the two columns stack and the fixed-width details grid
       unwinds. --- */
@media (max-width: 900px) {
  main#main, #main, #site-nav {
    float: none;
    width: auto;
    box-sizing: border-box;
  }

  #site-nav {
    border-left: 0;
    border-bottom: 1px solid #767676;
    margin-top: 12px;
    padding-left: 12px;
    padding-bottom: 12px;
  }

  section { margin-right: 0; padding: 12px; }
  h1 { font-size: 1.6rem; margin: 12px 12px 16px; }
  .details dt { float: none; width: auto; padding-left: 0; }
  .details dd { margin-left: 0; }
  .prettyprint.linenums { padding-left: 46px; }
}

@media (max-width: 480px) {
  h1 { font-size: 1.35rem; }
  h2, h2.subsection-title, h3.subsection-title { font-size: 1.2rem; }
  section { padding: 10px 8px; }
  td, th { padding: 6px 8px; }
  .prettyprint.linenums { padding-left: 40px; }
}

/* --- 11. Diagrams. Until Mermaid replaces a block, it is legible source; once
       it has, the SVG scales to the column. --- */
.docs-diagram { margin: 1em 0; max-width: 100%; overflow-x: auto; }

pre.mermaid {
  margin: 0;
  padding: 0;
  border: 0;
  background-color: transparent;
  text-align: center;
}

pre.mermaid[data-processed] svg { display: block; margin: 0 auto; max-width: 100%; height: auto; }

pre.mermaid:not([data-processed]) {
  padding: 10px;
  border: 1px solid #767676;
  background-color: #f6f7f9;
  font-family: Consolas, Monaco, 'Andale Mono', monospace;
  font-size: 0.9rem;
  text-align: left;
  white-space: pre;
  overflow-x: auto;
}

.docs-note {
  margin: 1em 0;
  padding: 8px 12px;
  border-left: 4px solid #767676;
  background-color: #f6f7f9;
}
`;

  const stylesheetPath = path.join(outputDirectory, STYLESHEET_HREF);

  fs.mkdirSync(path.dirname(stylesheetPath), { recursive: true });
  fs.writeFileSync(stylesheetPath, css, 'utf8');

  return stylesheetPath;
}

/**
 * Writes the browser script that renders the diagram blocks.
 *
 * `startOnLoad` is turned off so the bundle's own load handler does not race
 * this one, and the diagrams are rendered explicitly against `pre.mermaid`.
 * Errors are left unsuppressed so a malformed diagram is visible in the console
 * instead of failing quietly; Mermaid still attempts every block before
 * reporting.
 *
 * @param {string} outputDirectory - Absolute path to the generated tree.
 * @returns {string} Absolute path of the script written.
 * @example
 * writeMermaidInitScript('/repo/docs/api');
 * // '/repo/docs/api/scripts/mermaid-init.js'
 */
function writeMermaidInitScript(outputDirectory) {
  const script = `/*
 * mermaid-init.js
 *
 * Written by tools/docs-postprocess.js on every documentation build. Not
 * authored, not committed - edit the generator, not this file.
 */
(function () {
  'use strict';

  function render() {
    if (!window.mermaid) {
      return;
    }

    window.mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: 'neutral',
      themeVariables: { fontFamily: "'Open Sans', sans-serif", fontSize: '15px' },
      flowchart: { useMaxWidth: true, htmlLabels: true },
      sequence: { useMaxWidth: true },
      state: { useMaxWidth: true }
    });

    window.mermaid.run({ querySelector: 'pre.mermaid' });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', render);
  } else {
    render();
  }
})();
`;

  const scriptPath = path.join(outputDirectory, MERMAID_INIT_HREF);

  fs.mkdirSync(path.dirname(scriptPath), { recursive: true });
  fs.writeFileSync(scriptPath, script, 'utf8');

  return scriptPath;
}

/**
 * Applies every correction to one generated page and writes it back.
 *
 * The order matters. Empty and duplicate headings go first, so the renumbering
 * pass never assigns a level to a heading that is about to be deleted. The
 * landmark rebuild runs before the diagram note is inserted, because the note is
 * placed inside the `<main>` element that the rebuild creates.
 *
 * @param {string} pagePath - Absolute path to a generated HTML page.
 * @param {?{href: string, integrity: (string|null)}} mermaidBundle - Where pages
 *   should load Mermaid from, or `null` when no page needs it.
 * @returns {{page: string, skipped: boolean, diagrams: number, links: number}}
 *   What was done to the page.
 * @throws {Error} When the page does not match the template shell this script
 *   targets.
 * @example
 * processPage('/repo/docs/api/index.html', null);
 * // { page: 'index.html', skipped: false, diagrams: 0, links: 17 }
 */
function processPage(pagePath, mermaidBundle) {
  const name = path.basename(pagePath);
  const original = fs.readFileSync(pagePath, 'utf8');

  if (original.includes(MARKER)) {
    return { page: name, skipped: true, diagrams: 0, links: 0 };
  }

  let html = original.replace('<!DOCTYPE html>', `<!DOCTYPE html>\n${MARKER}`);

  html = removeEmptyHeadings(html);
  html = dropRedundantPageTitle(html);
  html = normaliseHeadingLevels(html);
  html = addHeadDeclarations(html);
  html = addLandmarks(html);
  html = promoteRowHeaders(html);
  html = addTableHeaderScopes(html);
  html = wrapTables(html);

  const rewritten = rewriteRepositoryLinks(html);

  html = rewritten.html;

  const converted = convertMermaidBlocks(html);

  html = converted.html;

  if (converted.diagrams > 0) {
    if (mermaidBundle === null) {
      throw new Error(`${name} contains ${converted.diagrams} diagram(s) but no Mermaid bundle was resolved.`);
    }

    html = addDiagramRenderer(html, mermaidBundle);
  }

  fs.writeFileSync(pagePath, html, 'utf8');

  return { page: name, skipped: false, diagrams: converted.diagrams, links: rewritten.rewritten };
}

/**
 * Post-processes the whole generated tree.
 *
 * @returns {Promise<void>} Resolves once every page has been rewritten and every
 *   in-tree reference has been confirmed to resolve.
 * @throws {Error} When the output tree is missing or empty, when a page does not
 *   match the expected template shell, when the Mermaid digest does not match, or
 *   when any generated reference does not resolve.
 * @example
 * // npm run docs
 * await main();
 */
async function main() {
  const outputDirectory = readOutputDirectory();
  const relativeOutput = path.relative(REPO_ROOT, outputDirectory).replace(/\\/g, '/');

  if (!fs.existsSync(outputDirectory)) {
    throw new Error(`${relativeOutput} does not exist. Run "jsdoc -c jsdoc.json" before this step.`);
  }

  const pages = fs.readdirSync(outputDirectory).filter((entry) => entry.endsWith('.html')).sort();

  if (pages.length === 0) {
    throw new Error(`${relativeOutput} contains no HTML pages, so the generator did not produce output.`);
  }

  const needsDiagrams = pages.some((page) =>
    fs.readFileSync(path.join(outputDirectory, page), 'utf8').includes('lang-mermaid'));

  const stylesheet = writeStylesheet(outputDirectory);
  const copied = copyReferenceFiles(outputDirectory);

  /** @type {?{href: string, integrity: (string|null), origin: string}} */
  let mermaidBundle = null;

  if (needsDiagrams) {
    mermaidBundle = await resolveMermaidBundle(outputDirectory);
    writeMermaidInitScript(outputDirectory);
  }

  const results = pages.map((page) => processPage(path.join(outputDirectory, page), mermaidBundle));
  const verified = verifyLocalReferences(outputDirectory, pages);

  const rewrittenPages = results.filter((result) => !result.skipped);
  const diagrams = results.reduce((total, result) => total + result.diagrams, 0);
  const links = results.reduce((total, result) => total + result.links, 0);

  process.stdout.write([
    `  post-processed ${rewrittenPages.length}/${pages.length} page(s) in ${relativeOutput}`,
    `  ${path.relative(outputDirectory, stylesheet).replace(/\\/g, '/')} written`,
    `  ${links} repository link(s) rebased, ${copied.length} reference file(s) copied: ${copied.join(', ')}`,
    mermaidBundle === null
      ? '  no diagrams found'
      : `  ${diagrams} diagram(s) wired to mermaid@${MERMAID_VERSION} from ${mermaidBundle.origin}`,
    `  ${verified.references} file reference(s) and ${verified.fragments} fragment target(s) verified`,
    ''
  ].join('\n'));
}

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write(`docs-postprocess: ${error.message}\n`);
    process.exitCode = 1;
  });
}

module.exports = {
  MARKER,
  MERMAID_INTEGRITY,
  MERMAID_URL,
  MERMAID_VERSION,
  addDiagramRenderer,
  addHeadDeclarations,
  addLandmarks,
  addTableHeaderScopes,
  convertMermaidBlocks,
  copyReferenceFiles,
  decodeEntities,
  dropRedundantPageTitle,
  escapeEntities,
  integrityOf,
  main,
  normaliseHeadingLevels,
  processPage,
  promoteRowHeaders,
  readOutputDirectory,
  removeEmptyHeadings,
  resolveMermaidBundle,
  rewriteRepositoryLinks,
  verifyLocalReferences,
  wrapTables,
  writeMermaidInitScript,
  writeStylesheet
};
