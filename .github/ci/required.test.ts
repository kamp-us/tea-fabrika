import { it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import { Record as Rec, Schema } from "effect";
import { afterAll, expect } from "vitest";

import { judge } from "./required.mjs";

// Today's CI for both versions. Covers required.mjs, the `ci-required` job's verdict, since monorepo M8 the judge of
// the config, plan, tests, checks and times jobs. Each law names the edge case it holds from the list at the top of required.mjs. Plants are in the
// commit body.

const RUNS = runsFor({ fast: 100, full: 200 });

/** The cases a property drew: the mutation box caps a property's count to `MUTATE_RUNS`, so a tally is read only after all of them. */
const capped = (runs: number) => Math.min(runs, Number(process.env.MUTATE_RUNS) || runs);

/** A job's result as GitHub writes it, and the values a broken or hand-edited `needs` may carry. */
const Result = Schema.Literals(["success", "failure", "cancelled", "skipped", "", "neutral"]);

/** A job name other than the required ones: one a later change adds to `needs`. */
const Extra = Schema.Literals(["lint", "extra-job", "changes", "next"]);

// The jobs ci-required must find: this test's own list, never the module's, so a job dropped from `required` fails it.
const REQUIRED = ["config", "plan", "tests", "checks", "times"] as const;

/** Every result but `success`: what a job that did not pass may say. */
const Failing = Schema.Literals(["failure", "cancelled", "skipped", "", "neutral"]);

const rq1 = { cases: 0, results: new Set<string>(), alone: new Set<string>() };

// Each case is one of two classes. Alone: every job succeeded but one required job, so a judge that waves any one
// required job through passes it. Many: any required jobs failed, in any of their results, beside an extra job that may
// have too. All the others stay at success.
it.prop(
  "RQ1: ci-required passes exactly when every job it needs ended success, each required job failing on its own, and prints one line per job",
  {
    alone: Schema.NullOr(Schema.Literals(REQUIRED)),
    aloneResult: Failing,
    many: Schema.Array(Schema.Struct({ name: Schema.Literals(REQUIRED), result: Result })).check(
      Schema.isMaxLength(5),
    ),
    extra: Extra,
    extraResult: Schema.NullOr(Result),
  },
  ({ alone, aloneResult, many, extra, extraResult }) => {
    rq1.cases++;

    const needs: Record<string, { result: string }> = Object.fromEntries(
      REQUIRED.map((name) => [name, { result: "success" }]),
    );

    if (alone !== null) {
      needs[alone] = { result: aloneResult };
      rq1.alone.add(alone);
    } else {
      for (const { name, result } of many) {
        needs[name] = { result };
      }

      if (extraResult !== null) {
        needs[extra] = { result: extraResult };
      }
    }

    for (const job of Rec.values(needs)) {
      rq1.results.add(job.result);
    }

    const verdict = judge(needs);
    // Plant: pass a `skipped` tests job, as the old gate did when changes said it need not run; or wave one required job
    // through (`ok = result === "success" || name === "<job>"`, once for each of config, plan, tests, checks and times).
    expect(verdict.pass, JSON.stringify(needs)).toBe(
      Rec.values(needs).every((job) => job.result === "success"),
    );
    expect(verdict.lines).toHaveLength(Rec.keys(needs).length);
  },
  { arbitrary: { seed: 119120, runs: RUNS } },
);

const rq2 = { cases: 0 };

it.prop(
  "RQ2: ci-required fails when a required job is missing from needs, or needs is not a map, whatever the other jobs say",
  {
    name: Schema.Literals(REQUIRED),
    shape: Schema.Literals(["absent", "null", "list", "text", "empty"]),
  },
  ({ name, shape }) => {
    rq2.cases++;

    // Every other required job green, so only `name`'s absence can fail the verdict.
    const others = {
      lint: { result: "success" },
      ...Object.fromEntries(
        REQUIRED.filter((other) => other !== name).map((other) => [other, { result: "success" }]),
      ),
    };

    const shapes: Record<typeof shape, unknown> = {
      absent: others,
      null: null,
      list: [{ result: "success" }],
      text: "success",
      empty: {},
    };

    const needs = shapes[shape];

    // Plant: judge only the jobs that are in needs, so a missing tests job passes.
    expect(judge(needs).pass, `${name} ${shape}`).toBe(false);
  },
  { arbitrary: { seed: 119120, runs: RUNS } },
);

afterAll(() => {
  expect(rq1.cases).toBe(capped(RUNS));
  expect(rq2.cases).toBe(capped(RUNS));

  // Every result was drawn, and each required job was the only one that failed, on a full count.
  if (rq1.cases === RUNS) {
    expect([...rq1.results].toSorted()).toEqual([...Result.literals].toSorted());
    expect([...rq1.alone].toSorted()).toEqual([...REQUIRED].toSorted());
  }
});
