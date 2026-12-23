// C32 to C40, the laws of work that a copy of CI left on record: a waiting build with a free slot, or a seat whose build nobody starts. The copy that stays
// open finishes it by itself, with no request, ending or reopen. A worker is a build the host's own changes say began, counted apart from calls to `start`,
// which may be more. Real CI layers over one memory ledger and one memory host, on a host with `lookup` and on one without, on the test's own clock.
import { expect, it } from "@effect/vitest";
import { BadRow, StorageFailed, Unreachable } from "@kalfa/ledger";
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
import { RUNS } from "./CI.world.test-support.ts";
import { Seated } from "./Fact.ts";

const leftTexture = Arbitrary.all({
  drawn: texture,
  slots: between(1, 3),
  /** The builds asked for beside the first one. */
  others: between(0, 3),
  /** How long until a caller gives up or a copy closes, in milliseconds. */
  after: between(0, 10_000),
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
            startsMeet(test, fit, { reaches: "never", answers: false });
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
          startsMeet(test, fit, { reaches: way === "lost" ? "never" : 0, answers: false });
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
            startsMeet(test, fit, { reaches: 0, answers: false });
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
        startsMeet(test, fit, { reaches: left.slow, answers: true });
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

// C40. Plant: follow the record once, with no retry: red.
it.effect.prop(
  "C40 the follow of the record fails, or reads a row CI cannot: it starts over, and the work left meanwhile is done once",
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
        yield* runsOut(world, all, left.slots);
      }),
    ),
  RUNS,
);
