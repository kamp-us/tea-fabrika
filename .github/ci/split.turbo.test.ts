import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "vitest";

import { split } from "./split.ts";

// Covers split.ts on the real repo (ticket 3552, law W1; ticket 4115, law W2): the plan job's input is turbo's own dry
// run, which no made-up graph can stand in for. Each law runs turbo's dry run, which reads the workspace and starts no
// task. The files outside this package that decide their results are this package's turbo.json inputs.

const repo = join(import.meta.dirname, "..", "..");

/**
 * Turbo's dry run as JSON for these arguments, from the repo root, with `env` over this process's own. It asks only the
 * local cache: no law here reads a task's cache status, and asking the remote one took most of their time.
 */
const dry = (
  args: readonly string[],
  env: Readonly<Record<string, string>> = {},
): { tasks: { taskId: string; command: string; hash: string }[] } =>
  JSON.parse(
    execFileSync("pnpm", ["exec", "turbo", "run", ...args, "--cache=local:r", "--dry=json"], {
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

/** The two integration tasks a merge queue group plans; a pull request plans the first alone. */
const OS = "@kalfa/os#test:integration";
const APP = "@kampus/fabrikalfa#test:integration";

it("W2: check.yaml plans @kalfa/os's integration tests for a pull request, the app's too for a merge queue group, apart there while other tests are cached, neither for any other event, and only the fast-times label plans tasks the change does not reach", () => {
  // Plant: drop $INTEGRATION from either command; or give a task to every event; or drop either task from
  // `merge_group`; or drop `--affected` from the unlabeled command; or give it to the labeled one; or give the queue the
  // pull request's `--per-job`; or lower `--most` to 1; or add a third planning command, as an `elif` of its own or as a line that overwrites
  // dry.json before split.ts.
  const workflow = readFileSync(join(repo, ".github", "workflows", "check.yaml"), "utf8");
  const [, labeled = "", other = ""] =
    /"\$FORCED" = true \]; then\s+pnpm exec turbo run (.+) --dry=json[^]*?\selse\s+pnpm exec turbo run (.+) --dry=json/.exec(
      workflow,
    ) ?? [];
  const [, onPull = "", onQueue = ""] =
    /INTEGRATION: \$\{\{ github\.event_name == 'pull_request' && '([^']+)' \|\| github\.event_name == 'merge_group' && '([^']+)' \|\| '' \}\}/.exec(
      workflow,
    ) ?? [];
  const [, queuePerJob, perJob] =
    /PER_JOB: \$\{\{ github\.event_name == 'merge_group' && (\d+) \|\| (\d+) \}\}/.exec(workflow) ??
    [];
  const most = [...workflow.matchAll(/split\.ts --dry .+ --most (\d+) /g)].map(([, jobs]) =>
    Number(jobs),
  );
  const plain = dry(["test"])
    .tasks.filter((each) => each.command !== NONE)
    .map((each) => each.taskId);

  // The two commands read below are all that plan: the step's script calls turbo twice, however it is spelled, and
  // split.ts reads two plans.
  const [, script = ""] = /id: split\n[^]*?run: \|-\n((?: {10}.*\n|\n)*)/.exec(workflow) ?? [];

  expect(script.match(/\bturbo\b/g), "the step's turbo calls").toHaveLength(2);
  expect(workflow.match(/split\.ts --dry/g), "the plans").toHaveLength(2);
  expect(script.match(/--per-job "\$PER_JOB"/g), "the plans' job size").toHaveLength(2);

  // The `fast-times` label lists every task; every other run, only those the change reaches.
  expect(labeled.split(" "), "the labeled command").not.toContain("--affected");
  expect(other.split(" "), "the unlabeled command").toContain("--affected");

  // The expression above gives every other event, a push included, the empty string.
  for (const [integration, size, wanted] of [
    [onPull, perJob, [OS]],
    [onQueue, queuePerJob, [OS, APP]],
    ["", perJob, []],
  ] as const) {
    for (const [at, plan] of [labeled, other].entries()) {
      // The shell drops an empty word.
      const args = plan
        .replace("$INTEGRATION", integration)
        .split(" ")
        .filter((word) => word !== "");
      // Turbo cannot read a change from this base, so `--affected` counts every package as changed, in any checkout.
      const real = dry(args, { TURBO_SCM_BASE: "0".repeat(40) });
      const planned = split(real, { most: 8, perJob: 4, ignoreCache: true });
      const ids = planned._tag === "split" ? planned.jobs.flatMap((job) => [...job.tasks]) : [];

      expect(ids.toSorted(), args.join(" ")).toEqual([...plain, ...wanted].toSorted());

      // With every plain test cached, as after a green pull request, only the integration tasks weigh. In the queue no
      // job holds two of them then. With more uncached tasks than `--most` jobs, two can still share one.
      const cached = {
        tasks: real.tasks.map((each) => ({
          ...each,
          cache: { status: wanted.some((id) => id === each.taskId) ? "MISS" : "HIT" },
        })),
      };
      const spread = split(cached, {
        most: most[at] ?? 0,
        perJob: Number(size),
        ignoreCache: false,
      });

      expect(
        spread._tag === "split" ? Math.max(...spread.jobs.map((job) => job.weight)) : undefined,
        args.join(" "),
      ).toBe(Math.min(wanted.length, 1));
    }
  }
});
