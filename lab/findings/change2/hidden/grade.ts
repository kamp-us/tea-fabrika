// Grades one workspace or snapshot. usage: node grade.ts <model> <task> <folder> -> one JSON object on stdout
import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const here = import.meta.dirname;
const bench = process.env.BENCH!;
const [arm, asked, folder] = process.argv.slice(2) as [string, string, string];
/** A `terse-*` task is the same fault, told in fewer words. */
const task = asked.replace("terse-", "broken-");
/** An arm without a README, or with the second one, has the same model. */
const model = arm.replace(/-(bare|v2)$/, "");
// `slip` starts from another Notes, so it has its own unchanged program and its own old data.
const from = task === "slip" ? `${model}-slip` : model;
// `setting` has a settings file and a `world.ts` that provides it.
const base = join(bench, "base", ["setting", "write"].includes(task) ? `${model}-${task}` : from);
const seed = join(bench, "seed", from);
if (!existsSync(seed)) {
  mkdirSync(seed, { recursive: true });
  execFileSync("node", ["--no-warnings", join(here, "seed.ts"), base, seed], { stdio: "inherit" });
}
// The subject's programs, libraries and wiring over an untouched kernel, world and tsconfig.
const ws = mkdtempSync(join(bench, "grade-"));
cpSync(base, ws, { recursive: true, filter: (p) => !p.includes("node_modules") });
for (const d of ["programs", "wiring.ts", ...(task === "library" ? ["lib/Tally.ts"] : [])])
  if (existsSync(join(folder, d)))
  cpSync(join(folder, d), join(ws, d), { recursive: true });
symlinkSync(realpathSync(join(base, "node_modules")), join(ws, "node_modules"));
// The Ledger kernel's connection dies in silence when an old event is read in a new shape (REPORT.md, "A defect of the kernel").
// Its two arms are graded with that repaired: an event that was delivered before stays delivered. AS_IS=1 leaves the defect in.
const connection = join(ws, "kalfa/Connection.ts");
if (["construct", "beside", "owner"].includes(model) && process.env.AS_IS === undefined) {
  const text = readFileSync(connection, "utf8");
  const sent = "payload as Schema.Json)\n";
  if (!text.includes(sent)) throw new Error("nothing to repair");
  writeFileSync(connection, text.replace(sent, `payload as Schema.Json).pipe(
            Effect.catchDefect((defect) => /was sent before with another content/.test(String(defect)) ? Effect.void : Effect.die(defect))
          )\n`));
}
const tsc = spawnSync(join(ws, "node_modules/.bin/tsc"), ["--noEmit", "-p", "."], {
  cwd: ws,
  encoding: "utf8",
});
const run = (...args: string[]) =>
  spawnSync("node", ["--no-warnings", join(here, "accept.ts"), ws, task, seed, ...args], {
    encoding: "utf8",
    timeout: 40_000,
  });
const list = spawnSync("node", ["--no-warnings", join(here, "accept.ts"), join(bench, "base", model), task, seed], {
  encoding: "utf8",
});
const checks: Array<any> = (JSON.parse(list.stdout.trim().split("\n").at(-1)!) as string[]).map((check) => {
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
if (task === "test") {
  // The subject's test has to pass on its Notes, and to fail on each Notes that is broken in one place.
  const breaks: ReadonlyArray<readonly [string, ReadonlyArray<readonly [RegExp, string]>]> = [
    ["ids given twice", [
      [/yield\* ids\.next|yield\* Sequence\.next\((?:noteIds|ids)\)/, model === "record" ? "(yield* State.entries(notes)).length + 1" : "(yield* State.get(notes)).length + 1"],
    ]],
    ["search that minds the case", [[/text\.toLowerCase\(\)\)/, "text)"]]],
    ["archiving that drops the note", [
      model === "record"
        ? [/State\.set\(notes\(id\), archived\)/, "State.remove(notes(id))"]
        : [/Array\.map\(\((\w+)\)\s*=>\s*\(?\1\.id === id \? archived : \1\)?\)/, "Array.filter(($1) => $1.id !== id)"],
    ]],
  ];
  const file = join(ws, "programs/Notes.ts");
  const right = readFileSync(file, "utf8");
  const test = () =>
    spawnSync("node", ["--no-warnings", "programs/Notes.test.ts"], { cwd: ws, encoding: "utf8", timeout: 60_000 });
  const plain = test();
  checks.push({ check: "test: passes on the right Notes", ok: plain.status === 0, kind: "error", message: (plain.stdout + plain.stderr).slice(-700), noise: "" });
  for (const [what, edits] of breaks) {
    let text = right;
    for (const [a, b] of edits) text = text.replace(a, b);
    const check = `test: fails on ${what}`;
    if (plain.status !== 0) checks.push({ check, ok: "skip", kind: "", message: "", noise: "" });
    else if (text === right) checks.push({ check, ok: false, kind: "error", message: "GRADER: nothing to break", noise: "" });
    else {
      writeFileSync(file, text);
      const out = test();
      checks.push({ check, ok: out.status !== 0, kind: "wrong", message: out.status !== 0 ? "" : "the test passed", noise: (out.stdout + out.stderr).slice(-500) });
    }
  }
  writeFileSync(file, right);
}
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
        "data",
        ...(arm === model ? [] : ["README.md"]),
      ].includes(f),
  )
  .filter((f) => spawnSync("diff", ["-rq", ...(task === "library" ? ["-x", "Tally.ts"] : []), join(base, f), join(folder, f)]).status !== 0);
rmSync(ws, { recursive: true });
const counted = checks.filter((c) => !c.check.startsWith("extra"));
console.log(
  JSON.stringify({
    model: arm,
    task,
    types: tsc.status === 0,
    typeErrors: tsc.stdout.slice(0, 3000),
    passes: counted.every((c) => c.ok !== false),
    changedOutside: changed,
    checks,
  }),
);
