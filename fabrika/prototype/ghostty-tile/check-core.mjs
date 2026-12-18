// Run: node fabrika/prototype/ghostty-tile/check-core.mjs [wasm file name in ./wasm]
// Default is the prebuilt small module. Set the name to pick another build.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { runChecks } from "./checks.mjs";
import { loadGhostty } from "./core.mjs";

const name = process.argv[2] ?? "ghostty-vt-1.1.0-small.wasm";
const file = fileURLToPath(new URL(`./wasm/${name}`, import.meta.url));
console.log(`node ${process.version}, module ${name}`);
const g = await loadGhostty(readFileSync(file));
const results = await runChecks(g, (line) => console.log(line));
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
