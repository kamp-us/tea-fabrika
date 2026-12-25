/** What the second opinion on construction found (`lab/redteam/construction/`, codes are its own), asked of this kernel. */
import { it } from "@effect/vitest";
import { Effect, Schema, SchemaTransformation } from "effect";
import { expect } from "vitest";
import * as Undo from "../lib/Undo.ts";
import { Process, Program } from "../program/index.ts";
import * as Construction from "../readings/Construction.ts";
import { Journal, State, Store } from "../state/index.ts";
import { life } from "./kit.ts";

const int = { schema: Schema.Int, defaultValue: () => 0 };
const Doc = Program.make("doc", { inputs: { a: {}, b: {} } }).pipe(Program.include(Undo.Protocol));
const undo = Undo.make("u");
const [a, b] = [State.make("a", int), State.make("b", int)];
const plus = (state: State.State<string, number>) => () => Effect.as(State.update(state, (n) => n + 1), []) as Effect.Effect<any, never, any>;
const none = () => Effect.succeed([]);
const send = (disk: Store.Disk, impl: any, ...inputs: ReadonlyArray<string>) =>
  life(disk, Effect.flatMap(Process.make(impl, { id: "p" }) as Effect.Effect<any, any, any>, (p) => Effect.forEach(inputs, (input) => p.send(input, {}) as Effect.Effect<ReadonlyArray<any>, any>))) as any as Effect.Effect<ReadonlyArray<ReadonlyArray<any>>, any>;
const value = (disk: Store.Disk, impl: any, state: State.State<string, any>) =>
  life(disk, Effect.flatMap(Process.make(impl, { id: "p" }) as Effect.Effect<any, any, any>, (p) => p.query(State.get(state)) as Effect.Effect<unknown, any>)) as Effect.Effect<unknown, any>;
const both = Program.implement(Doc, { uses: [a, b, undo], handlers: { a: plus(a), b: plus(b), ...undo.handlers } } as any);

it.effect("B1 to B6: construction cannot read a state, take a step or wait", () =>
  Effect.sync(() => {
    const build = (body: Effect.Effect<unknown, never, any>) => () => Construction.implement(Program.make("p", { inputs: {} }), Effect.as(body, {}) as any);
    expect(build(State.get(a))).toThrow();
    expect(build(Effect.sleep("1 second"))).toThrow();
    expect(build(Effect.void)).not.toThrow();
  }));

it.effect("U3: undo goes past a step whose state was retired", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    yield* send(disk, both, "a", "b");
    const without = Program.implement(Doc, { uses: [a, undo], retired: ["b"], handlers: { a: plus(a), b: none, ...undo.handlers } } as any);
    expect((yield* send(disk, without, "undo", "undo")).flat().map((event) => event._tag)).toEqual(["cannot-undo", "undone"]);
    expect(yield* value(disk, without, a)).toBe(0);
  }));

it.effect("U6: new code that adds a state, and is opened and not used, leaves the way back open", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const before = Program.implement(Doc, { uses: [a, undo], handlers: { a: plus(a), b: none, ...undo.handlers } } as any);
    yield* send(disk, before, "a");
    yield* send(disk, both);
    yield* send(disk, before, "a");
    expect(yield* value(disk, before, a)).toBe(2);
  }));

it.effect("U8: a rename can be taken back by a rename, and undo goes on over both", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const named = (state: State.State<string, number>, renamed: object) => Program.implement(Doc, { uses: [state, undo], renamed, handlers: { a: plus(state), b: none, ...undo.handlers } } as any);
    yield* send(disk, named(a, {}), "a");
    yield* send(disk, named(b, { a: "b" }), "a");
    yield* send(disk, named(a, { b: "a" }), "a");
    expect(yield* value(disk, named(a, {}), a)).toBe(3);
    expect((yield* send(disk, named(a, {}), "undo", "undo", "undo")).flat().map((event) => event._tag)).toEqual(["undone", "undone", "undone"]);
    expect(yield* value(disk, named(a, {}), a)).toBe(0);
  }));

it.effect("U9: undo that was taken out and put back takes back what was done meanwhile, latest first", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    yield* send(disk, both, "a", "a", "undo");
    const without = Program.implement(Doc, { uses: [a, b], retired: ["Undo/u"], handlers: { a: plus(a), b: plus(b), undo: none, redo: none } } as any);
    yield* send(disk, without, "b");
    expect((yield* send(disk, both, "redo", "undo", "undo", "undo")).flat()).toMatchObject([{ _tag: "nothing-to-redo" }, { _tag: "undone", input: "b" }, { _tag: "undone", input: "a" }, { _tag: "nothing-to-undo" }]);
    expect([yield* value(disk, both, a), yield* value(disk, both, b)]).toEqual([0, 0]);
  }));

it.effect("OPEN, F1 and U5: keys built another way read as fresh, and a schema that makes something of anything replaces what was there", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const lists = State.family("lists", { schema: Schema.Int });
    const open = <N extends string, A, E>(states: ReadonlyArray<any>, body: (journal: Journal.Journal<N>) => Effect.Effect<A, E>) =>
      life(disk, Effect.flatMap(Journal.open("j", { states }) as any as Effect.Effect<Journal.Journal<N>, any, any>, body)) as Effect.Effect<A, any>;
    yield* open<"lists", unknown, any>([lists], (j) => j.step(State.set(lists("src/a"), 1)));
    expect(yield* open<"lists", unknown, any>([lists], (j) => j.query(State.get(lists("./src/a"))))).toBe(undefined);
    const anything = Schema.Unknown.pipe(Schema.decodeTo(Schema.Int, SchemaTransformation.transform({ decode: (saved: unknown) => (typeof saved === "string" ? 0 : (saved as number)), encode: (n: number) => n as unknown })));
    const words = State.make("w", { schema: Schema.String });
    const numbers = State.make("w", { schema: anything as any as Schema.Codec<number, any> });
    yield* open<"w" | "lists", unknown, any>([lists, words], (j) => j.step(State.set(words, "a long text")));
    expect(yield* open<"w" | "lists", unknown, any>([lists, numbers], (j) => j.query(State.get(numbers)))).toBe(0);
  }));
