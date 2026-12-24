// Sizes the part of @demlik/tea that @kalfa/program reaches: the built JS reachable from the four entry points it imports.
// Usage: node tea-size.mjs
import { readFileSync, realpathSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
// Pass the unpacked package folder (from `npm pack @demlik/tea@0.40.1`) as the first argument, or install the monorepo.
const tea = realpathSync(process.argv[2] ?? join(here, "../../../kalfa/program/node_modules/@demlik/tea"));
const entries = ["dist/index.js", "dist/effect/index.js", "dist/persistence/index.js", "dist/mem/index.js"];

const seen = new Map();
const visit = (file) => {
  if (seen.has(file)) return;
  const text = readFileSync(file, "utf8");
  const code = text.split("\n").filter((line) => line.trim() !== "" && !line.trim().startsWith("//")).length;
  seen.set(file, code);
  for (const match of text.matchAll(/from\s*["'](\.[^"']+)["']/g)) visit(join(dirname(file), match[1]));
};
for (const entry of entries) visit(join(tea, entry));

let total = 0;
for (const [file, code] of [...seen].sort((a, b) => b[1] - a[1])) {
  total += code;
  console.log(String(code).padStart(6), relative(tea, file));
}
console.log(String(total).padStart(6), "total built JS lines reachable from", entries.join(", "));
console.log("version", JSON.parse(readFileSync(join(tea, "package.json"), "utf8")).version);
