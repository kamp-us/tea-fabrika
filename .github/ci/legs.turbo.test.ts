import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "vitest";

// Covers the legs of main's full run (scheduled.yaml's `tests` job): six machines must run what two ran. The matrix is
// read as text, as in required.test.ts, and each leg's words go to turbo's own dry run, which reads the workspace and
// starts no task. The files outside this package that decide the result are this package's turbo.json inputs.

const repo = join(import.meta.dirname, "..", "..");
const workflow = readFileSync(join(repo, ".github", "workflows", "scheduled.yaml"), "utf8");

const NONE = "<NONEXISTENT>";

/** The hash of each task with a script that `turbo run <words>` would run, by task id. It asks only the local cache. */
const planned = (words: readonly string[]): ReadonlyMap<string, string> => {
  const { tasks }: { tasks: { taskId: string; command: string; hash: string }[] } = JSON.parse(
    execFileSync("pnpm", ["exec", "turbo", "run", ...words, "--cache=local:r", "--dry=json"], {
      cwd: repo,
      encoding: "utf8",
      maxBuffer: 1 << 28,
      env: { ...process.env, TURBO_TELEMETRY_DISABLED: "1" },
    }),
  );

  return new Map(
    tasks.filter((task) => task.command !== NONE).map((task) => [task.taskId, task.hash]),
  );
};

/** The matrix's legs: the name, the words `turbo run` gets, turbo's tasks at once and Vitest's workers in each. */
const legs = [
  ...workflow.matchAll(
    /^ {10}- leg: (.+)\n {12}tasks: "?([^"\n]+)"?\n {12}concurrency: (\d+)\n {12}workers: (\d+)$/gmu,
  ),
].map(([, leg = "", tasks = "", concurrency, workers]) => ({
  leg,
  words: tasks.split(" "),
  concurrency: Number(concurrency),
  workers: Number(workers),
}));

it("L1: the legs of main's full run run every task of `turbo run test test:integration` once, each with the hash it has there", () => {
  // Plant: delete a leg; or drop a `--filter` from a leg, so a package's tests run on two machines; or add `--only` or
  // an argument after `--` to a leg, which changes its tasks' hashes; or add a package with tests, which must land in a
  // leg with no edit here or in the workflow.
  const whole = planned(["test", "test:integration"]);
  const ran = legs.flatMap(({ leg, words }) =>
    [...planned(words)].map(([id, hash]) => ({ leg, id, hash })),
  );

  expect(whole.size).toBeGreaterThan(40);
  expect(ran.map(({ id }) => id).toSorted(), "each task, once").toEqual(
    [...whole.keys()].toSorted(),
  );

  for (const { leg, id, hash } of ran) {
    expect(hash, `${id} in the leg ${leg}`).toBe(whole.get(id));
  }
});

it("L2: every leg is read from the matrix, its step passes the matrix's own words and counts, and no leg starts more workers than the runner's 4 cores", () => {
  // Plant: give a leg of two tasks at once 4 workers; or write a count in the step in place of the matrix's; or add a
  // leg in another shape than the six, which the pattern above would not read.
  const [, matrix = ""] = /^ {6}matrix:\n {8}include:\n((?: {10,}.*\n)+)/mu.exec(workflow) ?? [];

  expect(legs.length).toBeGreaterThan(1);
  expect(matrix.match(/^ {10}- /gmu), "the legs the pattern read").toHaveLength(legs.length);
  expect(new Set(legs.map(({ leg }) => leg)).size, "one name per leg").toBe(legs.length);

  for (const { leg, concurrency, workers } of legs) {
    expect(concurrency * workers, leg).toBeLessThanOrEqual(4);
    expect(concurrency * workers, leg).toBeGreaterThan(0);
  }

  for (const line of [
    "          TASKS: ${{ matrix.tasks }}\n",
    "          CONCURRENCY: ${{ matrix.concurrency }}\n",
    "          VITEST_MAX_WORKERS: ${{ matrix.workers }}\n",
  ]) {
    expect(workflow).toContain(line);
  }

  // Both of the step's turbo calls run the leg's words at the leg's count, and nothing else names a task.
  expect(
    workflow.match(/pnpm exec turbo run \$TASKS --continue --concurrency="\$CONCURRENCY"/g),
  ).toHaveLength(2);
  expect(workflow.match(/pnpm exec turbo run (?!\$TASKS|test:visual|lint:dead)/g)).toBeNull();
});
