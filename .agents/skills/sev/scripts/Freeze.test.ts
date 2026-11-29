// Today's lead tooling. The sev0 cancel loop's laws (decision 0532) on the test layers: nothing here
// asks GitHub. The log goes to a temporary folder, and the test clock drives the beats.
import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { Recorder, runsFor } from "@kampus/vitest";
import {
  Array as Arr,
  String as Str,
  pipe,
  Clock,
  Context,
  DateTime,
  Duration,
  Effect,
  Fiber,
  FileSystem,
  Option,
  Schema,
} from "effect";
import type { Scope } from "effect";
import { TestClock } from "effect/testing";
import * as Freeze from "./Freeze.ts";
import * as Level from "./Level.ts";
import { Log, file } from "./Log.ts";
import type { Store } from "./Log.ts";
import * as LogIssue from "./LogIssue.ts";
import * as RestTest from "./RestTest.ts";
import { Run, WorkflowRuns, WorkflowRunsError } from "./WorkflowRuns.ts";
import * as WorkflowRunsTest from "./WorkflowRunsTest.ts";

const FIX = "fabrikalfa/ci-cache";

const AT = "2026-11-14T19:00:00.000Z";

const made = (id: number, over: Partial<Run>): Run => ({
  id,
  workflow: "check",
  event: "pull_request",
  branch: "fabrikalfa/some-feature",
  sha: pipe("a", Str.repeat(40)),
  status: "in_progress",
  conclusion: null,
  created: AT,
  ...over,
});

const queue = made(1, { event: "merge_group", branch: "gh-readonly-queue/main/pr-1240-6fe17ff" });

const fixPr = made(2, { branch: FIX });

// Main's full run: the one run on main the freeze still cancels (0611). Its `check` run is kept.
const mainPush = made(3, { event: "push", branch: "main", workflow: "scheduled" });

const checkMain = made(10, { event: "push", branch: "main", workflow: "check" });

const otherPr = made(4, {});

const done = made(5, { status: "completed", conclusion: "success" });

const dispatched = made(6, { event: "workflow_dispatch", workflow: "scheduled", branch: "main" });

/** What GitHub answered each cancel of a run stuck in `queued` on 2026-11-18, read through `gh api -i`. */
const STUCK = WorkflowRunsError.make({
  reason:
    "gh api repos/kamp-us/tea-fabrika/actions/runs/43096104693/cancel exited 1: gh: Cannot cancel a workflow run that has not been queued yet. (HTTP 409)",
  status: 409,
});

/** The 502 GitHub gave one cancel that night: line 351 of that sev0's log. */
const BAD_GATEWAY = WorkflowRunsError.make({
  reason:
    "gh run cancel exited 1: HTTP 502: Server Error (https://api.github.com/repos/kamp-us/tea-fabrika/actions/runs/43096102409/cancel)",
  status: 502,
});

/** A cancel with no answer at all: gh's words when it cannot reach GitHub. */
const OFFLINE = WorkflowRunsError.make({
  reason: "gh api repos/kamp-us/tea-fabrika/actions/runs/1/cancel exited 1: error connecting to api.github.com",
  status: null,
});

/** A refusal of `status`, as the gh layer makes one. */
const answered = (status: number | null) =>
  WorkflowRunsError.make({ reason: `gh api exited 1: (HTTP ${status ?? "none"})`, status });

/** A beat short enough that a property runs many cases quickly. */
const BEAT = Duration.seconds(2);

/**
 * A 4xx that is not a rate limit: the gh layer makes every 429, and every 403 that names a rate
 * limit, a `RateLimited`, so a refusal never carries 429.
 */
const Status4xx = Schema.Union([
  Schema.Int.check(Schema.isBetween({ minimum: 400, maximum: 428 })),
  Schema.Int.check(Schema.isBetween({ minimum: 430, maximum: 499 })),
]);

const Status5xx = Schema.Int.check(Schema.isBetween({ minimum: 500, maximum: 599 }));

/** How many cases a loop property runs: each one runs a real loop on the test clock. */
const LOOP_RUNS = { arbitrary: { runs: runsFor({ fast: 3, full: 20 }) } };

/**
 * A loop law runs as PARTS laws of LOOP_RUNS cases each, which together are the 40 full cases it had: 40 cases took 12.4 to 17.8 s of CI's 60 s limit for
 * each of the four.
 */
const PARTS = [1, 2] as const;

/** A fresh folder for the log, removed when the law ends. */
const home = Effect.flatMap(FileSystem.FileSystem, (fs) => fs.makeTempDirectoryScoped({ prefix: "sev-" }));

/** How many test-clock sleeps the law's fibers are in now: a loop in one waits on the clock, not on a file. */
const Asleep = Context.Reference<{ count: number }>("sev/test/Asleep", { defaultValue: () => ({ count: 0 }) });

/**
 * The test clock of a law, counting its sleeps in `Asleep`, so the law moves the clock only once a
 * loop waits on it. A fixed wait of real time for the loop's file work was not enough on CI: a
 * move came while the loop was still reading, that second was lost to it, and the 4xx law saw 4
 * lists in 4 beats (PR 2523, run 46228504374).
 */
const counted = <A, E, R>(body: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const clock = yield* TestClock.testClockWith(Effect.succeed);
    const asleep = { count: 0 };

    const counting: TestClock.TestClock = {
      ...clock,
      sleep: (duration) =>
        Effect.suspend(() => {
          asleep.count += 1;

          return Effect.ensuring(
            clock.sleep(duration),
            Effect.sync(() => {
              asleep.count -= 1;
            }),
          );
        }),
    };

    return yield* body.pipe(Effect.provideService(Clock.Clock, counting), Effect.provideService(Asleep, asleep));
  });

/**
 * Lets the real file reads and writes of forked fibers finish, outside the test clock: waits until
 * a fiber sleeps on the test clock, or `done` holds (a loop that ended sleeps no more), at most two
 * seconds of real time.
 */
const settle = <E = never, R = never>(
  done: Effect.Effect<boolean, E, R> = Effect.succeed(false),
): Effect.Effect<void, E, R> =>
  Effect.gen(function* () {
    const asleep = yield* Asleep;

    for (let left = 2000; left > 0 && asleep.count === 0 && !(yield* done); left -= 1) {
      yield* TestClock.withLive(Effect.sleep(Duration.millis(1)));
    }
  });

/** Moves the test clock a second at a time until `holds` is true, at most two minutes. */
const until = Effect.fnUntraced(function* <E, R>(holds: Effect.Effect<boolean, E, R>) {
  for (let left = 120; left > 0; left -= 1) {
    yield* settle(holds);

    if (yield* holds) {
      return;
    }

    yield* TestClock.adjust(Duration.seconds(1));
  }

  return yield* Effect.die("the condition never held");
});

/** Moves the test clock a second at a time for `seconds`, letting the loop's file work finish each time. */
const pass = Effect.fnUntraced(function* (seconds: number) {
  for (let left = seconds; left > 0; left -= 1) {
    yield* settle();
    yield* TestClock.adjust(Duration.seconds(1));
  }

  yield* settle();
});

/** Moves the test clock until `fiber` has ended, then answers what it ended with. */
const finished = <A, E>(fiber: Fiber.Fiber<A, E>) =>
  Effect.andThen(until(Effect.sync(() => fiber.pollUnsafe() !== undefined)), Fiber.join(fiber));

const tags = (dir: string) => Effect.map(Level.log(dir), (entries) => Arr.map(entries, (e) => e._tag));

/** Every call the loops made to GitHub, in order. */
const calls = Recorder.calls(WorkflowRuns);

/** How many times the loops listed the runs. */
const lists = Effect.map(Recorder.calls(WorkflowRuns, "unfinished"), (all) => all.length);

/** How many times the loops asked GitHub to cancel run `id`. */
const asked = (id: number) =>
  Effect.map(Recorder.calls(WorkflowRuns, "cancel"), (all) => Arr.filter(all, ([c]) => c === id).length);

/** The runs the loops asked GitHub to cancel, in order, answered or refused. */
const cancels = Effect.map(
  Recorder.calls(WorkflowRuns, "cancel"),
  Arr.map(([id]) => id),
);

/**
 * A law on the files, in a scope, with GitHub in memory over `github` for the whole law: every loop
 * it starts asks the same GitHub, and the Recorder keeps each call.
 */
const law = <A, E>(
  body: Effect.Effect<A, E, NodeServices.NodeServices | Scope.Scope | WorkflowRuns | Recorder.Recorded<WorkflowRuns>>,
  github: WorkflowRunsTest.World = WorkflowRunsTest.world(),
  given: Parameters<typeof WorkflowRunsTest.layer>[1] = {},
) =>
  counted(body).pipe(
    Effect.provide(WorkflowRunsTest.layer(github, given)),
    Effect.scoped,
    Effect.provide(NodeServices.layer),
  );

const opened = (dir: string, allow: ReadonlyArray<string>) =>
  Level.write(dir, Level.Entry.cases.opened.make({ at: AT, by: "owner", reason: "CI is too slow", allow, issues: [] }));

const closed = (dir: string) => Level.write(dir, Level.Entry.cases.closed.make({ at: AT, by: "lead" }));

/** A cancel loop forked over the sev0 open in `dir`, once it has said it started. */
const forked = Effect.fnUntraced(function* (dir: string, every: Duration.Duration = Duration.seconds(20)) {
  const loops = Effect.map(tags(dir), (t) => Arr.filter(t, (tag) => tag === "looping").length);
  const before = yield* loops;
  const loop = yield* Effect.forkChild(Freeze.loop(dir, every, 7));
  yield* until(Effect.map(loops, (n) => n > before));

  return loop;
});

/** A sev0 opened in `dir` with its loop forked, once the loop has said it started. */
const started = (dir: string, allow: ReadonlyArray<string> = [], every?: Duration.Duration) =>
  Effect.andThen(opened(dir, allow), forked(dir, every));

/** Closes the sev0 in `dir`, then waits for its loop as `close` does, moving the clock for it. */
const ending = (dir: string, wait: Duration.Duration = Duration.seconds(60)) =>
  Effect.andThen(closed(dir), Effect.flatMap(Effect.forkChild(Freeze.ended(dir, wait)), finished));

/** Runs counting from `from`, each one a pull request run the verdict cancels. */
const runsFrom = (from: number, count: number) => Arr.makeBy(count, (i) => made(from + i, {}));

describe("verdict", () => {
  it.each([
    { run: queue, allow: [], is: "keep queue" },
    { run: { ...queue, branch: FIX }, allow: [], is: "keep queue" },
    { run: fixPr, allow: [FIX], is: "keep allowed" },
    { run: made(7, { event: "push", branch: FIX }), allow: [FIX], is: "keep allowed" },
    { run: mainPush, allow: [FIX], is: "cancel" },
    // pinned: 2026-11-18, the freeze canceled main's own `check` run, so a red main went unseen.
    { run: checkMain, allow: [], is: "keep main" },
    { run: otherPr, allow: [FIX], is: "cancel" },
    { run: dispatched, allow: [FIX], is: "cancel" },
    // pinned: 2026-11-28, the freeze canceled the mutation guard check, which runs only on main.
    {
      run: made(11, { event: "workflow_dispatch", branch: "main", workflow: "survivors" }),
      allow: [],
      is: "keep survivors",
    },
    { run: made(12, { event: "push", branch: "main", workflow: "survivors" }), allow: [], is: "cancel" },
    { run: made(13, { event: "workflow_dispatch", branch: FIX, workflow: "survivors" }), allow: [], is: "cancel" },
    { run: made(8, { branch: `${FIX}-2` }), allow: [FIX], is: "cancel" },
    { run: made(9, { branch: "fabrikalfa/ci" }), allow: [FIX], is: "cancel" },
    { run: fixPr, allow: [], is: "cancel" },
  ])("vector: $run.event on $run.branch with $allow.length allowed is $is", ({ run, allow, is }) => {
    const v = Freeze.verdict(run, allow);
    expect(v._tag === "keep" ? `keep ${v.reason}` : v._tag).toBe(is);
  });

  it.prop(
    "property: a merge queue run is kept whatever its branch and the allow list, so the script never takes an entry out of the queue",
    { run: Run, allow: Schema.Array(Schema.String) },
    ({ run, allow }) => Freeze.verdict({ ...run, event: "merge_group" }, allow)._tag === "keep",
  );

  // R8 of .kalfa/quests/sev-runbooks-PLAN.md (0611). Plants: the old verdict, with no case for main's `check`
  // run (a `check` push on main is canceled); keep every push run on main, so main's full run is kept too.
  it.prop(
    "property: a run is kept exactly when it is the merge queue's, its branch is allowed, or it is the `check` workflow's push to main; main's full run and every other run is canceled",
    {
      kind: Schema.Literals(["checkPushMain", "scheduledPushMain", "hostPushMain", "checkPushElse", "queue", "other"]),
      workflow: Schema.Literals(["check", "scheduled", "host"]),
      event: Schema.Literals(["push", "pull_request", "merge_group", "workflow_dispatch"]),
      // Main is drawn often, so a `check` run of another event on main, and a `scheduled` one, are reached.
      branch: Schema.Union([Schema.Literal("main"), Schema.String]),
      allow: Schema.Array(Schema.String),
      listed: Schema.Boolean,
    },
    ({ kind, workflow, event, branch, allow, listed }) => {
      // Each case of the rule is drawn on its own, so none depends on luck in the plain draw.
      const run = {
        ...made(1, {}),
        ...(kind === "checkPushMain"
          ? { workflow: "check", event: "push", branch: "main" }
          : kind === "scheduledPushMain"
            ? { workflow: "scheduled", event: "push", branch: "main" }
            : kind === "hostPushMain"
              ? { workflow: "host", event: "push", branch: "main" }
              : kind === "checkPushElse"
                ? { workflow: "check", event: "push", branch }
                : kind === "queue"
                  ? { workflow, event: "merge_group", branch }
                  : { workflow, event, branch }),
      };

      const list = listed ? [...allow, run.branch] : Arr.filter(allow, (b) => b !== run.branch);

      const keeps =
        run.event === "merge_group" ||
        listed ||
        (run.workflow === "check" && run.event === "push" && run.branch === "main");

      expect(Freeze.verdict(run, list)._tag === "keep").toBe(keeps);
    },
    { arbitrary: { seed: 119120, runs: runsFor({ fast: 200, full: 600 }) } },
  );
});

describe("the cancel loop", () => {
  it.effect(
    "scenario: each beat cancels every run but the queue's, the fix branch's and main's `check` run, and a close ends it",
    () => {
      // Main's `check` run is listed last, so the loop meets it after every run it cancels: and keeps it.
      const github = WorkflowRunsTest.world([queue, fixPr, mainPush, otherPr, done, dispatched, checkMain]);

      return law(
        Effect.gen(function* () {
          const dir = yield* home;
          const loop = yield* started(dir, [FIX]);
          yield* until(Effect.map(cancels, (ids) => ids.length === 3));
          expect(yield* cancels).toEqual([3, 4, 6]);

          // A run that starts later is canceled on the next beat.
          github.runs.push(made(20, {}));
          yield* until(Effect.map(cancels, (ids) => ids.length === 4));
          expect((yield* cancels).at(-1)).toBe(20);

          expect(yield* ending(dir)).toBe("answered");
          yield* finished(loop);
          expect(yield* tags(dir)).toEqual([
            "opened",
            "looping",
            "canceled",
            "canceled",
            "canceled",
            "canceled",
            "closed",
            "ended",
          ]);
          expect((yield* Level.log(dir)).at(-1)).toMatchObject({ by: "loop" });

          // Nothing is canceled once it closed, however many beats pass.
          github.runs.push(made(21, {}));
          yield* TestClock.adjust(Duration.seconds(60));
          yield* settle();
          expect(yield* cancels).toHaveLength(4);
        }),
        github,
      );
    },
  );

  it.effect("scenario: a branch allowed while the loop runs is kept from then on", () => {
    const github = WorkflowRunsTest.world([queue]);

    return law(
      Effect.gen(function* () {
        const dir = yield* home;
        const loop = yield* started(dir);
        yield* Level.write(dir, Level.Entry.cases.allowed.make({ at: AT, branch: FIX }));
        github.runs.push(fixPr, otherPr);
        yield* until(Effect.map(cancels, (ids) => ids.length === 1));
        yield* TestClock.adjust(Duration.seconds(40));
        yield* settle();
        expect(yield* cancels).toEqual([4]);

        yield* ending(dir);
        yield* finished(loop);
      }),
      github,
    );
  });

  it.effect("scenario: next makes one fix the whole allow list, so the fix before it is canceled from then on", () => {
    const github = WorkflowRunsTest.world([fixPr]);

    return law(
      Effect.gen(function* () {
        const dir = yield* home;
        const LEGS = "fabrikalfa/ci-legs";
        const loop = yield* started(dir, [FIX, "fabrikalfa/ci-flake"]);
        yield* TestClock.adjust(Duration.seconds(40));
        yield* settle();
        expect(yield* cancels).toEqual([]);

        yield* Level.write(dir, Level.Entry.cases.next.make({ at: AT, branch: LEGS, before: [FIX] }));
        github.runs.push(made(21, { branch: LEGS }));
        yield* until(Effect.map(cancels, (ids) => ids.length === 1));
        yield* TestClock.adjust(Duration.seconds(40));
        yield* settle();
        expect(yield* cancels).toEqual([2]);

        yield* ending(dir);
        yield* finished(loop);
      }),
      github,
    );
  });

  it.effect("scenario: the loop is refused with no sev0 open", () =>
    law(
      Effect.gen(function* () {
        const dir = yield* home;
        const refused = yield* Effect.flip(Freeze.loop(dir, Duration.seconds(20), 7));
        expect(refused).toMatchObject({ _tag: "Refused", reason: "no sev0 is open" });
        expect(yield* calls).toEqual([]);
      }),
    ),
  );

  it.effect("scenario: a close no loop answers writes the end itself once its wait is over", () =>
    law(
      Effect.gen(function* () {
        const dir = yield* home;
        // A loop that died: it said it started, and nothing reads the log any more.
        yield* Fiber.interrupt(yield* started(dir));

        expect(yield* ending(dir)).toBe("unanswered");
        expect((yield* Level.log(dir)).at(-1)).toMatchObject({ _tag: "ended", by: "close" });
        expect(Freeze.running(yield* Level.log(dir))).toBe(0);
      }),
    ),
  );

  it.effect("scenario: a failed cancel is logged and the beat goes on", () =>
    law(
      Effect.gen(function* () {
        const dir = yield* home;
        const loop = yield* started(dir);
        yield* until(Effect.map(tags(dir), (t) => Arr.filter(t, (tag) => tag === "failed").length === 2));
        yield* ending(dir);
        yield* finished(loop);
        const failed = Arr.filter(yield* Level.log(dir), (e) => e._tag === "failed");
        expect(Arr.map(failed, (e) => [e.call, e.id, e.reason])).toEqual([
          ["cancel", 4, "gh run cancel exited 1: completed"],
          ["cancel", 3, "gh run cancel exited 1: completed"],
        ]);
      }),
      WorkflowRunsTest.world([otherPr, mainPush]),
      { failing: { cancel: WorkflowRunsError.make({ reason: "gh run cancel exited 1: completed", status: null }) } },
    ),
  );

  it.effect("scenario: a loop whose log reads are slow still beats once a beat as the test clock moves", () => {
    // Each read takes 40 ms of real time, longer than the loop's file work took on CI's slowest
    // run, where the 4xx law below saw 4 lists in 4 beats (PR 2523, run 46228504374).
    const slow: Store = {
      ...file,
      lines: (dir, fresh) =>
        Effect.andThen(TestClock.withLive(Effect.sleep(Duration.millis(40))), file.lines(dir, fresh)),
    };

    const runs = runsFrom(100, 1);

    return law(
      Effect.gen(function* () {
        const dir = yield* home;
        const loop = yield* started(dir, [], BEAT);
        yield* pass(8);
        expect(yield* lists).toBeGreaterThan(4);
        expect(yield* asked(100)).toBe(1);

        yield* ending(dir, Duration.seconds(6));
        yield* finished(loop);
      }).pipe(Effect.provideService(Log, slow)),
      WorkflowRunsTest.world(runs, [[100, STUCK]]),
    );
  });

  for (const part of PARTS) {
    it.effect.prop(
      "property: a cancel GitHub answers with a 4xx is asked once in a sev0, however many beats pass and however often the loop starts again" +
        ` (part ${part} of ${PARTS.length})`,
      {
        statuses: Schema.Array(Status4xx).check(Schema.isMaxLength(3)),
        beats: Schema.Literals([1, 2, 4]),
        restart: Schema.Boolean,
      },
      ({ statuses, beats, restart }) => {
        // Tonight's 409 is in every case: the twelve stuck runs that spent the limit.
        const refusals = [STUCK, ...Arr.map(statuses, answered)];
        const runs = runsFrom(100, refusals.length);

        const github = WorkflowRunsTest.world(
          runs,
          Arr.map(refusals, (e, i) => [100 + i, e] as const),
        );

        return law(
          Effect.gen(function* () {
            const dir = yield* home;
            const first = yield* started(dir, [], BEAT);
            yield* pass(beats * 2);

            const loop = restart ? yield* Effect.andThen(Fiber.interrupt(first), forked(dir, BEAT)) : first;
            yield* pass(beats * 2);

            // GitHub still lists every one, beat after beat.
            expect(yield* lists).toBeGreaterThan(beats);

            for (const run of runs) {
              expect(yield* asked(run.id)).toBe(1);
            }

            expect(Arr.filter(yield* tags(dir), (tag) => tag === "refused")).toHaveLength(runs.length);

            yield* ending(dir, Duration.seconds(6));
            yield* finished(loop);
          }),
          github,
        );
      },
      LOOP_RUNS,
    );
  }

  for (const part of PARTS) {
    it.effect.prop(
      "property: a cancel GitHub answers with a 5xx or not at all is asked again each beat, and canceled once GitHub takes it" +
        ` (part ${part} of ${PARTS.length})`,
      {
        statuses: Schema.Array(Schema.NullOr(Status5xx)).check(Schema.isMaxLength(3)),
        beats: Schema.Literals([1, 2, 4]),
      },
      ({ statuses, beats }) => {
        // Tonight's 502, and a cancel no answer came back for, are in every case.
        const refusals = [BAD_GATEWAY, OFFLINE, ...Arr.map(statuses, answered)];
        const runs = runsFrom(200, refusals.length);

        const github = WorkflowRunsTest.world(
          runs,
          Arr.map(refusals, (e, i) => [200 + i, e] as const),
        );

        return law(
          Effect.gen(function* () {
            const dir = yield* home;
            const loop = yield* started(dir, [], BEAT);
            yield* pass(beats * 2);

            // Each beat lists the runs once and asks again about every one.
            const even = Effect.gen(function* () {
              const listed = yield* lists;
              const counts = yield* Effect.forEach(runs, (run) => asked(run.id), { concurrency: 1 });

              return listed > beats && Arr.every(counts, (n) => n === listed);
            });

            yield* until(even);
            expect(Arr.filter(yield* tags(dir), (tag) => tag === "refused")).toEqual([]);

            // GitHub answers again, and the next beat cancels them all.
            github.refusing.clear();
            yield* until(
              Effect.map(tags(dir), (t) => Arr.filter(t, (tag) => tag === "canceled").length === runs.length),
            );

            yield* ending(dir, Duration.seconds(6));
            yield* finished(loop);
          }),
          github,
        );
      },
      LOOP_RUNS,
    );
  }

  for (const part of PARTS) {
    it.effect.prop(
      "property: a run GitHub refused in one sev0 is asked once more in the next" +
        ` (part ${part} of ${PARTS.length})`,
      { statuses: Schema.Array(Status4xx).check(Schema.isMaxLength(3)) },
      ({ statuses }) => {
        const refusals = [STUCK, ...Arr.map(statuses, answered)];
        const runs = runsFrom(300, refusals.length);

        const github = WorkflowRunsTest.world(
          runs,
          Arr.map(refusals, (e, i) => [300 + i, e] as const),
        );

        return law(
          Effect.gen(function* () {
            const dir = yield* home;
            const first = yield* started(dir, [], BEAT);
            yield* until(Effect.map(cancels, (ids) => ids.length === runs.length));
            yield* ending(dir, Duration.seconds(6));
            yield* finished(first);

            const second = yield* started(dir, [], BEAT);
            yield* until(Effect.map(cancels, (ids) => ids.length === 2 * runs.length));
            yield* pass(4);

            for (const run of runs) {
              expect(yield* asked(run.id)).toBe(2);
            }

            yield* ending(dir, Duration.seconds(6));
            yield* finished(second);
          }),
          github,
        );
      },
      LOOP_RUNS,
    );
  }

  for (const part of PARTS) {
    it.effect.prop(
      "property: a rate limit ends the beat at once, and no loop asks GitHub anything more until the limit resets" +
        ` (part ${part} of ${PARTS.length})`,
      {
        count: Schema.Literals([1, 2, 3]),
        left: Schema.Literals([0, 1, 2, 3]),
        wait: Schema.Int.check(Schema.isBetween({ minimum: 3, maximum: 12 })),
        restart: Schema.Boolean,
      },
      ({ count, left, wait, restart }) =>
        Effect.gen(function* () {
          const runs = runsFrom(400, count);
          // The limit is spent within the first beat: after the list and `answered - 1` cancels.
          const answers = Math.min(left, count);
          const reset = DateTime.add(yield* DateTime.now, { seconds: wait });

          return yield* law(
            Effect.gen(function* () {
              const dir = yield* home;
              const first = yield* started(dir, [], BEAT);
              yield* until(Effect.map(tags(dir), (t) => t.includes("limited")));

              // The calls GitHub answered, then the one it refused; nothing after it in that beat.
              const spent = yield* calls;
              expect(spent).toHaveLength(answers + 1);
              expect(spent.at(-1)).toEqual(
                answers === 0 ? { method: "unfinished", args: [] } : { method: "cancel", args: [400 + answers - 1] },
              );
              expect((yield* Level.log(dir)).at(-1)).toMatchObject({ _tag: "limited", until: reset });

              // A loop started again inside the limit waits it out too.
              const loop = restart ? yield* Effect.andThen(Fiber.interrupt(first), forked(dir, BEAT)) : first;
              yield* pass(wait - 1);
              expect(yield* calls).toEqual(spent);

              // From the reset on, the loop lists and cancels again: a rate limit refuses no run for good.
              yield* until(Effect.map(tags(dir), (t) => Arr.filter(t, (tag) => tag === "canceled").length === count));
              expect(DateTime.isGreaterThanOrEqualTo(yield* DateTime.now, reset)).toBe(true);
              expect(Arr.filter(yield* tags(dir), (tag) => tag === "limited")).toHaveLength(1);
              expect(Arr.filter(yield* tags(dir), (tag) => tag === "failed" || tag === "refused")).toEqual([]);

              yield* ending(dir, Duration.seconds(6));
              yield* finished(loop);
            }),
            WorkflowRunsTest.world(runs),
            { limit: { left: answers, reset } },
          );
        }),
      LOOP_RUNS,
    );
  }
});

describe("delay", () => {
  it.prop(
    "property: the loop rests one beat, or until GitHub takes calls again when that is later",
    {
      every: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 120 })),
      offset: Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: -7200, maximum: 7200 }))),
    },
    ({ every, offset }) => {
      const now = DateTime.makeUnsafe("2026-11-18T10:01:42Z");
      const until = offset === null ? null : DateTime.add(now, { seconds: offset });
      expect(Duration.toSeconds(Freeze.delay(Duration.seconds(every), until, now))).toBe(
        offset === null ? every : Math.max(every, offset),
      );

      // Tonight's reset, 10:08:55, seen at 10:01:42 with a beat of 20 seconds.
      expect(
        Duration.toSeconds(Freeze.delay(Duration.seconds(20), DateTime.makeUnsafe("2026-11-18T10:08:55Z"), now)),
      ).toBe(433);
    },
  );
});

describe("a loop started again", () => {
  it.effect(
    "scenario: the newest loop takes over: the one before ends on its next read, and only the newest cancels from then on",
    () => {
      const github = WorkflowRunsTest.world([]);

      return law(
        Effect.gen(function* () {
          const dir = yield* home;
          // The loop of a container that went away but is still running.
          const old = yield* started(dir);
          yield* pass(5);
          // A session elsewhere starts the loop again.
          const taken = yield* Effect.forkChild(Freeze.loop(dir, Duration.seconds(20), 8));
          yield* finished(old);

          const lines = yield* Level.log(dir);
          expect(Arr.map(lines, (e) => e._tag)).toEqual(["opened", "looping", "looping", "ended"]);
          expect(Freeze.running(lines)).toBe(1);

          github.runs.push(otherPr);
          yield* until(Effect.map(cancels, (ids) => ids.length === 1));
          yield* pass(60);
          expect(yield* cancels).toEqual([4]);
          expect(Arr.filter(yield* tags(dir), (t) => t === "canceled")).toHaveLength(1);

          expect(yield* ending(dir)).toBe("answered");
          yield* finished(taken);
        }),
        github,
      );
    },
  );

  it("vector: a loop is superseded only by a newer looping line than its own", () => {
    const me = { at: "2026-11-29T02:00:01.000Z", pid: 41 };
    const looping = (at: string, pid: number) => Level.Entry.cases.looping.make({ at, pid });
    expect(Freeze.supersedes([looping(me.at, me.pid)], me)).toBe(false);
    expect(Freeze.supersedes([looping(me.at, me.pid), looping("2026-11-29T02:05:00.000Z", 9)], me)).toBe(true);
    // Another container's process can hold the same pid.
    expect(Freeze.supersedes([looping(me.at, me.pid), looping("2026-11-29T02:05:00.000Z", 41)], me)).toBe(true);
  });

  it.effect("scenario: each beat leaves a heartbeat in the log's store, which a reader sees move", () =>
    law(
      Effect.gen(function* () {
        const dir = yield* home;
        const log = yield* Log;
        expect(yield* log.lastBeat(dir)).toEqual(Option.none());

        const loop = yield* started(dir);
        yield* until(Effect.map(log.lastBeat(dir), Option.isSome));
        const first = yield* log.lastBeat(dir);
        yield* pass(25);
        const second = yield* log.lastBeat(dir);
        expect(Option.getOrThrow(second) > Option.getOrThrow(first)).toBe(true);

        yield* ending(dir);
        yield* finished(loop);
      }),
    ),
  );
});

describe("a loop over the issue store", () => {
  /** The sev log on GitHub in memory, as sev.ts provides it, with the loop's runs in memory too. */
  const onIssue = <A, E>(
    body: Effect.Effect<A, E, NodeServices.NodeServices | Scope.Scope | WorkflowRuns | Recorder.Recorded<WorkflowRuns>>,
    issue: RestTest.World,
    github: WorkflowRunsTest.World = WorkflowRunsTest.world(),
  ) =>
    law(
      body.pipe(
        Effect.provideServiceEffect(Log, LogIssue.make("kamp-us/tea-fabrika", Option.none(), Duration.seconds(10))),
        Effect.provide(RestTest.layer(issue)),
      ),
      github,
    );

  const sevLog: RestTest.Issue = {
    number: 7,
    title: "sev log",
    labels: ["sev-log"],
    state: "open",
    created_at: "2026-11-29T00:00:00Z",
  };

  it.effect(
    "scenario: a failed read of the log does not end the loop: it says so once and goes on with the last log it read",
    () => {
      const issue = RestTest.world([sevLog]);
      const github = WorkflowRunsTest.world([]);

      return onIssue(
        Effect.gen(function* () {
          const loop = yield* started("", [FIX]);
          yield* pass(25);

          // GitHub fails every read of the log for two minutes.
          issue.failing.add("GET");
          yield* pass(120);
          expect(loop.pollUnsafe()).toBeUndefined();
          github.runs.push(otherPr, fixPr);
          yield* until(Effect.map(cancels, (ids) => ids.length === 1));
          expect(yield* cancels).toEqual([4]);

          issue.failing.delete("GET");
          yield* pass(25);
          const failed = Arr.filter(yield* Level.log(""), (e) => e._tag === "failed" && e.call === "log");
          expect(failed).toHaveLength(1);

          yield* ending("");
          yield* finished(loop);
        }),
        issue,
        github,
      );
    },
  );

  it.effect(
    "scenario: a loop started while the log cannot be read asks again each beat, then starts once GitHub answers",
    () => {
      const issue = RestTest.world([sevLog]);

      return onIssue(
        Effect.gen(function* () {
          yield* opened("", []);
          issue.failing.add("GET");
          // Past the time the open's own read is kept, so the loop's first read asks GitHub.
          yield* TestClock.adjust(Duration.seconds(11));
          const loop = yield* Effect.forkChild(Freeze.loop("", Duration.seconds(20), 7));
          yield* pass(50);
          expect(loop.pollUnsafe()).toBeUndefined();
          expect(Arr.filter(issue.comments, (c) => c.body.startsWith(LogIssue.LOOP_MARK))).toHaveLength(0);

          issue.failing.delete("GET");
          yield* until(Effect.sync(() => Arr.some(issue.comments, (c) => c.body.startsWith(LogIssue.LOOP_MARK))));
          yield* ending("");
          yield* finished(loop);
        }),
        issue,
      );
    },
  );

  it.effect("scenario: a loop waiting out a rate limit still beats, so status does not read it as dead", () => {
    const github = WorkflowRunsTest.world([otherPr]);

    return law(
      Effect.gen(function* () {
        const dir = yield* home;
        const log = yield* Log;
        const reset = DateTime.add(yield* DateTime.now, { minutes: 10 });
        const loop = yield* started(dir);
        yield* until(Effect.map(tags(dir), (t) => t.includes("limited")));
        const first = yield* log.lastBeat(dir);
        yield* pass(65);
        expect(DateTime.isLessThan(yield* DateTime.now, reset)).toBe(true);
        expect(Option.getOrElse(yield* log.lastBeat(dir), () => "") > Option.getOrElse(first, () => "")).toBe(true);

        yield* ending(dir);
        yield* finished(loop);
      }),
      github,
      { limit: { left: 0, reset: DateTime.makeUnsafe("2026-12-31T00:00:00Z") } },
    );
  });

  it.effect("vector: a loop's start line names its beat, so a reader judges its heartbeat by the loop's own beat", () =>
    law(
      Effect.gen(function* () {
        const dir = yield* home;
        const loop = yield* started(dir, [], Duration.seconds(45));
        expect(Arr.findLast(yield* Level.log(dir), Level.Entry.guards.looping)).toMatchObject({
          _tag: "Some",
          value: { every: 45 },
        });
        yield* ending(dir);
        yield* finished(loop);
      }),
    ),
  );
});
