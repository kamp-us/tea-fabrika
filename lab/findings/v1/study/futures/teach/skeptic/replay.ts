import type { List } from "./command.ts";
// Run: node findings/v1/study/futures/teach/skeptic/replay.ts (from lab/)
import { controls } from "./controls.ts";
import { tally } from "./score.ts";

const show = (l: List) => l.map((s) => `${s.id}:${s.label}[${s.items.join(", ")}]`).join("  ");

for (const c of controls) {
  const { rows, counts } = tally(c.run);
  console.log(`\n== ${c.name}: ${c.line}`);
  for (const { v, r, s } of rows) {
    console.log(`\n${v.name} (right: ${v.right})`);
    console.log(`  before: ${show(v.list)}`);
    console.log(`  after:  ${show(r.list)}`);
    console.log(`  said:   ${r.did}: ${r.why}`);
    console.log(
      `  score:  ${s.outcome}, ${s.points} points${s.stepIn ? ", a person steps in" : ""}${s.silent ? ", SILENT" : ""}`,
    );
  }
  console.log(
    `\ncounts for ${c.name}: right ${counts.right}/6, wrong edits ${counts.wrongEdits}, refusals ${counts.refusals}, step-ins ${counts.stepIns}, points ${counts.points}`,
  );
}
