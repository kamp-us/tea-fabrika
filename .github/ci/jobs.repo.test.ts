import { readFileSync } from "node:fs";
import { join } from "node:path";

import { it } from "@effect/vitest";
import { expect } from "vitest";
import { parse } from "yaml";

// Today's CI, serving both versions. Covers the job graph of check.yaml, which actionlint and zizmor check for syntax,
// cycles and permissions but not for shape: the one required check needs every other job (CJ1), the plan and checks
// jobs wait on one job only, which also holds the sev freeze (CJ2), and that freeze still fails a frozen run (CJ2b).
// The test jobs are the plan's matrix (W3), each job waits on the right ones (W4), and the times cache is saved only
// from main and under the key the others restore (W5; ticket 3552). The input is the one real file, so there is no
// class of inputs to draw; each plant is an edit to that file, named in the commit body.

const repo = join(import.meta.dirname, "..", "..");

type Step = {
  readonly name?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly with?: Readonly<Record<string, string>>;
  readonly if?: string;
  readonly uses?: string;
  readonly run?: string;
  readonly "continue-on-error"?: unknown;
};

type Job = {
  readonly strategy?: { readonly "fail-fast"?: unknown; readonly matrix?: unknown };
  readonly needs?: string | readonly string[];
  readonly if?: string;
  readonly permissions?: Readonly<Record<string, string>>;
  readonly steps?: readonly Step[];
};

/** check.yaml's jobs, by name, as GitHub reads them. */
const jobs = (): Record<string, Job> =>
  parse(readFileSync(join(repo, ".github/workflows/check.yaml"), "utf8"))?.jobs ?? {};

/** A job's `needs`, as a list: GitHub takes one name or a list. */
const needsOf = (job: Job | undefined): string[] => [job?.needs ?? []].flat();

it("CJ1: ci-required needs every other job of check.yaml and runs even when one failed", () => {
  // Plant: drop `workflows` from ci-required's needs, add a job and leave it out, or remove `if: always()`.
  const all = jobs();
  const required = all["ci-required"];

  expect(required, "check.yaml has the ci-required job").toBeDefined();
  expect(new Set(needsOf(required))).toEqual(
    new Set(Object.keys(all).filter((name) => name !== "ci-required")),
  );
  expect(required?.if).toBe("always()");
});

it("CJ2: plan and checks need config alone, config needs nothing, and config's first step is the freeze check", () => {
  // Plant: put back a `freeze` job and `config: needs: [freeze]`, delete the `frozen?` step, move it after the
  // checkout, or make checks wait on the tests.
  const all = jobs();

  expect(needsOf(all["plan"])).toEqual(["config"]);
  expect(needsOf(all["checks"])).toEqual(["config"]);
  expect(needsOf(all["config"])).toEqual([]);
  expect(all["config"]?.steps?.[0]?.if ?? "").toContain("vars.FREEZE");
});

it("CJ2b: the freeze step still freezes: it fails while FREEZE is true, lets a sev fix through, and may read labels", () => {
  // Plant: drop config's pull-requests: read, delete `exit 1`, add `continue-on-error: true`, compare FREEZE with
  // anything but 'true', or drop the sev-fix exemption from the `if` or from the merge queue's label check.
  const config = jobs()["config"];
  const step = config?.steps?.[0];

  expect(config?.permissions?.["pull-requests"]).toBe("read");
  expect(step?.["continue-on-error"]).toBeUndefined();
  expect(step?.if ?? "").toContain("vars.FREEZE == 'true'");
  expect(step?.if ?? "").toContain("!contains(github.event.pull_request.labels.*.name, 'sev-fix')");
  expect(step?.run ?? "").toContain("grep -qx sev-fix");
  expect((step?.run ?? "").trim().endsWith("exit 1")).toBe(true);
});

/** The commands of a job's steps that run turbo with the test jobs' task list. */
const taskRuns = (job: Job | undefined): string[] =>
  (job?.steps ?? [])
    .flatMap((step) => (step.run ?? "").split("\n"))
    .filter((line) => /\bturbo run \$TASKS\b/.test(line));

it("W3: the tests job takes its matrix from plan's output with fail-fast off, passes the ids through env, and its turbo lines have no --affected, --only or ` -- `", () => {
  // Plant: inline `${{ matrix.tasks }}` in `run`, or set `fail-fast: true`, or add `--only` to the line.
  const tests = jobs()["tests"];
  const lines = taskRuns(tests);

  expect(tests?.strategy?.matrix, "the matrix is plan's output").toBe(
    "${{ fromJSON(needs.plan.outputs.matrix) }}",
  );
  expect(tests?.strategy?.["fail-fast"]).toBe(false);
  expect(lines.length, "the tests job runs turbo over $TASKS").toBeGreaterThan(0);

  for (const line of lines) {
    for (const flag of ["--affected", "--only", " -- "]) {
      expect(line, `${line} holds ${flag}`).not.toContain(flag);
    }
  }

  for (const step of tests?.steps ?? []) {
    expect(step.run ?? "", `${step.name} puts an expression in a script`).not.toContain("${{");
  }

  const turbo = (tests?.steps ?? []).find((step) => (step.run ?? "").includes("turbo run $TASKS"));
  expect(turbo?.env?.["TASKS"]).toBe("${{ matrix.tasks }}");
});

it("W4: plan and checks need config alone, tests need plan, times need tests and run unless canceled, and checks run typecheck --affected and no test run", () => {
  // Plant: `checks: needs: [tests]`, putting typecheck back behind the tests; drop the times job's `if`.
  const all = jobs();
  const checks = (all["checks"]?.steps ?? []).flatMap((step) => (step.run ?? "").split("\n"));

  expect(needsOf(all["plan"])).toEqual(["config"]);
  expect(needsOf(all["checks"])).toEqual(["config"]);
  expect(needsOf(all["tests"])).toEqual(expect.arrayContaining(["config", "plan"]));
  expect(needsOf(all["times"])).toEqual(expect.arrayContaining(["plan", "tests"]));
  expect(all["times"]?.if?.replace(/^\$\{\{|\}\}$/g, "").trim()).toBe("!cancelled()");
  expect(checks.some((line) => /\bturbo run typecheck --affected\b/.test(line))).toBe(true);
  expect(checks.filter((line) => /\bturbo run test\b/.test(line))).toEqual([]);
});

it("W5: the times cache is saved only on a push, under a key that starts with the prefix plan and times restore", () => {
  // Plant: save on pull_request too, make the `if` `github.event_name == 'push' || github.event_name != 'push'`, or rename
  // the key on one side.
  const all = jobs();
  const steps = Object.entries(all).flatMap(([name, job]) =>
    (job.steps ?? []).map((step) => ({ name, step })),
  );
  const saves = steps.filter(({ step }) => (step.uses ?? "").startsWith("actions/cache/save@"));
  const restores = steps.filter(({ step }) =>
    (step.uses ?? "").startsWith("actions/cache/restore@"),
  );

  expect(
    steps.filter(({ step }) => (step.uses ?? "").startsWith("actions/cache@")),
    "no step both restores and saves",
  ).toEqual([]);
  expect(saves.map(({ name }) => name)).toEqual(["times"]);
  expect(
    saves[0]?.step.if?.replace(/^\$\{\{|\}\}$/g, "").trim(),
    "the save runs on a push and nothing else",
  ).toBe("github.event_name == 'push'");
  expect(restores.map(({ name }) => name).toSorted()).toEqual(["plan", "times"]);

  for (const { step } of restores) {
    const prefix = String(step.with?.["restore-keys"] ?? "").trim();

    expect(prefix).not.toBe("");
    expect(String(saves[0]?.step.with?.["key"] ?? "").startsWith(prefix)).toBe(true);
  }
});
