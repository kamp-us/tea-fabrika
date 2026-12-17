import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "vitest";
import { parse } from "yaml";

import { split } from "./split.ts";

// Today's CI, serving both versions. Covers split.ts on the real repo (ticket 3552, laws W1 and W2 of
// .kalfa/quests/3552-PLAN.md): the plan job's input is turbo's own dry run, which no made-up graph can stand in for. Both
// laws run turbo's dry run, which reads the workspace and starts no task. Plants are in the commit body.

const repo = join(import.meta.dirname, "..", "..");

/** Turbo's dry run as JSON for these arguments, from the repo root. */
const dry = (
  args: readonly string[],
): { tasks: { taskId: string; command: string; hash: string }[] } =>
  JSON.parse(
    execFileSync("pnpm", ["exec", "turbo", "run", ...args, "--dry=json"], {
      cwd: repo,
      encoding: "utf8",
      maxBuffer: 1 << 28,
      env: { ...process.env, TURBO_TELEMETRY_DISABLED: "1" },
    }),
  );

const NONE = "<NONEXISTENT>";

it("W1: on the real repo, split over `turbo run test --dry=json` covers every script task once, and no unit holds more than one task", () => {
  // Plant: put the `test` script back in kalfa/effect-peers/4.2.0, so its unit holds twelve tasks.
  const real = dry(["test"]);
  const scripts = real.tasks.filter((task) => task.command !== NONE).map((task) => task.taskId);
  // Every task weighs the same guess and `most` is far above the units, so one job per unit shows each unit's size.
  const result = split(real, undefined, { most: 1000, aim: 1, ignoreCache: true });

  expect(scripts.length).toBeGreaterThan(10);
  expect(result._tag, result._tag === "refused" ? result.error : "").toBe("split");

  if (result._tag === "split") {
    expect(result.jobs.flatMap((job) => [...job.tasks]).toSorted()).toEqual(scripts.toSorted());

    for (const job of result.jobs) {
      expect(job.tasks, `job ${job.job} holds one unit of one task`).toHaveLength(1);
    }
  }
});

it("W2: the test jobs' turbo command, run as a dry run over two real ids, gives each task the hash `turbo run test` gives it", () => {
  // Plant: add `--only` to the job's command, or pass a flag after `--`.
  const workflow = parse(readFileSync(join(repo, ".github/workflows/check.yaml"), "utf8"));
  const lines: string[] = (workflow?.jobs?.tests?.steps ?? [])
    .flatMap((step: { run?: string }) => (step.run ?? "").split("\n"))
    .filter((line: string) => /\bturbo run \$TASKS\b/.test(line));

  expect(lines.length, "the tests job runs turbo over $TASKS").toBeGreaterThan(0);

  const real = dry(["test"]);
  const ids = real.tasks.filter((task) => task.command !== NONE).map((task) => task.taskId);
  const two = [ids[0] ?? "", ids.at(-1) ?? ""];
  const hashes = new Map(real.tasks.map((task) => [task.taskId, task.hash]));

  for (const line of lines) {
    // Everything after `turbo run $TASKS` is the job's own flags; the numbers a step reads from env are stand-ins.
    const flags = (line.split("$TASKS")[1] ?? "")
      .replaceAll('"$CONCURRENCY"', "1")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    const job = dry([...two, ...flags.filter((flag) => flag !== "--summarize")]);

    for (const id of two) {
      expect(
        job.tasks.find((task) => task.taskId === id)?.hash,
        `${id} under: ${line.trim()}`,
      ).toBe(hashes.get(id));
    }
  }
});
