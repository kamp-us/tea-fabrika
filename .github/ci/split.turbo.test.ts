import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "vitest";

import { split } from "./split.ts";

// Today's CI, serving both versions. Covers split.ts on the real repo (ticket 3552, law W1; ticket 4115, law W2): the
// plan job's input is turbo's own dry run, which no made-up graph can stand in for. Each law runs turbo's dry run, which
// reads the workspace and starts no task. The files outside this package that decide their results are this package's
// turbo.json inputs.

const repo = join(import.meta.dirname, "..", "..");

/** Turbo's dry run as JSON for these arguments, from the repo root, with `env` over this process's own. */
const dry = (
  args: readonly string[],
  env: Readonly<Record<string, string>> = {},
): { tasks: { taskId: string; command: string; hash: string }[] } =>
  JSON.parse(
    execFileSync("pnpm", ["exec", "turbo", "run", ...args, "--dry=json"], {
      cwd: repo,
      encoding: "utf8",
      maxBuffer: 1 << 28,
      env: { ...process.env, TURBO_TELEMETRY_DISABLED: "1", ...env },
    }),
  );

const NONE = "<NONEXISTENT>";

it("W1: on the real repo, split over `turbo run test --dry=json` covers every script task once, and no unit holds more than one task", () => {
  // Plant: make `test` depend on `typecheck` in kalfa/program/turbo.json, so its unit holds two tasks.
  const real = dry(["test"]);
  const scripts = real.tasks.filter((task) => task.command !== NONE).map((task) => task.taskId);
  // Every task weighs 1 and `most` is far above the units, so one job per unit shows each unit's size.
  const result = split(real, { most: 1000, perJob: 1, ignoreCache: true });

  expect(scripts.length).toBeGreaterThan(10);
  expect(result._tag, result._tag === "refused" ? result.error : "").toBe("split");

  if (result._tag === "split") {
    expect(result.jobs.flatMap((job) => [...job.tasks]).toSorted()).toEqual(scripts.toSorted());

    for (const job of result.jobs) {
      expect(job.tasks, `job ${job.job} holds one unit of one task`).toHaveLength(1);
    }
  }
});

it("W2: check.yaml plans @kalfa/os's integration tests, in one test job, for a pull request alone; every other event plans the plain tests", () => {
  // Plant: drop $INTEGRATION from either command; or give it to every event; or to `merge_group`.
  const workflow = readFileSync(join(repo, ".github", "workflows", "check.yaml"), "utf8");
  const plans = [...workflow.matchAll(/pnpm exec turbo run (.+) --dry=json/g)].map(
    (match) => match[1] ?? "",
  );
  const [, only, task = ""] =
    /INTEGRATION: \$\{\{ github\.event_name == '(\w+)' && '(\S+)' \|\| '' \}\}/.exec(workflow) ??
    [];
  const plain = dry(["test"])
    .tasks.filter((each) => each.command !== NONE)
    .map((each) => each.taskId);

  // The `fast-times` label's and every other run's.
  expect(plans).toHaveLength(2);

  // The expression above gives every other event, the merge queue and a push included, the empty string.
  expect(only).toBe("pull_request");

  for (const [integration, wanted] of [
    [task, [...plain, "@kalfa/os#test:integration"]],
    ["", plain],
  ] as const) {
    for (const plan of plans) {
      // The shell drops an empty word.
      const args = plan
        .replace("$INTEGRATION", integration)
        .split(" ")
        .filter((word) => word !== "");
      // Turbo cannot read a change from this base, so `--affected` counts every package as changed, in any checkout.
      const planned = split(dry(args, { TURBO_SCM_BASE: "0".repeat(40) }), {
        most: 8,
        perJob: 4,
        ignoreCache: true,
      });
      const ids = planned._tag === "split" ? planned.jobs.flatMap((job) => [...job.tasks]) : [];

      expect(ids.toSorted(), args.join(" ")).toEqual(wanted.toSorted());
    }
  }
});
