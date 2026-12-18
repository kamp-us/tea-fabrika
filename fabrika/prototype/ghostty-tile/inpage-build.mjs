// Throwaway prototype. Writes a folder that hosts as a static page, with no server and no network:
//   node fabrika/prototype/ghostty-tile/inpage-build.mjs <output folder>
// The page is tile.html with the program (fabsh-try) running inside it. Files are copied as they are (nothing is bundled or
// minified), except index.html, which is made from tile.html, and view.mjs, which gets two small text replaces. Every
// replace fails loudly if the text it looks for is not there, so a change to those files shows up as an error, not a
// silently different page. Nothing in the source files is edited.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = process.argv[2] && resolve(process.argv[2]);
if (!out) {
  console.error("usage: node inpage-build.mjs <output folder>");
  process.exit(2);
}
const WASM = "ghostty-vt-1.1.0-small.wasm";

// one replace, exactly once. The text to find is a string or a regular expression. A string matches with any run of
// white space in place of its spaces, since a formatter may have moved lines, so only the words and tags have to match.
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const swap = (text, from, to, what) => {
  const re = from instanceof RegExp ? new RegExp(from.source, "g") : new RegExp(escape(from).replace(/\s+/g, "\\s+").replace(/></g, ">\\s*<"), "g");
  const n = [...text.matchAll(re)].length;
  if (n !== 1) throw new Error(`inpage-build: expected the text for "${what}" exactly once, found ${n}: ${String(from).slice(0, 80)}`);
  return text.replace(re, () => to);
};

// ---- index.html, from tile.html ----
const SEARCH =
  "A throwaway prototype page. A small demo shell runs inside the page, and the core of the Ghostty terminal, compiled to WebAssembly, draws it as text. " +
  "You can fold blocks of output, read a debug panel and press buttons that run test cases, like printing 500 rows or changing the width. " +
  "There is no server behind it.";
if (SEARCH.length >= 600) throw new Error("the search line is too long");

const HEAD = `<title>fabsh in a Ghostty tile (prototype)</title>
<meta name="claude:search" content="${SEARCH}" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<script type="importmap">{ "imports": { "node:fs": "./inpage-fs.mjs" } }</script>
<script type="module" src="./inpage-shim.mjs"></script>
<script type="module" src="./inpage-phone.mjs"></script>`;

const CSS = `
  /* in-page copy */
  html { -webkit-text-size-adjust: 100%; }
  #inpage-intro { max-width: 72ch; margin: 0 0 12px; font: 13px/1.5 system-ui, -apple-system, sans-serif; color: #c9ccd3; }
  #inpage-intro h1 { font: 600 17px/1.3 system-ui, -apple-system, sans-serif; margin: 0 0 6px; }
  #inpage-intro p { margin: 0 0 6px; }
  #inpage-intro ul { margin: 2px 0 8px; padding-left: 20px; }
  #inpage-intro code { background: #181a20; border: 1px solid #2c3039; border-radius: 3px; padding: 0 4px; font: 12px ui-monospace, Menlo, monospace; }
  #inpage-intro .fine { color: #8b93a7; font-size: 12px; }
  #left { flex: none; min-width: 0; max-width: 100%; }
  #tile:focus-within { border-color: #4a6fd6; }
  #tile:focus-within #cursor { background: rgba(216, 218, 224, 0.85); }
  #inpage-caret { position: sticky; bottom: 0; height: 0; }
  #inpage-input { position: absolute; left: 0; bottom: 0; width: 100%; height: 24px; margin: 0; padding: 0; border: 0; resize: none;
    font-size: 16px; opacity: 0.01; pointer-events: none; background: transparent; color: transparent; caret-color: transparent; }
  #inpage-keys { display: none; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
  #inpage-keys button { min-width: 44px; }
  #inpage-debug > summary { display: none; cursor: pointer; padding: 8px 0; color: #8b93a7; }
  @media (max-width: 700px), (any-pointer: coarse) { #inpage-keys { display: flex; } }
  @media (max-width: 700px) {
    body { padding: 8px; overflow-x: hidden; }
    main { flex-direction: column; align-items: stretch; gap: 10px; }
    #left { width: 100%; }
    #tile { width: 100% !important; height: min(calc(28 * var(--rh) + 2px), 58vh); }
    aside { min-width: 0; width: 100%; }
    #inpage-debug > summary { display: block; min-height: 40px; }
    #live { grid-template-columns: 1fr; }
    #b-narrow, #b-normal, #b-wide { display: none; } /* the width follows the screen here */
    button { min-height: 40px; padding: 6px 12px; }
  }
`;

const INTRO = `<div id="inpage-intro">
  <h1>A small shell, running in this page</h1>
  <p>This is a small demo shell running inside this page. The text is drawn by the core of the Ghostty terminal, compiled to WebAssembly. There is no server behind it.</p>
  <p>Things to try:</p>
  <ul>
    <li>Type <code>help</code> and press Enter.</li>
    <li>Type <code># hello @scout</code> and press Enter.</li>
    <li>Press Tab on an empty line.</li>
    <li>Tap or click the first row of a block (a row with a small arrow) to fold it.</li>
    <li>Press PgUp to look back, and <code>q</code> to return.</li>
  </ul>
  <p>It is a throwaway prototype. The people and agents in it (ada, noor, scout) are made up.</p>
  <p class="fine">The program runs inside this page. There is no server and no real terminal device behind it. The copy on a Mac with a real terminal device is the one the tests ran against.</p>
</div>`;

const TILE_OLD =
  '<div id="tile" tabindex="0" role="log" aria-label="fabsh-try terminal"><div id="sizer"><div id="rows"></div><div id="cursor" aria-hidden="true"></div></div></div>';
const TILE_NEW = `<div id="left">
  <div id="tile" tabindex="0" role="log" aria-label="fabsh-try terminal"><div id="sizer"><div id="rows"></div><div id="cursor" aria-hidden="true"></div></div><div id="inpage-caret"><textarea id="inpage-input" tabindex="-1" aria-label="Type here" autocapitalize="off" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="send" rows="1"></textarea></div></div>
  <div id="inpage-keys" role="toolbar" aria-label="Keys a phone keyboard does not have">
    <button type="button" data-key="tab">Tab</button>
    <button type="button" data-key="shift-tab">Shift+Tab</button>
    <button type="button" data-key="esc">Esc</button>
    <button type="button" data-key="left" aria-label="Left arrow">&larr;</button>
    <button type="button" data-key="up" aria-label="Up arrow">&uarr;</button>
    <button type="button" data-key="down" aria-label="Down arrow">&darr;</button>
    <button type="button" data-key="right" aria-label="Right arrow">&rarr;</button>
    <button type="button" data-key="pgup">PgUp</button>
    <button type="button" data-key="ctrl-d">Ctrl+D</button>
    <button type="button" data-key="q">q</button>
  </div>
</div>`;

let html = readFileSync(join(here, "tile.html"), "utf8");
html = swap(html, "<title>ghostty-tile, phase 2</title>", HEAD, "title");
html = swap(html, "</style>", `${CSS}</style>`, "style end");
html = swap(
  html,
  /<h1>[\s\S]*?<\/h1>/,
  INTRO,
  "heading",
);
html = swap(html, TILE_OLD, TILE_NEW, "tile");
html = swap(html, "<aside>", '<aside><details id="inpage-debug"><summary>Show the debug readout</summary>', "aside start");
html = swap(html, "</aside>", "</details></aside>", "aside end");
// No query string in a hosted page: a plain #name (or #a,b) in the address picks the switches instead. The demo blocks
// (tall rows to fold) are on by default here, since there is no way to ask for them; #nodemo turns them off.
html = swap(
  html,
  "const q = new URLSearchParams(location.search);",
  'const q = new Set(location.hash.slice(1).split(",").filter(Boolean));\n  if (!q.has("nodemo")) q.add("demo");',
  "query",
);
html = swap(html, 'wasm: q.get("wasm") ?? "ghostty-vt-1.1.0-small.wasm",', `wasm: "${WASM}",`, "wasm name");

// ---- view.mjs: two text replaces ----
let view = readFileSync(join(here, "view.mjs"), "utf8");
view = swap(view, "ws://${location.host}/ws?", "inpage://program/run?", "socket address"); // the fake socket ignores the host
view = swap(view, "`running, pid ${S.child.pid}`", '"running in this page (no process id)"', "panel text");

// ---- checks on what was made ----
for (const [name, text] of [["index.html", html], ["view.mjs", view]]) {
  if (/location\.search|ws:\/\/|wss:\/\/|https?:\/\//.test(text.replace(/<meta name="claude:search"[^>]*>/, "")))
    throw new Error(`inpage-build: ${name} still has a query string read, a socket address or an outside address`);
  if (/(?:src|href)="\/(?!\/)|from "\/|import\("\/|fetch\("\/|`\/wasm|"\/wasm/.test(text)) throw new Error(`inpage-build: ${name} has an absolute path`);
}

// ---- write ----
const write = (name, text) => (mkdirSync(dirname(join(out, name)), { recursive: true }), writeFileSync(join(out, name), text));
const copy = (name, from) => (mkdirSync(dirname(join(out, name)), { recursive: true }), copyFileSync(from, join(out, name)));
write("index.html", html);
write("view.mjs", view);
copy("core.mjs", join(here, "core.mjs"));
copy("fabsh-try.mjs", join(here, "../fabsh-try/fabsh-try.mjs"));
for (const f of ["inpage-shim.mjs", "inpage-fs.mjs", "inpage-phone.mjs"]) copy(f, join(here, f));
copy(`wasm/${WASM}`, join(here, "wasm", WASM));
console.log(`wrote ${out}`);
