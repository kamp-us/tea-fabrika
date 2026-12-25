// Run: node findings/v1/study/futures/teach/builder/replay.ts   (from lab/)
import { runAll, record, loadInput, demonstration, type List } from "./teach.ts";

const show = (l: List) => l.map((s) => `${s.label}[${s.items.join(", ")}]`).join(" | ");
console.log("recording:", JSON.stringify(record(loadInput().list, demonstration)));
for (const { level, rows, counts } of runAll()) {
  console.log(`\nlevel ${level}`);
  for (const r of rows) {
    console.log(`  ${r.variant.name}: ${r.outcome}${r.person ? " (person steps in)" : ""}`);
    console.log(`    before: ${show(r.variant.list)}`);
    console.log(`    after:  ${show(r.result.list)}`);
    console.log(`    said:   ${r.result.said}${r.result.why ? ", " + r.result.why : ""}`);
  }
  console.log(`  counts: ${JSON.stringify(counts)}`);
}
