import { expect, it } from "@effect/vitest";
// G3, G4, G6, G9, G12, G13 and G14: the GitHub host's changes, over the stand-in GitHub of `GitHubBuildHost.test-support.ts`: what a reader is told
// after it joined (in the join's own second too), how a poll that failed is asked again, and when CI's branch is deleted. No law waits on real time: the poll and the client's waits run on the test's clock. In memory, on every pull request.
import * as GitHub from "@kalfa/github";
import { Array as Arr, DateTime, Effect, Fiber, Option, Predicate, Ref } from "effect";
import { TestClock } from "effect/testing";

import type { BuildId } from "../Build.ts";
import { toCommit } from "../BuildHost.test-support.ts";
import { BuildHost, type HostBuild, HostEnded, HostRunning } from "../BuildHost.ts";
import { ciAttributes, failedTag, watching } from "../CI.test-support.ts";
import {
  buildAt,
  ciBranch,
  commitAt,
  deleteTexture,
  ending,
  failTexture,
  isoText,
  isPoll,
  JOBS,
  jobsFrom,
  joinSecondTexture,
  LONGEST_WAIT_MILLIS,
  pollScene,
  pollTexture,
  reader,
  repeatTexture,
  reportFrom,
  RUNNING_POLLS,
  RUNS,
  runningTexture,
  sentTo,
  StandIn,
  tick,
  type Trouble,
  WORKFLOW,
  words,
  world,
} from "./GitHubBuildHost.test-support.ts";
import * as Routes from "./Routes.ts";

// G3. Plant: report every run each poll: (m) red; replay the first poll's runs to a late subscriber: (n) red; read a run on any branch as CI's: (m) red;
// date a running run by updated_at when there is no run_started_at, so a touch moves its time and it is reported again: (m) red.
it.effect.prop(
  "G3 changes: each change after the subscriber joined is reported once, in order, a running build at its build's start; an unchanged poll and a change of updated_at alone report nothing new, whether GitHub sends run_started_at or not; runs on other branches or events are never reported; a run seen before joining is not replayed",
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
          // When each build started: GitHub's start of a first attempt is its run's creation.
          const startedAt = new Map<BuildId, DateTime.Utc>();
          const expected: Array<string> = [];
          let made = 0;

          let watcher:
            | {
                readonly seen: Ref.Ref<ReadonlyArray<HostBuild>>;
                readonly fiber: Fiber.Fiber<void, unknown>;
              }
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
                expected.push(
                  words(new HostRunning({ build: queued, at: startedAt.get(queued) ?? at })),
                );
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
                  step.place === "branch"
                    ? `feature/${drawn.word}`
                    : ciBranch(buildAt(drawn.word, 900 + index)),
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
              startedAt.set(build, at);
            }

            yield* tick;
          }

          yield* tick;
          const all = watcher === undefined ? [] : yield* Ref.get(watcher.seen);

          if (watcher !== undefined) {
            yield* Fiber.interrupt(watcher.fiber);
          }

          return { all, expected };
        }).pipe(
          Effect.provide(
            world({ startAs: "queued", jobs: ["check", "lint", "e2e.0"], sendsStart }),
          ),
        );

        expect(
          scene.join,
          "(n) the subscriber joins after a run is already there",
        ).toBeGreaterThanOrEqual(2);
        expect(
          seen.all.map(words),
          `(m) each change after it joined, once, in order, and nothing else${sendsStart ? "" : ", with no run_started_at"}`,
        ).toEqual(seen.expected);
      }
    }),
  RUNS,
);

/** A time on the test's clock rounded up to the whole second, as GitHub writes a rate limit's reset. */
const wholeSecond = (millis: number): number => Math.ceil(millis / 1000) * 1000;

// G4. Plant: fail the stream on a 500: (o) red; ask a 404 again for ever: (o) red; ask again before a rate limit's `until`: (o) red; fail the stream on
// a LoginFailed over an outage: (o) red.
it.effect.prop(
  "G4 a failed poll: a 500, a dropped connection, or a failed login over an outage waits one poll and asks again, and the stream goes on; a rate limit the client waits out reports as if nothing failed; one past the longest wait asks nothing before its until, then reports what changed meanwhile; a 404, an answer that does not decode, or a login whose key was refused fails the stream with HostError",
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

        // A rate limit the client waits out: it ends 5 seconds after the next poll asks, well within the longest wait.
        const within = (now: number): Trouble => ({
          kind: "limit",
          until: wholeSecond(now + 15_000),
        });

        for (const [label, trouble] of [
          ["a 500", () => ({ kind: "status", status: 500 })],
          ["a dropped connection", () => ({ kind: "drop" })],
          ["a failed login over a 5xx", () => ({ kind: "login", over: "ServerError" })],
          [
            "a failed login over a dropped connection",
            () => ({ kind: "login", over: "Unavailable" }),
          ],
          ["a rate limit the client waits out", within],
        ] as const satisfies ReadonlyArray<readonly [string, (now: number) => Trouble]>) {
          yield* standIn.fail(
            Routes.ListRuns.route,
            trouble(DateTime.toEpochMillis(yield* DateTime.now)),
          );
          yield* tick;
          const build = yield* startOne;
          yield* tick;
          passing.push({ label, reported: yield* reported(build) });
        }

        // A rate limit past the longest wait: the client gives up at once, and the host waits until its until.
        const limitedAt = DateTime.toEpochMillis(yield* DateTime.now) + 10_000;
        const until = wholeSecond(
          limitedAt + LONGEST_WAIT_MILLIS + drawn.limitPolls * 10_000 + 3_000,
        );
        // The build starts first, so the next list GitHub is asked for is the poll's.
        const limited = yield* startOne;
        yield* standIn.fail(Routes.ListRuns.route, { kind: "limit", until });

        for (let index = 0; index <= drawn.limitPolls + 6; index += 1) {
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
          ["a login whose key was refused", { kind: "login", over: "KeyRefused" }],
        ] as const satisfies ReadonlyArray<readonly [string, Trouble]>) {
          const each = yield* reader;
          yield* standIn.fail(Routes.ListRuns.route, trouble);
          yield* tick;
          ended.push({ label, end: ending(Option.fromUndefinedOr(each.fiber.pollUnsafe())) });
          yield* Fiber.interrupt(each.fiber);
        }

        return { passing, after, until, limitReported, alive, ended };
      }).pipe(
        Effect.provide(world({ startAs: "in_progress", held: [commit] })),
        Effect.withTracer(watch.tracer),
      );

      for (const each of seen.passing) {
        expect(
          each.reported,
          `(o) after ${each.label} the poll asks again and reports the next change`,
        ).toBe(true);
      }

      expect(
        seen.after.every((at) => at >= seen.until),
        "(o) after a rate limit past the longest wait no poll asks before its until",
      ).toBe(true);
      expect(seen.after.length, "(o) and the poll asks again after it").toBeGreaterThan(0);
      expect(seen.limitReported, "(o) and reports what changed meanwhile").toBe(true);
      expect(seen.alive, "(o) the stream still runs after every failure GitHub may get over").toBe(
        "still running",
      );

      for (const each of seen.ended) {
        expect(each.end, `(o) ${each.label} fails the stream with HostError`).toBe("HostError");
      }

      const failedPolls = watch.spans.filter(
        (span) => span.name === "ci.github.list" && failedTag(span) === "HostError",
      );

      expect(
        failedPolls.map((span) => ciAttributes(span)["error.type"]).toSorted(),
        "(o) each names its reason on its poll's span",
      ).toEqual(["ClientError", "LoginFailed", "Undecodable"]);
    }),
  RUNS,
);

it.effect(
  "vector: changes hands a limited read from client to poll without losing its own state",
  () =>
    Effect.gen(function* () {
      const joined = 1_767_225_600_400;
      const limitedAt = joined + 10_000;
      const build = buildAt("clock", 0);
      const earlier = buildAt("clock", 1);
      const running = buildAt("clock", 2);
      const commit = "1".repeat(40);
      const finish = { conclusion: "success", jobs: jobsFrom(reportFrom([true, true, true])) };

      for (const [mode, skew, until, nextRead] of [
        ["list", -180_000, 60_000, 71_000],
        ["list", 180_000, 60_000, 71_000],
        ["details", -180_000, 60_000, 71_000],
        ["within", -180_000, 9_000, 10_000],
        ["legacy", 0, 55_000, 65_000],
      ] as const) {
        yield* TestClock.setTime(joined);
        const label = `${mode}, GitHub offset ${skew}`;
        yield* Effect.gen(function* () {
          const standIn = yield* StandIn;
          const watcher = yield* reader;
          const listReads = Effect.map(mode === "legacy" ? standIn.sent : standIn.attempts, (all) =>
            all.filter(isPoll).map(({ at }) => at - limitedAt),
          );
          const remote = Math.floor((limitedAt + skew) / 1000) * 1000;
          const add = (id: BuildId, updated: number) =>
            standIn.add({
              event: "push",
              workflow: WORKFLOW,
              head_branch: ciBranch(id),
              head_sha: commit,
              status: "in_progress",
              conclusion: null,
              created: updated,
              updated,
              started: updated,
              attempt: 1,
            });
          const reports = Effect.map(Ref.get(watcher.seen), (all) =>
            all.map(({ _tag, build }) => `${_tag} ${build}`).toSorted(),
          );
          const route = mode === "details" ? Routes.ListJobs.route : Routes.ListRuns.route;

          // The successful baseline has a Date ten seconds earlier than the limited reply's Date.
          // A run read before a failing details call must still be new on the next poll.
          if (mode === "details") {
            yield* add(earlier, remote - 1_000);
            yield* standIn.move(ciBranch(earlier), "completed", finish);
            yield* add(running, remote - 1_000);
          }
          yield* standIn.fail(
            route,
            mode === "legacy"
              ? {
                  kind: "legacy-limit",
                  error: new GitHub.RateLimited({
                    operation: route,
                    limit: "primary",
                    until: DateTime.makeUnsafe(limitedAt + until),
                  }),
                }
              : { kind: "limit", until: remote + until, date: new Date(remote).toUTCString() },
          );
          yield* tick;
          expect(yield* listReads, label).toStrictEqual([-10_000, 0]);
          expect(yield* reports, label).toStrictEqual([]);

          yield* add(build, remote);
          yield* TestClock.adjust("5 seconds");
          yield* standIn.move(ciBranch(build), "completed", finish);
          yield* TestClock.adjust(nextRead - 5_001);
          expect.soft(yield* listReads, `${label}: no early request`).toStrictEqual([-10_000, 0]);
          expect.soft(yield* reports, `${label}: no early report`).toStrictEqual([]);
          yield* TestClock.adjust(1);
          expect
            .soft(yield* listReads, `${label}: next request on time`)
            .toStrictEqual([-10_000, 0, nextRead]);
          const expected = [
            `HostEnded ${build}`,
            ...(mode === "details" ? [`HostEnded ${earlier}`, `HostRunning ${running}`] : []),
          ].toSorted();
          expect.soft(yield* reports, label).toStrictEqual(expected);
          yield* tick;
          expect
            .soft(yield* listReads, `${label}: ordinary spacing resumes`)
            .toStrictEqual([-10_000, 0, nextRead, nextRead + 10_000]);
          expect.soft(yield* reports, `${label}: no duplicate reports`).toStrictEqual(expected);
          yield* Fiber.interrupt(watcher.fiber);
        }).pipe(Effect.provide(world({ skew })));
      }
    }),
);

// G9. Plant: set the baseline at the first poll that answers, and not at the time the reader joined, so a build started, or started and ended, while the
// first poll failed is never reported: (o2) red; compare GitHub's whole-second updated_at with the join time to the millisecond for a build this host
// started, so a build started in the second the reader joined is lost: (o2) red; use isGreaterThan for the start time: (o2) red; drop the start time's
// check from the baseline, so a start after the join that finds a run ended in an earlier second is never reported: (o2) red.
it.effect.prop(
  "G9 a failed first poll: after a 500, a dropped connection, a failed login over an outage, or a rate limit (waited out or past the longest wait) on a reader's first poll, a build started, or started and ended, before the next poll that answers is reported as it is then, and one GitHub answered in between was reported then too; a start after the join that finds a run on CI's branch ended in an earlier second reports that ending once",
  { drawn: failTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const commit = toCommit(commitAt(drawn.pool, 1));

      // Each failure GitHub may get over, as the stand-in gives it on the first poll. A limited poll answers only after the next tick: the client waits
      // out a limit within the longest wait inside its call, and the host waits out one past it.
      const troubles: ReadonlyArray<{
        readonly label: string;
        readonly limited: boolean;
        readonly give: (now: number) => Trouble;
      }> = [
        { label: "a 500", limited: false, give: () => ({ kind: "status", status: 500 }) },
        { label: "a dropped connection", limited: false, give: () => ({ kind: "drop" }) },
        {
          label: "a failed login over an outage",
          limited: false,
          give: () => ({ kind: "login", over: "Unavailable" }),
        },
        {
          label: "a rate limit the client waits out",
          limited: true,
          give: (now) => ({ kind: "limit", until: wholeSecond(now + 15_000) }),
        },
        {
          label: "a rate limit past the longest wait",
          limited: true,
          give: (now) => ({
            kind: "limit",
            until: wholeSecond(now + LONGEST_WAIT_MILLIS + drawn.limitPolls * 10_000 + 3_000),
          }),
        },
      ];

      const patterns = [
        "a start",
        "a start and an end",
        "a start, a poll and an end",
        "a start that finds a run ended in an earlier second",
      ] as const;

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

            if (pattern === "a start that finds a run ended in an earlier second") {
              // A run on CI's branch that ended before the join, as one a process before a restart started; this host's start finds it.
              const made = DateTime.toEpochMillis(yield* DateTime.now);
              yield* standIn.add({
                event: "push",
                workflow: WORKFLOW,
                head_branch: ciBranch(build),
                head_sha: commit,
                status: "completed",
                conclusion: "success",
                created: made,
                updated: made,
                started: made,
                attempt: 1,
                jobs: jobsFrom(reportFrom([true, true, true])),
              });
              yield* tick;
            }

            // The reader joins inside a second, and the build starts in that same second.
            yield* TestClock.adjust(drawn.joinMillis);
            yield* standIn.fail(
              Routes.ListRuns.route,
              trouble.give(DateTime.toEpochMillis(yield* DateTime.now)),
            );
            const watcher = yield* reader;

            yield* host.start(build, commit, JOBS);

            if (pattern === "a start, a poll and an end") {
              yield* tick;
            }

            if (pattern === "a start and an end" || pattern === "a start, a poll and an end") {
              yield* standIn.move(ciBranch(build), "completed", {
                conclusion: "success",
                jobs: jobsFrom(reportFrom([true, true, true])),
              });
            }

            for (let index = 0; index <= drawn.limitPolls + 6; index += 1) {
              yield* tick;
            }

            const all = yield* Ref.get(watcher.seen);
            yield* Fiber.interrupt(watcher.fiber);

            return all.filter((change) => change.build === build).map((change) => change._tag);
          }).pipe(Effect.provide(world({ startAs: "in_progress", held: [commit] })));

          const want =
            pattern === "a start"
              ? ["HostRunning"]
              : pattern !== "a start, a poll and an end" || trouble.limited
                ? ["HostEnded"]
                : ["HostRunning", "HostEnded"];

          seen.push({ label: `${trouble.label}, then ${pattern}`, got, want });
        }
      }

      for (const each of seen) {
        expect(
          each.got,
          `(o2) ${each.label}: reported as it was at each poll that answered`,
        ).toEqual(each.want);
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
        {
          label: "a 404",
          trouble: { kind: "status", status: 404 } as const,
          canceled: false,
          tries: 1,
        },
        {
          label: "a 422",
          trouble: { kind: "status", status: 422 } as const,
          canceled: false,
          tries: 1,
        },
        {
          label: "a 500",
          trouble: { kind: "status", status: 500 } as const,
          canceled: false,
          tries: 2,
        },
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
          checks.push({
            label: each.label,
            reported,
            early,
            once,
            later: yield* deletes,
            tries: each.tries,
          });
        }

        return {
          checks,
          alive: ending(Option.fromUndefinedOr(watcher.fiber.pollUnsafe())),
          refs: yield* standIn.refs,
        };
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

// G12. Plant: stamp each start with its own time, not the build's first start, so a repeat after the join makes an old run a change: red.
it.effect.prop(
  "G12 a repeated start replays nothing: after builds started before a reader joined (ended or still running then) are started again after it joined, while its first poll failed and after it answered, the reader is told nothing of them, and a build first started after the join is reported",
  { drawn: repeatTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const commit = toCommit(commitAt(drawn.pool, 1));
      const old = drawn.ended.map((_, index) => buildAt(drawn.word, index));
      const fresh = buildAt(drawn.word, 100);

      const seen = yield* Effect.gen(function* () {
        const host = yield* BuildHost;
        const standIn = yield* StandIn;

        for (const build of old) {
          yield* host.start(build, commit, JOBS);
        }

        yield* tick;

        for (const [index, ended] of drawn.ended.entries()) {
          if (ended) {
            yield* standIn.move(ciBranch(Arr.getUnsafe(old, index)), "completed", {
              conclusion: "success",
              jobs: jobsFrom(reportFrom([true, true, true])),
            });
          }
        }

        yield* tick;
        // The reader's first poll fails, so the repeats below come before the poll that sets what it has already seen.
        yield* standIn.fail(Routes.ListRuns.route, drawn.trouble);
        const watcher = yield* reader;

        // CI starts each build again, as it does after a restart of its own fiber or a repeated ask.
        for (let round = 0; round < drawn.repeats; round += 1) {
          for (const build of old) {
            yield* host.start(build, commit, JOBS);
          }

          yield* tick;
        }

        yield* host.start(fresh, commit, JOBS);
        yield* tick;
        yield* tick;
        const all = yield* Ref.get(watcher.seen);
        yield* Fiber.interrupt(watcher.fiber);

        return all.map((change) => `${change._tag} ${change.build}`);
      }).pipe(Effect.provide(world({ startAs: "in_progress", held: [commit] })));

      expect(seen, "no old run is replayed, and the new build is reported").toEqual([
        `HostRunning ${fresh}`,
      ]);
    }),
  RUNS,
);

/** A host build's tag and time, as G14 compares a running build. */
const tagAt = (change: HostBuild): string => `${change._tag} ${DateTime.formatIso(change.at)}`;

/** A time of the stand-in, in milliseconds, as a host build's time reads once GitHub wrote it. */
const wholeSecondAt = (millis: number): string =>
  DateTime.formatIso(DateTime.makeUnsafe(isoText(millis)));

// G14. Plant: date a running run by updated_at when there is no run_started_at: (ac) the touch before list red; leave a running build's time out of
// inWords: (ab) red; answer none for a running run with no run_started_at: (aa) with no start red; leave run_started_at out of runKey, so a start
// time that moves alone is never read again: (ab) red; key on whether run_started_at is there, not its value: (ab)'s move red, in the pass that sends
// the start at the move.
it.effect.prop(
  "G14 one time for one running build: after every poll, and after one more touch of each running build, list(join) holds each build whose newest report on changes is HostRunning as HostRunning at the same time; a first attempt's time is its run's creation, whether GitHub sends run_started_at or not; a running build whose time moves is reported again at its new time, a start time that moves alone with no touch too",
  { drawn: runningTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const commit = toCommit(commitAt(drawn.pool, 1));
      const restarted = buildAt(drawn.word, 100);

      const builds = drawn.builds.map((each, index) => ({
        build: buildAt(drawn.word, index),
        start: each.start,
        run: each.start + each.wait,
      }));

      // (ab)'s start moves alone at this poll: past the switch's poll, so it is a new value and never a start that comes or goes.
      const moveAt =
        drawn.startMovesAt >= drawn.switchAt ? drawn.startMovesAt + 1 : drawn.startMovesAt;

      // (ac) how often a running branch is touched before a poll, by its place in runningAt: (ab), first, is not touched in the poll its start moves.
      const touchesAt = (poll: number, index: number): number =>
        poll === moveAt && index === 0 ? 0 : (drawn.touches[poll * 4 + index] ?? 0);

      // The scene once as GitHub sends a run's start time, and once as it sends none; (ab) switches it at its drawn poll.
      for (const sendsStart of [true, false]) {
        const seen = yield* Effect.gen(function* () {
          const host = yield* BuildHost;
          const standIn = yield* StandIn;
          const checks: Array<{
            readonly label: string;
            readonly got: string;
            readonly want: string;
          }> = [];

          // GitHub's times reach two hours back from the join, for (ab)'s creation.
          yield* TestClock.adjust("3 hours");
          const joined = yield* DateTime.now;
          const joinedMillis = DateTime.toEpochMillis(joined);

          // (ab) a re-run on CI's branch from before a restart, made a drawn time before its start, changed as the reader joins so it is reported.
          yield* standIn.add({
            event: "push",
            workflow: WORKFLOW,
            head_branch: ciBranch(restarted),
            head_sha: commit,
            status: "in_progress",
            conclusion: null,
            created: joinedMillis - drawn.earlier * 1000,
            updated: joinedMillis,
            started: joinedMillis,
            attempt: 2,
          });

          const watcher = yield* reader;

          // The newest report of each build on changes, and each one list(join) gives as running, compared by tag and time.
          const compare = (label: string) =>
            Effect.gen(function* () {
              const newest = new Map<BuildId, HostBuild>();

              for (const each of yield* Ref.get(watcher.seen)) {
                newest.set(each.build, each);
              }

              const listed = new Map(
                (yield* host.list(joined)).map((each) => [each.build, each] as const),
              );

              for (const [build, each] of newest) {
                if (Predicate.isTagged(each, "HostRunning")) {
                  const other = listed.get(build);
                  checks.push({
                    label: `${label}, ${build}`,
                    got: other === undefined ? "none" : tagAt(other),
                    want: tagAt(each),
                  });
                }
              }

              return newest;
            });

          // The branches running at a poll: (ab)'s, and each build of (aa) moved by then.
          const runningAt = (poll: number): ReadonlyArray<string> => [
            ciBranch(restarted),
            ...builds.filter((each) => each.run <= poll).map((each) => ciBranch(each.build)),
          ];

          for (let poll = 0; poll < RUNNING_POLLS; poll += 1) {
            for (const each of builds) {
              if (each.start === poll) {
                yield* host.start(each.build, commit, JOBS);
              }

              if (each.run === poll) {
                yield* standIn.move(ciBranch(each.build), "in_progress");
              }
            }

            if (poll === drawn.switchAt) {
              // GitHub stops (or starts) sending the run's start, and nothing else of the run changes.
              yield* standIn.startTimes(!sendsStart);
            }

            // (ac) rounds of touches, one second apart, then the poll.
            const branches = runningAt(poll);
            const rounds = Math.max(0, ...branches.map((_, index) => touchesAt(poll, index)));

            for (let round = 1; round <= rounds; round += 1) {
              yield* TestClock.adjust("1 second");

              for (const [index, branch] of branches.entries()) {
                if (touchesAt(poll, index) >= round) {
                  yield* standIn.touch(branch);
                }
              }
            }

            if (poll === moveAt) {
              // (ab)'s start moves to now, and nothing else of it: the poll right after sees a new start value or, while it is not sent, nothing.
              yield* standIn.moveStart(ciBranch(restarted));
            }

            yield* TestClock.adjust(`${10 - rounds} seconds`);
            yield* compare(`after poll ${poll}`);
          }

          // (ac) one more touch of every running build, after the last poll and before list is read.
          yield* TestClock.adjust("1 second");

          for (const branch of runningAt(RUNNING_POLLS)) {
            yield* standIn.touch(branch);
          }

          const newest = yield* compare("after the last touch");
          const runs = yield* standIn.runs;

          for (const { build } of builds) {
            const created = runs.find((run) => run.head_branch === ciBranch(build))?.created ?? 0;
            const report = newest.get(build);

            checks.push({
              label: `(aa) ${build} is reported running from its run's creation`,
              got: report === undefined ? "none" : tagAt(report),
              want: `HostRunning ${wholeSecondAt(created)}`,
            });
          }

          const restartedReport = newest.get(restarted);
          const rerun = runs.find((run) => run.head_branch === ciBranch(restarted));

          // GitHub sends (ab)'s start at the end only when the scene began with none: then its time is the start as the stand-in holds it, moved or not.
          checks.push({
            label: `(ab) ${restarted} is reported again at its new time`,
            got: restartedReport === undefined ? "none" : tagAt(restartedReport),
            want: `HostRunning ${wholeSecondAt(sendsStart ? (rerun?.created ?? 0) : (rerun?.started ?? rerun?.created ?? 0))}`,
          });

          yield* Fiber.interrupt(watcher.fiber);

          return checks;
        }).pipe(
          Effect.provide(
            world({
              startAs: "queued",
              jobs: ["check", "lint", "e2e.0"],
              held: [commit],
              sendsStart,
            }),
          ),
        );

        expect(
          seen.map((each) => `${each.label}: ${each.got}`),
          `one time for each running build${sendsStart ? "" : ", with no run_started_at at first"}`,
        ).toEqual(seen.map((each) => `${each.label}: ${each.want}`));
      }
    }),
  RUNS,
);

/** When a law's build changes, against the reader's join. */
const WHENS = [
  "the second before",
  "before the join",
  "after the join",
  "the next second",
] as const;

/** Which build changes, and how: one this host started before the join, or a run on CI's branch it never started (as after a restart). */
const WHICHS = [
  { label: "a build this host started, ending", started: true, ends: true },
  { label: "a build this host started, from queued to running", started: true, ends: false },
  { label: "a run this host never started, ending", started: false, ends: true },
  { label: "a run this host never started, from queued to running", started: false, ends: false },
] as const;

// G13. Plant: compare updated_at with the join to the millisecond (2164's rule): (z) "after the join" red, and inside a second (z) "before the join" red;
// floor the instant 1 ms before the join, so a join on a whole second replays the second before: (y) on a whole second with (z) "the second before" red;
// cut a second earlier: (z) "the second before" red; count every run reported, not only the join second's: (z) "the next second" red on the span; put
// the count on every poll that answers, not only the first: red.
it.effect.prop(
  "G13 the join's own second: a reader whose first poll fails is told, once and as it is now, a build changed in its join's second, before or after the join, and in the next second; it is told nothing of one changed in the second before; on a join exactly on a whole second this holds the same, with the join's own millisecond as the only time before it; the first poll that answers counts the runs of the join's second, and no other poll of the reader does",
  { drawn: joinSecondTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const commit = toCommit(commitAt(drawn.pool, 1));
      const build = buildAt(drawn.word, 0);
      const report = reportFrom(drawn.verdicts);
      const conclusion = drawn.verdicts.every(Boolean) ? "success" : "failure";

      const seen: Array<{
        readonly label: string;
        readonly got: ReadonlyArray<string>;
        readonly want: ReadonlyArray<string>;
        readonly counted: unknown;
        readonly count: number;
        readonly others: number;
      }> = [];

      // (y) Where the reader joins in its second: on a whole second, and inside one.
      for (const join of [0, drawn.joinMillis]) {
        for (const when of WHENS) {
          for (const which of WHICHS) {
            const watch = yield* watching;

            const got = yield* Effect.gen(function* () {
              const host = yield* BuildHost;
              const standIn = yield* StandIn;
              // When the build's run is made: a running build is dated by it (2542's rule).
              const made = DateTime.toEpochMillis(yield* DateTime.now);

              if (which.started) {
                yield* host.start(build, commit, JOBS);
              } else {
                yield* standIn.add({
                  event: "push",
                  workflow: WORKFLOW,
                  head_branch: ciBranch(build),
                  head_sha: commit,
                  status: which.ends ? "in_progress" : "queued",
                  conclusion: null,
                  created: made,
                  updated: made,
                  started: which.ends ? made : undefined,
                  attempt: 1,
                });
              }

              // The build's run is old by the scene: its second, S, is a whole second well after it was made.
              yield* tick;
              const second =
                Math.ceil(DateTime.toEpochMillis(yield* DateTime.now) / 1000) * 1000 + 10_000;
              const joinAt = second + join;

              const change = Effect.gen(function* () {
                const at = DateTime.toEpochMillis(yield* DateTime.now);

                if (which.ends) {
                  yield* standIn.move(ciBranch(build), "completed", {
                    conclusion,
                    jobs: jobsFrom(report),
                  });
                } else {
                  yield* standIn.move(ciBranch(build), "in_progress");
                }

                return at;
              });

              let at = 0;

              if (when === "the second before") {
                yield* TestClock.setTime(second - 1000 + drawn.secondBefore);
                at = yield* change;
              } else if (when === "before the join") {
                // From the second's start up to the join, the join's own millisecond included: on a whole second, only the join's millisecond.
                yield* TestClock.setTime(second + (drawn.beforeJoin % (join + 1)));
                at = yield* change;
              }

              yield* TestClock.setTime(joinAt);
              yield* standIn.fail(Routes.ListRuns.route, drawn.trouble);
              const watcher = yield* reader;

              if (when === "after the join") {
                // After the join and before the next second, while the first poll failed.
                yield* TestClock.setTime(joinAt + 1 + (drawn.afterJoin % (999 - join)));
                at = yield* change;
              } else if (when === "the next second") {
                yield* TestClock.setTime(second + 1000 + drawn.nextSecond);
                at = yield* change;
              }

              yield* tick;
              yield* tick;
              yield* tick;
              const all = yield* Ref.get(watcher.seen);
              yield* Fiber.interrupt(watcher.fiber);

              return { all: all.filter((each) => each.build === build).map(words), at, made };
            }).pipe(
              Effect.provide(
                world({ startAs: which.ends ? "in_progress" : "queued", held: [commit] }),
              ),
              Effect.withTracer(watch.tracer),
            );

            // GitHub writes each time to its whole second: an ending is at its change, a running build at its run's creation.
            const told = which.ends
              ? new HostEnded({ build, at: DateTime.makeUnsafe(isoText(got.at)), jobs: report })
              : new HostRunning({ build, at: DateTime.makeUnsafe(isoText(got.made)) });
            const inSecond = when === "before the join" || when === "after the join";

            // The first poll that answered: the first of the reader's polls with no reason it failed on its span.
            const answered = watch.spans.find(
              (span) =>
                span.name === "ci.github.list" && ciAttributes(span)["error.type"] === undefined,
            );

            // No other poll of the reader carries the count: only its first that answered.
            const others = watch.spans.filter(
              (span) =>
                span.name === "ci.github.list" &&
                span !== answered &&
                ciAttributes(span)["kalfa.ci.github.join_second"] !== undefined,
            ).length;

            seen.push({
              label: `a join ${join === 0 ? "on a whole second" : `at .${join}`}, ${which.label}, ${when}`,
              got: got.all,
              want: when === "the second before" ? [] : [words(told)],
              counted:
                answered === undefined
                  ? undefined
                  : ciAttributes(answered)["kalfa.ci.github.join_second"],
              count: inSecond ? 1 : 0,
              others,
            });
          }
        }
      }

      for (const each of seen) {
        expect(each.got, `(z) ${each.label}: told once, as it is now, or nothing`).toEqual(
          each.want,
        );
      }

      for (const each of seen) {
        expect(
          each.counted,
          `(z) ${each.label}: the first poll that answered counts the join second's runs`,
        ).toBe(each.count);
        expect(
          each.others,
          `(z) ${each.label}: and no other poll of the reader carries the count`,
        ).toBe(0);
      }
    }),
  RUNS,
);
