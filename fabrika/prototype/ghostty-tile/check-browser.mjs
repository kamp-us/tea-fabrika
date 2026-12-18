import { readFile } from "node:fs/promises";
// Run: node fabrika/prototype/ghostty-tile/check-browser.mjs [wasm file name in ./wasm]
// Serves this folder on a local port, opens headless Chromium, loads core.mjs
// and the wasm in a page, runs the same checks as check-core.mjs, then closes.
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
const name = process.argv[2] ?? "ghostty-vt-1.1.0-small.wasm";

// playwright is a dependency of a workspace package, not of the root.
let chromium;
try {
  ({ chromium } = await import("playwright"));
} catch {
  ({ chromium } = await import(
    pathToFileURL(join(root, "../../apps/fabrika/node_modules/playwright/index.mjs")).href
  ));
}

const types = { ".html": "text/html", ".mjs": "text/javascript", ".wasm": "application/wasm" };
const server = createServer(async (req, res) => {
  const path =
    normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^\/+/, "") ||
    "check-page.html";
  try {
    const body = await readFile(join(root, path));
    res.writeHead(200, { "content-type": types[extname(path)] ?? "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404).end("not found");
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;

let browser;
let code = 1;
try {
  browser = await chromium.launch();
  const page = await browser.newPage();
  page.on("console", (m) => console.log(`[page console] ${m.text()}`));
  page.on("pageerror", (e) => console.log(`[page error] ${e.message}`));
  console.log(`serving on http://127.0.0.1:${port}, module ${name}, chromium ${browser.version()}`);
  await page.goto(`http://127.0.0.1:${port}/check-page.html?wasm=${encodeURIComponent(name)}`);
  await page.waitForFunction(() => window.__done, null, { timeout: 120000 });
  const done = await page.evaluate(() => window.__done);
  console.log(`page user agent: ${done.ua}`);
  for (const l of done.lines) console.log(l);
  if (done.error) console.log(`page error: ${done.error}`);
  const failed = done.results.filter((r) => !r).length;
  console.log(`\n${done.results.length - failed} passed, ${failed} failed`);
  code = failed ? 1 : 0;
} catch (e) {
  console.log(`browser run failed: ${e.message}`);
} finally {
  if (browser) await browser.close();
  server.close();
}
process.exit(code);
