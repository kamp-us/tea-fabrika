/** Attacks on undo. */
import { it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { expect } from "vitest";
import * as Undo from "../lib/Undo.ts";
import { Command, Process, Program } from "../program/index.ts";
import { State, Store } from "../state/index.ts";
import { life, quiet } from "../test/kit.ts";

const tags = (events: ReadonlyArray<{ readonly _tag: string }>) => events.map((event) => event._tag);

it.effect("undo over a field that was dropped on purpose does not leave a journal that this same code refuses", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const undo = Undo.make("u");
    const make = (state: any) =>
      Program.implement(Program.make("p", { inputs: { put: { value: Schema.Json } } }).pipe(Program.include(Undo.Protocol)), {
        uses: [state, undo],
        handlers: { put: ({ value }: any) => Effect.as(State.set(state, value), []), ...undo.handlers },
      } as any) as Program.Implementation<any, any, never>;
    const Old = Schema.Struct({ text: Schema.String, color: Schema.String });
    const old = make(State.make("note", { schema: Old }));
    // The README: to drop a field on purpose, say so in `migrate`.
    const now = make(State.make("note", { schema: Schema.Struct({ text: Schema.String }), migrate: [({ text }: any) => ({ text })] }));
    const open = (impl: any) => Process.make(impl as Program.Implementation<any, any, never>, { id: "p" });
    yield* life(disk, Effect.gen(function* () {
      const p = yield* open(old);
      yield* p.send("put", { value: { text: "one", color: "red" } });
      yield* p.send("put", { value: { text: "two", color: "red" } });
    }));
    yield* life(disk, Effect.flatMap(open(now), (p) => p.send("undo", {})));
    const again = yield* Effect.exit(life(disk, open(now)));
    expect(again._tag === "Failure" ? String(again.cause) : "opened").toBe("opened");
  }));

it.effect("undo of a removal under an old kind of key does not leave a member that nobody can read", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const undo = Undo.make("u");
    const make = (family: any) =>
      Program.implement(Program.make("p", { inputs: { put: { key: Schema.Json }, drop: { key: Schema.Json } } }).pipe(Program.include(Undo.Protocol)), {
        uses: [family, undo],
        handlers: { put: ({ key }: any) => Effect.as(State.set(family(key), 1), []), drop: ({ key }: any) => Effect.as(State.remove(family(key)), []), ...undo.handlers },
      } as any) as Program.Implementation<any, any, never>;
    const old = make(State.family("f", { schema: Schema.Int }));
    const byNumber = State.family("f", { key: Schema.Int, schema: Schema.Int });
    const now = make(byNumber);
    yield* life(disk, Effect.gen(function* () {
      const p = yield* Process.make(old, { id: "p" });
      yield* p.send("put", { key: "a" });
      yield* p.send("drop", { key: "a" });
    }));
    yield* life(disk, Effect.flatMap(Process.make(now, { id: "p" }), (p) => p.send("undo", {})));
    const again = yield* Effect.exit(life(disk, Effect.flatMap(Process.make(now, { id: "p" }), (p) => p.query(State.entries(byNumber)))));
    expect(again._tag === "Failure" ? String(again.cause) : "opened").toBe("opened");
  }));

it.effect("undo takes back an input whole or not at all, also when its first step is out of the history", () =>
  Effect.gen(function* () {
    const undo = Undo.make("u");
    const asked = State.make("asked", { schema: Schema.Int, defaultValue: () => 0 });
    const answered = State.make("answered", { schema: Schema.Int, defaultValue: () => 0 });
    let answer = false;
    const work = Command.make("work", {
      payload: {}, success: Schema.Int,
      run: () => Effect.suspend(function wait(): Effect.Effect<number> { return answer ? Effect.succeed(1) : Effect.andThen(Effect.promise(() => new Promise((r) => setImmediate(r))), Effect.suspend(wait)); }),
      onSuccess: (n) => Effect.as(State.set(answered, n), []),
    });
    const impl = Program.implement(Program.make("p", { inputs: { go: {}, look: {} } }).pipe(Program.include(Undo.Protocol)), {
      uses: [asked, answered, work, undo],
      handlers: { go: () => Effect.as(Effect.andThen(State.set(asked, 1), Command.request(work, {})), []), look: () => Effect.succeed([]), ...undo.handlers },
    });
    yield* life(new Store.Disk(), Effect.gen(function* () {
      const p = yield* Process.make(impl, { id: "p", remember: 5 });
      yield* p.send("go", {});
      for (let i = 0; i < 6; i++) yield* p.send("look", {}, { id: `look-${i}` });
      answer = true;
      yield* quiet;
      const said = tags(yield* p.send("undo", {}));
      const now = yield* p.query(Effect.all([State.get(asked), State.get(answered)]));
      // Both back with `undone`, or both kept with a reason.
      expect([["undone", 0, 0], ["nothing-to-undo", 1, 1], ["cannot-undo", 1, 1]]).toContainEqual([said[0], ...now]);
    }));
  }));

/** A program that writes one or two states for each input. */
const pair = (uses: ReadonlyArray<any>, go: Effect.Effect<any, any, any>, undo: any, rest: object = {}) =>
  Program.implement(Program.make("p", { inputs: { go: {} } }).pipe(Program.include(Undo.Protocol)), { uses: [...uses, undo], handlers: { go: () => Effect.as(go, []), ...undo.handlers }, ...rest } as any) as Program.Implementation<any, any, never>;
const int = <const N extends string>(name: N) => State.make(name, { schema: Schema.Int, defaultValue: () => 0 });

it.effect("undo of an input that wrote a state that is retired now: whole or not at all", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const undo = Undo.make("u");
    const [a, b] = [int("a"), int("b")];
    yield* life(disk, Effect.flatMap(Process.make(pair([a, b], Effect.andThen(State.set(a, 1), State.set(b, 1)), undo), { id: "p" }), (p) => p.send("go", {})));
    const said = yield* life(disk, Effect.flatMap(Process.make(pair([b], State.set(b, 2), undo, { retired: ["a"] }), { id: "p" }), (p) => p.send("undo", {}))) as Effect.Effect<any>;
    // `a` still holds 1 on the disk, so half of the input stands. `cannot-undo` with the reason `unknown` is made for this.
    expect(tags(said)).toEqual(["cannot-undo"]);
  }));

for (const snapshotEvery of [1000, 3])
  it.effect(`undo goes on over a rename that is a fact of the journal, with a snapshot every ${snapshotEvery} steps`, () =>
    Effect.gen(function* () {
      const disk = new Store.Disk();
      const undo = Undo.make("u");
      const [a, b, other] = [int("a"), int("b"), State.make("other", { schema: Schema.Int, defaultValue: () => 0 }).annotate(State.ForwardOnly, true)];
      const open = (impl: any) => Process.make(impl as Program.Implementation<any, any, never>, { id: "p", snapshotEvery }) as Effect.Effect<Process.Process<any, any>, any, any>;
      yield* life(disk, Effect.flatMap(open(pair([a, other], State.update(a, (n) => n + 1), undo)), (p) => Effect.andThen(p.send("go", {}), p.send("go", {}))));
      const touch = State.update(other, (n) => n + 1);
      // The first step of the new code keeps the rename. After that `renamed` can go, as evolution.test.ts holds.
      yield* life(disk, Effect.flatMap(open(pair([b, other], touch, undo, { renamed: { a: "b" } })), (p) => p.send("go", {})));
      yield* life(disk, Effect.gen(function* () {
        const p = yield* open(pair([b, other], touch, undo));
        const said = tags(yield* p.send("undo", {}) as any);
        expect([said, yield* p.query(State.get(b))]).toEqual([["undone"], 1]);
      }));
    }) as Effect.Effect<any, any>);

it.effect("undo goes on over a change of meaning: a value comes back in the version it had, and reads in today's", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const undo = Undo.make("u");
    const euros = State.make("price", { schema: Schema.Int, defaultValue: () => 0 });
    const cents = State.make("price", { schema: Schema.Int, defaultValue: () => 0, migrate: [(n: number) => n * 100] });
    const make = (state: any) => pair([state], State.update(state, (n: any) => n + 5), undo);
    const run = (state: any, ...inputs: ReadonlyArray<string>) =>
      life(disk, Effect.flatMap(Process.make(make(state), { id: "p" }) as Effect.Effect<any, any, any>, (p) =>
        Effect.forEach(inputs, (input) => Effect.andThen(p.send(input, {}), p.query(State.get(state))) as Effect.Effect<number, any>))) as any as Effect.Effect<ReadonlyArray<number>, any>;
    expect(yield* run(euros, "go", "go")).toEqual([5, 10]);
    expect(yield* run(cents, "go", "go")).toEqual([1005, 1010]);
    expect(yield* run(cents, "undo", "undo", "undo", "undo")).toEqual([1005, 1000, 500, 0]);
    expect(yield* run(cents, "redo", "redo", "redo", "redo")).toEqual([500, 1000, 1005, 1010]);
  }));
