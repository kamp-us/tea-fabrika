// Bugs that only the split "write an event, then write what it does" allows.
import { it } from "@effect/vitest";
import { Deferred, Effect, Schema } from "effect";
import { TestClock } from "effect/testing";
import { expect } from "vitest";

import { disk, layerDisk } from "../../../contenders/eventlog/journals.ts";
import { emit, event, type EventDef, fold, foldCommits, program, read, spawn, step } from "../../../contenders/eventlog/kernel.ts";
import { broken } from "./law.ts";

const Item = Schema.Struct({ id: Schema.String });
const Added = event("set/added", Item);
const Removed = event("set/removed", Item);
type Set_ = ReadonlyArray<string>;
const add = (s: Set_, { id }: { id: string }) => [...s, id];
const remove = (s: Set_, { id }: { id: string }) => s.filter((x) => x !== id);

it.effect("F1 order inside a step is lost: a fold applies events by the order of its `.on` lines, not the order said", () =>
  Effect.gen(function* () {
    const members = fold("set", [] as Set_).on(Added, add).on(Removed, remove);
    const oneStep = yield* spawn(program("p", {}), "one");
    yield* oneStep.transact(emit(Added({ id: "x" })));
    // Move x to the end: take it out, put it back. One atomic step.
    yield* oneStep.transact(Effect.andThen(emit(Removed({ id: "x" })), emit(Added({ id: "x" }))));

    const twoSteps = yield* spawn(program("p", {}), "two");
    yield* twoSteps.transact(emit(Added({ id: "x" })));
    yield* twoSteps.transact(emit(Removed({ id: "x" })));
    yield* twoSteps.transact(emit(Added({ id: "x" })));

    // The same events in the same order. In three steps x is there, in two steps x is gone.
    expect(yield* twoSteps.query(read(members))).toEqual(["x"]);
    broken<Set_>(yield* oneStep.query(read(members)), { law: ["x"], observed: [] });
  }).pipe(Effect.provide(layerDisk(disk()))),
);

it.effect("F2 reordering the `.on` lines of a fold changes the state of a log already written (T8: declarations reordered)", () =>
  Effect.gen(function* () {
    const before = fold("set", [] as Set_).on(Added, add).on(Removed, remove);
    const after = fold("set", [] as Set_).on(Removed, remove).on(Added, add);
    const p = yield* spawn(program("p", {}), "p");
    yield* p.transact(emit(Added({ id: "x" })));
    yield* p.transact(Effect.andThen(emit(Removed({ id: "x" })), emit(Added({ id: "x" }))));
    const same = JSON.stringify(yield* p.query(read(before))) === JSON.stringify(yield* p.query(read(after)));
    broken(same, { law: true, observed: false });
  }).pipe(Effect.provide(layerDisk(disk()))),
);

/** The small fix for F1 and F2: one walk over the events, and for each event the cases that know it. */
const inOrder = <S>(name: string, initial: S, cases: ReadonlyArray<readonly [EventDef<any>, (state: S, payload: any) => S]>) =>
  foldCommits(name, initial, (state, commit) => {
    let now = state;
    for (const entry of commit.events) for (const [def, f] of cases) if (def.is(entry)) now = f(now, def.decode(entry));
    return now;
  });

it.effect("F1b the fix HOLDS: a fold that walks the events in the order said gives x in one step, whatever the order of its cases", () =>
  Effect.gen(function* () {
    const p = yield* spawn(program("p", {}), "p");
    yield* p.transact(emit(Added({ id: "x" })));
    yield* p.transact(Effect.andThen(emit(Removed({ id: "x" })), emit(Added({ id: "x" }))));
    expect(yield* p.query(read(inOrder("a", [] as Set_, [[Added, add], [Removed, remove]])))).toEqual(["x"]);
    expect(yield* p.query(read(inOrder("b", [] as Set_, [[Removed, remove], [Added, add]])))).toEqual(["x"]);
  }).pipe(Effect.provide(layerDisk(disk()))),
);

const Pushed = event("bag/pushed", Item);
/** The most natural wrong fold in TypeScript: `push`. The kernel's types accept it (`S` is inferred as `string[]`). */
const mutating = () =>
  fold("bag", [] as Array<string>).on(Pushed, (bag, { id }) => {
    bag.push(id);
    return bag;
  });

it.effect("F3 a fold that mutates breaks all-or-nothing: a FAILED step's write stays visible", () =>
  Effect.gen(function* () {
    const bag = mutating();
    const d = disk();
    const p = yield* spawn(program("p", {}), "p").pipe(Effect.provide(layerDisk(d)));
    yield* Effect.flip(
      p.transact(
        Effect.gen(function* () {
          yield* emit(Pushed({ id: "never" }));
          yield* read(bag);
          return yield* Effect.fail("the step fails");
        }),
      ),
    );
    expect(d.lines.get("p")).toBeUndefined(); // nothing was stored
    broken(yield* p.query(read(bag)), { law: [], observed: ["never"] });
  }),
);

it.effect("F4 a fold that mutates breaks T4: two processes share one state, because they share `initial`", () =>
  Effect.gen(function* () {
    const bag = mutating();
    const one = yield* spawn(program("p", {}), "one");
    const two = yield* spawn(program("p", {}), "two");
    yield* one.transact(emit(Pushed({ id: "mine" })));
    yield* one.query(read(bag));
    broken([...(yield* two.query(read(bag)))], { law: [], observed: ["mine"] });
  }).pipe(Effect.provide(layerDisk(disk()))),
);

it.effect("F5 a fold that reads the clock: the same log gives another state after a restart, and nothing complains", () =>
  Effect.gen(function* () {
    const d = disk();
    let now = 1_000; // stands for Date.now(), which a synchronous fold can always reach
    const Seen = event("clock/seen", Item);
    const lastSeen = fold("lastSeen", 0).on(Seen, () => now);
    const live = yield* Effect.gen(function* () {
      const p = yield* spawn(program("p", {}), "p");
      yield* p.transact(emit(Seen({ id: "x" })));
      return yield* p.query(read(lastSeen));
    }).pipe(Effect.provide(layerDisk(d)));
    now = 9_000;
    const restarted = yield* Effect.gen(function* () {
      const p = yield* spawn(program("p", {}), "p");
      return yield* p.query(read(lastSeen));
    }).pipe(Effect.provide(layerDisk(d)));
    broken({ live, restarted }, { law: { live: 1_000, restarted: 1_000 }, observed: { live: 1_000, restarted: 9_000 } });
  }),
);

it.effect("F6 the kernel's own clock lies inside a step: a fold that uses `commit.at` reads 0 there, the real time after", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(5_000);
    const Scanned = event("w/scanned", Item);
    // The shape of Watch's own `lastScan` fold.
    const lastScan = fold("lastScan", -1).on(Scanned, (_, __, commit) => commit.at);
    let inside = -1;
    const p = yield* spawn(program("p", {}), "p");
    yield* p.transact(
      Effect.gen(function* () {
        yield* emit(Scanned({ id: "x" }));
        inside = yield* read(lastScan);
      }),
    );
    const after = yield* p.query(read(lastScan));
    broken({ inside, after }, { law: { inside: 5_000, after: 5_000 }, observed: { inside: 0, after: 5_000 } });
  }).pipe(Effect.provide(layerDisk(disk()))),
);

it.effect("F7 an event no fold handles, and a fold case somebody forgot: said, stored, and no one is told", () =>
  Effect.gen(function* () {
    const Renamed = event("set/renamed", Schema.Struct({ id: Schema.String, to: Schema.String }));
    const members = fold("set", [] as Set_).on(Added, add); // the author forgot `.on(Renamed, ...)`
    const p = yield* spawn(program("p", { rename: step(Renamed.schema, (r) => emit(Renamed(r))) }), "p");
    yield* p.transact(emit(Added({ id: "x" })));
    const exit = yield* Effect.exit(p.send("rename", { id: "x", to: "y" }));
    expect(exit._tag).toBe("Success"); // the caller is told it worked
    broken<Set_>(yield* p.query(read(members)), { law: ["y"], observed: ["x"] });
  }).pipe(Effect.provide(layerDisk(disk()))),
);

it.effect("F8 an emit that comes late (a fiber the step left behind) is in memory and never on disk", () =>
  Effect.gen(function* () {
    const d = disk();
    const later = yield* Deferred.make<void>();
    const done = yield* Deferred.make<void>();
    const members = () => fold("set", [] as Set_).on(Added, add);
    const cached = members();
    const [live, cachedView] = yield* Effect.gen(function* () {
      const p = yield* spawn(program("p", {}), "p");
      yield* p.transact(
        Effect.gen(function* () {
          yield* emit(Added({ id: "in time" }));
          yield* Deferred.await(later).pipe(
            Effect.andThen(emit(Added({ id: "late" }))),
            Effect.andThen(Deferred.succeed(done, undefined)),
            Effect.forkDetach,
          );
        }),
      );
      yield* p.query(read(cached));
      yield* Deferred.succeed(later, undefined);
      yield* Deferred.await(done);
      return [yield* p.query(read(members())), yield* p.query(read(cached))];
    }).pipe(Effect.provide(layerDisk(d)));
    const restarted = yield* Effect.gen(function* () {
      const p = yield* spawn(program("p", {}), "p");
      return yield* p.query(read(members()));
    }).pipe(Effect.provide(layerDisk(d)));
    broken(
      { live, cachedView, restarted },
      {
        law: { live: ["in time"], cachedView: ["in time"], restarted: ["in time"] },
        observed: { live: ["in time", "late"], cachedView: ["in time"], restarted: ["in time"] },
      },
    );
  }),
);

it.effect("F9 changing a fold changes the past: a new rule in code rewrites every state already reached, in silence", () =>
  Effect.gen(function* () {
    const d = disk();
    const Paid = event("shop/paid", Schema.Struct({ amount: Schema.Number }));
    const balance = (fee: number) => fold("shop/balance", 0).on(Paid, (sum, { amount }) => sum + amount - fee);
    const v1 = yield* Effect.gen(function* () {
      const p = yield* spawn(program("shop", {}), "s");
      yield* p.transact(emit(Paid({ amount: 100 })));
      return yield* p.query(read(balance(1)));
    }).pipe(Effect.provide(layerDisk(d)));
    // The fee goes from 1 to 5 for new payments. No event shape and no event name changed, so no guard can notice.
    const v2 = yield* Effect.gen(function* () {
      const p = yield* spawn(program("shop", {}), "s");
      return yield* p.query(read(balance(5)));
    }).pipe(Effect.provide(layerDisk(d)));
    broken({ v1, v2 }, { law: { v1: 99, v2: 99 }, observed: { v1: 99, v2: 95 } });
  }),
);

it.effect("F10 a fold made inside a step (the builder's T8 'state per key in a loop') is folded from the start every time", () =>
  Effect.gen(function* () {
    const p = yield* spawn(program("p", {}), "p");
    let applied = 0;
    const perKey = () =>
      fold("key", 0).on(Added, (n) => {
        applied++;
        return n + 1;
      });
    for (let i = 0; i < 200; i++)
      yield* p.transact(Effect.andThen(read(perKey()), emit(Added({ id: `${i}` }))));
    // 199 new events to look at if the state were kept. The WeakMap is keyed by the fold object, so it is 200*199/2.
    broken(applied, { law: 199, observed: 19_900 });
  }).pipe(Effect.provide(layerDisk(disk()))),
);
