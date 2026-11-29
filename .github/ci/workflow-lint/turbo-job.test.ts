import { readFileSync } from "node:fs";
import { it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import { Schema } from "effect";
import { afterAll, expect } from "vitest";
import { parse } from "yaml";
import { lintWorkflow as lint } from "../workflow-lint.ts";
import {
  type Parsed,
  place,
  type Plant,
  rejects,
  report,
  step,
  turboRun,
  type Workflow,
} from "./wiring.test-support.ts";

// Today's CI, serving both versions. Covers turbo-job.ts, check.yaml's one turbo job (monorepo M1, the only job since
// M8): its base commit on each event, its commands, its cache, its tables, the root's own checks and the ratchet (L7).
// Each plant is given to every generated valid workflow alone (wiring.test-support.ts), so an unrelated error cannot
// mask it. Plants are in the commit body.

const RUNS = runsFor({ fast: 100, full: 200 });

/** The cases a property drew: the mutation box caps a property's count to `MUTATE_RUNS`, so a tally is read only after all of them. */
const capped = (runs: number) => Math.min(runs, Number(process.env.MUTATE_RUNS) || runs);

const real = (): Parsed => parse(readFileSync(new URL("../../workflows/check.yaml", import.meta.url), "utf8"));

/**
 * What GitHub gives a `${{ a || b || c }}` of `github.` context paths: the first that is set and not empty, or "".
 * The only expression form the job's base may take, so any other form reads as no base. `github` holds each context
 * value by its full dotted path.
 */
const evaluate = (expression: unknown, github: Readonly<Record<string, string>>): string => {
  const body = typeof expression === "string" ? /^\$\{\{(.*)\}\}$/s.exec(expression)?.[1] : undefined;

  for (const term of (body ?? "").split("||").map((part) => part.trim())) {
    if (!/^github(?:\.[a-z_]+)+$/.test(term)) {
      return "";
    }

    const value = github[term];

    if (value !== undefined && value !== "") {
      return value;
    }
  }

  return "";
};

const Sha = Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/));

const Event = Schema.Literals(["pull_request", "merge_group", "push"]);

const tb0 = { cases: 0, events: new Set<string>() };

it.prop(
  "TB0: a pull request, a merge queue group and a push to main each run the one turbo command, with TURBO_SCM_BASE the event's own base",
  { event: Event, base: Sha, before: Sha, head: Sha },
  ({ event, base, before, head }) => {
    tb0.cases++;
    tb0.events.add(event);

    // A pull request's synchronize payload carries a `before` too (the branch's last head), and a group's carries none:
    // only the event's own base may win.
    const payloads: Record<typeof event, Readonly<Record<string, string>>> = {
      pull_request: { "github.event.pull_request.base.sha": base, "github.event.before": before },
      merge_group: { "github.event.merge_group.base_sha": base, "github.event.merge_group.head_sha": head },
      push: { "github.event.before": base },
    };

    const github = { "github.event_name": event, "github.sha": head, ...payloads[event] };

    const workflow = real();
    const job = workflow.jobs["turbo"];
    // Plant: put `github.event.before` first, so a pull request's synchronize diffs from its last head.
    expect(evaluate(job?.env?.["TURBO_SCM_BASE"], github), `${event}'s base`).toBe(base);
    // Plant: drop `--affected`, so every event runs every package. No step or job skips on an event.
    expect(step(workflow, "turbo", "turbo")["run"]).toBe(turboRun);
    expect(job?.if).toBeUndefined();
    expect(lint(JSON.stringify(workflow))).toEqual([]);
  },
  { arbitrary: { seed: 119120, runs: RUNS } },
);

const turbo = (w: Workflow) => w.jobs.turbo;

const setRun = (w: Workflow, run: string) => {
  step(w, "turbo", "turbo")["run"] = run;
};

const plants: Plant[] = [
  // TB1: the job's place.
  ["no turbo job", (w) => void Reflect.deleteProperty(w.jobs, "turbo")],
  ["turbo waits on another job", (w) => void (turbo(w).needs = ["ci-required"])],
  ["turbo skips on an event", (w) => void (turbo(w).if = "github.event_name != 'merge_group'")],
  [
    "a third job",
    (w) => void Object.assign(w.jobs, { typecheck: { "timeout-minutes": 5, steps: [{ run: "pnpm typecheck" }] } }),
  ],
  [
    "a third job that ci-required needs too",
    (w) => {
      Object.assign(w.jobs, { typecheck: { "timeout-minutes": 5, steps: [{ run: "pnpm typecheck" }] } });
      w.jobs["ci-required"].needs = ["turbo", "typecheck"];
    },
  ],
  [
    "turbo cancels the run when it is red",
    (w) =>
      void turbo(w).steps.push({ name: "stop", run: 'gh run cancel "$GITHUB_RUN_ID" --repo "$GITHUB_REPOSITORY"' }),
  ],
  // TB2: no remote cache.
  [
    "turbo reads a secret",
    (w) => void (turbo(w).env = { ...turbo(w).env, TURBO_TOKEN: `\${{ secrets.TURBO_TOKEN }}` }),
  ],
  ["turbo reads a variable", (w) => void (turbo(w).env = { ...turbo(w).env, TURBO_API: `\${{ vars.TURBO_API }}` })],
  // TB3: fast depth and the event's own base.
  ["turbo runs at full depth", (w) => void (turbo(w).env = { ...turbo(w).env, FABRIKA_TEST_DEPTH: "full" })],
  [
    "the base reads before first",
    (w) =>
      void (turbo(w).env = {
        ...turbo(w).env,
        TURBO_SCM_BASE: `\${{ github.event.before || github.event.pull_request.base.sha || github.event.merge_group.base_sha }}`,
      }),
  ],
  [
    "the base drops the merge group's",
    (w) =>
      void (turbo(w).env = {
        ...turbo(w).env,
        TURBO_SCM_BASE: `\${{ github.event.pull_request.base.sha || github.event.before }}`,
      }),
  ],
  ["no base at all", (w) => void (turbo(w).env = { TURBO_TELEMETRY_DISABLED: "1" })],
  ["the checkout is shallow", (w) => void (step(w, "turbo", "checkout").with = { "persist-credentials": false })],
  // TB4: the affected run.
  ["turbo runs every package", (w) => setRun(w, turboRun.replaceAll(" --affected", ""))],
  ["turbo runs the frozen folders", (w) => setRun(w, turboRun.replaceAll(" --filter='!./apps/*'", ""))],
  ["turbo drops typecheck", (w) => setRun(w, turboRun.replace(" typecheck", ""))],
  ["turbo drops the tests' report", (w) => setRun(w, turboRun.replace(` ${report}`, ""))],
  [
    "turbo hands the report to lint and typecheck too, in one run",
    (w) => setRun(w, `pnpm exec turbo run test lint typecheck --affected --summarize ${report}`),
  ],
  ["a second turbo call", (w) => void turbo(w).steps.push({ name: "more", run: "pnpm exec turbo run test" })],
  [
    "the turbo step ignores its failure",
    (w) => void Object.assign(step(w, "turbo", "turbo"), { "continue-on-error": true }),
  ],
  ["the install is gone", (w) => void turbo(w).steps.splice(place(w, "turbo", "install"), 1)],
  // TB5: the cache.
  ["the cache restore is gone", (w) => void turbo(w).steps.splice(place(w, "turbo", "restore the turbo cache"), 1)],
  ["the cache save is gone", (w) => void turbo(w).steps.splice(place(w, "turbo", "save the turbo cache"), 1)],
  // TB6, TB7: the tables.
  [
    "the whole-repo measure fails the job",
    (w) => void Reflect.deleteProperty(step(w, "turbo", "whole-repo times"), "continue-on-error"),
  ],
  ["the tables are gone", (w) => void turbo(w).steps.splice(place(w, "turbo", "fast times"), 1)],
  // TB8, L7: the root's own checks and the ratchet.
  ["the root lint step is gone", (w) => void turbo(w).steps.splice(place(w, "turbo", "lint"), 1)],
  ["the root lint skips on an event", (w) => void (step(w, "turbo", "lint").if = "github.event_name == 'push'")],
  ["the ratchet step is gone", (w) => void turbo(w).steps.splice(place(w, "turbo", "lists only shrink"), 1)],
  [
    "the ratchet reads the turbo base, which keeps a first push's zeros",
    (w) =>
      void (step(w, "turbo", "lists only shrink").env = {
        BASE: `\${{ github.event.pull_request.base.sha || github.event.merge_group.base_sha || github.event.before }}`,
      }),
  ],
  [
    "the ratchet ignores its failure",
    (w) => void Object.assign(step(w, "turbo", "lists only shrink"), { "continue-on-error": true }),
  ],
  // TB8 (monorepo M4): the root's uncached check task, the whole-repo tests, runs on every run and fails the job.
  ["no check step", (w) => void turbo(w).steps.splice(place(w, "turbo", "check"), 1)],
  [
    "the check step runs only what the change affects, so a kalfa change skips the whole-repo tests",
    (w) => void (step(w, "turbo", "check")["run"] = "pnpm exec turbo run check --summarize --affected"),
  ],
  [
    "the check step skips when the affected run failed",
    (w) => void Reflect.deleteProperty(step(w, "turbo", "check"), "if"),
  ],
  ["a red check step leaves the job green", (w) => void (step(w, "turbo", "check")["continue-on-error"] = true)],
  [
    "the check step runs the package tests in its place",
    (w) => void (step(w, "turbo", "check")["run"] = "pnpm exec turbo run test --summarize"),
  ],
];

rejects(plants);

const rootJson = (file: string) => JSON.parse(readFileSync(new URL(`../../../${file}`, import.meta.url), "utf8"));

it("TB8 scenario: the root turbo.json's check task is the root's own, uncached, and the root check script runs the tooling project and the next project, which holds only the whole-repo exam readers", () => {
  const task = rootJson("turbo.json").tasks["//#check"];
  expect(task?.cache).toBe(false);
  expect(rootJson("package.json").scripts?.check).toBe("vitest run --project tooling --project next");
});

afterAll(() => {
  expect(tb0.cases).toBe(capped(RUNS));

  // Every event was drawn, on a full count.
  if (tb0.cases === RUNS) {
    expect([...tb0.events].toSorted()).toEqual([...Event.literals].toSorted());
  }
});
