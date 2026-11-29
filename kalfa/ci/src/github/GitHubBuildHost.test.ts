// R3, G1 to G8 and S1: the GitHub host over a stand-in GitHub held in memory (`GitHubBuildHost.test-support.ts`), which answers in GitHub's own JSON so the
// host's real calls and decoding run. No law waits on real time: the poll runs on the test's clock, and a law moves it by the stand-in's poll. In memory, on
// every pull request.
import { expect, it } from "@effect/vitest";
import * as MemoryLedger from "@kalfa/ledger/memory";
import {
  Array as Arr,
  Cause,
  DateTime,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Predicate,
  Ref,
  Result,
  Schema,
  Stream,
  type Tracer,
} from "effect";
import { TestClock } from "effect/testing";
import { BuildRequest, type BuildId, type Report } from "../Build.ts";
import { BuildHost, type HostBuild, HostEnded, HostRunning } from "../BuildHost.ts";
import * as BuildHostTest from "../BuildHostTest.ts";
import {
  asBuildId,
  buildText,
  ciAttributes,
  eventually,
  failedTag,
  startedValues,
  toClass,
  toCommit,
  toJob,
  toRepository,
  toRequest,
  watching,
} from "../CI.test-support.ts";
import * as CI from "../CI.ts";
import { Read } from "../Read.ts";
import {
  ciBranch,
  commitAt,
  deleteTexture,
  failTexture,
  holdsTexture,
  holdsTroubles,
  hostOver,
  jobsFrom,
  pollScene,
  pollTexture,
  REPOSITORY,
  rerunTexture,
  type Sent,
  SEED,
  hostSettings,
  sinceTexture,
  StandIn,
  type StandInOptions,
  type Trouble,
  standInLayer,
  startTexture,
  WORKFLOW,
} from "./GitHubBuildHost.test-support.ts";
import * as GitHubBuildHost from "./GitHubBuildHost.ts";
import * as Routes from "./Routes.ts";

// G7's poll: the shortest the clock moves by, so the suite's moves each get a poll of their own.
const SUITE_POLL = "1 millis";

/**
 * The GitHub host as the shared laws reach it. The suite waits for a change without moving the clock, and a host that polls reports nothing until the clock
 * moves; so each start and each end moves the clock by one poll, after the host or the stand-in did it, and every reader polls once.
 */
const suiteHost = (held: Parameters<BuildHostTest.Subject<StandIn>["host"]>[0]) =>
  Layer.effect(
    BuildHost,
    Effect.map(BuildHost, (inner) =>
      BuildHost.of({
        ...inner,
        start: (build, commit, jobs) => Effect.andThen(inner.start(build, commit, jobs), TestClock.adjust(SUITE_POLL)),
      }),
    ),
  ).pipe(
    Layer.provide(GitHubBuildHost.layer({ repository: REPOSITORY, settings: hostSettings() })),
    Layer.provideMerge(
      standInLayer({
        held: held.map(String),
        startAs: "in_progress",
        jobs: ["check", "lint", "e2e.0"],
        poll: SUITE_POLL,
      }),
    ),
  );

// G7. Plant: answer holds from the commits held when the layer was made only: H2 red; with `cancels: false` ignored, so the scene still cancels: H3 red.
BuildHostTest.suite(
  "github",
  {
    host: suiteHost,
    hold: (commit) => StandIn.use((standIn) => standIn.hold(commit)),
    end: (build, jobs) =>
      Effect.andThen(
        StandIn.use((standIn) =>
          standIn.move(ciBranch(build), "completed", {
            conclusion: Object.values(jobs).includes("failed") ? "failure" : "success",
            jobs: jobsFrom(jobs),
          }),
        ),
        TestClock.adjust(SUITE_POLL),
      ),
    // Canceling a build is ticket 2165, which takes this field out.
    cancels: false,
  },
  { runs: 100, timeout: 60_000 },
);

// Vitest runs the tests of a file in order, so this one runs after every law the suite call above made.
it("G7 scenario: the suite ran every law it holds to its end on the GitHub host", () => {
  // scenario: the suite's own tally; no generated input says which laws a suite names.
  expect(BuildHostTest.lawsRun("github"), "every law of the shared suite ran to its end on /github").toEqual(
    BuildHostTest.LAWS,
  );
});

// ---- what the host laws share

/** What a branch push sent: the ref. */
const decodeRef = Schema.decodeUnknownSync(Schema.Struct({ ref: Schema.String }));

/** The poll every host law below runs on: the clock moves by it, and each reader then polls once. */
const POLL = "10 seconds";

const tick = TestClock.adjust(POLL);

const RUNS = { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 };

/** The GitHub host over a stand-in on the poll above. */
const world = (
  given: { readonly prefix?: string; readonly pageSize?: number; readonly lookback?: string } & StandInOptions = {},
) => hostOver(hostSettings(given), { ...given, poll: POLL });

/** Whether a request is a poll's list: a list of the workflow's runs with no branch and no `created`. */
const isPoll = (sent: Sent): boolean =>
  sent.route === Routes.ListRuns.route && sent.query["branch"] === undefined && sent.query["created"] === undefined;

const sentTo = (route: string) =>
  StandIn.use((standIn) => Effect.map(standIn.sent, (all) => all.filter((each) => each.route === route)));

const polls = StandIn.use((standIn) => Effect.map(standIn.sent, (all) => all.filter(isPoll).length));

/** A reader of the host's changes that keeps each one it sees, and has set its baseline when this returns. */
const reader = Effect.gen(function* () {
  const host = yield* BuildHost;
  const before = yield* polls;
  const seen = yield* Ref.make<ReadonlyArray<HostBuild>>([]);

  const fiber = yield* Effect.forkChild(
    Stream.runForEach(host.changes, (change) => Ref.update(seen, (all) => [...all, change])),
  );

  yield* eventually(
    Effect.map(polls, (count) => count > before),
    "the reader set its baseline",
  );

  return { seen, fiber };
});

/** A host build as plain words: its tag, its build, its time and, for an ending, each job's verdict. */
const words = (change: HostBuild): string =>
  [
    change._tag,
    change.build,
    DateTime.formatIso(change.at),
    ...(Predicate.isTagged(change, "HostEnded") ? [JSON.stringify(Object.entries(change.jobs).toSorted())] : []),
  ].join(" ");

/** The tag of the error a fiber ended with, `still running` while it runs, and `ended` when it ended well. */
const ending = (exit: Option.Option<Exit.Exit<unknown, unknown>>): string =>
  Option.match(exit, {
    onNone: () => "still running",
    onSome: (each) =>
      Exit.isSuccess(each)
        ? "ended"
        : Result.match(Cause.findError(each.cause), {
            onFailure: () => "a defect",
            onSuccess: (error) => (Predicate.hasProperty(error, "_tag") ? String(error._tag) : "unknown"),
          }),
  });

const buildAt = (word: string, index: number): BuildId => asBuildId(buildText(`${word}.${index}`));

const JOBS: Arr.NonEmptyReadonlyArray<ReturnType<typeof toJob>> = [toJob("check"), toJob("lint"), toJob("e2e.0")];

/** The report a step's verdicts make of the jobs asked. */
const reportFrom = (verdicts: ReadonlyArray<boolean>): Report =>
  Object.fromEntries(JOBS.map((job, index) => [job, verdicts[index] === false ? "failed" : "passed"] as const));

// G1. Plant: answer false on a 500: (i) red; read the commit through a branch of its name, so a commit on a candidate ref alone is not held: (h) red.
it.effect.prop(
  "G1 holds: true exactly for a commit the stand-in holds, on a branch or a candidate ref alone; 404 and 422 are false; every other answer fails HostError, with the reason's tag as the span's error.type",
  { drawn: holdsTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const onBranch = toCommit(commitAt(drawn.pool, 1));
      const onCandidate = toCommit(commitAt(drawn.pool, 2));
      const onNone = toCommit(commitAt(drawn.pool, 3));

      const order = holdsTroubles
        .map((each, index) => ({ each, rank: drawn.order[index] ?? 0 }))
        .toSorted((a, b) => a.rank - b.rank)
        .map(({ each }) => each);

      const watch = yield* watching;

      const seen = yield* Effect.gen(function* () {
        const host = yield* BuildHost;
        const standIn = yield* StandIn;

        yield* standIn.hold(onBranch, `refs/heads/${drawn.word}`);
        yield* standIn.hold(onCandidate, "refs/kalfa/candidates/7");

        const plain = yield* Effect.forEach([onBranch, onCandidate, onNone], (commit) => host.holds(commit), {
          concurrency: 1,
        });

        const troubled = [];

        for (const each of order) {
          yield* standIn.fail(Routes.GetCommit.route, each.trouble);
          troubled.push({ each, exit: yield* Effect.exit(host.holds(onBranch)) });
        }

        return { plain, troubled };
      }).pipe(Effect.provide(world()), Effect.withTracer(watch.tracer));

      expect(
        seen.plain,
        "(h) a commit on a branch and one on a candidate ref alone are held, one on no ref is not",
      ).toEqual([true, true, false]);

      const spans = watch.spans.filter((span) => span.name === "ci.github.holds").slice(3);

      for (const [index, { each, exit }] of seen.troubled.entries()) {
        if (each.answer === false) {
          expect(Exit.isSuccess(exit) ? exit.value : "failed", `(i) ${each.label} is false`).toBe(false);
        } else {
          expect(
            Exit.isFailure(exit) ? failedTag(Arr.getUnsafe(spans, index)) : "answered",
            `(i) ${each.label} fails HostError`,
          ).toBe("HostError");
          expect(
            ciAttributes(Arr.getUnsafe(spans, index))["error.type"],
            `(i) ${each.label} names its reason on the span`,
          ).toBe(each.answer);
        }
      }
    }),
  RUNS,
);

// G2. Plant: read no 422 when making the ref, so a start at once fails: (j) red; make the ref without listing runs first: (k) red; treat every 422 as
// found: (l) red; compare no commit on a found branch: (k) red; take any run the list gives as the build's (no branch name check): (j) red; list runs of
// every event when looking for the build's: (k) red.
it.effect.prop(
  "G2 find or start: after start of one build 1 to 5 times in turn and another at once, the stand-in holds one branch and one run for each; a branch at the same commit is found; at another commit fails HostError and moves nothing; a deleted branch whose run is kept is found and not made again; a run on another branch or of another event is never the build's; a refused push fails HostError",
  { drawn: startTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const commit = toCommit(commitAt(drawn.pool, 1));
      const other = toCommit(commitAt(drawn.pool, 2));
      const inTurn = buildAt(drawn.word, 0);
      const atOnce = buildAt(drawn.word, 1);
      const same = buildAt(drawn.word, 2);
      const moved = buildAt(drawn.word, 3);
      const deleted = buildAt(drawn.word, 4);
      const refused = buildAt(drawn.word, 5);
      const pushOnly = buildAt(drawn.word, 6);

      const seen = yield* Effect.gen(function* () {
        const host = yield* BuildHost;
        const standIn = yield* StandIn;
        const at = DateTime.toEpochMillis(yield* DateTime.now);

        const elsewhere = (event: string, branch: string) =>
          standIn.add({
            event,
            workflow: WORKFLOW,
            head_branch: branch,
            head_sha: commit,
            status: "in_progress",
            conclusion: null,
            created: at,
            updated: at,
            started: at,
            attempt: 1,
          });

        // The stand-in answers every branch's runs, whatever branch the host asks for: a run of the same workflow on another branch, and one of
        // another event on the CI branch of a build not started yet.
        yield* elsewhere("push", `feature/${drawn.word}`);
        yield* elsewhere("create", ciBranch(pushOnly));

        for (let index = 0; index < drawn.inTurn; index += 1) {
          yield* host.start(inTurn, commit, JOBS);
        }

        yield* Effect.all(
          Array.from({ length: drawn.atOnce }, () => host.start(atOnce, commit, JOBS)),
          { concurrency: "unbounded" },
        );

        yield* standIn.ref(`refs/heads/${ciBranch(same)}`, commit);
        const sameExit = yield* Effect.exit(host.start(same, commit, JOBS));

        yield* standIn.ref(`refs/heads/${ciBranch(moved)}`, other);
        const movedExit = yield* Effect.exit(host.start(moved, commit, JOBS));

        yield* host.start(deleted, commit, JOBS);
        yield* standIn.ref(`refs/heads/${ciBranch(deleted)}`, undefined);
        const deletedExit = yield* Effect.exit(host.start(deleted, commit, JOBS));

        yield* host.start(pushOnly, commit, JOBS);

        yield* standIn.refuseRefs(true);
        const refusedExit = yield* Effect.exit(host.start(refused, commit, JOBS));

        return {
          refs: yield* standIn.refs,
          runs: yield* standIn.runs,
          made: (yield* sentTo(Routes.CreateRef.route)).map((each) => decodeRef(each.body).ref),
          exits: { sameExit, movedExit, deletedExit, refusedExit },
        };
      }).pipe(Effect.provide(world({ held: [commit, other], branchFilter: "ignored" })));

      const runsOn = (build: BuildId) =>
        seen.runs.filter((run) => run.head_branch === ciBranch(build) && run.event === "push").length;

      const refFor = (build: BuildId) => seen.refs.get(`refs/heads/${ciBranch(build)}`);

      for (const build of [inTurn, atOnce]) {
        expect(refFor(build), `(j) ${build} has one branch, at its commit`).toBe(commit);
        expect(runsOn(build), `(j) and one run`).toBe(1);
      }

      expect(Exit.isSuccess(seen.exits.sameExit), "(k) a branch of CI's at the same commit is found").toBe(true);
      expect(runsOn(same), "(k) and no run is started for it").toBe(0);
      expect(Exit.isFailure(seen.exits.movedExit), "(k) a branch of CI's at another commit fails").toBe(true);
      expect(refFor(moved), "(k) and stays where it was").toBe(other);
      expect(Exit.isSuccess(seen.exits.deletedExit), "(k) a deleted branch whose run is kept is found").toBe(true);
      expect(
        seen.made.filter((ref) => ref === `refs/heads/${ciBranch(deleted)}`).length,
        "(k) and is not made again",
      ).toBe(1);
      expect(refFor(deleted), "(k) so it stays deleted").toBe(undefined);
      expect(refFor(pushOnly), "(k) a run of another event on CI's branch is not the build: its branch is made").toBe(
        commit,
      );
      expect(runsOn(pushOnly), "(k) and its push run started").toBe(1);
      expect(Exit.isFailure(seen.exits.refusedExit), "(l) a push GitHub refuses for another reason fails").toBe(true);
      expect(refFor(refused), "(l) and makes no branch").toBe(undefined);
    }),
  RUNS,
);

// G3. Plant: report every run each poll: (m) red; replay the first poll's runs to a late subscriber: (n) red; read a run on any branch as CI's: (m) red;
// compare a running build by its time, so a run sent with no run_started_at is reported again when only updated_at moves: (m) red.
it.effect.prop(
  "G3 changes: each change after the subscriber joined is reported once, in order; an unchanged poll and a change of updated_at alone report nothing new, whether GitHub sends run_started_at or not; runs on other branches or events are never reported; a run seen before joining is not replayed",
  { drawn: pollTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const scene = pollScene(drawn);
      const commit = toCommit(commitAt(drawn.pool, 1));

      // The scene once as GitHub sends a run's start time, and once as it sends none.
      for (const sendsStart of [true, false]) {
        const seen = yield* Effect.gen(function* () {
          const host = yield* BuildHost;
          const standIn = yield* StandIn;
          const state = new Map<BuildId, "queued" | "running" | "ended">();
          const expected: Array<string> = [];
          let made = 0;

          let watcher:
            | { readonly seen: Ref.Ref<ReadonlyArray<HostBuild>>; readonly fiber: Fiber.Fiber<void, unknown> }
            | undefined;

          const some = (wanted: "queued" | "running", pick: number): BuildId | undefined => {
            const all = [...state].flatMap(([build, now]) => (now === wanted ? [build] : []));

            return all[pick % Math.max(1, all.length)];
          };

          for (const [index, step] of scene.steps.entries()) {
            if (index === scene.join) {
              watcher = yield* reader;
            }

            const pick = drawn.steps[index - 2]?.pick ?? 0;
            const queued = some("queued", pick);
            const running = some("running", pick);
            const at = yield* DateTime.now;
            const joined = watcher !== undefined;

            if (step.kind === "run" && queued !== undefined) {
              yield* standIn.move(ciBranch(queued), "in_progress");
              state.set(queued, "running");

              if (joined) {
                expected.push(words(new HostRunning({ build: queued, at })));
              }
            } else if (step.kind === "end" && running !== undefined) {
              const report = reportFrom(step.verdicts);
              yield* standIn.move(ciBranch(running), "completed", {
                conclusion: step.conclusion,
                jobs: jobsFrom(report),
              });
              state.set(running, "ended");

              if (joined) {
                expected.push(words(new HostEnded({ build: running, at, jobs: report })));
              }
            } else if (step.kind === "touch" && running !== undefined) {
              yield* standIn.touch(ciBranch(running));
            } else if (step.kind === "nothing") {
              // An unchanged poll.
            } else if (step.kind === "elsewhere") {
              yield* standIn.add({
                event: step.place === "branch" ? "push" : "create",
                workflow: WORKFLOW,
                head_branch:
                  step.place === "branch" ? `feature/${drawn.word}` : ciBranch(buildAt(drawn.word, 900 + index)),
                head_sha: commit,
                status: "in_progress",
                conclusion: null,
                created: DateTime.toEpochMillis(at),
                updated: DateTime.toEpochMillis(at),
                started: DateTime.toEpochMillis(at),
                attempt: 1,
              });
            } else {
              const build = buildAt(drawn.word, made);
              made += 1;
              yield* standIn.hold(commit);
              yield* host.start(build, commit, JOBS);
              state.set(build, "queued");
            }

            yield* tick;
          }

          yield* tick;
          const all = watcher === undefined ? [] : yield* Ref.get(watcher.seen);

          if (watcher !== undefined) {
            yield* Fiber.interrupt(watcher.fiber);
          }

          return { all, expected };
        }).pipe(Effect.provide(world({ startAs: "queued", jobs: ["check", "lint", "e2e.0"], sendsStart })));

        expect(scene.join, "(n) the subscriber joins after a run is already there").toBeGreaterThanOrEqual(2);
        expect(
          seen.all.map(words),
          `(m) each change after it joined, once, in order, and nothing else${sendsStart ? "" : ", with no run_started_at"}`,
        ).toEqual(seen.expected);
      }
    }),
  RUNS,
);

// G4. Plant: fail the stream on a 500: (o) red; ask a 404 again for ever: (o) red; ask again before a rate limit's `until`: (o) red.
it.effect.prop(
  "G4 a failed poll: a 500 or a dropped connection waits one poll and asks again, and the stream goes on; a rate limit waits until its until; a 404 or an answer that does not decode fails the stream with HostError",
  { drawn: failTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const commit = toCommit(commitAt(drawn.pool, 1));
      const watch = yield* watching;

      const seen = yield* Effect.gen(function* () {
        const host = yield* BuildHost;
        const standIn = yield* StandIn;
        const watcher = yield* reader;
        const passing: Array<{ readonly label: string; readonly reported: boolean }> = [];
        let made = 0;

        // After each failure GitHub may get over, a build starts; it is reported once the poll asks again, and the stream still runs.
        const startOne = Effect.gen(function* () {
          const build = buildAt(drawn.word, made);
          made += 1;
          yield* host.start(build, commit, JOBS);

          return build;
        });

        const reported = (build: BuildId) =>
          Effect.map(Ref.get(watcher.seen), (all) => all.some((each) => each.build === build));

        for (const [label, trouble] of [
          ["a 500", { kind: "status", status: 500 }],
          ["a dropped connection", { kind: "drop" }],
        ] as const) {
          yield* standIn.fail(Routes.ListRuns.route, trouble);
          yield* tick;
          const build = yield* startOne;
          yield* tick;
          passing.push({ label, reported: yield* reported(build) });
        }

        const limitedAt = DateTime.toEpochMillis(yield* DateTime.now) + 10_000;
        const until = limitedAt + drawn.limitPolls * 10_000 + 3_000;
        // The build starts first, so the next list GitHub is asked for is the poll's.
        const limited = yield* startOne;
        yield* standIn.fail(Routes.ListRuns.route, { kind: "limit", until });

        for (let index = 0; index <= drawn.limitPolls + 2; index += 1) {
          yield* tick;
        }

        const after = (yield* standIn.sent)
          .filter((each) => isPoll(each) && each.at > limitedAt)
          .map((each) => each.at);

        const limitReported = yield* reported(limited);
        const alive = ending(Option.fromUndefinedOr(watcher.fiber.pollUnsafe()));
        yield* Fiber.interrupt(watcher.fiber);

        const ended: Array<{ readonly label: string; readonly end: string }> = [];

        for (const [label, trouble] of [
          ["a 404", { kind: "status", status: 404 }],
          ["an answer that does not decode", { kind: "garbled" }],
        ] as const) {
          const each = yield* reader;
          yield* standIn.fail(Routes.ListRuns.route, trouble);
          yield* tick;
          ended.push({ label, end: ending(Option.fromUndefinedOr(each.fiber.pollUnsafe())) });
          yield* Fiber.interrupt(each.fiber);
        }

        return { passing, after, until, limitReported, alive, ended };
      }).pipe(Effect.provide(world({ startAs: "in_progress", held: [commit] })), Effect.withTracer(watch.tracer));

      for (const each of seen.passing) {
        expect(each.reported, `(o) after ${each.label} the poll asks again and reports the next change`).toBe(true);
      }

      expect(
        seen.after.every((at) => at >= seen.until),
        "(o) after a rate limit no poll asks before its until",
      ).toBe(true);
      expect(seen.after.length, "(o) and the poll asks again after it").toBeGreaterThan(0);
      expect(seen.limitReported, "(o) and reports what changed meanwhile").toBe(true);
      expect(seen.alive, "(o) the stream still runs after every failure GitHub may get over").toBe("still running");

      for (const each of seen.ended) {
        expect(each.end, `(o) ${each.label} fails the stream with HostError`).toBe("HostError");
      }

      const failedPolls = watch.spans.filter(
        (span) => span.name === "ci.github.list" && failedTag(span) === "HostError",
      );

      expect(
        failedPolls.map((span) => ciAttributes(span)["error.type"]).toSorted(),
        "(o) each names its reason on its poll's span",
      ).toEqual(["ClientError", "Undecodable"]);
    }),
  RUNS,
);

// G9. Plant: set the baseline at the first poll that answers, and not at the time the reader joined, so a build started, or started and ended, while the
// first poll failed is never reported: (o) red; compare GitHub's whole-second updated_at with the join time to the millisecond for a build this host
// started (d6c1fde's rule), so a build started in the second the reader joined is lost: (o) red.
it.effect.prop(
  "G9 a failed first poll: after a 500, a dropped connection or a rate limit on a reader's first poll, a build started, or started and ended, before the next poll that answers is reported as it is then, and one GitHub answered in between was reported then too",
  { drawn: failTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const commit = toCommit(commitAt(drawn.pool, 1));

      // Each failure GitHub may get over, as the stand-in gives it on the first poll: a rate limit lasts until `until`.
      const troubles: ReadonlyArray<{
        readonly label: string;
        readonly limited: boolean;
        readonly give: (until: number) => Trouble;
      }> = [
        { label: "a 500", limited: false, give: () => ({ kind: "status", status: 500 }) },
        { label: "a dropped connection", limited: false, give: () => ({ kind: "drop" }) },
        { label: "a rate limit", limited: true, give: (until) => ({ kind: "limit", until }) },
      ];

      const patterns = ["a start", "a start and an end", "a start, a poll and an end"] as const;

      const seen: Array<{
        readonly label: string;
        readonly got: ReadonlyArray<string>;
        readonly want: ReadonlyArray<string>;
      }> = [];

      for (const trouble of troubles) {
        for (const pattern of patterns) {
          const build = buildAt(drawn.word, 0);

          const got = yield* Effect.gen(function* () {
            const host = yield* BuildHost;
            const standIn = yield* StandIn;
            const until = DateTime.toEpochMillis(yield* DateTime.now) + drawn.limitPolls * 10_000 + 3_000;

            yield* standIn.fail(Routes.ListRuns.route, trouble.give(until));
            // The reader joins inside a second, and the build starts in that same second.
            yield* TestClock.adjust(drawn.joinMillis);
            const watcher = yield* reader;

            yield* host.start(build, commit, JOBS);

            if (pattern === "a start, a poll and an end") {
              yield* tick;
            }

            if (pattern !== "a start") {
              yield* standIn.move(ciBranch(build), "completed", {
                conclusion: "success",
                jobs: jobsFrom(reportFrom([true, true, true])),
              });
            }

            for (let index = 0; index <= drawn.limitPolls + 2; index += 1) {
              yield* tick;
            }

            const all = yield* Ref.get(watcher.seen);
            yield* Fiber.interrupt(watcher.fiber);

            return all.filter((change) => change.build === build).map((change) => change._tag);
          }).pipe(Effect.provide(world({ startAs: "in_progress", held: [commit] })));

          const want =
            pattern === "a start"
              ? ["HostRunning"]
              : pattern === "a start and an end" || trouble.limited
                ? ["HostEnded"]
                : ["HostRunning", "HostEnded"];

          seen.push({ label: `${trouble.label}, then ${pattern}`, got, want });
        }
      }

      for (const each of seen) {
        expect(each.got, `(o) ${each.label}: reported as it was at each poll that answered`).toEqual(each.want);
      }
    }),
  RUNS,
);

// G5. Plant: compare updated_at with `>`: (p) red; read only the first page: (p) red; list runs of every event: (p) red.
it.effect.prop(
  "G5 list: list(since) gives each of CI's runs updated at or after since once, across pages, and none created before since minus the look-back, on another branch or of another event; the query sent carries created and per_page from the settings",
  { drawn: sinceTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const commit = commitAt(drawn.pool, 1);
      const sinceMillis = 10 * 24 * 3600 * 1000;
      const lookback = drawn.hours * 3600 * 1000;
      const offset = (index: number) => (drawn.offsets[index] ?? 1) * 1000;

      // The plan's class (p), by kind: where each run was created and when it last changed, and whether list gives it.
      const kinds = [
        { created: sinceMillis - lookback - offset(0), updated: sinceMillis + offset(1), ours: true, given: false },
        { created: sinceMillis - lookback + offset(2), updated: sinceMillis - offset(3), ours: true, given: false },
        { created: sinceMillis - lookback + offset(4), updated: sinceMillis, ours: true, given: true },
        { created: sinceMillis - lookback + offset(5), updated: sinceMillis + offset(0), ours: true, given: true },
        { created: sinceMillis + offset(1), updated: sinceMillis + offset(1) + offset(2), ours: true, given: true },
        { created: sinceMillis - offset(3), updated: sinceMillis + offset(4), ours: false, given: false },
        // A run of another event on CI's branch, in the window: never the build.
        {
          created: sinceMillis - offset(5),
          updated: sinceMillis + offset(2),
          ours: true,
          given: false,
          event: "create",
        },
      ];

      const seen = yield* Effect.gen(function* () {
        const host = yield* BuildHost;
        const standIn = yield* StandIn;
        const wanted: Array<BuildId> = [];
        let made = 0;

        for (const [index, kind] of kinds.entries()) {
          for (let count = 0; count < (drawn.counts[index] ?? 1); count += 1) {
            const build = buildAt(drawn.word, made);
            made += 1;

            if (kind.given) {
              wanted.push(build);
            }

            yield* standIn.add({
              event: "event" in kind ? kind.event : "push",
              workflow: WORKFLOW,
              head_branch: kind.ours ? ciBranch(build) : `feature/${drawn.word}-${made}`,
              head_sha: commit,
              status: "completed",
              conclusion: "success",
              created: kind.created,
              updated: kind.updated,
              started: kind.created,
              attempt: 1,
              jobs: [{ name: "ci-required", conclusion: "success" }],
            });
          }
        }

        yield* TestClock.setTime(sinceMillis + 4 * 3600 * 1000);
        const listed = yield* host.list(DateTime.makeUnsafe(sinceMillis));

        return {
          wanted,
          listed,
          asked: (yield* sentTo(Routes.ListRuns.route)).filter((each) => each.query["created"] !== undefined),
        };
      }).pipe(Effect.provide(world({ pageSize: drawn.pageSize, lookback: `${drawn.hours} hours` })));

      expect(
        seen.listed.map((each) => each.build).toSorted(),
        "(p) each run updated at or after since, created after since minus the look-back, once",
      ).toEqual(seen.wanted.toSorted());
      expect(
        seen.listed.every((each) => Predicate.isTagged(each, "HostEnded")),
        "(p) each as it is now",
      ).toBe(true);
      expect(seen.asked.length, "(p) more than one page was read").toBeGreaterThan(1);

      for (const each of seen.asked) {
        expect(each.query["created"], "the query asks for runs created since since minus the look-back").toBe(
          `>=${new Date(sinceMillis - lookback).toISOString().replace(".000Z", "Z")}`,
        );
        expect(Number(each.query["per_page"]), "with the page size of the settings").toBe(drawn.pageSize);
      }
    }),
  RUNS,
);

// G6. Plant: delete in the same poll that reports the ending: (q) red; fail the stream on a 500 delete: (q) red.
it.effect.prop(
  "G6 the delete: a build's branch is deleted at the poll after its ending was reported, never before; 404 and 422 are done; a 500 is tried again next poll and never fails changes",
  { drawn: deleteTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const commit = toCommit(commitAt(drawn.pool, 1));

      const classes = [
        { label: "a 204 after an ending", trouble: undefined, canceled: false, tries: 1 },
        { label: "a 204 after a cancel", trouble: undefined, canceled: true, tries: 1 },
        { label: "a 404", trouble: { kind: "status", status: 404 } as const, canceled: false, tries: 1 },
        { label: "a 422", trouble: { kind: "status", status: 422 } as const, canceled: false, tries: 1 },
        { label: "a 500", trouble: { kind: "status", status: 500 } as const, canceled: false, tries: 2 },
      ];

      const order = drawn.canceledFirst
        ? [Arr.getUnsafe(classes, 1), ...classes.filter((_, index) => index !== 1)]
        : classes;

      const seen = yield* Effect.gen(function* () {
        const host = yield* BuildHost;
        const standIn = yield* StandIn;
        const watcher = yield* reader;

        const checks: Array<{
          readonly label: string;
          readonly reported: boolean;
          readonly early: number;
          readonly once: number;
          readonly later: number;
          readonly tries: number;
        }> = [];

        for (const [index, each] of order.entries()) {
          const build = buildAt(drawn.word, index);
          const ref = `heads/${ciBranch(build)}`;

          const deletes = Effect.map(
            sentTo(Routes.DeleteRef.route),
            (all) => all.filter((sent) => sent.params["ref"] === ref).length,
          );

          yield* host.start(build, commit, JOBS);
          yield* tick;

          if (each.trouble !== undefined) {
            yield* standIn.fail(Routes.DeleteRef.route, each.trouble);
          }

          yield* standIn.move(
            ciBranch(build),
            "completed",
            each.canceled
              ? { conclusion: "cancelled", jobs: [{ name: "check", conclusion: "cancelled" }] }
              : { conclusion: "success", jobs: jobsFrom(reportFrom([true, true, true])) },
          );
          yield* tick;

          const reported = (yield* Ref.get(watcher.seen)).some(
            (change) => change.build === build && !Predicate.isTagged(change, "HostRunning"),
          );

          const early = yield* deletes;
          yield* tick;
          const once = yield* deletes;
          yield* tick;
          yield* tick;
          checks.push({ label: each.label, reported, early, once, later: yield* deletes, tries: each.tries });
        }

        return { checks, alive: ending(Option.fromUndefinedOr(watcher.fiber.pollUnsafe())), refs: yield* standIn.refs };
      }).pipe(Effect.provide(world({ startAs: "in_progress", held: [commit] })));

      for (const each of seen.checks) {
        expect(each.reported, `(q) ${each.label}: the ending is reported`).toBe(true);
        expect(each.early, `(q) ${each.label}: no delete at the poll that reports it`).toBe(0);
        expect(each.once, `(q) ${each.label}: one delete at the poll after`).toBe(1);
        expect(
          each.later,
          `(q) ${each.label}: and ${each.tries === 1 ? "none again" : "one again at the next poll"}`,
        ).toBe(each.tries);
      }

      expect(seen.alive, "(q) no delete fails changes").toBe("still running");
      expect(
        [...seen.refs.keys()].filter((name) => name.startsWith("refs/heads/")),
        "(q) every branch deleted at a 204, and the 500's tried again",
      ).toEqual(
        order.flatMap((each, index) =>
          each.trouble?.status === 404 || each.trouble?.status === 422
            ? [`refs/heads/${ciBranch(buildAt(drawn.word, index))}`]
            : [],
        ),
      );
    }),
  RUNS,
);

/** CI over this host on a stand-in, and the memory Ledger: one counting job, `ci-required`, one slot. */
const ciWorld = (held: ReadonlyArray<string>) =>
  Effect.map(
    startedValues({ classes: ["land"], slots: 1, jobs: [{ name: "ci-required", counts: true }], conflicts: 3 }),
    (values) =>
      CI.layer(values, toRepository("kamp-us/tea-fabrika")).pipe(
        Layer.provideMerge(MemoryLedger.layer()),
        Layer.provideMerge(world({ held, startAs: "in_progress", jobs: ["ci-required", "next (1)"] })),
      ),
  );

const ask = (commit: string, request: string) =>
  CI.CI.use((ci) =>
    ci.request(new BuildRequest({ commit: toCommit(commit), class: toClass("land") }), toRequest(request)),
  );

const stands = (build: BuildId) => CI.CI.use((ci) => Effect.map(ci.get(Read.build(build)), (now) => now._tag));

// R3. Plant: take the newest attempt's ending over the first, so CI keeps the re-run's: (g) red.
it.effect.prop(
  "R3 re-runs: a run with run_attempt 2 is read as any run, and CI keeps the first ending, and reads the next build's ending after it",
  { drawn: rerunTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const commit = commitAt(drawn.pool, 1);

      const ending = (passed: boolean) => ({
        conclusion: passed ? "success" : "failure",
        jobs: [{ name: "ci-required", conclusion: passed ? "success" : "failure" }],
      });

      const layer = yield* ciWorld([commit]);

      const seen = yield* Effect.gen(function* () {
        const standIn = yield* StandIn;
        const first = yield* ask(commit, `${drawn.word}.one`);
        yield* tick;
        yield* standIn.move(ciBranch(first), "completed", ending(drawn.firstPassed));
        yield* tick;
        yield* eventually(
          Effect.map(stands(first), (tag) => tag !== "Running"),
          "CI reads the first ending",
        );
        const before = yield* stands(first);

        yield* standIn.rerun(ciBranch(first), ending(!drawn.firstPassed));
        yield* tick;
        yield* tick;
        const reread = (yield* standIn.runs).find((run) => run.head_branch === ciBranch(first));
        const after = yield* stands(first);

        const second = yield* ask(commit, `${drawn.word}.two`);
        yield* tick;
        yield* standIn.move(ciBranch(second), "completed", ending(true));
        yield* tick;
        yield* eventually(
          Effect.map(stands(second), (tag) => tag === "Passed"),
          "CI reads the next build's ending",
        );

        return { before, after, attempt: reread?.attempt };
      }).pipe(Effect.provide(layer));

      const firstTag = drawn.firstPassed ? "Passed" : "Failed";
      expect(seen.attempt, "(g) GitHub ran the build again").toBe(2);
      expect(seen.before, "(g) CI read the first ending").toBe(firstTag);
      expect(seen.after, "(g) and keeps it after the re-run ended otherwise").toBe(firstTag);
    }),
  { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 },
);

// G8. Plant: post a check run for the build: red (the stand-in holds no check-run route, so it dies).
it.effect(
  "G8 scenario: CI over the GitHub host builds a commit held only on a candidate ref by making its branch, and answers Passed when the run's ci-required passed; no check run is made",
  () =>
    // scenario: one request, by hand, on the stand-in: the whole path once, from CI's ask to its answer; the laws above draw each class of it.
    Effect.gen(function* () {
      const commit = commitAt("0123456789abcdef".repeat(3), 41);
      const layer = yield* ciWorld([commit]);

      const seen = yield* Effect.gen(function* () {
        const standIn = yield* StandIn;
        const build = yield* ask(commit, "land-41");
        const refs = yield* standIn.refs;
        yield* tick;
        yield* standIn.move(ciBranch(build), "completed", {
          conclusion: "success",
          jobs: [
            { name: "ci-required", conclusion: "success" },
            { name: "next (1)", conclusion: "success" },
          ],
        });
        yield* tick;
        yield* eventually(
          Effect.map(stands(build), (tag) => tag === "Passed"),
          "CI answers Passed",
        );
        const answer = yield* CI.CI.use((ci) => ci.get(Read.build(build)));

        return { build, refs, answer, sent: yield* standIn.sent };
      }).pipe(Effect.provide(layer));

      expect(seen.refs.get(`refs/heads/${ciBranch(seen.build)}`), "the build's branch is made at the commit").toBe(
        commit,
      );
      expect(
        [...seen.refs]
          .filter(([, sha]) => sha === commit)
          .map(([name]) => name)
          .toSorted(),
        "which was held only on a candidate ref",
      ).toEqual([`refs/heads/${ciBranch(seen.build)}`, "refs/kalfa/candidates/0"]);
      expect(seen.answer._tag, "CI answers Passed").toBe("Passed");
      expect(
        Predicate.isTagged(seen.answer, "Passed") ? seen.answer.jobs : undefined,
        "with the job asked, and no job not asked",
      ).toEqual({
        "ci-required": "passed",
      });
      expect(
        seen.sent.filter((each) => each.route.includes("check-runs") && each.route.startsWith("POST")),
        "no check run is made",
      ).toEqual([]);
    }),
);

/** The attribute keys each span of the host has, by its name (the plan's Spans table). */
const SPAN_KEYS: Readonly<Record<string, ReadonlyArray<string>>> = {
  "ci.github.holds": ["vcs.ref.head.revision"],
  "ci.github.start": ["cicd.pipeline.run.id", "kalfa.ci.github.found", "vcs.ref.head.name", "vcs.ref.head.revision"],
  "ci.github.list": ["kalfa.ci.github.reported", "kalfa.ci.github.runs"],
  "ci.github.delete": ["cicd.pipeline.run.id", "vcs.ref.head.name"],
};

// S1. Plant: put the branch name in ci.github.list: red; name the start span ci.github.begin: red.
it.effect.prop(
  "S1 spans: each host step makes its span from the Spans table with exactly those keys; github.call spans are its children; no attribute holds a job list, an annotation or a setting value",
  { drawn: startTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const commit = toCommit(commitAt(drawn.pool, 1));
      const other = toCommit(commitAt(drawn.pool, 2));
      const fresh = buildAt(drawn.word, 0);
      const made = buildAt(drawn.word, 1);
      const note = `The run was canceled by @${drawn.word}.`;
      const watch = yield* watching;

      yield* Effect.gen(function* () {
        const host = yield* BuildHost;
        const standIn = yield* StandIn;
        const watcher = yield* reader;

        yield* host.holds(commit);
        yield* host.holds(other);

        for (let index = 0; index < drawn.inTurn; index += 1) {
          yield* host.start(fresh, commit, JOBS);
        }

        yield* standIn.ref(`refs/heads/${ciBranch(made)}`, commit);
        yield* host.start(made, commit, JOBS);
        yield* tick;
        yield* standIn.move(ciBranch(fresh), "completed", {
          conclusion: "cancelled",
          jobs: [
            { name: "check", conclusion: "cancelled", notes: [note] },
            { name: "lint", conclusion: "success" },
          ],
        });
        yield* tick;
        yield* tick;
        yield* host.list(DateTime.makeUnsafe(0));
        yield* Fiber.interrupt(watcher.fiber);
      }).pipe(Effect.provide(world({ startAs: "in_progress", held: [commit] })), Effect.withTracer(watch.tracer));

      const ours = watch.spans.filter((span) => span.name.startsWith("ci.github"));

      expect(
        ours.every((span) => Object.hasOwn(SPAN_KEYS, span.name)),
        "each host span has a name of the table",
      ).toBe(true);
      expect([...new Set(ours.map((span) => span.name))].toSorted(), "and every step made one").toEqual(
        Object.keys(SPAN_KEYS).toSorted(),
      );

      for (const span of ours) {
        expect(Object.keys(ciAttributes(span)).toSorted(), `${span.name} has exactly its keys`).toEqual(
          SPAN_KEYS[span.name],
        );

        for (const value of Object.values(ciAttributes(span)).map(String)) {
          for (const secret of [WORKFLOW, "6 hours", note, ...JOBS, JSON.stringify(JOBS)]) {
            expect(value.includes(secret), `${span.name} holds no ${secret}`).toBe(false);
          }
        }
      }

      const host = (span: Tracer.AnySpan): boolean =>
        Predicate.isTagged(span, "Span") &&
        (span.name.startsWith("ci.github") || Option.match(span.parent, { onNone: () => false, onSome: host }));

      const calls = watch.spans.filter((span) => span.name === "github.call");
      expect(calls.length, "the host called GitHub").toBeGreaterThan(0);
      expect(
        calls.every((span) => Option.match(span.parent, { onNone: () => false, onSome: host })),
        "every github.call span is under a host span",
      ).toBe(true);
    }),
  RUNS,
);
