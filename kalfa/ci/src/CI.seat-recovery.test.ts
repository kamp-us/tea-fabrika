// C17 to C24, the laws of a round that failed: CI owes one more round and runs it by itself, so a waiting build with a free slot starts with no other request,
// ending or reopen. Real CI layers over one memory ledger and one memory host, on a host with `lookup` and on one without. The faults, the held save and the
// host's odd answers sit in `scene`. It runs in memory on every pull request, on the test's own clock.
import { expect, it } from "@effect/vitest";
import {
  AdmissionRefused,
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
} from "./BuildHost.test-support.ts";
import { BuildHost, HostBuild, HostEnded } from "./BuildHost.ts";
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
    /** What goes wrong from now on: this many saves of one type fail, each kept all the same when `lands`. */
    const plan = {
      type: "Seated",
      failures: 0,
      lands: false,
      refuse: false,
      /** The next seat waits for this between CI's read and its save. */
      hold: Effect.void,
      /** The host never answers a start of this build. */
      silent: "",
      /** The host says of this build that it ended, though no change ever told so. */
      over: "",
    };

    const append: RemoteLedger["Service"]["append"] = (...args) =>
      Effect.gen(function* () {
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

        if (plan.lands) {
          yield* ledger.append(...args);
        }

        return yield* plan.refuse
          ? new AdmissionRefused({ admission: "test", reason: "no" })
          : fault;
      });

    const world = shared.pipe(
      Context.add(RemoteLedger, RemoteLedger.of({ ...ledger, append })),
      Context.add(
        BuildHost,
        BuildHost.of({
          ...host,
          start: (...args) =>
            Effect.suspend(() => {
              starts.push(args[0]);

              return args[0] === plan.silent ? Effect.never : host.start(...args);
            }),
          ...(lookup
            ? {
                lookup: (work) =>
                  Effect.map(host.list(DateTime.makeUnsafe(0)), (all) =>
                    Option.map(
                      Option.fromUndefinedOr(all.find((each) => each.build === work.build)),
                      (now) =>
                        now.build === plan.over
                          ? new HostEnded({ build: now.build, at: now.at, jobs: passed })
                          : now,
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
      failStarts: controls.fail("start", Option.some(new HostError({}))),
      restoreStarts: controls.fail("start", Option.none()),
      running: Effect.map(host.list(DateTime.makeUnsafe(0)), (all) =>
        all.filter(isRunning).map((each) => each.build),
      ),
      seats: Effect.map(entriesIn(watched.inner, STREAM), (all) =>
        all.filter(({ type }) => type === "Seated").map((entry) => entry.id),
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

/** Runs one case on a host without `lookup`, as GitHub's, and on one with it, as the local one. */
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
