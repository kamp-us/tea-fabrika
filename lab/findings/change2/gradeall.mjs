// Grades the first attempt and the end state of every trial that has handed back. 4 at a time.
// usage: BENCH=... node gradeall.mjs [ids...]
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const here = import.meta.dirname,
  bench = process.env.BENCH,
  only = process.argv.slice(2);
const graded = join(here, "results/graded");
mkdirSync(graded, { recursive: true });
const same = (a, b) =>
  ["programs", "wiring.ts", "lib"].every(
    (d) =>
      !existsSync(join(a, d)) ||
      !existsSync(join(b, d)) ||
      spawnSync("diff", ["-rq", join(a, d), join(b, d)]).status === 0,
  );
const jobs = [],
  copies = [];
for (const { id, model, task, book } of JSON.parse(readFileSync(join(here, "results/plan.json")))) {
  if (only.length && !only.includes(id)) continue;
  const raw = join(here, `results/raw/${id}.json`);
  if (!existsSync(raw) || !JSON.parse(readFileSync(raw)).done) continue;
  if (!only.length && existsSync(join(graded, `${id}.last.json`))) continue;
  // The end state, frozen: a trial that is sent back later goes on in its own folder.
  const end = join(bench, "ended", id),
    ws = join(bench, "ws", id);
  if (!existsSync(end))
    cpSync(ws, end, { recursive: true, filter: (p) => !p.includes("node_modules") });
  const snaps = existsSync(join(bench, "snap", id))
    ? readdirSync(join(bench, "snap", id)).sort((a, b) => a - b)
    : [];
  // The first attempt is the first copy that differs from what the subject was given. A closed trial has only one attempt.
  const first =
    book === "closed"
      ? undefined
      : snaps
          .map((n) => join(bench, "snap", id, n))
          .find((s) => !same(s, join(bench, "start", id)) || existsSync(join(s, "lib/Tally.ts")));
  jobs.push([model, task, end, `${id}.last`]);
  if (first === undefined) copies.push(id);
  else jobs.push([model, task, first, `${id}.first`]);
}
const one = async () => {
  for (let job; (job = jobs.shift());) {
    const [model, task, folder, name] = job;
    const out = await new Promise((done) => {
      const child = spawn("node", [
        "--no-warnings",
        join(here, "hidden/grade.ts"),
        model,
        task,
        folder,
      ]);
      let text = "",
        err = "";
      child.stdout.on("data", (d) => (text += d));
      child.stderr.on("data", (d) => (err += d));
      child.on("close", () => done(text || err));
    });
    if (out.startsWith("{"))
      writeFileSync(
        join(graded, `${name}.json`),
        out.replaceAll(bench, "<bench>").replaceAll(join(here, "../../.."), "<repo>"),
      );
    else console.error("grading failed:", name, out.slice(0, 400));
  }
};
await Promise.all([one(), one(), one(), one()]);
for (const id of copies) cpSync(join(graded, `${id}.last.json`), join(graded, `${id}.first.json`));
