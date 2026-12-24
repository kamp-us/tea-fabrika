// Times all eight the same way, one child process at a time, three runs each, the middle one reported.
// Run from lab/: node findings/atlas/speed.mjs <folder with <model>/p.sqlite of 10,000 inputs> [model...]
// Make a history first: node findings/atlas/speed-child.ts <model> seed <folder>/<model>/p.sqlite 10000
import { spawnSync } from "node:child_process";
import { join } from "node:path";
const [seeds, ...picked] = process.argv.slice(2);
const names = picked.length > 0 ? picked : ["tx", "cluster", "workflow", "eventlog", "sql", "service", "atom", "ideal"];
const fileOnly = new Set(["cluster", "workflow", "sql"]);
const child = (...args) => {
  const run = spawnSync(process.execPath, ["--no-warnings", join(import.meta.dirname, "speed-child.ts"), ...args], { encoding: "utf8", timeout: 60_000 });
  const line = run.stdout.trim().split("\n").at(-1);
  if (!line?.startsWith("{")) throw new Error(`${args.join(" ")}: ${run.stderr.slice(0, 500)}`);
  return JSON.parse(line);
};
const middle = (...args) => {
  const runs = [1, 2, 3].map(() => child(...args));
  return Object.fromEntries(Object.keys(runs[0]).map((key) => [key, runs.map((run) => run[key]).sort((a, b) => a - b)[1]]));
};
const ms = (n) => (n === undefined ? "" : n < 10 ? n.toFixed(1) : Math.round(n).toString());
for (const name of names) {
  const cold = middle(name, "cold", "file");
  const file = middle(name, "steps", "file", "1000");
  const memory = fileOnly.has(name) ? undefined : middle(name, "steps", "-", "1000");
  const again = middle(name, "restart", join(seeds, name, "p.sqlite"));
  console.log(`| ${name} | ${ms(cold.cold)} | ${ms(cold.imports)} | ${ms(cold.start)} | ${ms(file.steps)} | ${memory ? ms(memory.steps) : "no memory home"} | ${ms(again.restart)} | ${Math.round(again.bytes / 1024)} | ${again.count} |`);
}
