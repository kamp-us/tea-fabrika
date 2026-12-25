/** Written after the builder's `e330e90` closed eight of the failures. What its fixes left. Each test passes while the failure is there. */
import { it } from "@effect/vitest";
import { Effect, Logger, Schema } from "effect";
import { expect } from "vitest";
import { Command, Process, Program } from "../../../candidates/record/program/index.ts";
import { Journal, State, Store } from "../../../candidates/record/state/index.ts";
import { life, quiet } from "../kit.ts";

it.effect("V5b: the union again: it is read right now, and written through the first member that fits, so a write that changes nothing drops the field", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const Old = Schema.Struct({ text: Schema.String });
    const New = Schema.Struct({ text: Schema.String, pinned: Schema.Boolean });
    const both = State.make("note", { schema: Schema.Union([Old, New]) });
    const one = State.make("note", { schema: New });
    yield* life(disk, Effect.flatMap(Journal.open("j", { states: [one] }), (j) => j.step(State.set(one, { text: "tea", pinned: true }))));
    yield* life(disk, Effect.gen(function* () {
      const j = yield* Journal.open("j", { states: [both] });
      expect(yield* j.query(State.get(both))).toEqual({ text: "tea", pinned: true });
      yield* j.step(State.update(both, (note) => note));
      expect(yield* j.query(State.get(both))).toEqual({ text: "tea" });
    }));
  }));

it.effect("V4b: the README's place to move data by hand, `start`, runs at every start and is not told a value's version: euros to cents is multiplied each time", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const P = Program.make("p", { inputs: { put: { n: Schema.Int } } });
    const euros = State.make("price", { schema: Schema.Int }), cents = State.make("price", { schema: Schema.Int, version: 1 });
    const v1 = Program.implement(P, { uses: [euros], handlers: { put: ({ n }) => Effect.as(State.set(euros, n), []) } });
    const v2 = Program.implement(P, { uses: [cents], start: Effect.as(State.update(cents, (n) => n! * 100), []), handlers: { put: ({ n }) => Effect.as(State.set(cents, n), []) } });
    yield* life(disk, Effect.flatMap(Process.make(v1, { id: "p" }), (p) => p.send("put", { n: 5 })));
    const seen: Array<number | undefined> = [];
    for (let n = 0; n < 2; n++) seen.push(yield* life(disk, Effect.flatMap(Process.make(v2, { id: "p" }), (p) => p.query(State.get(cents)))));
    expect(seen).toEqual([500, 50_000]);
  }));

it.effect("holds: an undone or older request, two copies, a restart: the outside is given one and the same id on every path", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const ids: Array<string> = [];
    const work = Command.make("work", { payload: {}, success: Schema.Void, run: (_, { id }) => Effect.suspend(() => (ids.push(id), ids.length < 4 ? Effect.never : Effect.void)), onSuccess: () => Effect.succeed([]) });
    const renamed = Command.make("labor", { payload: {}, success: Schema.Void, run: (_, { id }) => Effect.sync(() => void ids.push(id)), onSuccess: () => Effect.succeed([]) });
    const P = Program.make("p", { inputs: { go: {} } });
    const v1 = Program.implement(P, { uses: [work], handlers: { go: () => Effect.as(Command.request(work, {}), []) } });
    const v2 = Program.implement(P, { uses: [renamed], renamed: { work: "labor" }, handlers: { go: () => Effect.succeed([]) } });
    yield* life(disk, Effect.gen(function* () {
      const p = yield* Process.make(v1, { id: "p" });
      yield* p.send("go", {});
      yield* quiet;
      yield* Process.make(v1, { id: "p" });
      yield* quiet;
    }));
    yield* life(disk, Effect.andThen(Process.make(v1, { id: "p" }), quiet));
    yield* life(disk, Effect.andThen(Process.make(v2, { id: "p" }), quiet));
    expect([ids.length, new Set(ids).size]).toEqual([4, 1]);
  }).pipe(Effect.provide(Logger.layer([]))));
