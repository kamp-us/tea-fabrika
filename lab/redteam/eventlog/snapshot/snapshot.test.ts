// The builder has no snapshot. With one: what holds, and which evolution problems come back.
import { it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { expect } from "vitest";

import { random } from "../../../conformance/model.ts";
import { type Disk, disk, layerDisk } from "../../../contenders/eventlog/journals.ts";
import { emit, event, fold, read } from "../../../contenders/eventlog/kernel.ts";
import { active, noteIds, Notes, undo } from "../../../contenders/eventlog/programs/notes.ts";
import { broken } from "../breaks/law.ts";
import { type Kept, spawn } from "./spawn.ts";

const on = (d: Disk) => Effect.provide(layerDisk(d));
const kept: ReadonlyArray<Kept> = [active, noteIds.last, undo.stack].map((fold) => ({ fold, version: 1 }));
const views = Effect.all([read(active), read(noteIds.last), read(undo.stack)]);
const Item = Schema.Struct({ id: Schema.String });
const Added = event("set/added", Item);

it.effect("S0 HOLDS: 40 drawn runs, a snapshot and a restart after any step, undo and redo across it: the same state as the full fold", () =>
  Effect.gen(function* () {
    let across = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const next = random(seed);
      const d = disk();
      let stored: string | undefined;
      for (let i = 0; i < 40; i++) {
        const roll = next();
        const steps = Notes.steps as unknown as Record<"save" | "archive" | "find" | "undo" | "redo", { decide: (input: object) => Effect.Effect<void> }>;
        const act = roll < 0.4 ? steps.save.decide({ text: `t${i}` })
          : roll < 0.55 ? steps.archive.decide({ id: `n${1 + Math.floor(next() * 8)}` })
          : roll < 0.65 ? steps.find.decide({ text: "" })
          : roll < 0.85 ? steps.undo.decide({}) : steps.redo.decide({});
        yield* Effect.gen(function* () {
          const p = yield* spawn("n", kept, stored);
          yield* p.transact(act as Effect.Effect<void>, `m${i}`);
          yield* p.transact(act as Effect.Effect<void>, `m${i}`); // and again: one commit
          const quick = yield* p.query(views);
          const full = yield* (yield* spawn("n", kept)).query(views);
          expect(quick, `seed ${seed} step ${i}`).toEqual(full);
          if (stored !== undefined) across += p.fullReads();
          if (next() < 0.4) stored = yield* p.snapshot;
        }).pipe(on(d));
      }
      expect(d.lines.get("n")!.length).toBe(40);
    }
    expect(across).toBeGreaterThan(0); // the path "a retraction reaches behind the snapshot" was really taken
  }),
);

/** One life writes with one fold and snapshots. The next life reads with another fold of the same name and version. */
const acrossSnapshot = <A, B>(before: Kept, after: Kept, look: Effect.Effect<B, any, any>, more?: Effect.Effect<void, any, any>) =>
  Effect.gen(function* () {
    const d = disk();
    const stored = yield* Effect.gen(function* () {
      const p = yield* spawn("p", [before]);
      yield* p.transact(emit(Added({ id: "a" })));
      yield* p.transact(emit(Added({ id: "b" })));
      return yield* p.snapshot;
    }).pipe(on(d));
    const run = (snap?: string) =>
      Effect.gen(function* () {
        const p = yield* spawn("p", [after], snap);
        if (more !== undefined && snap !== undefined) yield* p.transact(more as any);
        return yield* p.query(look as any);
      }).pipe(on(d));
    const withSnapshot = (yield* run(stored)) as B;
    return { withSnapshot, fromLog: (yield* run()) as B };
  }) as Effect.Effect<{ withSnapshot: B; fromLog: B }, any>;

it.effect("S1 list to map (T7 c) is no longer free: forget to raise the number and the new code reads the old shape, in silence", () =>
  Effect.gen(function* () {
    const list = fold("set", [] as ReadonlyArray<string>).on(Added, (s, { id }) => [...s, id]);
    const map = fold("set", {} as Readonly<Record<string, true>>).on(Added, (s, { id }) => ({ ...s, [id]: true as const }));
    const got = yield* acrossSnapshot({ fold: list, version: 1 }, { fold: map, version: 1 }, read(map), emit(Added({ id: "c" })));
    broken<object>(got.withSnapshot, { law: got.fromLog, observed: { 0: "a", 1: "b", c: true } });
    // With the number raised the state is right again, at the price of one full fold.
    const raised = yield* acrossSnapshot({ fold: list, version: 1 }, { fold: map, version: 2 }, read(map));
    expect(raised.withSnapshot).toEqual(raised.fromLog);
  }),
);

it.effect("S2 a corrected fold (same shape) keeps the old wrong state, in silence, until the number is raised", () =>
  Effect.gen(function* () {
    const wrong = fold("count", 0).on(Added, (n) => n + 2);
    const right = fold("count", 0).on(Added, (n) => n + 1);
    const got = yield* acrossSnapshot({ fold: wrong, version: 1 }, { fold: right, version: 1 }, read(right));
    broken(got.withSnapshot, { law: 2, observed: 4 });
  }),
);

it.effect("S3 a state has a stored name again: two libraries with one fold name read each other's snapshot (T8 comes back)", () =>
  Effect.gen(function* () {
    const d = disk();
    const mine = fold("counter", 0).on(Added, (n) => n + 1);
    const Other = event("other/added", Item);
    const yours = fold("counter", 0).on(Other, (n) => n + 1);
    const both: ReadonlyArray<Kept> = [{ fold: mine, version: 1 }, { fold: yours, version: 1 }];
    const got = yield* Effect.gen(function* () {
      const p = yield* spawn("p", both);
      yield* p.transact(emit(Added({ id: "a" })));
      const before = yield* p.query(read(mine));
      const again = yield* spawn("p", both, yield* p.snapshot);
      return { before, after: yield* again.query(read(mine)) };
    }).pipe(on(d));
    broken(got, { law: { before: 1, after: 1 }, observed: { before: 1, after: 0 } }); // without a snapshot: harmless
  }),
);

it.effect("S4 a state needs a stored shape again: a Set in a fold is fine from the log and empty from a snapshot", () =>
  Effect.gen(function* () {
    const ids = fold("ids", new Set<string>()).on(Added, (s, { id }) => new Set([...s, id]));
    const got = yield* acrossSnapshot({ fold: ids, version: 1 }, { fold: ids, version: 1 }, Effect.map(read(ids), (s) => s instanceof Set));
    broken(got, { law: { withSnapshot: true, fromLog: true }, observed: { withSnapshot: false, fromLog: true } });
  }),
);

it.effect("S5 the log can not be cut at the snapshot: an undo that reaches behind it needs the old commits", () =>
  Effect.gen(function* () {
    const d = disk();
    const steps = Notes.steps as unknown as Record<"save" | "archive" | "find" | "undo" | "redo", { decide: (input: object) => Effect.Effect<void> }>;
    const stored = yield* Effect.gen(function* () {
      const p = yield* spawn("n", kept);
      yield* p.transact(steps.save.decide({ text: "one" }));
      return yield* p.snapshot;
    }).pipe(on(d));
    yield* Effect.gen(function* () {
      const p = yield* spawn("n", kept, stored);
      expect(p.fullReads()).toBe(0);
      yield* p.transact(steps.undo.decide({}));
      expect(yield* p.query(read(active))).toEqual([]);
      expect(p.fullReads()).toBe(1);
    }).pipe(on(d));
  }),
);
