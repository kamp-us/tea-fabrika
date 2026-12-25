// Run from lab/: node findings/v1/study/futures/moment/builder/replay.ts
import { readFileSync } from "node:fs";

import {
  answers,
  count,
  type Input,
  judgeAt,
  laterRevisions,
  makeHandles,
  resolve,
  type Strategy,
  truth,
} from "./moment.ts";

const input: Input = JSON.parse(readFileSync(new URL("../input.json", import.meta.url), "utf8"));
const handles = makeHandles(input);
const all = [...input.revisions, ...laterRevisions(input)];
const strategies: ReadonlyArray<Strategy> = ["position", "quote", "quote+context"];

console.log("HANDLES");
for (const h of handles) console.log(JSON.stringify(h));

console.log("\nANSWERS at revision 6");
const a = answers(handles, 6);
console.log(`1. ${input.questions[0]}\n   ${a.storageAccepted}`);
console.log(`2. ${input.questions[1]}\n   ${a.undoState}`);
console.log(`3. ${input.questions[2]}\n   ${a.open.join("; ")}`);

console.log("\nLATER REVISIONS");
for (const r of laterRevisions(input)) console.log(`${r.rev}: ${JSON.stringify(r.paragraphs)}`);

for (const strategy of strategies) {
  console.log(`\nSTRATEGY ${strategy}  (R right, W wrong and confident, M honest miss)`);
  console.log(`step kind        ${all.map((r) => `r${r.rev}`).join(" ")}`);
  for (const h of handles) {
    const row = all.map(
      (r) =>
        ({ right: "R ", "wrong and confident": "W ", "honest miss": "M " })[
          judgeAt(h, r, strategy)
        ],
    );
    console.log(`${h.step}    ${h.kind.padEnd(11)} ${row.join(" ")}`);
  }
  for (const [name, revs] of [
    ["revisions 1 to 6", input.revisions],
    ["revisions 7 to 9", laterRevisions(input)],
    ["all", all],
  ] as const) {
    console.log(`  ${name}: ${JSON.stringify(count(handles, revs, strategy))}`);
  }
}

console.log("\nSMALLEST CASES");
for (const strategy of strategies) {
  for (const outcome of ["wrong and confident", "honest miss"] as const) {
    hunt: for (const r of all) {
      for (const h of handles) {
        if (judgeAt(h, r, strategy) === outcome) {
          console.log(
            `${strategy}, ${outcome}: step ${h.step} (${h.kind} "${h.exact}") at revision ${r.rev} said ${JSON.stringify(resolve(h, r, strategy))}, truth ${truth(h, r)}`,
          );
          break hunt;
        }
      }
    }
  }
}
