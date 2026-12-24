// Throwaway. What an update of TypeScript could break. The checker stands on TypeScript's `unstable` API, so each call it makes is broken here in
// turn: it throws, or gives nothing, an empty list, yes or no. Then every case is checked again. A wrong program that gets through is a hole;
// a right one that is refused is only a nuisance. `node api-break.ts <patched checkout> [1/3]`, after `run-cases.ts` wrote its folders.
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

import { cases } from "./cases.ts";
import { Checker } from "./check.ts";

const root = resolve(process.argv[2]!);
const [part, parts] = (process.argv[3] ?? "1/1").split("/").map(Number) as [number, number];
const here = join(root, "kalfa/program/prototype/setup-probe-b");
const names = [
  "getAliasedSymbol", "getConstraintOfTypeParameter", "getIndexInfosOfType", "getMemberInModuleExports", "getPropertiesOfType", "getPropertyOfType",
  "getReturnTypeOfSignature", "getShorthandAssignmentValueSymbol", "getSignatureFromDeclaration", "getSignaturesOfType", "getSymbolAtLocation",
  "getTypeArguments", "getTypeAtLocation", "getTypeOfSymbol", "isTypeAssignableTo", "isUnknownSymbol",
];
const ways: Record<string, () => unknown> = {
  throws: () => { throw new Error("gone"); },
  nothing: () => undefined,
  "an empty list": () => [],
  yes: () => true,
  no: () => false,
};
/** Each case as the plain checker answers it, by the folder that `run-cases.ts` made. */
const places = cases.map((one, n) => ({ one, folder: join(here, "outcases" + ((n % 3) + 1)) })).filter(({ one, folder }) => existsSync(join(folder, one.id)));
const open = (folder: string) => new Checker({ root, config: join(folder, "tsconfig.json"), library: join(root, "kalfa/program/src/Program.ts") });
const folders = [...new Set(places.map(({ folder }) => folder))];
const checkers = new Map(folders.map((folder) => [folder, open(folder)]));
const answers = () => places.map(({ one, folder }) => {
  try { return checkers.get(folder)!.check(join(folder, one.id, "demo.fab.ts"))._tag; } catch { return "crash"; }
});
const plain = answers();
console.log(`${places.length} cases, ${plain.filter((one) => one === "checked").length} accepted by the checker as it is`);
const breaks = names.flatMap((name) => Object.keys(ways).map((way) => [name, way] as const)).filter((_, n) => n % parts === part - 1);
let closed = 0;
for (const [name, way] of breaks) {
  const real = [...checkers.values()].map((one) => (one as any).project.checker);
  for (const checker of real) checker[name] = ways[way];
  const now = answers();
  for (const checker of real) delete checker[name];
  const holes = places.filter((_, n) => plain[n] !== "checked" && now[n] === "checked").map(({ one }) => one.id);
  const plainly = places.filter((_, n) => plain[n] !== "plain" && now[n] === "plain").map(({ one }) => one.id);
  if (holes.length === 0 && plainly.length === 0) closed += 1;
  else console.log(`${name} gives ${way}: wrong programs that get through: ${holes.join(" ") || "none"}${plainly.length ? "; called plain: " + plainly.length : ""}; right ones refused: ${places.filter((_, n) => plain[n] === "checked" && now[n] !== "checked").length}`);
}
console.log(`${breaks.length} breaks, ${closed} let nothing new through`);
if (JSON.stringify(answers()) !== JSON.stringify(plain)) throw new Error("a break was not taken back");
for (const one of checkers.values()) one.close();
