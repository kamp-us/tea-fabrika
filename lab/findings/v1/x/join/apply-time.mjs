/**
 * Applies the seven edits of `w-time/cure.mjs` to this folder's kernel copy, in place. It reads the edits from that
 * file, so the two cannot drift. Run once from `lab/`: `node findings/v1/x/join/apply-time.mjs`.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const cure = readFileSync(join(here, "../../w-time/cure.mjs"), "utf8");
const list = cure.slice(cure.indexOf("const edits = "), cure.indexOf("let lines = 0"));
const edits = new Function(`${list}; return edits`)();
const file = join(here, "kernel/Process.ts");
let source = readFileSync(file, "utf8");
for (const [from, to] of edits) {
  if (source.split(from).length !== 2) throw new Error(`not found once: ${from}`);
  source = source.replace(from, () => to);
}
writeFileSync(file, source);
console.log(`applied ${edits.length} edits`);
