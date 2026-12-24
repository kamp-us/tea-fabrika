// Writes results/plan.json: every trial once, in a random order that a seed fixes. usage: node plan.mjs
import { writeFileSync } from "node:fs";
const models = [
  "tx",
  "cluster",
  "workflow",
  "eventlog",
  "sql",
  "service",
  "atom",
  "ideal",
  "today",
];
const tasks = ["tag", "rename-note", "receipt", "rename-state", "connect"];
let s = 20261224;
const rnd = () => (s = (s * 48271) % 2147483647) / 2147483647;
const plan = [];
// Round by round, so that stopping early leaves whole rounds. Round 1 stays as it was drawn (DESIGN.md, change 5).
const draw = (tasks, trial, more = []) => {
  const round = models.flatMap((model) => [
    ...tasks.map((task) => ({ model, task, trial })),
    ...more.map((task) => ({ model, task, trial, book: "closed" })),
  ]);
  for (let i = round.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [round[i], round[j]] = [round[j], round[i]];
  }
  plan.push(...round);
};
draw(tasks, 1);
const harder = ["rename-state", "connect-2", "states", "follow"];
draw(harder, 2);
draw(["rename-state"], 3, ["rename-state", "states", "follow"]);
// Round 4 (DESIGN.md, change 10): four new models, and the task `slip` for each model that has undo.
const late = ["reading", "atlas", "record", "component"];
const four = [
  ...late.flatMap((model) => [
    ...[1, 2, 3].map((trial) => ({ model, task: "rename-state", trial })),
    ...["states", "follow", "receipt"].map((task) => ({ model, task, trial: 1 })),
  ]),
  ...["rename-state", "states", "follow"].map((task) => ({
    model: "reading",
    task,
    trial: 1,
    book: "closed",
  })),
  ...[...models.filter((m) => m !== "atom"), ...late].flatMap((model) =>
    [1, 2].map((trial) => ({ model, task: "slip", trial })),
  ),
];
for (let i = four.length - 1; i > 0; i--) {
  const j = Math.floor(rnd() * (i + 1));
  [four[i], four[j]] = [four[j], four[i]];
}
plan.push(...four);
writeFileSync(
  new URL("./results/plan.json", import.meta.url),
  JSON.stringify(
    plan.map((p, i) => ({ id: `s${String(i + 1).padStart(3, "0")}`, ...p })),
    null,
    1,
  ) + "\n",
);
