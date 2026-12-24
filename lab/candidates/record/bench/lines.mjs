// Code lines (no blank lines, no comments) of each library, and the names an author imports. `node bench/lines.mjs`.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
const root = join(import.meta.dirname, "..");
const code = (file) => readFileSync(join(root, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").split("\n").filter((line) => line.trim() !== "" && !line.trim().startsWith("//"));
const rows = {
  "the state library": ["state/State.ts", "state/Step.ts", "state/Journal.ts", "state/Store.ts", "state/internal.ts", "state/index.ts"],
  "the store on SQL": ["store-sql/StoreSql.ts"],
  "the program library": ["program/Program.ts", "program/Process.ts", "program/index.ts"],
  "  commands": ["program/Command.ts"],
  "  connections": ["program/Connection.ts"],
  Sequence: ["lib/Sequence.ts"], Undo: ["lib/Undo.ts"], Every: ["lib/Every.ts"], RateLimit: ["lib/RateLimit.ts"], Audit: ["lib/Audit.ts"],
  Notes: ["programs/Notes.ts"], Watch: ["programs/Watch.ts"], Brief: ["programs/Brief.ts"],
};
let owned = 0;
for (const [name, files] of Object.entries(rows)) {
  const n = files.reduce((all, file) => all + code(file).length, 0);
  if (/library|store|commands|connections/.test(name)) owned += n;
  console.log(`${name.padEnd(24)} ${String(n).padStart(5)}${files.length > 1 ? `   (${files.map((file) => `${file.split("/")[1]} ${code(file).length}`).join(", ")})` : ""}`);
}
console.log(`${"the kernel in all".padEnd(24)} ${String(owned).padStart(5)}`);
const used = {};
for (const file of readdirSync(join(root, "programs"))) for (const [, name] of readFileSync(join(root, "programs", file), "utf8").matchAll(/\b((?:State|Step|Program|Command|Process|Connection|Sequence|Undo|Every)\.(?!ts\b)[a-zA-Z]+)/g)) (used[name] ??= new Set()).add(file.replace(".ts", ""));
console.log("\nnames the three programs use:");
for (const [name, files] of Object.entries(used).sort()) console.log(`  ${name.padEnd(24)} ${[...files].join(", ")}`);
console.log(`  ${Object.keys(used).length} names`);
