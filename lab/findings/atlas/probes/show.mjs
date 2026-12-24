// Prints what across.test.ts pinned, one table per probe. Run from lab/: node findings/atlas/probes/show.mjs
import { readFileSync } from "node:fs";
import { join } from "node:path";
const text = readFileSync(join(import.meta.dirname, "__snapshots__/across.test.ts.snap"), "utf8");
const rows = {};
for (const [, model, probe, body] of text.matchAll(/exports\[`(\w+) > (.*?) 1`\] = `\n([\s\S]*?)\n`;/g)) (rows[probe] ??= {})[model] = body.replace(/\s+/g, " ").replace(/, ([}\]])/g, " $1");
for (const [probe, models] of Object.entries(rows)) {
  console.log(`\n${probe}`);
  for (const name of ["tx", "cluster", "workflow", "eventlog", "sql", "service", "atom", "ideal", "candidate"]) console.log(`  ${name.padEnd(9)} ${models[name]}`);
}
