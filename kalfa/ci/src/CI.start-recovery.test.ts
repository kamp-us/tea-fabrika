import { assert, expect, it } from "@effect/vitest";
import { StorageFailed } from "@kalfa/ledger";
import {
  Arbitrary,
  Context,
  DateTime,
  Effect,
  Exit,
  Option,
  Redacted,
  Ref,
  Schema,
  Array as Arr,
} from "effect";
import { TestClock } from "effect/testing";

import {
  HEX,
  ID_CHARS,
  asBuildId,
  between,
  buildText,
  commitsFrom,
  eventually,
  text,
  toJob,
} from "./BuildHost.test-support.ts";
import { BuildHost } from "./BuildHost.ts";
import { copyOf, sharedWorld } from "./CI.catchup.test-support.ts";
import { entriesIn, Watched } from "./CI.test-support.ts";
import { RUNS, STREAM, ask, failure, get, request } from "./CI.world.test-support.ts";
import { CiUnavailable, HostError } from "./Errors.ts";
import { Canceled, Ended, type Fact, toEntry } from "./Fact.ts";
import { MemoryBuildHost } from "./MemoryBuildHost.ts";
import { startedValues } from "./Settings.test-support.ts";
import { requestFact } from "./Slots.test-support.ts";

const recoveryTexture = Arbitrary.all({
  ids: text(ID_CHARS, 8, 24),
  pool: text(HEX, 40, 40),
  jobs: text(
    ID_CHARS.filter((char) => char !== ":"),
    1,
    99,
  ),
  failedRetries: between(1, 4),
  before: between(1, 999),
});

type RecoveryTexture = typeof recoveryTexture extends Arbitrary.Arbitrary<infer A> ? A : never;

const isCiUnavailable = Schema.is(CiUnavailable);
const loss = new HostError({});
const disk = new StorageFailed({ cause: Redacted.make(new Error("ledger offline")) });

const scene = (drawn: RecoveryTexture, loseReply = false) =>
  Effect.gen(function* () {
    const commits = commitsFrom(drawn.pool, 2);
    const commit = Arr.getUnsafe(commits, 0);
    const newerCommit = Arr.getUnsafe(commits, 1);

    const id = `${drawn.ids}.older`;
    const newerId = `${drawn.ids}.newer`;
    const build = asBuildId(buildText(id));
    const newerBuild = asBuildId(buildText(newerId));
    const jobs = [`a${drawn.jobs}`, `b${drawn.jobs}`];
    const requestedJobs = jobs.map((name) => ({ name, counts: true }));
    const values = yield* startedValues({
      slots: 1,
      classes: ["a"],
      jobs: [...requestedJobs, { name: "other", counts: true }],
      conflicts: 2,
    });
    const shared = yield* sharedWorld(values, [commit, newerCommit]);
    const host = Context.get(shared, BuildHost);
    const controls = Context.get(shared, MemoryBuildHost);
    const watched = Context.get(shared, Watched);
    const starts = yield* Ref.make<ReadonlyArray<Parameters<typeof host.start>>>([]);
    const wrapped = Context.add(
      shared,
      BuildHost,
      BuildHost.of({
        ...host,
        start: (...args) =>
          Effect.gen(function* () {
            const previous = yield* Ref.getAndUpdate(starts, (all) => [...all, args]);
            const running = yield* host.start(...args);
            return loseReply && previous.length === 0 ? yield* loss : running;
          }),
      }),
    );
    const append = (fact: Fact) => {
      const { id: entryId, entry } = toEntry(fact);
      return Effect.orDie(watched.inner.append(STREAM, entryId, entry));
    };
    const jobsPassed = { [`a${drawn.jobs}`]: "passed", [`b${drawn.jobs}`]: "passed" } as const;
    return {
      open: copyOf(values, wrapped),
      startCalls: Ref.get(starts),
      calls: controls.calls,
      facts: Effect.map(entriesIn(watched.inner, STREAM), (entries) =>
        entries.map((entry) => entry.type),
      ),
      log: watched.log,
      trouble: watched.trouble,
      failStart: controls.fail("start", Option.some(loss)),
      restoreStart: controls.fail("start", Option.none()),
      snapshot: host.list(DateTime.makeUnsafe(0)),
      end: controls.end(build, jobsPassed),
      endNewer: controls.end(newerBuild, { [toJob("other")]: "passed" }),
      keepEnd: append(Ended.make({ build, jobs: jobsPassed })),
      keepCancel: append(Canceled.make({ build, canceler: "person" })),
      seedOlder: append(requestFact(id, commit, "a", requestedJobs)),
      ask: request(ask(commit, "a", jobs), id),
      askNewer: request(ask(newerCommit, "a", ["other"]), newerId),
      get: get(build),
      work: [build, commit, jobs],
      newerWork: [newerBuild, newerCommit, ["other"]],
      build,
    };
  });

it.effect.prop(
  "a failed start returns the host error and recovers the kept work without another pass",
  { drawn: recoveryTexture },
  ({ drawn }) =>
    Effect.forEach(
      ["no repeat", "equal repeat", "older waiting build"],
      (caseName) =>
        Effect.scoped(
          Effect.gen(function* () {
            const test = yield* scene(drawn);
            const ci = yield* test.open;
            const older = caseName === "older waiting build";
            if (older) {
              yield* test.seedOlder;
            }

            yield* test.failStart;
            const answer = yield* Effect.exit(Effect.provide(older ? test.askNewer : test.ask, ci));
            const error = failure(answer);
            assert(isCiUnavailable(error), "expected CI to be unavailable");
            expect(error.reason).toBe(loss);
            if (caseName === "equal repeat") {
              expect(yield* Effect.provide(test.ask, ci)).toBe(test.build);
            }

            for (let retry = 0; retry < drawn.failedRetries; retry += 1) {
              yield* TestClock.adjust(retry === 0 ? "1 second" : "8 seconds");
            }
            const failed = yield* test.startCalls;
            expect(failed.length).toBeGreaterThanOrEqual(drawn.failedRetries + 1);

            yield* test.restoreStart;
            yield* TestClock.adjust("30 seconds");
            expect(yield* test.startCalls).toEqual([...failed, test.work]);
            expect(failed).toEqual(failed.map(() => test.work));
            expect(yield* test.facts).toEqual(
              older ? ["Requested", "Requested", "Seated"] : ["Requested", "Seated"],
            );
            expect(
              (yield* test.calls).filter(({ call }) => call === "changes" || call === "list"),
            ).toEqual([{ call: "changes", about: "" }]);
            expect(yield* test.snapshot).toMatchObject([
              { _tag: "HostRunning", build: test.build },
            ]);
            if (!older) {
              yield* test.end;
              yield* eventually(
                Effect.map(test.facts, (facts) => facts.at(-1) === "Ended"),
                "original reader keeps ending",
              );
            }
          }),
        ),
      { discard: true },
    ),
  RUNS,
);

it.effect.prop(
  "recovery waits and stops after success even when the first reply was lost",
  { drawn: recoveryTexture },
  ({ drawn }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const test = yield* scene(drawn, true);
        const ci = yield* test.open;
        expect(failure(yield* Effect.exit(Effect.provide(test.ask, ci)))).toEqual(
          new CiUnavailable({ reason: loss }),
        );
        const first = yield* test.snapshot;
        expect(first).toMatchObject([{ _tag: "HostRunning", build: test.build }]);

        yield* TestClock.adjust(`${drawn.before} millis`);
        expect(yield* test.startCalls).toEqual([test.work]);

        yield* TestClock.adjust("1 second");
        expect(yield* test.startCalls).toEqual([test.work, test.work]);
        yield* TestClock.adjust("30 seconds");
        expect(yield* test.startCalls).toEqual([test.work, test.work]);
        expect(yield* test.snapshot).toEqual(first);
      }),
    ),
  RUNS,
);

it.effect.prop(
  "the changes reader recovers a waiting build it seats after an ending",
  { drawn: recoveryTexture },
  ({ drawn }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const test = yield* scene(drawn);
        const ci = yield* test.open;
        yield* Effect.provide(test.askNewer, ci);
        expect(yield* Effect.provide(test.ask, ci)).toBe(test.build);
        expect(yield* Effect.provide(test.get, ci)).toMatchObject({ _tag: "Waiting" });
        expect(yield* test.startCalls).toEqual([test.newerWork]);

        yield* test.failStart;
        yield* test.endNewer;
        yield* eventually(
          Effect.map(
            test.calls,
            (calls) => calls.filter(({ call }) => call === "start").length === 2,
          ),
          "reader attempts to start the waiting build",
        );
        expect(yield* test.startCalls).toEqual([test.newerWork, test.work]);
        expect(yield* test.facts).toEqual(["Requested", "Seated", "Requested", "Ended", "Seated"]);

        yield* test.restoreStart;
        yield* TestClock.adjust("1 second");
        expect(yield* test.startCalls).toEqual([test.newerWork, test.work, test.work]);
        expect(
          (yield* test.calls).filter(({ call }) => call === "changes" || call === "list"),
        ).toEqual([{ call: "changes", about: "" }]);
        expect((yield* test.snapshot).filter(({ _tag }) => _tag === "HostRunning")).toMatchObject([
          { build: test.build },
        ]);
      }),
    ),
  RUNS,
);

it.effect.prop(
  "each recovery try checks the ledger and skips the host when it cannot read",
  { drawn: recoveryTexture },
  ({ drawn }) =>
    Effect.forEach(
      [
        ["ended", false],
        ["canceled", false],
        ["ended", true],
        ["canceled", true],
        ["read failed", false],
      ] as const,
      ([caseName, afterFailedRetry]) =>
        Effect.scoped(
          Effect.gen(function* () {
            const test = yield* scene(drawn);
            const ci = yield* test.open;
            yield* test.failStart;
            expect(Exit.isFailure(yield* Effect.exit(Effect.provide(test.ask, ci)))).toBe(true);
            if (caseName === "read failed") {
              yield* test.restoreStart;
              yield* test.trouble({ read: disk });
              yield* TestClock.adjust("1 second");
              expect(yield* test.startCalls).toEqual([test.work]);
              expect(yield* test.log).toContainEqual(
                expect.objectContaining({ kind: "read", outcome: "StorageFailed" }),
              );

              yield* test.trouble({});
              yield* TestClock.adjust("2 seconds");
              expect(yield* test.startCalls).toEqual([test.work, test.work]);
            } else {
              const attempts = afterFailedRetry ? [test.work, test.work] : [test.work];
              if (afterFailedRetry) {
                yield* TestClock.adjust("1 second");
                expect(yield* test.startCalls).toEqual(attempts);
              }

              yield* caseName === "ended" ? test.keepEnd : test.keepCancel;
              yield* test.restoreStart;
              yield* TestClock.adjust("30 seconds");
              expect(yield* test.startCalls).toEqual(attempts);
              expect(yield* Effect.provide(test.get, ci)).toMatchObject({
                _tag: caseName === "ended" ? "Passed" : "Canceled",
              });
            }
          }),
        ),
      { discard: true },
    ),
  RUNS,
);

it.effect.prop(
  "a failed start of a kept seat and a failed save of a seat each schedule recovery and closing CI stops it",
  { drawn: recoveryTexture },
  ({ drawn }) =>
    Effect.forEach(
      ["open", "closed", "start succeeded", "append failed", "append failed, closed"],
      (caseName) =>
        Effect.scoped(
          Effect.gen(function* () {
            const test = yield* scene(drawn);
            const appendFails = caseName.startsWith("append failed");
            const run = Effect.gen(function* () {
              const ci = yield* test.open;
              if (appendFails) {
                yield* test.trouble({ append: { type: "Seated", error: disk } });
              }
              if (caseName !== "start succeeded") {
                yield* test.failStart;
              }
              const answer = yield* Effect.exit(Effect.scoped(Effect.provide(test.ask, ci)));
              expect(Exit.isSuccess(answer)).toBe(caseName === "start succeeded");
              if (appendFails) {
                expect(failure(answer)).toEqual(new CiUnavailable({ reason: disk }));
              }
            });

            if (caseName.endsWith("closed")) {
              yield* Effect.scoped(run);
            } else {
              yield* run;
            }
            yield* test.restoreStart;
            yield* test.trouble({});
            if (appendFails) {
              yield* TestClock.adjust(`${drawn.before} millis`);
              expect(yield* test.startCalls, "no start before the save is tried again").toEqual([]);
            }
            yield* TestClock.adjust("30 seconds");

            const wanted =
              caseName === "append failed, closed"
                ? []
                : caseName === "open"
                  ? [test.work, test.work]
                  : [test.work];
            expect(yield* test.startCalls).toEqual(wanted);
            if (caseName === "append failed, closed") {
              expect(yield* test.facts, "the save is not tried again").toEqual(["Requested"]);
            }
          }),
        ),
      { discard: true },
    ),
  RUNS,
);
