import { execFileSync } from "node:child_process";
import { join } from "node:path";

import { expect, it } from "vitest";

import { split } from "./split.ts";

// Today's CI, serving both versions. Covers split.ts on the real repo (ticket 3552, law W1): the plan job's input is
// turbo's own dry run, which no made-up graph can stand in for. The law runs turbo's dry run, which reads the workspace
// and starts no task. The files outside this package that decide its result are this package's turbo.json inputs.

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
  // Plant: make `test` depend on `typecheck` in kalfa/program/turbo.json, so its unit holds two tasks.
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
