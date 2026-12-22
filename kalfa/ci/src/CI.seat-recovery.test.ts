// C17 to C31, the laws of a round that failed: CI owes one more round and runs it by itself, so a waiting build with a free slot starts with no other request,
// ending or reopen. Real CI layers over one memory ledger and one memory host, on a host with `lookup` and on one without. The faults, the held save and the
// host's odd answers sit in `scene`. It runs in memory on every pull request, on the test's own clock.
import { expect, it } from "@effect/vitest";
import {
  AdmissionRefused,
  BadRow,
  RemoteLedger,
  RevisionConflict,
  StorageFailed,
  Unreachable,
} from "@kalfa/ledger";
import {
  Arbitrary,
  Array as Arr,
  Context,
  DateTime,
  Deferred,
  Effect,
  Exit,
  Option,
  Redacted,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import type { BuildId } from "./Build.ts";
import {
  HEX,
  ID_CHARS,
  asBuildId,
  between,
  buildText,
  commitsFrom,
  pick,
  text,
  toJob,
} from "./BuildHost.test-support.ts";
import { BuildHost, HostBuild, HostEnded, HostRunning } from "./BuildHost.ts";
import { copyOf, quiet, sharedWorld } from "./CI.catchup.test-support.ts";
import { entriesIn, follow, recording, Watched } from "./CI.test-support.ts";
import {
  RUNS,
  STREAM,
  ask,
  failure,
  request,
  said,
  withMicrotasks,
} from "./CI.world.test-support.ts";
import { HostError } from "./Errors.ts";
import { Canceled, Ended, type Fact, Seated, toEntry } from "./Fact.ts";
import { MemoryBuildHost } from "./MemoryBuildHost.ts";
import { startedValues } from "./Settings.test-support.ts";
import { requestFact } from "./Slots.test-support.ts";

const texture = Arbitrary.all({
  ids: text(ID_CHARS, 8, 24),
  pool: text(HEX, 40, 40),
  failures: between(1, 5),
  conflicts: between(1, 3),
  others: between(1, 4),
  fault: pick(["Unreachable", "StorageFailed"]),
  again: pick([true, false]),
});

type Drawn = typeof texture extends Arbitrary.Arbitrary<infer A> ? A : never;

const cause = Redacted.make("test fault");
const passed = { job: "passed" } as const;

const isRunning = HostBuild.guards.HostRunning;

const scene = (drawn: Drawn, slots: number, lookup: boolean) =>
  Effect.gen(function* () {
    const commit = Arr.getUnsafe(commitsFrom(drawn.pool, 1), 0);
    const jobs = [{ name: "job", counts: true }];
    const values = yield* startedValues({
      slots,
      classes: ["high", "low"],
      jobs,
      conflicts: drawn.conflicts,
    });
    const shared = yield* sharedWorld(values, [commit]);
    const host = Context.get(shared, BuildHost);
    const controls = Context.get(shared, MemoryBuildHost);
    const watched = Context.get(shared, Watched);
    const ledger = Context.get(shared, RemoteLedger);
    const fault =
      drawn.fault === "Unreachable" ? new Unreachable({ cause }) : new StorageFailed({ cause });
    const id = (part: string) => `${drawn.ids}.${part}`;
    const build = (part: string) => asBuildId(buildText(id(part)));
    const starts: Array<BuildId> = [];
    /** Every save of a seat CI tried. */
    let tries = 0;
    /** Every save of an ending or a cancel CI tried. */
    let endingSaves = 0;
    /** What goes wrong from now on: this many saves of one type fail, each kept all the same when `lands`. */
    const plan = {
      type: "Seated",
      failures: 0,
      lands: false,
      refuse: false,
      /** From the second planned failure on, the Ledger refuses the save. */
      refuseNext: false,
      /** The next seat waits for this between CI's read and its save. */
      hold: Effect.void,
      /** The host never answers a start of this build. */
      silent: "",
      /** The host says of this build that it ended, though no change ever told so. */
      over: "",
      /** What a failed save answers, in place of the drawn fault. */
      error: undefined as Unreachable | StorageFailed | BadRow | undefined,
      /** A failed save reaches the Ledger all the same, this many milliseconds later. */
      late: 0,
      /** The host starts this build, and the answer to that one start is lost. */
      lostStart: "",
      /** After one read of a seat that works, this many fail. */
      looks: { work: 1, fail: 0 },
      /** How long each Ledger call takes, in turn, in milliseconds. */
      lag: [] as ReadonlyArray<number>,
    };
    let call = 0;
    const slow = Effect.suspend(() => {
      const wait = plan.lag[call++ % Math.max(1, plan.lag.length)] ?? 0;

      return wait === 0 ? Effect.void : Effect.sleep(wait);
    });
    const looksFine = () => {
      if (plan.looks.fail === 0 || plan.looks.work > 0) {
        plan.looks.work -= plan.looks.fail === 0 ? 0 : 1;

        return true;
      }

      plan.looks.fail -= 1;

      return false;
    };

    const append: RemoteLedger["Service"]["append"] = (...args) =>
      Effect.gen(function* () {
        yield* slow;

        if (args[2].type === "Ended" || args[2].type === "Canceled") {
          endingSaves += 1;
        }

        if (args[2].type === "Seated") {
          tries += 1;
          const { hold } = plan;
          plan.hold = Effect.void;
          yield* hold;
        }

        if (args[2].type !== plan.type || plan.failures === 0) {
          return yield* ledger.append(...args);
        }

        plan.failures -= 1;
        const { refuse } = plan;
        plan.refuse = refuse || plan.refuseNext;

        if (plan.lands && !refuse) {
          yield* ledger.append(...args);
        }

        if (plan.late > 0) {
          yield* Effect.forkDetach(Effect.delay(Effect.ignore(ledger.append(...args)), plan.late));
        }

        return yield* refuse
          ? new AdmissionRefused({ admission: "test", reason: "no" })
          : (plan.error ?? fault);
      });

    const world = shared.pipe(
      Context.add(
        RemoteLedger,
        RemoteLedger.of({
          ...ledger,
          append,
          read: (...args) => Stream.unwrap(Effect.as(slow, ledger.read(...args))),
        }),
      ),
      Context.add(
        BuildHost,
        BuildHost.of({
          ...host,
          start: (...args) =>
            Effect.suspend(() => {
              starts.push(args[0]);

              if (args[0] === plan.lostStart) {
                plan.lostStart = "";

                return Effect.andThen(host.start(...args), new HostError({}));
              }

              return args[0] === plan.silent ? Effect.never : host.start(...args);
            }),
          ...(lookup
            ? {
                lookup: (work) =>
                  Effect.suspend(() =>
                    looksFine() ? host.list(DateTime.makeUnsafe(0)) : new HostError({}),
                  ).pipe(
                    Effect.map((all) =>
                      Option.map(
                        Option.fromUndefinedOr(all.find((each) => each.build === work.build)),
                        (now) =>
                          now.build === plan.over
                            ? new HostEnded({ build: now.build, at: now.at, jobs: passed })
                            : now,
                      ),
                    ),
                  ),
              }
            : {}),
        }),
      ),
    );

    const logs = recording();

    return {
      plan,
      fault,
      build,
      starts,
      tries: () => tries,
      endingSaves: () => endingSaves,
      warnings: () => logs.lines.filter(({ level }) => level === "Warn").length,
      trouble: watched.trouble,
      changes: host.changes,
      open: copyOf(values, world).pipe(Effect.provide(logs.layer)),
      ask: (part: string, klass = "high") => request(ask(commit, klass), id(part)),
      /** Another writer keeps a fact on CI's stream. */
      keep: (fact: Fact) => {
        const kept = toEntry(fact);

        return Effect.orDie(watched.inner.append(STREAM, kept.id, kept.entry));
      },
      waiting: (part: string) => requestFact(id(part), commit, "high", jobs),
      end: (each: BuildId) => controls.end(each, passed),
      cancel: (each: BuildId) =>
        Effect.flatMap(DateTime.now, (at) => host.cancel(new HostRunning({ build: each, at }))),
      startOnHost: (each: BuildId) => host.start(each, commit, [toJob("job")]),
      failStarts: controls.fail("start", Option.some(new HostError({}))),
      restoreStarts: controls.fail("start", Option.none()),
      running: Effect.map(host.list(DateTime.makeUnsafe(0)), (all) =>
        all.filter(isRunning).map((each) => each.build),
      ),
      seats: Effect.map(entriesIn(watched.inner, STREAM), (all) =>
        all.filter(({ type }) => type === "Seated").map((entry) => entry.id),
      ),
      endings: Effect.map(
        entriesIn(watched.inner, STREAM),
        (all) => all.filter(({ type }) => type === "Ended" || type === "Canceled").length,
      ),
    };
  });

const seatOf = (build: BuildId) => toEntry(Seated.make({ build })).id;

/** The builds the host ran, each as often as it started, and the most it ran at once. */
const ranIn = (changes: ReadonlyArray<HostBuild>) => {
  const live = new Set<BuildId>();
  const ran: Array<BuildId> = [];
  let most = 0;

  for (const change of changes) {
    if (isRunning(change)) {
      ran.push(change.build);
      live.add(change.build);
    } else {
      live.delete(change.build);
    }

    most = Math.max(most, live.size);
  }

  return { ran, most };
};

const pass = (time: "999 millis" | "1 milli" | "1 second" | "30 seconds") =>
  Effect.andThen(TestClock.adjust(time), quiet());

/** Passes these minutes, half of one at a time. Two are more than the waits of five failed tries take together. */
const minutes = (count: number) => Effect.repeat(pass("30 seconds"), { times: count * 2 - 1 });

/** Runs one case on a host without `lookup` and on one with it. */
const onBothHosts = <E, R>(play: (lookup: boolean) => Effect.Effect<void, E, R>) =>
  withMicrotasks(
    Effect.forEach([false, true], (lookup) => Effect.scoped(play(lookup)), { discard: true }),
  );

// C17. Plant: (1) no first wait: every way's "no try before the wait" red. (2) one try only: red at two failures. (3) forget a seat whose answer was lost: "the
// seat's answer is lost" red. (4) owe no round for a failed `Requested` save: "the request's answer is lost" red. (5) keep a seat as unanswered after its save
// worked: "the seat save fails" red, two starts. (6) run a round when a known request is asked again instead: red where the asker does not repeat.
for (const way of [
  "the seat save fails",
  "the seat's answer is lost",
  "the request's answer is lost",
  "conflicts reach ci.conflicts",
  "an ending's round fails",
  "a startup round fails",
] as const) {
  it.effect.prop(
    `C17 ${way}: the build starts by itself once, with one Seated, no try before the wait and none after`,
    { drawn: texture },
    ({ drawn }) =>
      onBothHosts((lookup) =>
        Effect.gen(function* () {
          const test = yield* scene(drawn, 1, lookup);
          const wanted = [test.build("asked")];

          if (way === "a startup round fails") {
            yield* test.keep(test.waiting("asked"));
            test.plan.failures = drawn.failures;
          }

          const ci = yield* test.open;

          if (way === "an ending's round fails") {
            wanted.unshift(test.build("first"));
            yield* Effect.provide(test.ask("first"), ci);
            yield* Effect.provide(test.ask("asked"), ci);
            test.plan.failures = drawn.failures;
            yield* test.end(test.build("first"));
            yield* quiet(Effect.sync(() => test.tries() === 2));
          } else if (way !== "a startup round fails") {
            if (way === "conflicts reach ci.conflicts") {
              yield* test.trouble({
                rivals: { times: drawn.conflicts * drawn.failures, kind: "request" },
              });
            } else {
              test.plan.lands = way !== "the seat save fails";
              test.plan.type = way === "the request's answer is lost" ? "Requested" : "Seated";
              test.plan.failures = test.plan.lands ? 1 : drawn.failures;
            }

            const error = failure(yield* Effect.exit(Effect.provide(test.ask("asked"), ci)));
            expect(error).toMatchObject({
              _tag: "CiUnavailable",
              reason:
                way === "conflicts reach ci.conflicts" ? expect.any(RevisionConflict) : test.fault,
            });

            if (drawn.again) {
              expect(yield* Effect.provide(test.ask("asked"), ci)).toBe(test.build("asked"));
            }
          }

          yield* quiet();
          const before = [test.tries(), test.starts.length];
          yield* pass("999 millis");
          expect([test.tries(), test.starts.length], "no try before the wait").toEqual(before);
          yield* minutes(3);
          expect(test.starts).toEqual(wanted);
          expect(yield* test.running).toEqual([test.build("asked")]);
          expect(yield* test.seats).toEqual(wanted.map(seatOf));
          const after = test.tries();
          yield* minutes(2);
          expect(test.tries(), "no try after it worked").toBe(after);
        }),
      ),
    RUNS,
  );
}

// C18. Plant: (1) a retry for each failed request: "one save" red. (2) the retry outlives the layer's scope: "closed" red. (3) try again with no growing wait: the
// count of tries red.
it.effect.prop(
  "C18 many failed requests owe one round: one save a try, one log line a failed try, at a growing wait; closing CI ends it, and the next open starts each build once",
  { drawn: texture },
  ({ drawn }) =>
    onBothHosts((lookup) =>
      Effect.gen(function* () {
        const test = yield* scene(drawn, 5, lookup);
        const parts = Arr.makeBy(drawn.others, (index) => `n${index}`);
        test.plan.failures = Number.POSITIVE_INFINITY;

        yield* Effect.scoped(
          Effect.gen(function* () {
            const ci = yield* test.open;

            for (const each of parts) {
              expect(said(yield* Effect.exit(Effect.provide(test.ask(each), ci)))).toBe(
                `CiUnavailable ${drawn.fault}`,
              );
            }

            yield* quiet();
            yield* pass("999 millis");
            expect(test.tries()).toBe(parts.length);
            yield* pass("1 milli");
            expect(test.tries(), "one save").toBe(parts.length + 1);
            yield* minutes(10);
            const retried = test.tries() - parts.length;
            // About one each 30 seconds once the wait has grown.
            expect(retried).toBeGreaterThan(10);
            expect(retried).toBeLessThan(40);
            expect(test.warnings()).toBe(retried);
          }),
        );

        const closed = test.tries();
        test.plan.failures = 0;
        yield* minutes(2);
        expect(test.tries(), "closed").toBe(closed);
        expect(test.starts).toEqual([]);
        yield* test.open;
        yield* quiet();
        yield* minutes(1);
        expect(test.starts).toEqual(parts.map(test.build));
      }),
    ),
  RUNS,
);

// C19. Plant: save a seat with no expected revision: "a higher class" red, two builds in one slot.
for (const meanwhile of ["a higher class", "the same class", "an ending"] as const) {
  it.effect.prop(
    `C19 the owed round is held between its read and its save while ${meanwhile} comes in: each build runs once and the slots are never passed`,
    { drawn: texture },
    ({ drawn }) =>
      onBothHosts((lookup) =>
        Effect.gen(function* () {
          const ending = meanwhile === "an ending";
          const slots = ending ? 2 : 1;
          const test = yield* scene(drawn, slots, lookup);
          const ci = yield* test.open;
          const changes = yield* follow(test.changes);
          yield* quiet();

          if (ending) {
            yield* Effect.provide(test.ask("late", "low"), ci);
          }

          const seated = test.tries();
          test.plan.failures = drawn.failures;
          yield* Effect.exit(Effect.provide(test.ask("asked", "low"), ci));
          test.plan.failures = 0;
          const gate = yield* Deferred.make<void>();
          test.plan.hold = Deferred.await(gate);
          yield* pass("1 second");
          expect(test.tries() - seated, "the retry is held").toBe(2);

          yield* ending
            ? test.end(test.build("late"))
            : Effect.provide(test.ask("late", meanwhile === "a higher class" ? "high" : "low"), ci);
          yield* quiet();
          yield* Deferred.succeed(gate, undefined);
          yield* minutes(1);

          const [first, second] =
            meanwhile === "the same class" ? ["asked", "late"] : ["late", "asked"];

          if (!ending) {
            expect(yield* test.running).toEqual([test.build(first)]);
            yield* test.end(test.build(first));
            yield* minutes(1);
          }

          const { ran, most } = ranIn(changes.items);
          expect(ran).toEqual([first, second].map(test.build));
          expect(most).toBeLessThanOrEqual(slots);
          expect(yield* test.running).toEqual([test.build(second)]);
          expect(yield* test.seats).toEqual(
            [first, second].map((each) => seatOf(test.build(each))),
          );
        }),
      ),
    RUNS,
  );
}

// C20. Plant: (1) save a seat with no expected revision: the most at once red. (2) no owed round, or forget a seat whose answer was lost: a build never runs.
it.effect.prop(
  "C20 two copies of CI on one ledger, failed or unanswered saves split over both, requests and endings while they retry: each build runs once, with one Seated, and the slots are never passed",
  { drawn: texture },
  ({ drawn }) =>
    onBothHosts((lookup) =>
      Effect.forEach(
        [false, true],
        (lands) =>
          Effect.scoped(
            Effect.gen(function* () {
              const slots = drawn.others;
              const test = yield* scene(drawn, slots, lookup);
              const [one, two] = [yield* test.open, yield* test.open];
              const changes = yield* follow(test.changes);
              yield* quiet();
              test.plan.failures = drawn.failures + 1;
              test.plan.lands = lands;
              const parts = Arr.makeBy(slots + 2, (index) => `n${index}`);

              for (const [index, each] of parts.entries()) {
                yield* Effect.exit(
                  Effect.provide(test.ask(each, "low"), index % 2 === 0 ? one : two),
                );
              }

              // The first retry is held between its read and its save while both copies seat builds of a higher class.
              const gate = yield* Deferred.make<void>();
              test.plan.hold = Deferred.await(gate);
              yield* pass("1 second");
              yield* Effect.forkScoped(Effect.provide(test.ask("late1"), one));
              yield* Effect.forkScoped(Effect.provide(test.ask("late2"), two));
              yield* quiet();
              yield* Deferred.succeed(gate, undefined);

              const all = [...parts, "late1", "late2"].map(test.build);

              for (let turn = 0; turn < all.length * 2; turn += 1) {
                yield* minutes(1);
                const [next] = yield* test.running;

                if (next !== undefined) {
                  yield* test.end(next);
                }
              }

              const { ran, most } = ranIn(changes.items);
              expect(ran.toSorted()).toEqual(all.toSorted());
              expect(most).toBeLessThanOrEqual(slots);
              expect((yield* test.seats).toSorted()).toEqual(all.map(seatOf).toSorted());
            }),
          ),
        { discard: true },
      ),
    ),
  RUNS,
);

// C21, a guard: it holds with no owed round too. Plant: owe a round on every error: two saves.
it.effect.prop(
  "C21 a seat the Ledger refuses is not tried again",
  { drawn: texture },
  ({ drawn }) =>
    onBothHosts((lookup) =>
      Effect.gen(function* () {
        const test = yield* scene(drawn, 1, lookup);
        const ci = yield* test.open;
        test.plan.failures = Number.POSITIVE_INFINITY;
        test.plan.refuse = true;
        expect(said(yield* Effect.exit(Effect.provide(test.ask("asked"), ci)))).toBe(
          "CiRefused AdmissionRefused",
        );
        yield* minutes(2);
        expect(test.tries()).toBe(1);
        expect(test.starts).toEqual([]);
      }),
    ),
  RUNS,
);

// C22. Plant: start a build inside the owed round's own fiber: "next" never starts.
it.effect.prop(
  "C22 a start the host never answers holds up no later owed round",
  { drawn: texture },
  ({ drawn }) =>
    onBothHosts((lookup) =>
      Effect.gen(function* () {
        const test = yield* scene(drawn, 5, lookup);
        const ci = yield* test.open;
        test.plan.silent = test.build("silent");

        for (const each of ["silent", "next"]) {
          test.plan.failures = drawn.failures;
          yield* Effect.exit(Effect.provide(test.ask(each), ci));
          yield* minutes(3);
        }

        expect(test.starts).toEqual(["silent", "next"].map(test.build));
      }),
    ),
  RUNS,
);

// C22 for an asker. Plant: start an unanswered seat inside the round that finds it: "next" is not answered.
it.effect.prop(
  "C22 a request that finds an unanswered seat starts its build, and does not wait for that start",
  { drawn: texture },
  ({ drawn }) =>
    onBothHosts((lookup) =>
      Effect.gen(function* () {
        const test = yield* scene(drawn, 5, lookup);
        const ci = yield* test.open;
        test.plan.silent = test.build("silent");
        test.plan.failures = 1;
        test.plan.lands = true;
        yield* Effect.exit(Effect.provide(test.ask("silent"), ci));
        const asker = yield* Effect.forkScoped(Effect.provide(test.ask("next"), ci));
        yield* quiet();
        expect(asker.pollUnsafe(), "answered").toEqual(Exit.succeed(test.build("next")));
        yield* minutes(2);
        expect(test.starts.toSorted()).toEqual(["next", "silent"].map(test.build));
      }),
    ),
  RUNS,
);

// C23. Plant: run no round after an owed round's start: "next" never starts.
it.effect.prop(
  "C23 the host says a build the owed round starts has ended: its slot goes to the next one",
  { drawn: texture },
  ({ drawn }) =>
    withMicrotasks(
      Effect.scoped(
        Effect.gen(function* () {
          const test = yield* scene(drawn, 1, true);
          yield* test.keep(test.waiting("over"));
          yield* test.keep(test.waiting("next"));
          test.plan.over = test.build("over");
          test.plan.failures = drawn.failures;
          yield* test.open;
          yield* minutes(4);
          expect(test.starts).toEqual(["over", "next"].map(test.build));
        }),
      ),
    ),
  RUNS,
);

// C23 when that ending cannot be saved. Plant: owe a round only after a start beside that worked: "next" never starts.
it.effect.prop(
  "C23 the save of that ending fails, or lands and its answer is lost: its slot still goes to the next one",
  { drawn: texture },
  ({ drawn }) =>
    withMicrotasks(
      Effect.scoped(
        Effect.gen(function* () {
          const test = yield* scene(drawn, 1, true);
          yield* test.keep(test.waiting("over"));
          yield* test.keep(test.waiting("next"));
          test.plan.over = test.build("over");
          test.plan.failures = drawn.failures;
          yield* test.open;

          while (test.tries() < drawn.failures) {
            yield* pass("1 second");
          }

          expect(test.starts, "no seat is saved yet").toEqual([]);
          test.plan.type = "Ended";
          test.plan.lands = drawn.again;
          test.plan.failures = drawn.again ? 1 : drawn.failures;
          yield* minutes(4);
          expect(test.plan.failures, "every planned failure happened").toBe(0);
          expect(test.starts).toEqual(["over", "next"].map(test.build));
        }),
      ),
    ),
  RUNS,
);

// C23 on the Ledger. Plant: start an unanswered seat without a look at where its build stands: "over" starts.
it.effect.prop(
  "C23 a build whose seat was unanswered and that is over by the next try is not started, and its slot goes to the next one",
  { drawn: texture },
  ({ drawn }) =>
    onBothHosts((lookup) =>
      Effect.gen(function* () {
        const test = yield* scene(drawn, 1, lookup);
        const ci = yield* test.open;
        const build = test.build("over");
        test.plan.failures = 1;
        test.plan.lands = true;
        yield* Effect.exit(Effect.provide(test.ask("over"), ci));
        yield* test.keep(test.waiting("next"));
        yield* test.keep(
          drawn.again
            ? Ended.make({ build, jobs: passed })
            : Canceled.make({ build, canceler: "person" }),
        );
        yield* minutes(2);
        expect(test.starts).toEqual([test.build("next")]);
      }),
    ),
  RUNS,
);

// C24. Plant: owe a round for a failed save alone, not for a failed start: "asked" never starts on the host without `lookup`.
it.effect.prop(
  "C24 the start of an older build fails in a request's round while two slots are free: both builds start",
  { drawn: texture },
  ({ drawn }) =>
    onBothHosts((lookup) =>
      Effect.gen(function* () {
        const test = yield* scene(drawn, 2, lookup);
        const ci = yield* test.open;
        const both = ["older", "asked"].map(test.build);
        yield* test.keep(test.waiting("older"));
        yield* test.failStarts;
        expect(said(yield* Effect.exit(Effect.provide(test.ask("asked"), ci)))).toBe(
          "CiUnavailable HostError",
        );
        expect(test.starts).toEqual([test.build("older")]);
        yield* test.restoreStarts;
        yield* minutes(1);
        expect((yield* test.running).toSorted()).toEqual(both.toSorted());
        expect(yield* test.seats).toEqual(both.map(seatOf));
      }),
    ),
  RUNS,
);

// C25 to C31: the save of an ending that got no answer.
const lostTexture = Arbitrary.all({
  drawn: texture,
  type: pick(["Ended", "Canceled"]),
  fault: pick(["Unreachable", "StorageFailed", "BadRow"]),
  failures: between(1, 6),
  late: between(1, 20_000),
  looks: between(0, 5),
  lag: Arbitrary.array(between(0, 900), { minLength: 5, maxLength: 5 }),
  picks: Arbitrary.array(between(0, 99), { minLength: 8, maxLength: 8 }),
});

const unanswered = (fault: string) =>
  fault === "BadRow"
    ? new BadRow({ cause })
    : fault === "Unreachable"
      ? new Unreachable({ cause })
      : new StorageFailed({ cause });

type Scene = Effect.Success<ReturnType<typeof scene>>;

const finish = (test: Scene, type: string, build: BuildId) =>
  type === "Ended" ? test.end(build) : test.cancel(build);

/** Opens CI with "first" running in the one slot and "next" waiting. */
const oneRuns = Effect.fnUntraced(function* (drawn: Drawn, lookup: boolean) {
  const test = yield* scene(drawn, 1, lookup);
  const ci = yield* test.open;
  yield* Effect.provide(test.ask("first"), ci);
  yield* Effect.provide(test.ask("next"), ci);

  return { test, first: test.build("first"), next: test.build("next") };
});

// C25. Plant: (1) owe nothing where recovery finds the build over: red with `lookup`. (2) owe nothing after an unconfirmed resend, or (3) after `BadRow`: "live"
// red without `lookup`.
for (const way of ["live", "startup"] as const) {
  it.effect.prop(
    `C25 ${way}: every answer to a saved ending is lost: the next build starts by itself once, with one ending on record and no save more than the one resend`,
    { lost: lostTexture },
    ({ lost }) =>
      onBothHosts((lookup) =>
        Effect.gen(function* () {
          const arm = { type: lost.type, lands: true, error: unanswered(lost.fault), failures: 9 };
          let test: Scene;

          if (way === "live") {
            ({ test } = yield* oneRuns(lost.drawn, lookup));
            Object.assign(test.plan, arm);
            yield* finish(test, lost.type, test.build("first"));
          } else {
            test = yield* scene(lost.drawn, 1, lookup);
            const first = test.build("first");
            yield* test.keep(test.waiting("first"));
            yield* test.keep(Seated.make({ build: first }));
            yield* test.keep(test.waiting("next"));
            yield* test.startOnHost(first);
            yield* quiet();
            yield* finish(test, lost.type, first);
            Object.assign(test.plan, arm);
            yield* test.open;
          }

          const [first, next] = [test.build("first"), test.build("next")];
          yield* minutes(1);
          expect(test.starts).toEqual(way === "live" ? [first, next] : [next]);
          expect(yield* test.running).toEqual([next]);
          expect(yield* test.seats).toEqual([first, next].map(seatOf));
          expect(yield* test.endings).toBe(1);
          expect(test.endingSaves()).toBe(
            lookup || way === "startup" || lost.fault === "BadRow" ? 1 : 2,
          );
        }),
      ),
    RUNS,
  );
}

// C26. Plant: owe nothing where recovery finds the build over: all three red.
for (const by of ["a request", "a startup round", "an owed round"] as const) {
  it.effect.prop(
    `C26 the answer to a start by ${by} is lost, its retry finds the build over, and the answer to that ending is lost: the next build starts once`,
    { lost: lostTexture },
    ({ lost }) =>
      withMicrotasks(
        Effect.scoped(
          Effect.gen(function* () {
            const test = yield* scene(lost.drawn, 1, true);
            const [first, next] = [test.build("first"), test.build("next")];
            const arm = {
              type: "Ended",
              lands: true,
              error: unanswered(lost.fault),
              failures: 1,
            };
            test.plan.lostStart = first;
            test.plan.over = first;

            if (by === "a startup round") {
              yield* test.keep(test.waiting("first"));
              yield* test.keep(test.waiting("next"));
              Object.assign(test.plan, arm);
              yield* test.open;
            } else {
              const ci = yield* test.open;

              if (by === "an owed round") {
                test.plan.failures = 1;
              }

              yield* Effect.exit(Effect.provide(test.ask("first"), ci));
              Object.assign(test.plan, arm);

              // The retry's save lands after the round the request owed has read.
              if (by === "a request") {
                test.plan.lag = [50];
              }

              yield* test.keep(test.waiting("next"));
            }

            yield* minutes(3);
            expect(test.plan.failures, "the planned failure happened").toBe(0);
            expect(test.starts).toEqual([first, next]);
            expect(yield* test.endings).toBe(1);
            expect(test.endingSaves()).toBe(1);
          }),
        ),
      ),
    RUNS,
  );
}

// C27. Plant: owe the round when the save fails, and nothing where recovery finds the build over: red.
it.effect.prop(
  "C27 on a host with lookup, a failed save lands late while reads of the seat fail: the next build still starts once",
  { lost: lostTexture },
  ({ lost }) =>
    withMicrotasks(
      Effect.scoped(
        Effect.gen(function* () {
          const { test, first, next } = yield* oneRuns(lost.drawn, true);
          Object.assign(test.plan, {
            type: lost.type,
            late: lost.late,
            error: unanswered(lost.fault),
            failures: lost.failures,
            looks: { work: 1, fail: lost.looks },
          });
          yield* finish(test, lost.type, first);
          yield* minutes(5);
          expect(test.starts).toEqual([first, next]);
          expect(yield* test.running).toEqual([next]);
          expect(yield* test.endings).toBe(1);
        }),
      ),
    ),
  RUNS,
);

// C28. Plant: let a round's failure reach the retry of the seat, in `onChange` or in `recoverStart`: two saves.
it.effect.prop(
  "C28 the seat that follows an ending is refused: one save of it and a log line, however the ending was kept",
  { lost: lostTexture },
  ({ lost }) =>
    onBothHosts((lookup) =>
      Effect.forEach(
        [false, true],
        (recovers) =>
          Effect.scoped(
            Effect.gen(function* () {
              const { test, first } = yield* oneRuns(lost.drawn, lookup);
              const before = test.tries();

              if (recovers) {
                // Without `lookup` a `BadRow` is not sent again, so its one save has to land.
                Object.assign(test.plan, {
                  type: lost.type,
                  lands: !lookup,
                  error: unanswered(lookup ? lost.fault : "BadRow"),
                  failures: 1,
                });
                yield* finish(test, lost.type, first);
                yield* quiet();
              }

              Object.assign(test.plan, {
                type: "Seated",
                lands: false,
                refuse: true,
                failures: Number.POSITIVE_INFINITY,
              });

              if (!recovers) {
                yield* finish(test, lost.type, first);
              }

              yield* minutes(5);
              expect(test.tries() - before).toBe(1);
              expect(test.warnings()).toBeGreaterThan(0);
              expect(yield* test.endings).toBe(1);
            }),
          ),
        { discard: true },
      ),
    ),
  RUNS,
);

// C29, a guard: green before this change too. Plant: resend twice: three saves.
it.effect.prop(
  "C29 an ending that does not reach the Ledger: with lookup it is saved until it does, without it is sent twice at most and its slot stays taken",
  { lost: lostTexture },
  ({ lost }) =>
    onBothHosts((lookup) =>
      Effect.gen(function* () {
        const { test, first, next } = yield* oneRuns(lost.drawn, lookup);
        const failures = lost.failures + 1;
        Object.assign(test.plan, { type: lost.type, error: unanswered(lost.fault), failures });
        yield* finish(test, lost.type, first);
        yield* minutes(6);
        expect(test.endingSaves()).toBe(lookup ? failures + 1 : lost.fault === "BadRow" ? 1 : 2);
        expect(yield* test.endings).toBe(lookup ? 1 : 0);
        expect(test.starts).toEqual(lookup ? [first, next] : [first]);
      }),
    ),
  RUNS,
);

// C30, one copy. Plant: owe the round when the save fails, beside the retry or the resend: two start calls for "next".
it.effect.prop(
  "C30 with a slow Ledger, one ending without an answer gives the next build one start call",
  { lost: lostTexture },
  ({ lost }) =>
    onBothHosts((lookup) =>
      Effect.gen(function* () {
        const { test, first, next } = yield* oneRuns(lost.drawn, lookup);
        Object.assign(test.plan, {
          type: lost.type,
          lands: lost.drawn.again,
          failures: 1,
          lag: lost.lag,
        });
        yield* finish(test, lost.type, first);
        yield* minutes(5);
        expect(test.starts).toEqual([first, next]);
        expect(yield* test.endings).toBe(1);
      }),
    ),
  RUNS,
);

// C30, two copies. Plant: (1) owe nothing where recovery finds the build over, or after an unconfirmed resend: builds left waiting. (2) save a seat with no
// expected revision: more builds at once than slots.
it.effect.prop(
  "C30 two copies on a slow Ledger, requests between endings, and saves of endings and seats without an answer: each build runs once, ends once, and the slots are never passed",
  { lost: lostTexture },
  ({ lost }) =>
    onBothHosts((lookup) =>
      Effect.gen(function* () {
        const slots = Math.min(3, lost.drawn.others);
        const test = yield* scene(lost.drawn, slots, lookup);
        const copies = [yield* test.open, yield* test.open] as const;
        const changes = yield* follow(test.changes);
        yield* quiet();
        const parts = Arr.makeBy(slots + 3, (index) => `n${index}`);

        for (const [index, each] of parts.entries()) {
          yield* Effect.provide(test.ask(each, "low"), copies[index % 2 === 0 ? 0 : 1]);
        }

        test.plan.lag = lost.lag;

        for (let turn = 0; turn < (slots + 9) * 2; turn += 1) {
          const drawn = lost.picks[turn % 8] ?? 0;
          Object.assign(test.plan, {
            type: ["Ended", "Canceled", "Seated"][drawn % 3],
            // Without `lookup` an ending that never lands holds its slot for ever: C29.
            lands: !lookup || drawn % 2 === 0,
            error: unanswered(["Unreachable", "StorageFailed", "BadRow"][drawn % 3] ?? ""),
            failures: drawn % 5,
          });
          const running = yield* test.running;
          const build = running[drawn % Math.max(1, running.length)];

          if (build !== undefined) {
            yield* finish(test, drawn % 2 === 0 ? "Canceled" : "Ended", build);
          }

          if (turn < 3) {
            for (const [index, ci] of copies.entries()) {
              const part = `late${turn}${index}`;
              parts.push(part);
              yield* Effect.forkScoped(
                Effect.delay(Effect.exit(Effect.provide(test.ask(part), ci)), (300 * drawn) % 2500),
              );
            }
          }

          yield* minutes(2);
        }

        const all = parts.map(test.build);
        const { ran, most } = ranIn(changes.items);
        expect(ran.toSorted()).toEqual(all.toSorted());
        expect(most).toBeLessThanOrEqual(slots);
        expect(yield* test.endings).toBe(all.length);
        expect((yield* test.seats).toSorted()).toEqual(all.map(seatOf).toSorted());
      }),
    ),
  RUNS,
);

// C31. Plant: owe nothing when the resend is refused: red.
it.effect.prop(
  "C31 on a host without lookup, the answer to a saved ending is lost and the resend is refused: the refusal is not sent again, and the next build starts once",
  { lost: lostTexture },
  ({ lost }) =>
    withMicrotasks(
      Effect.scoped(
        Effect.gen(function* () {
          const { test, first, next } = yield* oneRuns(lost.drawn, false);
          Object.assign(test.plan, {
            type: lost.type,
            lands: true,
            refuseNext: true,
            failures: Number.POSITIVE_INFINITY,
          });
          yield* finish(test, lost.type, first);
          yield* minutes(5);
          expect(test.starts).toEqual([first, next]);
          expect(yield* test.running).toEqual([next]);
          expect(yield* test.endings).toBe(1);
          expect(test.endingSaves()).toBe(2);
        }),
      ),
    ),
  RUNS,
);
