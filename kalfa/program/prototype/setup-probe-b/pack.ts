// Throwaway: checks every `.fab.ts` of a pack and says how long it took. `node pack.ts <checkout> [pack folder]`
import { globSync } from "node:fs";
import { join, resolve } from "node:path";
import { Checker } from "./check.ts";
const root = resolve(process.argv[2]!);
const pack = process.argv[3] ? resolve(process.argv[3]) : join(root, ".kalfa/packs/fabrika");
const start = performance.now();
const ms = (from: number) => +(performance.now() - from).toFixed(0);
const checker = new Checker({
  root,
  config: join(pack, "tsconfig.json"),
  library: join(root, "kalfa/program/src/Program.ts"),
});
const opened = ms(start);
const files = globSync("**/*.fab.ts", { cwd: pack, exclude: (f) => f.includes("node_modules") }).sort();
const said = files.map((file) => {
  const from = performance.now();
  const answer = checker.check(join(pack, file));
  const words = answer._tag === "checked" ? answer.handlers.join(" ") : answer._tag === "refused" ? answer.message : "";
  return [file, answer._tag, ms(from) + " ms", words];
});
const cold = ms(start);
const again = performance.now();
for (const file of files) checker.check(join(pack, file));
const same = ms(again);
const edit = performance.now();
checker.changed([join(pack, "ci.fab.ts")]);
checker.check(join(pack, "ci.fab.ts"));
const edited = ms(edit);
for (const row of said) console.log(row.join(" | "));
console.log(JSON.stringify({ files: files.length, opened, cold, same, edited }));
checker.close();
