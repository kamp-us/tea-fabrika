// D3: what an open pull request waits for. Each rule is reached after every earlier rule was cleared, while the facts
// that only later rules read are drawn freely.
import { describe, expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { DateTime, Option, Schema } from "effect";

import { answer, GAPS, type WaitsFor } from "./Delivery.ts";
import { type Answered, type Check, known, type Open, unknown } from "./Snapshot.ts";
import { answered, at, everything, Seconds, snapshot } from "./Story.test-support.ts";

const NEWEST = "7e09be50737d0fe59fdb901b97d02594fc46af0c";
const OLDER = "7bd3fc0f1f355e4764498d6666ff358f27d48b80";

const passed = (name: string, from: number, to: number): Check => ({
  name,
  startedAt: Option.some(at(from)),
  ended: Option.some({ at: at(to), result: "passed" }),
});

const Facts = Schema.Struct({
  start: Seconds,
  first: Seconds,
  second: Seconds,
  answered: Seconds,
  queued: Seconds,
  short: Schema.Boolean,
  draft: Schema.Boolean,
  autoMerge: Schema.Boolean,
  conflict: Schema.Literals(["yes", "no", "unknown"]),
  says: Schema.Literals([
    "merge-ready",
    "changes",
    "older only",
    "names none",
    "then names none",
    "changes, then changes that names none",
    "merge-ready, then merge-ready that names none",
    "no answer",
  ]),
  required: Schema.Literals(["passed", "skipped", "failed", "running", "waiting", "not there"]),
  otherFailed: Schema.Boolean,
});
type Facts = typeof Facts.Type;

const wordOf = (says: Facts["says"]) => (says.startsWith("changes") ? "changes" : "merge-ready");

/** The pull request the facts tell of. Drawn times count from `start`, when the first check began. */
const pull = (facts: Facts, queued: boolean): Open => {
  const { start } = facts;
  const newest = Option.some(facts.short ? NEWEST.slice(0, 9) : NEWEST);
  // An older commit was asked for changes, then found good: neither says a thing about the newest.
  const old: ReadonlyArray<Answered> = [
    answered(start - 2, "changes", Option.some(OLDER)),
    answered(start - 1, "merge-ready", Option.some(OLDER.slice(0, 7))),
  ];
  const mine: ReadonlyArray<Answered> =
    facts.says === "no answer"
      ? []
      : facts.says === "older only"
        ? old
        : facts.says === "names none"
          ? [...old, answered(start + 3 + facts.answered, "merge-ready")]
          : facts.says === "then names none"
            ? [
                ...old,
                answered(start, facts.draft ? "changes" : "merge-ready", newest),
                answered(start + 1, facts.draft ? "merge-ready" : "changes"),
                // Then the first word once more, or not: any of the two may be about the newest commit.
                ...(facts.otherFailed
                  ? [answered(start + 2 + facts.answered, facts.draft ? "changes" : "merge-ready")]
                  : []),
              ]
            : facts.says === "changes, then changes that names none" ||
                facts.says === "merge-ready, then merge-ready that names none"
              ? [
                  ...old,
                  answered(start, wordOf(facts.says), newest),
                  answered(start + 1, wordOf(facts.says)),
                  answered(start + 2 + facts.answered, wordOf(facts.says)),
                ]
              : [
                  ...old,
                  answered(start, facts.says === "changes" ? "merge-ready" : "changes", newest),
                  answered(start + 1 + facts.answered, facts.says, newest),
                ];
  const gate: ReadonlyArray<Check> =
    facts.required === "not there"
      ? []
      : [
          // An earlier run of the same check. Only the newest run counts.
          {
            name: "ci-required",
            startedAt: Option.some(at(start)),
            ended: Option.some({ at: at(start), result: "failed" }),
          },
          facts.required === "waiting"
            ? { name: "ci-required", startedAt: Option.none(), ended: Option.none() }
            : facts.required === "running"
              ? {
                  name: "ci-required",
                  startedAt: Option.some(at(start + 1)),
                  ended: Option.none(),
                }
              : {
                  name: "ci-required",
                  startedAt: Option.some(at(start + 1)),
                  ended: Option.some({ at: at(start + 1 + facts.first), result: facts.required }),
                },
        ];

  return {
    number: 5,
    title: "A change",
    url: "https://github.com/o/r/pull/5",
    openedAt: at(0),
    draft: facts.draft,
    newest: NEWEST,
    conflict:
      facts.conflict === "unknown" ? unknown("not worked out") : known(facts.conflict === "yes"),
    queuedAt: queued ? Option.some(at(start + facts.queued)) : Option.none(),
    autoMerge: facts.autoMerge,
    checks: known([
      ...gate,
      passed("gitleaks", start + 1, start + 1 + facts.second),
      {
        name: "tests 1",
        startedAt: Option.some(at(start)),
        ended: Option.some({ at: at(start + 5), result: facts.otherFailed ? "failed" : "passed" }),
      },
    ]),
    answers: known(mine),
  };
};

const waits = (open: Open) => {
  const all = answer(snapshot({ at: at(90_000), open: [open] }), everything);
  const [row] = all.open.pullRequests;
  if (row === undefined) {
    throw new Error("the pull request is not in the answer");
  }
  return { all, row };
};

const clear = { conflict: "no", required: "passed", says: "merge-ready" } as const;

/** Each rule: the facts that reach it, whether it is in the queue, the word it gives, and since when it waits. */
const rules: ReadonlyArray<{
  readonly name: string;
  readonly fix: (facts: Facts) => Facts;
  readonly queued?: true;
  readonly gives: WaitsFor;
  /** Seconds from the start of the checks, or null for unknown. */
  readonly since: (facts: Facts) => number | null;
}> = [
  {
    name: "1: it is in the queue",
    fix: (facts) => facts,
    queued: true,
    gives: "queue",
    since: ({ queued }) => queued,
  },
  {
    name: "2: it conflicts",
    fix: (facts) => ({ ...facts, conflict: "yes" }),
    gives: "conflict",
    since: () => null,
  },
  {
    name: "3: GitHub does not say if it conflicts",
    fix: (facts) => ({ ...facts, conflict: "unknown" }),
    gives: "unknown",
    since: () => null,
  },
  {
    name: "4: the newest commit's answer asks for changes",
    fix: (facts) => ({
      ...facts,
      conflict: "no",
      says: "changes",
      required: facts.required === "failed" ? "running" : facts.required,
    }),
    gives: "changes",
    since: ({ answered: time }) => time + 1,
  },
  {
    name: "4: and it still does when a later answer says the same and names no commit",
    fix: (facts) => ({
      ...facts,
      conflict: "no",
      says: "changes, then changes that names none",
      required: facts.required === "failed" ? "running" : facts.required,
    }),
    gives: "changes",
    since: () => 0,
  },
  {
    name: "4: a required check failed",
    fix: (facts) => ({
      ...facts,
      conflict: "no",
      required: "failed",
      says: wordOf(facts.says) === "changes" ? "merge-ready" : facts.says,
    }),
    gives: "changes",
    since: ({ first }) => first + 1,
  },
  {
    name: "4: both, since the earlier of the two",
    fix: (facts) => ({ ...facts, conflict: "no", required: "failed", says: "changes" }),
    gives: "changes",
    since: ({ first, answered: time }) => Math.min(first, time) + 1,
  },
  {
    name: "5: reviewed, and a required check still runs",
    fix: (facts) => ({ ...facts, ...clear, required: "running" }),
    gives: "checks",
    since: () => 0,
  },
  {
    name: "5: a required check has not started or is not there",
    fix: (facts) => ({
      ...facts,
      conflict: "no",
      says: wordOf(facts.says) === "changes" ? "older only" : facts.says,
      required: facts.draft ? "waiting" : "not there",
    }),
    gives: "checks",
    since: () => 0,
  },
  {
    name: "6: no answer names the newest commit",
    fix: (facts) => ({
      ...facts,
      ...clear,
      required: facts.otherFailed ? "skipped" : "passed",
      says: facts.short ? "older only" : "no answer",
    }),
    gives: "review",
    since: ({ first, second }) => Math.max(first, second) + 1,
  },
  {
    name: "6: the last answer names no commit",
    fix: (facts) => ({ ...facts, ...clear, says: "names none" }),
    gives: "unknown",
    since: () => null,
  },
  {
    name: "6: a later answer that names no commit may be about the newest one",
    fix: (facts) => ({ ...facts, ...clear, says: "then names none" }),
    gives: "unknown",
    since: () => null,
  },
  {
    name: "7 and 8: a later merge-ready that names no commit leaves the first one standing",
    fix: (facts) => ({
      ...facts,
      ...clear,
      says: "merge-ready, then merge-ready that names none",
      autoMerge: false,
    }),
    gives: "nobody",
    since: ({ first, second }) => Math.max(first, second) + 1,
  },
  {
    name: "7: all clear, and auto-merge is on",
    fix: (facts) => ({ ...facts, ...clear, autoMerge: true }),
    gives: "queue",
    since: ({ first, second, answered: time }) => Math.max(first, second, time) + 1,
  },
  {
    name: "8: all clear, and nothing happens",
    fix: (facts) => ({ ...facts, ...clear, autoMerge: false }),
    gives: "nobody",
    since: ({ first, second, answered: time }) => Math.max(first, second, time) + 1,
  },
];

describe("D3, what an open pull request waits for", () => {
  for (const { name, fix, queued = false, gives, since } of rules) {
    it.prop(
      `rule ${name}`,
      { facts: Facts },
      ({ facts: drawn }) => {
        const facts = fix(drawn);
        const { all, row } = waits(pull(facts, queued));
        const time = since(facts);

        expect(row.waitsFor).toBe(gives);
        expect(row.since === null ? null : DateTime.formatIso(row.since)).toBe(
          time === null ? null : DateTime.formatIso(at(facts.start + time)),
        );
        expect(row.why).not.toBe("");
        expect(all.open.waits.filter(({ count }) => count > 0)).toEqual([
          { for: gives, count: 1, pullRequests: [5] },
        ]);
        const missing = (what: string) =>
          all.unknown.find((each) => each.what === what)?.pullRequests;
        // Counted whatever the rule: a reader sees that an answer could not be placed.
        expect(missing(GAPS.openCommit)).toEqual(facts.says.includes("names none") ? [5] : []);
        expect(missing(GAPS.waitsFor)).toEqual(gives === "unknown" ? [5] : []);
        expect(missing(GAPS.since)).toEqual(time === null && gives !== "unknown" ? [5] : []);
      },
      { arbitrary: { runs: runsFor({ fast: 40, full: 500 }) } },
    );
  }

  it("pinned: a list GitHub cut short makes it unknown, never reviewed", () => {
    const facts: Facts = {
      ...clear,
      start: 10,
      first: 5,
      second: 5,
      answered: 5,
      queued: 0,
      short: false,
      draft: false,
      autoMerge: true,
      otherFailed: false,
    };
    const whole = pull(facts, false);

    expect(waits(whole).row.waitsFor).toBe("queue");
    expect(waits({ ...whole, answers: unknown("over 100") }).row.waitsFor).toBe("unknown");
    expect(waits({ ...whole, checks: unknown("over 100") }).row.waitsFor).toBe("unknown");
    // What decided it before the missing list still decides it.
    expect(
      waits({ ...whole, conflict: known(true), checks: unknown("over 100") }).row.waitsFor,
    ).toBe("conflict");
  });
});
