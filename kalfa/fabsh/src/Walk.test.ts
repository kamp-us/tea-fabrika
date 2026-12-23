// The walk keeps each ended script once. That may save work, but it must never change an answer. The reference is the walk
// before that, in `Walk.test-support.ts`, and each drawn job is checked whole with both.
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Result } from "effect";
import { vi } from "vitest";

import type { ScriptFile } from "./index.ts";
import type * as Walk from "./internal/walk.ts";
import { allWork } from "./internal/work.ts";
import { inspectWithin } from "./Script.ts";
import * as Before from "./Walk.test-support.ts";
import {
  ends,
  isJob,
  jobOf,
  lendsOneTwice,
  loops,
  scriptsOf,
  show,
  type Job,
} from "./WalkJobs.test-support.ts";

type Walks = Pick<typeof Walk, "start" | "tracesFrom">;
// A plain switch: a spy would keep every call and its result.
const using = vi.hoisted((): { walks: Walks | undefined } => ({ walks: undefined }));
vi.mock("./internal/walk.ts", async (original) => {
  const real = await original<typeof Walk>();
  const { start, tracesFrom }: Walks = real;
  return {
    ...real,
    start: ((at) => (using.walks?.start ?? start)(at)) satisfies typeof start,
    tracesFrom: ((...args) =>
      (using.walks?.tracesFrom ?? tracesFrom)(...args)) satisfies typeof tracesFrom,
  };
});

const seenBy = { repeated: false, twice: false };
const before: Walks = {
  start: Before.start,
  tracesFrom: (work, first, hops, certain, followAnswers) => {
    const from = { ...first, ended: [...first.ended] };
    const { reached, related } = Before.tracesFrom(work, from, hops, certain, followAnswers);
    const places = Array.from(reached, ([at, traces]) => {
      seenBy.twice ||= traces.length > 1;
      seenBy.repeated ||= traces.some(({ ended }) => new Set(ended).size < ended.length);
      return [at, traces.map((trace) => ({ ...trace, ended: new Set(trace.ended) }))] as const;
    });
    return { reached: new Map(places), related };
  },
};
// It goes one hop at a time and takes each place once, whatever had ended or been said on another way there.
const firstVisits: Walks = {
  start: Before.start,
  tracesFrom: (work, first, hops, certain, followAnswers) => {
    const reached = new Map([[first.at, [first]]]);
    const related = [];
    for (const [trace] of reached.values()) {
      const near = hops.filter((hop) => hop.from === trace!.at);
      const next = before.tracesFrom(work, trace!, near, certain, followAnswers);
      related.push(...next.related);
      for (const [at, traces] of next.reached)
        if (!reached.has(at)) reached.set(at, traces.slice(0, 1));
    }
    return { reached, related };
  },
};
// Here every word a script says could be its last.
const anyWordLast: Walks = {
  start: Before.start,
  tracesFrom: (work, first, hops, certain, followAnswers) => {
    const last = hops.map((hop) => ({ ...hop, spares: false }));
    return before.tracesFrom(work, first, last, certain, followAnswers);
  },
};

type Choice = ScriptFile["programs"] extends ReadonlyMap<string, infer C> ? C : never;
const PURSE = 3_000_000;
/** Check every script of a job from the inside out, each with a purse of its own, up to the first one refused. */
function check(job: Job, walks?: Walks) {
  using.walks = walks;
  const done = new Map<Job, Choice>();
  const left: number[] = [];
  const answers: unknown[] = [];
  for (const one of scriptsOf(job)) {
    const native = (declaration: Choice["declaration"]): Choice => ({
      declaration,
      version: "v1",
      registration: "/sample/" + declaration.name,
      room: "sample",
    });
    const programs = one.starts.map((s) => (isJob(s) ? done.get(s)! : native(s)));
    const work = { ...allWork(), left: PURSE };
    const answer = inspectWithin(
      {
        name: one.name,
        source: one.text,
        handle: { path: "/sample/" + one.name, revision: "v1" },
        programs: new Map(programs.map((p) => [p.declaration.name, p])),
        actors: new Map(one.roles.map((role) => [role, native(one.hears)])),
      },
      work,
    );
    left.push(work.left);
    if (Result.isFailure(answer)) return { left, answers, fault: answer.failure };
    const { declaration, paths, uses, worstCase, outcomes, caps, questions } = answer.success;
    answers.push({ worstCase, outcomes: [...outcomes], caps, questions });
    done.set(one, { ...native(declaration), paths, uses });
  }
  return { left, answers };
}
type Checked = ReturnType<typeof check>;
const whole = ({ answers, fault }: Checked) => JSON.stringify([answers, fault]);
/** The answer without the lines a fault points to besides its own: another way to the same fault is no other answer. */
const verdict = ({ answers, fault }: Checked) =>
  JSON.stringify([answers, fault && [fault.code, fault.explanation, fault.range]]);

const jobs = runsFor({ fast: 2_400, full: 6_000 });
// The least each kind of job must be seen in 2,400 draws, so the law cannot go quiet when the checker or the draws change.
const floors = {
  accepted: 500,
  "refused, contract": 400,
  "refused, fix": 120,
  "refused, cycle": 40,
  "a script named twice": 700,
  "accepted, an ending": 400,
  "accepted and mixed, a loop": 100,
  "accepted and mixed, two roles for one step": 50,
  "accepted, a second visit decides": 100,
  "refused, a second visit decides": 100,
  // Each special shape on its own, for what it is drawn for. Another shape must not hide that one has lost it.
  "meet, a second visit decides": 60,
  "asked, a second visit decides": 60,
  "said, a second visit decides": 75,
  "waits, a word before the last decides": 75,
};
it("the shorter walk gives every job the answer it had, and leaves at least as much work", () => {
  const seen = new Map<string, number>();
  const count = (kind: string, is = true) => seen.set(kind, (seen.get(kind) ?? 0) + Number(is));
  for (let seed = 0; seed < jobs; seed++) {
    const { shape, job } = jobOf(seed);
    Object.assign(seenBy, { repeated: false, twice: false });
    const old = check(job, before);
    const { repeated, twice } = seenBy;
    // Only here may the two differ: the old walk ran out of work, so it had no full answer.
    if (old.left.some((n) => n < 0)) {
      count("skipped");
      continue;
    }
    const now = check(job);
    const why = `job ${seed}\n${show(job)}`;
    expect(whole(now), why).toBe(whole(old));
    for (const [i, left] of now.left.entries())
      expect(left, why).toBeGreaterThanOrEqual(old.left[i]!);

    const answer = old.fault ? "refused" : "accepted";
    count(old.fault ? "refused, " + old.fault.code : "accepted");
    count("a script named twice", repeated);
    const second = twice && verdict(check(job, firstVisits)) !== verdict(old);
    count(answer + ", a second visit decides", second);
    count(shape + ", a second visit decides", second);
    if (shape === "waits")
      count(
        "waits, a word before the last decides",
        verdict(check(job, anyWordLast)) !== verdict(old),
      );
    if (old.fault) continue;
    const scripts = scriptsOf(job);
    count("accepted, an ending", scripts.some(ends));
    count("accepted and mixed, a loop", shape === "mixed" && scripts.some(loops));
    count(
      "accepted and mixed, two roles for one step",
      shape === "mixed" && scripts.some(lendsOneTwice),
    );
  }
  expect(seen.get("skipped") ?? 0).toBeLessThanOrEqual(jobs / 100);
  for (const [kind, least] of Object.entries(floors))
    expect(seen.get(kind) ?? 0, kind).toBeGreaterThanOrEqual((least * jobs) / 2_400);
}, 120_000);
