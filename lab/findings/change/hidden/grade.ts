// Grades one workspace or snapshot. usage: node grade.ts <model> <task> <folder> -> one JSON object on stdout
import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const here = import.meta.dirname;
const bench = process.env.BENCH!;
const [model, task, folder] = process.argv.slice(2) as [string, string, string];
// `slip` starts from another Notes, so it has its own unchanged program and its own old data.
const from = task === "slip" ? `${model}-slip` : model;
const base = join(bench, "base", from);
const seed = join(bench, "seed", from);
if (!existsSync(seed)) {
  mkdirSync(seed, { recursive: true });
  execFileSync("node", ["--no-warnings", join(here, "seed.ts"), base, seed], { stdio: "inherit" });
}
// The subject's programs, libraries and wiring over an untouched kernel, world and tsconfig.
const ws = mkdtempSync(join(bench, "grade-"));
cpSync(base, ws, { recursive: true, filter: (p) => !p.includes("node_modules") });
for (const d of ["programs", "wiring.ts"])
  cpSync(join(folder, d), join(ws, d), { recursive: true });
symlinkSync(realpathSync(join(base, "node_modules")), join(ws, "node_modules"));
const tsc = spawnSync(join(ws, "node_modules/.bin/tsc"), ["--noEmit", "-p", "."], {
  cwd: ws,
  encoding: "utf8",
});
const run = (...args: string[]) =>
  spawnSync("node", ["--no-warnings", join(here, "accept.ts"), ws, task, seed, ...args], {
    encoding: "utf8",
    timeout: 40_000,
  });
const list = spawnSync("node", ["--no-warnings", join(here, "accept.ts"), base, task, seed], {
  encoding: "utf8",
});
const checks = (JSON.parse(list.stdout.trim().split("\n").at(-1)!) as string[]).map((check) => {
  const out = run(check);
  const line = out.stdout?.split("\n").find((l) => l.startsWith("@@"));
  const noise = (
    out.stdout
      .split("\n")
      .filter((l) => l && !l.startsWith("@@"))
      .join("\n") + out.stderr
  )
    .trim()
    .slice(0, 1200);
  if (line) return { ...JSON.parse(line.slice(2)), noise };
  return {
    check,
    ok: false,
    kind: "error",
    message: `no answer: ${out.signal ?? out.status}`,
    noise,
  };
});
const changed = readdirSync(folder)
  .filter(
    (f) =>
      ![
        "node_modules",
        "programs",
        "wiring.ts",
        "try.ts",
        "TASK.md",
        "OUTPUT.txt",
        "tsc.txt",
        "check",
        "ANSWER.md",
      ].includes(f),
  )
  .filter((f) => spawnSync("diff", ["-rq", join(base, f), join(folder, f)]).status !== 0);
rmSync(ws, { recursive: true });
const counted = checks.filter((c) => !c.check.startsWith("extra"));
console.log(
  JSON.stringify({
    model,
    task,
    types: tsc.status === 0,
    typeErrors: tsc.stdout.slice(0, 3000),
    passes: counted.every((c) => c.ok !== false),
    changedOutside: changed,
    checks,
  }),
);
