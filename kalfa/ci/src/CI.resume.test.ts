// C32 to C43, the laws of work that a copy of CI left on record: a waiting build with a free slot, or a seat whose build nobody starts. The copy that stays
// open finishes it by itself, with no request, ending or reopen. A worker is a build the host's own changes say began, counted apart from calls to `start`,
// which may be more. Real CI layers over one memory ledger and one memory host, on a host with `lookup` and on one without, on the test's own clock.
import { expect, it } from "@effect/vitest";
import { BadRow, StorageFailed, Unreachable } from "@kalfa/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import {
  Arbitrary,
  Array as Arr,
  Context,
  DateTime,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Scope,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import type { BuildId } from "./Build.ts";
import { between, pick } from "./BuildHost.test-support.ts";
import { type HostBuild, HostWaiting } from "./BuildHost.ts";
import { quiet } from "./CI.catchup.test-support.ts";
import {
  type Scene,
  type StartFate,
  cause,
  minutes,
  onBothHosts,
  pass,
  ranIn,
  scene,
  seatOf,
  texture,
} from "./CI.seat-recovery.test-support.ts";
import { follow } from "./CI.test-support.ts";
import type * as CI from "./CI.ts";
import { RUNS, said } from "./CI.world.test-support.ts";
import { Seated } from "./Fact.ts";

const leftTexture = Arbitrary.all({
  drawn: texture,
  slots: between(1, 3),
  /** The builds asked for beside the first one. */
  others: between(0, 3),
  /** How long until a caller gives up or a copy closes, in milliseconds. */
  after: between(0, 10_000),
  /** How long the answer to a save takes, in milliseconds. */
  reply: between(1, 10_000),
  /** How long a slow start takes to reach the host, in milliseconds. */
  slow: between(0, 60_000),
  follows: pick(["Unreachable", "StorageFailed", "BadRow", "a row CI cannot read"]),
});

type Left = typeof leftTexture extends Arbitrary.Arbitrary<infer A> ? A : never;

type Changes = { readonly items: ReadonlyArray<HostBuild> };

/** A scene with the builds this case asks for, those the slots have room for, and what the host said it ran. */
const leaves = Effect.fnUntraced(function* (left: Left, lookup: boolean) {
  const test = yield* scene(left.drawn, left.slots, lookup);
  const parts = Arr.makeBy(left.others + 1, (index) => `n${index}`);
  const changes: Changes = yield* follow(test.changes);
  const all = parts.map(test.build);

  return { test, parts, changes, all, fit: all.slice(0, left.slots) };
});

/** Opens a copy of CI that the case closes. */
const closing = Effect.fnUntraced(function* (test: Scene) {
  const scope = yield* Scope.make();
  yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void));

  return { ci: yield* Scope.provide(test.open, scope), close: Scope.close(scope, Exit.void) };
});

/** Asks for each build at once, each from a caller of its own. */
const askAll = (test: Scene, parts: ReadonlyArray<string>, ci: Context.Context<CI.CI>) =>
  Effect.forEach(parts, (part) =>
    Effect.forkScoped(Effect.exit(Effect.provide(test.ask(part), ci))),
  ).pipe(Effect.tap(() => quiet()));

/** Every save of a seat waits from now on: before it reaches the Ledger, or before its answer comes back. */
const holdSaves = (test: Scene, kept: boolean) =>
  Object.assign(test.plan, { hold: Effect.never, holds: Number.POSITIVE_INFINITY, kept });

/** The next save of a seat goes through again. Those held stay held. */
const letSaves = (test: Scene) =>
  Object.assign(test.plan, { hold: Effect.void, holds: 1, kept: false });

/** These become of the next starts, one for each build. */
const startsMeet = (test: Scene, builds: ReadonlyArray<BuildId>, fate: StartFate) => {
  test.plan.nextStarts = builds.map(() => fate);
};

/** Each of these builds has one worker now, and no other build has. */
const oneWorkerEach = Effect.fnUntraced(function* (
  { test, changes }: { readonly test: Scene; readonly changes: Changes },
  builds: ReadonlyArray<BuildId>,
) {
  expect(ranIn(changes.items).ran.toSorted(), "workers").toEqual(builds.toSorted());
  expect((yield* test.running).toSorted()).toEqual(builds.toSorted());
});

/** Ends each running build in turn: each slot goes to the next build, and at the end each has had one worker and one seat. */
const runsOut = Effect.fnUntraced(function* (
  { test, changes }: { readonly test: Scene; readonly changes: Changes },
  all: ReadonlyArray<BuildId>,
  slots: number,
) {
  for (let turn = 0; turn < all.length; turn += 1) {
    const [next] = yield* test.running;

    if (next !== undefined) {
      yield* test.end(next);
      yield* pass("2 seconds");
    }
  }

  const { ran, most } = ranIn(changes.items);
  expect(ran.toSorted(), "workers").toEqual(all.toSorted());
  expect(most).toBeLessThanOrEqual(slots);
  expect(yield* test.running).toEqual([]);
  expect((yield* test.seats).toSorted()).toEqual(all.map(seatOf).toSorted());
});

// C32. Plant: (1) no follow of the record, or (2) never take over a running build: both red.
for (const lost of ["the start", "the answer to the save"] as const) {
  it.effect.prop(
    `C32 a copy of CI saves seats, loses ${lost} and closes: the copy that stays open starts each build once`,
    { left: leftTexture },
    ({ left }) =>
      onBothHosts((lookup) =>
        Effect.gen(function* () {
          const world = yield* leaves(left, lookup);
          const { test, parts, all, fit } = world;
          const { ci, close } = yield* closing(test);
          yield* test.open;
          yield* quiet();

          if (lost === "the start") {
            startsMeet(test, fit, { reaches: "never", answers: "never" });
          } else {
            holdSaves(test, true);
          }

          yield* askAll(test, parts, ci);
          expect(yield* test.seats).toEqual(fit.map(seatOf));
          expect(yield* test.running).toEqual([]);
          letSaves(test);
          yield* TestClock.adjust(left.after);
          yield* close;
          yield* pass("2 seconds");
          yield* oneWorkerEach(world, fit);
          yield* runsOut(world, all, left.slots);
        }),
      ),
    RUNS,
  );
}

// C33. Plant: (1) no follow of the record, and owe nothing when a round stops: both red. Either one alone heals "not on record". (2) owe nothing when a
// round stops, or keep its mark: "on record" red, since the record does not grow again.
for (const kept of [false, true]) {
  it.effect.prop(
    `C33 every caller gives up while its seat is being saved, ${kept ? "the save on record" : "the save not on record"}: each build starts once, with one Seated`,
    { left: leftTexture },
    ({ left }) =>
      onBothHosts((lookup) =>
        Effect.gen(function* () {
          const world = yield* leaves(left, lookup);
          const { test, parts, all, fit } = world;
          const ci = yield* test.open;
          holdSaves(test, kept);
          const callers = yield* askAll(test, parts, ci);
          expect(yield* test.running).toEqual([]);
          letSaves(test);
          yield* TestClock.adjust(left.after);
          yield* Fiber.interruptAll(callers);
          yield* pass("2 seconds");
          yield* oneWorkerEach(world, fit);
          yield* runsOut(world, all, left.slots);
        }),
      ),
    RUNS,
  );
}

// C34. Plant: (1) no follow of the record: both red. (2) with it, a round when a known request is asked again: "asked again" red, the repeat calls the host.
for (const again of [false, true]) {
  it.effect.prop(
    `C34 a copy that is gone left requests on record, ${again ? "asked again" : "not asked again"}: each build starts once${again ? ", and the repeat calls no host" : ""}`,
    { left: leftTexture },
    ({ left }) =>
      onBothHosts((lookup) =>
        Effect.gen(function* () {
          const world = yield* leaves(left, lookup);
          const { test, parts, all, fit } = world;
          const ci = yield* test.open;
          yield* quiet();

          for (const part of parts) {
            yield* test.keep(test.waiting(part));
          }

          if (again) {
            const before = yield* test.hostCalls;

            for (const part of parts) {
              expect(yield* Effect.provide(test.ask(part), ci)).toBe(test.build(part));
            }

            yield* quiet();
            expect(yield* test.hostCalls, "a repeat calls no host").toBe(before);
          }

          yield* quiet();
          yield* pass("2 seconds");
          yield* oneWorkerEach(world, fit);
          yield* runsOut(world, all, left.slots);
        }),
      ),
    RUNS,
  );
}

// C35. Plant: (1) keep the mark when a round stops: "lost" red. (2) let go of the build and owe nothing: "lost" red. (3) start without asking a host that has
// `lookup`: "accepted" red, two starts.
for (const way of ["lost", "accepted"] as const) {
  it.effect.prop(
    `C35 every caller gives up on a start that is ${way}: each build has one worker`,
    { left: leftTexture },
    ({ left }) =>
      onBothHosts((lookup) =>
        Effect.gen(function* () {
          const world = yield* leaves(left, lookup);
          const { test, parts, all, fit } = world;
          const ci = yield* test.open;
          startsMeet(test, fit, { reaches: way === "lost" ? "never" : 0, answers: "never" });
          const callers = yield* askAll(test, parts, ci);
          expect(test.starts.toSorted()).toEqual(fit.toSorted());
          yield* oneWorkerEach(world, way === "lost" ? [] : fit);
          yield* TestClock.adjust(left.after);
          yield* Fiber.interruptAll(callers);
          yield* pass("2 seconds");
          yield* oneWorkerEach(world, fit);

          if (way === "accepted" && lookup) {
            expect(test.starts, "no second start").toHaveLength(fit.length);
          }

          yield* runsOut(world, all, left.slots);
        }),
      ),
    RUNS,
  );
}

// C36. Plant: no follow of the record: red.
for (const kept of ["an ending", "a cancel"] as const) {
  it.effect.prop(
    `C36 a copy saves ${kept} and closes before its round: the copy that stays open gives the slot to the next build`,
    { left: leftTexture },
    ({ left }) =>
      onBothHosts((lookup) =>
        Effect.gen(function* () {
          const world = yield* leaves(left, lookup);
          const { test, changes } = world;
          const { ci, close } = yield* closing(test);
          // The copy that stays open hears of the ending once it is on record.
          const heard = yield* Deferred.make<void>();
          yield* test.openHearing((all) => all.pipe(Stream.tap(() => Deferred.await(heard))));
          yield* quiet();
          // The slots are full, and one build more than was drawn waits.
          const parts = Arr.makeBy(left.slots + left.others + 1, (index) => `n${index}`);
          const all = parts.map(test.build);

          for (const part of parts) {
            yield* Effect.provide(test.ask(part), ci);
          }

          yield* pass("2 seconds");
          yield* oneWorkerEach(world, all.slice(0, left.slots));
          holdSaves(test, false);
          const first = Arr.getUnsafe(all, 0);
          yield* kept === "an ending" ? test.end(first) : test.cancel(first);
          yield* quiet();
          expect(yield* test.endings).toBe(1);
          yield* close;
          letSaves(test);
          yield* Deferred.succeed(heard, undefined);
          yield* pass("2 seconds");
          const { ran, most } = ranIn(changes.items);
          expect(ran, "workers").toEqual(all.slice(0, left.slots + 1));
          expect(most).toBe(left.slots);
          yield* runsOut(world, all, left.slots);
        }),
      ),
    RUNS,
  );
}

// C37, a control: green before this change too. Plant: a host that forgets a build it has: two workers.
for (const by of ["the caller asks", "the other copy asks"] as const) {
  it.effect.prop(
    `C37 the host accepted the start and its answer is lost, then ${by} the host again: one worker`,
    { left: leftTexture },
    ({ left }) =>
      onBothHosts((lookup) =>
        Effect.gen(function* () {
          const world = yield* leaves(left, lookup);
          const { test, parts, all, fit } = world;
          const { ci, close } = yield* closing(test);
          // The other copy hears nothing of the start before it asks.
          const heard = yield* Deferred.make<void>();
          yield* test.openHearing((every) => every.pipe(Stream.tap(() => Deferred.await(heard))));
          yield* quiet();

          if (by === "the caller asks") {
            test.plan.lostStart = Arr.getUnsafe(fit, 0);
            yield* askAll(test, parts, ci);
          } else {
            startsMeet(test, fit, { reaches: 0, answers: "never" });
            yield* askAll(test, parts, ci);
            yield* TestClock.adjust(left.after);
            yield* close;
          }

          yield* pass("2 seconds");
          yield* Deferred.succeed(heard, undefined);
          yield* minutes(1);
          yield* oneWorkerEach(world, fit);
          yield* runsOut(world, all, left.slots);
        }),
      ),
    RUNS,
  );
}

// C38, a control: green before this change too. Plant: a host that forgets a build it has: two workers.
it.effect.prop(
  "C38 two copies stay open and one's starts are slow to reach the host: one worker for each build, and one more start at most",
  { left: leftTexture },
  ({ left }) =>
    onBothHosts((lookup) =>
      Effect.gen(function* () {
        const world = yield* leaves(left, lookup);
        const { test, parts, all, fit } = world;
        const ci = yield* test.open;
        yield* test.open;
        yield* quiet();
        startsMeet(test, fit, { reaches: left.slow, answers: "comes" });
        yield* askAll(test, parts, ci);
        yield* minutes(2);
        yield* oneWorkerEach(world, fit);
        expect(test.starts.length).toBeLessThanOrEqual(fit.length * 2);
        yield* runsOut(world, all, left.slots);
      }),
    ),
  RUNS,
);

// C39. Plant: count `HostWaiting` as a start: red.
it.effect.prop(
  "C39 the host says that a build waits, which it was only asked about, and the copy that asked is gone: the open copy starts it once",
  { left: leftTexture },
  ({ left }) =>
    onBothHosts((lookup) =>
      Effect.gen(function* () {
        const world = yield* leaves(left, lookup);
        const { test, parts, all, fit } = world;
        const at = yield* DateTime.now;
        const told = yield* Deferred.make<void>();
        yield* test.openHearing((changes) =>
          Stream.merge(
            changes,
            Stream.fromIterable(all.map((build) => new HostWaiting({ build, at }))).pipe(
              Stream.tap(() => Deferred.succeed(told, undefined)),
            ),
          ),
        );
        yield* Deferred.await(told);
        yield* quiet();

        for (const part of parts) {
          yield* test.keep(test.waiting(part));
        }

        for (const build of fit) {
          yield* test.keep(Seated.make({ build }));
        }

        yield* quiet();
        yield* pass("2 seconds");
        yield* oneWorkerEach(world, fit);
        yield* runsOut(world, all, left.slots);
      }),
    ),
  RUNS,
);

// C40. Plant: (1) follow the record once, with no retry: red. (2) start over and say nothing: the count of warnings red.
it.effect.prop(
  "C40 the follow of the record fails, or reads a row CI cannot: it says so each time and starts over, and the work left meanwhile is done once",
  { left: leftTexture },
  ({ left }) =>
    onBothHosts((lookup) =>
      Effect.gen(function* () {
        const world = yield* leaves(left, lookup);
        const { test, parts, all, fit } = world;
        const faults = {
          Unreachable: new Unreachable({ cause }),
          StorageFailed: new StorageFailed({ cause }),
          BadRow: new BadRow({ cause }),
          "a row CI cannot read": undefined,
        };
        const { failures } = left.drawn;
        test.plan.follows = { failures, fault: faults[left.follows] };
        yield* test.open;
        yield* quiet();

        for (const part of parts) {
          yield* test.keep(test.waiting(part));
        }

        for (const build of left.drawn.again ? fit : []) {
          yield* test.keep(Seated.make({ build }));
        }

        yield* minutes(2);
        yield* oneWorkerEach(world, fit);
        expect(test.plan.follows.failures, "every planned failure happened").toBe(0);
        expect(test.warnings(), "a warning for each failed follow").toBe(failures);
        yield* runsOut(world, all, left.slots);
      }),
    ),
  RUNS,
);

// C41. Plant: pass over a build while a round of this copy saves its seat, and owe nothing when that save fails: red.
for (const answer of ["a conflict", "a refusal"] as const) {
  it.effect.prop(
    `C41 a copy waits for the answer to its save, ${answer}, while the other seats the build, loses its start and closes: the first starts it once`,
    { left: leftTexture },
    ({ left }) =>
      onBothHosts((lookup) =>
        Effect.gen(function* () {
          const world = yield* leaves(left, lookup);
          const { test } = world;
          const { ci: other, close } = yield* closing(test);
          const ci = yield* test.open;
          yield* quiet();
          const all = ["first", "rival", ...world.parts].map(test.build);
          const fit = all.slice(0, left.slots);
          const read = yield* Deferred.make<void>();
          test.plan.hold = Deferred.await(read);
          yield* askAll(test, ["first"], ci);
          // Its save is on the way. Another entry lands first, so the Ledger answers with a conflict.
          yield* test.keep(test.waiting("rival"));
          Object.assign(test.plan, {
            replies: [left.reply],
            refuse: answer === "a refusal",
            failures: answer === "a refusal" ? 1 : 0,
          });
          yield* Deferred.succeed(read, undefined);
          yield* quiet();
          expect(yield* test.seats).toEqual([]);
          // Each caller of the other copy seats one build and waits for its start.
          startsMeet(test, world.fit, { reaches: "never", answers: "never" });
          yield* askAll(test, world.parts, other);
          expect(yield* test.seats).toEqual(all.slice(0, world.fit.length).map(seatOf));
          yield* TestClock.adjust(left.after);
          yield* close;
          yield* pass("2 seconds");
          yield* oneWorkerEach(world, fit);
          yield* runsOut(world, all, left.slots);
        }),
      ),
    RUNS,
  );
}

// C42. Plant: no follow of the record: red.
it.effect.prop(
  "C42 the save of a request fails, the owed round runs, and only then the save lands: the build starts once, and asking again calls no host",
  { left: leftTexture },
  ({ left }) =>
    onBothHosts((lookup) =>
      Effect.gen(function* () {
        const world = yield* leaves(left, lookup);
        const { test, parts, all, fit } = world;
        const ci = yield* test.open;
        const late = 2000 + left.after;
        Object.assign(test.plan, { type: "Requested", failures: parts.length, late });
        const callers = yield* askAll(test, parts, ci);

        for (const caller of callers) {
          expect(said(yield* Fiber.join(caller))).toBe(`CiUnavailable ${left.drawn.fault}`);
        }

        yield* TestClock.adjust(late - 1);
        yield* quiet();
        expect(yield* test.asked, "nothing is on record yet").toEqual([]);
        yield* pass("1 milli");
        expect(yield* test.asked).toEqual(all);

        if (left.drawn.again) {
          const before = yield* test.hostCalls;

          for (const part of parts) {
            expect(yield* Effect.provide(test.ask(part), ci)).toBe(test.build(part));
          }

          expect(yield* test.hostCalls, "a repeat calls no host").toBe(before);
        }

        yield* pass("2 seconds");
        yield* oneWorkerEach(world, fit);
        yield* runsOut(world, all, left.slots);
      }),
    ),
  RUNS,
);

const lags = pick([0, 0, 0, 30, 600, 3000]);
const step = Arbitrary.all({
  does: pick([
    "the first is asked",
    "the first is asked",
    "the other is asked",
    "the other is asked",
    "a request is left",
    "the next save lands late",
    "a caller gives up",
    "a build ends",
    "time passes",
  ]),
  which: between(0, 9),
  wait: pick([0, 0, 0, 10, 100, 900, 1100, 3000]),
});
const orders = Arbitrary.all({
  drawn: texture,
  slots: between(1, 2),
  /** The steps before the other copy closes. */
  before: Arbitrary.array(step, { minLength: 1, maxLength: 6 }),
  /** The steps after it. Few, since each new entry gives the open copy one more look at the record. */
  after: Arbitrary.array(step, { minLength: 0, maxLength: 2 }),
  lag: Arbitrary.array(lags, { minLength: 1, maxLength: 12 }),
  replies: Arbitrary.array(pick([0, 600, 3000, 6000]), { minLength: 0, maxLength: 8 }),
  starts: Arbitrary.array(
    Arbitrary.all({
      reaches: pick(["never", "never", 0, 700, 8000]),
      answers: pick(["fails", "fails", "comes"]),
    }),
    { minLength: 0, maxLength: 5 },
  ),
});

// C43. Plant: (1) no follow of the record: red. (2) C41's: red in thousands of runs, which is why C41 plays that order by itself.
it.effect.prop(
  "C43 two copies in any order of asks, endings, late saves and callers that give up, over a slow Ledger and lost starts, and one closes: each build on record has one worker",
  { order: orders },
  ({ order }) =>
    onBothHosts((lookup) =>
      Effect.gen(function* () {
        const test = yield* scene(order.drawn, order.slots, lookup);
        const changes: Changes = yield* follow(test.changes);
        const { ci: other, close } = yield* closing(test);
        const ci = yield* test.open;
        yield* quiet();
        const callers: Array<Fiber.Fiber<unknown>> = [];
        let open = true;
        Object.assign(test.plan, {
          lag: order.lag,
          replies: [...order.replies],
          // A start that never reaches the host has no answer to give.
          nextStarts: order.starts.map(({ reaches, answers }) => ({
            reaches,
            answers: reaches === "never" ? "fails" : answers,
          })),
        });

        const steps = [...order.before, ...order.after];

        for (const [index, { does, which, wait }] of steps.entries()) {
          const part = `n${index}`;

          if (index === order.before.length) {
            open = false;
            yield* close;
          }

          if (does === "the first is asked") {
            callers.push(...(yield* askAll(test, [part], ci)));
          } else if (does === "the other is asked" && open) {
            callers.push(...(yield* askAll(test, [part], other)));
          } else if (does === "a request is left") {
            yield* test.keep(test.waiting(part));
          } else if (does === "the next save lands late") {
            const type = which % 2 === 0 ? "Requested" : "Seated";
            Object.assign(test.plan, { type, failures: 1, late: 1 + 800 * which });
          } else if (does === "a caller gives up" && callers.length > 0) {
            yield* Fiber.interrupt(Arr.getUnsafe(callers, which % callers.length));
          } else if (does === "a build ends") {
            const [running] = yield* test.running;
            yield* running === undefined ? Effect.void : test.end(running);
          }

          yield* TestClock.adjust(wait);
          yield* quiet();
        }

        yield* close;
        Object.assign(test.plan, { lag: [], replies: [], nextStarts: [], failures: 0 });
        yield* minutes(2);

        for (let turn = 0; turn < steps.length; turn += 1) {
          for (const running of yield* test.running) {
            yield* test.end(running);
          }

          yield* pass("2 seconds");
          yield* pass("2 seconds");
        }

        const asked = yield* test.asked;
        const { ran, most } = ranIn(changes.items);
        expect(ran.toSorted(), "workers").toEqual(asked.toSorted());
        expect(most).toBeLessThanOrEqual(order.slots);
        expect((yield* test.seats).toSorted()).toEqual(asked.map(seatOf).toSorted());
        expect(yield* test.endings).toBe(asked.length);
      }),
    ),
  {
    arbitrary: { runs: runsFor({ fast: 60, full: 600 }) },
    timeout: 60_000,
  },
);
