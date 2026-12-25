// Adds one round to results/plan.json, in a random order that a seed fixes. Rounds that are there stay as they are.
// usage: node plan.mjs <seed> <model:task[:closed]xN> ...
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const at = new URL("./results/plan.json", import.meta.url);
const plan = existsSync(at) ? JSON.parse(readFileSync(at)) : [];
let s = Number(process.argv[2]);
const rnd = () => (s = (s * 48271) % 2147483647) / 2147483647;
const round = 1 + Math.max(0, ...plan.map((p) => p.round));
const more = process.argv.slice(3).flatMap((spec) => {
  const [, what, n] = /^(.*?)x(\d+)$/.exec(spec);
  const [model, task, book] = what.split(":");
  return Array.from({ length: Number(n) }, () => ({ model, task, ...(book ? { book } : {}) }));
});
for (let i = more.length - 1; i > 0; i--) {
  const j = Math.floor(rnd() * (i + 1));
  [more[i], more[j]] = [more[j], more[i]];
}
for (const p of more)
  plan.push({ id: `t${String(plan.length + 1).padStart(3, "0")}`, round, ...p });
writeFileSync(at, "[\n" + plan.map((p) => " " + JSON.stringify(p)).join(",\n") + "\n]\n");
