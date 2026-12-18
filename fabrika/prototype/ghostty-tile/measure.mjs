import { createHash } from "node:crypto";
// Run: node fabrika/prototype/ghostty-tile/measure.mjs [path to the old ghostty-web wasm]
// Prints raw, gzip and brotli sizes, sha256, and the export count with its name groups.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, gzipSync, constants } from "node:zlib";

const dir = fileURLToPath(new URL("./wasm/", import.meta.url));
const files = readdirSync(dir)
  .filter((f) => f.endsWith(".wasm"))
  .map((f) => [f, dir + f]);
if (process.argv[2]) files.push(["ghostty-web 0.4.0 (old)", process.argv[2]]);

// Group exports by the word after the ghostty_ prefix: ghostty_key_event_new -> key.
const group = (n) => (n.startsWith("ghostty_") ? n.split("_")[1] : n);
for (const [name, path] of files) {
  const bytes = readFileSync(path);
  const gz = gzipSync(bytes, { level: 9 }).length;
  const br = brotliCompressSync(bytes, {
    params: {
      [constants.BROTLI_PARAM_QUALITY]: 11,
      [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length,
    },
  }).length;
  const mod = new WebAssembly.Module(bytes);
  const exps = WebAssembly.Module.exports(mod);
  const imps = WebAssembly.Module.imports(mod);
  const groups = new Map();
  for (const e of exps) groups.set(group(e.name), (groups.get(group(e.name)) ?? 0) + 1);
  console.log(`${name}`);
  console.log(
    `  raw ${bytes.length}  gzip ${gz}  brotli ${br}  sha256 ${createHash("sha256").update(bytes).digest("hex")}`,
  );
  console.log(
    `  ${exps.length} exports, ${imps.length} imports${imps.length ? " " + JSON.stringify(imps.map((i) => `${i.module}.${i.name}`)) : ""}`,
  );
  console.log(`  groups: ${[...groups].map(([k, v]) => `${k}:${v}`).join(" ")}`);
}
