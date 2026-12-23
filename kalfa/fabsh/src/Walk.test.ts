// The walk keeps each ended script once, and counts only the events that can end a script. That may save work, but it must
// never change an answer. The reference is the walk before both, in `Walk.test-support.ts`, and each drawn job is checked whole
// with both walks, and started with both.
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Result } from "effect";
import { vi } from "vitest";

import type { ScriptFile } from "./index.ts";
import { checkWithin } from "./internal/paths.ts";
import type * as Walk from "./internal/walk.ts";
import { allWork } from "./internal/work.ts";
import { inspectWithin } from "./Script.ts";
import type { Fault } from "./Syntax.ts";
import * as Before from "./Walk.test-support.ts";
import {
  ends,
  endsBy,
  isJob,
  jobOf,
  lendsOneTwice,
  lentOf,
  loops,
  scriptsOf,
  shortOf,
  show,
  widest,
  type Job,
} from "./WalkJobs.test-support.ts";

type Over = Parameters<typeof Walk.walkOver>;
type Route = ReturnType<typeof Walk.walkOver>;
interface Walks extends Pick<typeof Walk, "start"> {
  /** One walk over the lines of a check. It keeps nothing for the next one. */
  readonly tracesFrom: (
    work: Over[0],
    first: Parameters<Route>[0],
    hops: Over[1],
    certain: Over[2],
    followAnswers?: boolean,
  ) => ReturnType<Route>;
}
// A plain switch: a spy would keep every call and its result.
const using = vi.hoisted((): { walks: Walks | undefined; routes: number } => ({
  walks: undefined,
  routes: 0,
}));
vi.mock("./internal/walk.ts", async (original) => {
  const real = await original<typeof Walk>();
  const { start, walkOver } = real;
  return {
    ...real,
    start: ((at) => (using.walks?.start ?? start)(at)) satisfies typeof start,
    walkOver: ((work, hops, certain) => {
      const walk = walkOver(work, hops, certain);
      return (first, followAnswers) => {
        const found = using.walks
          ? using.walks.tracesFrom(work, first, hops, certain, followAnswers)
          : walk(first, followAnswers);
        for (const traces of found.reached.values()) using.routes += traces.length;
        return found;
      };
    }) satisfies typeof walkOver,
  };
});

// What the reference met in one check.
const seenBy = { repeated: false, twice: false, again: false };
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
    seenBy.again = new Set(related).size < related.length;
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
/** What one check of a file, or of a start with its roles filled in one way, said and left. */
interface Step {
  readonly job: Job;
  readonly way: string;
  readonly left: number;
  /** How many routes its walks kept. */
  readonly routes: number;
  readonly met: typeof seenBy;
  readonly answer?: unknown;
  readonly fault?: Fault;
}
/** Every way to give the roles of a script a process: each its own, one for all, the first or the last missing, or none. */
function waysOf({ roles }: Job): readonly (readonly [string, ReadonlyMap<string, string>])[] {
  if (!roles.length) return [];
  const own = roles.map((role) => [role, role] as const);
  return [
    ["apart", new Map(own)],
    ["shared", new Map(roles.map((role) => [role, "p"]))],
    ["first missing", new Map(own.slice(1))],
    ["last missing", new Map(own.slice(0, -1))],
    ["none", new Map()],
  ];
}
/**
 * Check every script of a job from the inside out, up to the first one refused, and each start of it right after its file. Each
 * check has a purse of its own. With `rest`, a script has one start instead, on what its file left.
 */
function check(
  job: Job,
  {
    walks,
    purse = PURSE,
    starts = true,
  }: { walks?: Walks | undefined; purse?: number; starts?: boolean | "rest" } = {},
) {
  using.walks = walks;
  const done = new Map<Job, Choice>();
  const steps: Step[] = [];
  const checked = <A>(run: () => A) => {
    using.routes = 0;
    Object.assign(seenBy, { repeated: false, twice: false, again: false });
    const result = run();
    return { result, routes: using.routes, met: { ...seenBy } };
  };
  for (const one of scriptsOf(job)) {
    const native = (declaration: Choice["declaration"]): Choice => ({
      declaration,
      version: "v1",
      registration: "/sample/" + declaration.name,
      room: "sample",
    });
    const programs = one.starts.map((s) => (isJob(s) ? done.get(s)! : native(s)));
    const work = { ...allWork(), left: purse };
    const { result: file, ...rest } = checked(() =>
      inspectWithin(
        {
          name: one.name,
          source: one.text,
          handle: { path: "/sample/" + one.name, revision: "v1" },
          programs: new Map(programs.map((p) => [p.declaration.name, p])),
          actors: new Map(one.roles.map((role) => [role, native(one.hears)])),
        },
        work,
      ),
    );
    const step = { job: one, way: "file", left: work.left, ...rest };
    if (Result.isFailure(file)) {
      steps.push({ ...step, fault: file.failure });
      break;
    }
    const { declaration, paths, uses, worstCase, outcomes, caps, questions } = file.success;
    const answer = { worstCase, outcomes: [...outcomes], caps, questions };
    // Both walks answer through the same code, so the order is held here and not by the comparison.
    const names = Object.keys(declaration.events);
    for (const [input, found] of outcomes) {
      const events = found.map(({ event }) => event);
      expect(events, `${input}\n${show(one)}`).toEqual(names.filter((n) => events.includes(n)));
    }
    steps.push({ ...step, answer });
    done.set(one, { ...native(declaration), paths, uses });
    const onRest = [["rest", new Map<string, string>()]] as const;
    for (const [way, bindings] of starts === "rest" ? onRest : starts ? waysOf(one) : []) {
      const own = way === "rest" ? { ...paths.rest } : { ...allWork(), left: purse };
      const { result: start, ...rest } = checked(() => checkWithin(paths, { bindings }, own));
      steps.push({
        job: one,
        way,
        left: own.left,
        ...rest,
        ...(Result.isFailure(start)
          ? { fault: start.failure }
          : { answer: { ...start.success, outcomes: [...start.success.outcomes] } }),
      });
    }
  }
  return steps;
}
const NO_WAY = "This fix cannot reach its promised result.";
const isFile = ({ way }: Step) => way === "file";
const sum = (steps: readonly Step[]) => steps.reduce((all, { routes }) => all + routes, 0);
const said = ({ way, answer, fault }: Step) => JSON.stringify([way, answer, fault]);
/** The reference names a line of this one fault each time it follows it. A fault now names it once, where it came first. */
const once = (step: Step): Step => {
  const { fault } = step;
  if (fault?.explanation !== NO_WAY) return step;
  const related = new Map(fault.related?.map((range) => [JSON.stringify(range), range]));
  return { ...step, fault: { ...fault, related: [...related.values()] } };
};
/** The answers of the files, without the lines a fault points to besides its own: another way to the same fault is no other answer. */
const verdict = (steps: readonly Step[]) =>
  JSON.stringify(
    steps
      .filter(isFile)
      .map(({ answer, fault }) => [answer, fault && [fault.code, fault.explanation, fault.range]]),
  );
const NOT_SHOWN = "The check could not show that this fix reaches its promised result.";
const ranOut = ({ left }: Step) => left < 0;

const jobs = runsFor({ fast: 2_400, full: 6_000 });
// The least each kind of job must be seen in 2,400 draws, so the law cannot go quiet when the checker or the draws change.
// Each kind is read from the job and its answers.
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
  "fewer routes": 600,
  "a fix without a way, and one line twice": 50,
  "a script ends only through a called one": 600,
  "a script ends only through a borrowed step, apart": 400,
  "a script ends only through a borrowed step, shared": 200,
  "a loop": 400,
  "a called script that never ends": 350,
  "refused for its size by both": 500,
  "refused for its size by the old walk alone": 90,
  "a start with two roles apart": 500,
  "refused, a start with two roles on one process": 150,
  "lent, a fix that only one process for two roles ends": 120,
  "short, one walk": 50,
  "short, more walks": 180,
  "refused, a start with its roles: first missing": 600,
  "refused, a start with its roles: last missing": 600,
  "refused, a start with its roles: none": 600,
};
it("the shorter walk gives every job the answer it had, and leaves at least as much work", () => {
  const seen = new Map<string, number>();
  const count = (kind: string, is = true) => seen.set(kind, (seen.get(kind) ?? 0) + Number(is));
  const each = Array.from({ length: jobs }, (_, seed) => ({ seed, ...jobOf(seed) }));
  // These come on top, so they take no draw from another shape.
  const more = Array.from({ length: jobs / 8 }, (_, i) => jobs + i).flatMap((seed) => [
    { seed, ...lentOf(seed) },
    { seed, ...shortOf(seed) },
  ]);
  // Here a second event makes a script say an ending one, and the answer needs both. Draws rarely meet that.
  const fixed = { seed: 102_192, shape: "fixed", job: jobOf(102_192).job } as const;
  for (const { seed, shape, job } of [...each, ...more, fixed]) {
    const why = `job ${seed}, ${shape}\n${show(job)}`;
    const old = check(job, { walks: before });
    // Only here may the two differ: the old walk ran out of work, so it had no full answer.
    if (old.some(ranOut)) {
      count("skipped");
      continue;
    }
    const now = check(job);
    expect(now.map(said), why).toEqual(old.map(once).map(said));
    for (const [i, { left }] of now.entries())
      expect(left, why).toBeGreaterThanOrEqual(old[i]!.left);

    // The same with a purse that the old walk may use up at any point, for half of the jobs of each shape.
    const most = PURSE - Math.min(...old.map(({ left }) => left));
    const purse = Math.floor(1.2 * most * ((seed * 0.618034) % 1));
    const halved = seed % 32 < 16;
    const small = halved ? check(job, { walks: before, purse }) : [];
    const sizes = { both: false, old: false };
    for (const [i, step] of (halved ? check(job, { purse }) : []).entries()) {
      const was = small[i];
      // The old walk was refused at an earlier file.
      if (!was) break;
      const which = `purse ${purse}, ${why}`;
      if (!ranOut(was)) expect(said(step), which).toBe(said(once(was)));
      else if (!ranOut(step)) sizes.old = true;
      else {
        const [a, b] = [step.fault!, was.fault!];
        sizes.both ||= a.code === "size" && b.code === "size";
        // The search for a fix comes after a walk and has its own words for a purse that ran out. So with a fix the shorter walk
        // can come to that search where the old one did not.
        if (a.code !== b.code && [a, b].some(({ explanation }) => explanation === NOT_SHOWN))
          expect([a.code, b.code].toSorted(), which).toEqual(["fix", "size"]);
        else expect(said(step), which).toBe(said(was));
      }
    }
    const refuses = (way: string, code: string, two = false) =>
      old.some((s) => s.way === way && s.fault?.code === code && (!two || s.job.roles.length > 1));
    // These count for their own kind alone, so they cannot hide that another shape has lost one.
    if (shape === "lent")
      count("lent, a fix that only one process for two roles ends", refuses("shared", "fix", true));
    if (shape === "short" && old.every(({ fault }) => !fault))
      count(job.inputs.length > 1 ? "short, more walks" : "short, one walk");
    if (shape === "lent" || shape === "short" || shape === "fixed") continue;
    count("refused for its size by both", sizes.both);
    count("refused for its size by the old walk alone", sizes.old);

    const files = old.filter(isFile);
    count("fewer routes", sum(now.filter(isFile)) < sum(files));
    const last = files.at(-1)!;
    count(
      "a fix without a way, and one line twice",
      last.met.again && last.fault?.explanation === NO_WAY,
    );
    const refused = last.fault;
    const answer = refused ? "refused" : "accepted";
    count(refused ? "refused, " + refused.code : "accepted");
    count(
      "a script named twice",
      files.some(({ met }) => met.repeated),
    );
    const second =
      files.some(({ met }) => met.twice) &&
      verdict(check(job, { walks: firstVisits, starts: false })) !== verdict(files);
    count(answer + ", a second visit decides", second);
    count(shape + ", a second visit decides", second);
    if (shape === "waits")
      count(
        "waits, a word before the last decides",
        verdict(check(job, { walks: anyWordLast, starts: false })) !== verdict(files),
      );
    const some = (way: string, is: (job: Job) => boolean) =>
      old.some((s) => s.way === way && !s.fault && is(s.job));
    count(
      "a script ends only through a called one",
      some("file", (j) => endsBy(j) === "called"),
    );
    for (const way of ["apart", "shared"])
      count(
        `a script ends only through a borrowed step, ${way}`,
        some(way, (j) => endsBy(j) === "borrowed"),
      );
    count("a loop", some("file", loops));
    count(
      "a called script that never ends",
      some("file", ({ starts }) => starts.some((s) => isJob(s) && !ends(s))),
    );
    count(
      "a start with two roles apart",
      some("apart", ({ roles }) => roles.length > 1),
    );
    count("refused, a start with two roles on one process", refuses("shared", "contract", true));
    for (const way of ["first missing", "last missing", "none"])
      count("refused, a start with its roles: " + way, refuses(way, "binding"));
    if (refused) continue;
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

it.each([
  ["before", before],
  ["now", undefined],
])(
  "a script with many endings and 190 public inputs passes its file and its start: %s",
  (_, walks) => {
    const steps = check(widest, { walks, purse: allWork().left, starts: "rest" });
    expect(steps.map(({ way, fault }) => [way, fault?.explanation])).toEqual(
      ["file", "rest", "file", "rest"].map((way) => [way, undefined]),
    );
  },
);
