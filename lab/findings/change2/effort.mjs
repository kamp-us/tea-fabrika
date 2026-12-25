// Effort by arm on the tasks that both arms have, open book. usage: node effort.mjs <arm> <arm>
import { readFileSync } from "node:fs";
const read = (p) => JSON.parse(readFileSync(new URL(`./results/${p}`, import.meta.url)));
const [a, b] = process.argv.slice(2),
  by = {};
for (const p of read("plan.json"))
  if ((p.model === a || p.model === b) && !p.book)
    ((by[p.task] ??= {})[p.model] ??= []).push(read(`raw/${p.id}.json`));
const mean = (xs, f) => xs.reduce((s, x) => s + f(x), 0) / xs.length;
const show = {
    "output tokens": (r) => r.tokens.output,
    dollars: (r) => r.dollars,
    checks: (r) => r.checks,
  },
  sum = {};
let tasks = 0;
for (const [task, arms] of Object.entries(by)) {
  if (!arms[a] || !arms[b]) continue;
  tasks++;
  const cells = Object.entries(show).map(([k, f]) => {
    const x = mean(arms[a], f),
      y = mean(arms[b], f);
    (sum[k] ??= [0, 0])[0] += x;
    sum[k][1] += y;
    return `${k} ${+x.toFixed(3)} / ${+y.toFixed(3)}`;
  });
  console.log(task.padEnd(14), `n ${arms[a].length} / ${arms[b].length}`, "|", cells.join(" | "));
}
console.log(
  `mean of ${tasks} tasks, ${a} / ${b}:`,
  Object.entries(sum)
    .map(([k, [x, y]]) => `${k} ${+(x / tasks).toFixed(3)} / ${+(y / tasks).toFixed(3)}`)
    .join(" | "),
);
