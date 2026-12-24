/** What only the patched kernel can do: undo with states that move forward only, the shape check, and the snapshot. */
import { it } from "@effect/vitest";
import { Array as Arr, Effect, Layer, Logger, Schema } from "effect";
import { expect } from "vitest";
import { Journal, Process, Program, State } from "./kalfa/index.ts";
import * as RateLimit from "./lib/RateLimit.ts";
import * as Sequence from "./lib/Sequence.ts";
import * as Undo from "./lib/Undo.ts";

const open = <const Ins extends Program.Inputs>(program: Program.Program<Ins>, id: string, store: Journal.MemoryStore) =>
  Process.make(program, { id }).pipe(Effect.provide(Layer.succeed(Journal.Journal, over(store)))) as Effect.Effect<Process.Process<Ins>, unknown>;
/** The lab's memory journal, except that the first line may be a snapshot and so need not be line 1. */
const over = (store: Journal.MemoryStore): Journal.Journal["Service"] =>
  Journal.Journal.of({
    read: (process) => Effect.sync(() => [...(store.get(process) ?? [])]),
    append: (process, seq, line) =>
      Effect.sync(() => {
        const lines = store.get(process) ?? [];
        const last = lines.length === 0 ? 0 : (JSON.parse(lines.at(-1)!) as { seq: number }).seq;
        expect(seq).toBe(last + 1);
        store.set(process, [...lines, line]);
      }),
  });

const Old = { id: Schema.Int, text: Schema.String };
const list = State.make("notes", { schema: Schema.Array(Schema.Struct(Old)), initial: [] });
const ids = Sequence.make("ids");
const linkIds = Sequence.make("link-ids");
const limit = RateLimit.make("finds", { limit: 2, window: "1 minute" });
class Saved extends Schema.TaggedClass<Saved>()("saved", { id: Schema.Int }) {}
class Found extends Schema.TaggedClass<Found>()("found", { texts: Schema.Array(Schema.String) }) {}
const Nothing = Schema.Struct({});
const Notes = Program.make("notes", {
  save: Program.input({ payload: Schema.Struct({ text: Schema.String }), says: [Saved] }, function* ({ text }) {
    const id = yield* Sequence.next(ids);
    yield* State.update(list, Arr.append({ id, text }));
    return new Saved({ id });
  }),
  link: Program.input({ payload: Nothing, says: [Saved] }, function* () {
    return new Saved({ id: yield* Sequence.next(linkIds) });
  }),
  find: RateLimit.guard(
    limit,
    Program.input({ payload: Nothing, says: [Found] }, function* () {
      return new Found({ texts: (yield* State.get(list)).map((note) => note.text) });
    }),
  ),
  ...Undo.inputs(), // no `keep`: each library says for itself that its state only moves forward
});
const texts = Effect.map(State.get(list), (all) => all.map((note) => note.text));

it.effect("U-a, U-b, U-c fixed by one word on the state: a library says its state only moves forward, and Undo leaves it", () =>
  Effect.gen(function* () {
    const process = yield* open(Notes, "n", new Map());
    yield* process.send.save({ text: "a mistake" });
    yield* process.send.find({});
    yield* process.send.link({});
    expect(yield* process.send.undo({})).toEqual([new Undo.Undone({ step: 1, input: "save" })]);
    expect(yield* process.query(texts)).toEqual([]);
    expect(yield* process.send.link({})).toEqual([new Saved({ id: 2 })]);
    yield* process.send.find({});
    expect((yield* process.send.find({}))[0]?._tag).toBe("limited");
  }),
);

const Colored = Schema.Struct({ ...Old, color: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("plain"))) });
const withShape = <A extends { readonly id: number }>(schema: Schema.Codec<A, any>, note: (id: number) => A) => {
  const state = State.make("notes", { schema: Schema.Array(schema), initial: [] });
  return Program.make("notes", {
    save: Program.input({ payload: Nothing, says: [] }, function* () {
      yield* State.update(state, (all) => [...all, note(all.length + 1)]);
    }),
  });
};
const plain = withShape(Schema.Struct(Old), (id) => ({ id, text: "old" }));
const colored = withShape(Colored, (id) => ({ id, text: "new", color: "red" }));

it.effect("T7e with no version raised: old code that ran here before is refused, by the order of shapes in the journal", () =>
  Effect.gen(function* () {
    const store = new Map();
    yield* (yield* open(plain, "n", store)).send.save({});
    yield* (yield* open(colored, "n", store)).send.save({}); // newer code reads and writes with no word from its author
    const before = [...store.get("n")!];
    const error = yield* Effect.flip((yield* open(plain, "n", store)).send.save({}));
    expect(error).toMatchObject({ _tag: "StateError", reason: "newer-shape" });
    expect(store.get("n")).toEqual(before);
  }),
);

it.effect("T7e with no version raised: old code that never ran here is refused, by what it would drop", () =>
  Effect.gen(function* () {
    const store = new Map();
    yield* (yield* open(colored, "n", store)).send.save({});
    const error = yield* Effect.flip((yield* open(plain, "n", store)).send.save({}));
    expect(error).toMatchObject({ _tag: "StateError", reason: "unknown-data" });
    expect((error as Error).message).toContain("/0/color");
  }),
);

it.effect("the price of the shape check: newer code that drops a field on purpose is refused too, until it says so", () =>
  Effect.gen(function* () {
    const store = new Map();
    yield* (yield* open(colored, "n", store)).send.save({});
    // From the data alone, "a newer version without color" and "an older version before color" are the same thing.
    const fewer = withShape(Schema.Struct({ id: Schema.Int, text: Schema.String }), (id) => ({ id, text: "newer" }));
    expect(yield* Effect.flip((yield* open(fewer, "n", store)).send.save({}))).toMatchObject({ reason: "unknown-data" });
  }),
);

it.effect("a change of words or docs in a schema is not a change of shape", () =>
  Effect.gen(function* () {
    const store = new Map();
    class Named extends Schema.Class<Named>("Named")(Old) {}
    const named = withShape(Named, (id) => new Named({ id, text: "x" }));
    yield* (yield* open(plain, "n", store)).send.save({});
    yield* (yield* open(named, "n", store)).send.save({});
    yield* (yield* open(plain, "n", store)).send.save({});
    expect(store.get("n")!.length).toBe(3);
  }),
);

const lived = Effect.gen(function* () {
  const store: Journal.MemoryStore = new Map();
  const process = yield* open(Notes, "n", store);
  for (const n of [1, 2, 3, 4, 5]) yield* process.send.save({ text: `note ${n}` }, { id: `m${n}` });
  store.set("n", [...(yield* Process.compact(store.get("n")!, 2))]);
  return store;
});

it.effect("snapshot: states, ids handed out and handled messages come through it", () =>
  Effect.gen(function* () {
    const store = yield* lived;
    expect(store.get("n")!.length).toBe(3);
    const process = yield* open(Notes, "n", store);
    expect((yield* process.query(texts)).length).toBe(5);
    expect(yield* process.send.save({ text: "note 6" })).toEqual([new Saved({ id: 6 })]);
    yield* process.send.save({ text: "note 1" }, { id: "m1" });
    expect((yield* process.query(texts)).length).toBe(6); // still one step for one message
    const again = yield* open(Notes, "n", store);
    expect(yield* again.query(texts)).toEqual(yield* process.query(texts));
  }),
);

it.effect("snapshot breaks 1: a message sent again after it is not run again, but its sender gets no answer back", () =>
  Effect.gen(function* () {
    const process = yield* open(Notes, "n", yield* lived);
    expect(yield* process.send.save({ text: "note 1" }, { id: "m1" })).toEqual([]);
  }),
);

it.effect("snapshot breaks 2: undo reaches back only as far as the kept steps, and says `nothing-to-undo` for the rest", () =>
  Effect.gen(function* () {
    const process = yield* open(Notes, "n", yield* lived);
    const said: Array<string> = [];
    for (let i = 0; i < 3; i++) said.push((yield* process.send.undo({}))[0]!._tag);
    expect(said).toEqual(["undone", "undone", "nothing-to-undo"]); // five notes were saved, three stay
    expect((yield* process.query(texts)).length).toBe(3);
  }),
);

it.effect("snapshot breaks 3: a receiver that was down loses the folded events. The sender cannot know who has not heard", () =>
  Effect.gen(function* () {
    const store = yield* lived;
    const errors: Array<unknown> = [];
    const heard = State.make("heard", { schema: Schema.Array(Schema.Int), initial: [] });
    const Hearing = Program.make("hearing", {
      take: Program.input({ payload: Saved, says: [] }, function* ({ id }) {
        yield* State.update(heard, (all) => [...all, id]);
      }),
    });
    yield* Effect.gen(function* () {
      const hearing = yield* open(Hearing, "h", store);
      yield* Process.connect(yield* open(Notes, "n", store), hearing, { saved: "take" });
      yield* Effect.promise(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
      expect(yield* hearing.query(State.get(heard))).toEqual([4, 5]);
      expect(String(errors[0])).toContain("may have missed events"); // lost, but not in silence
    }).pipe(Effect.scoped, Effect.provide(Logger.layer([Logger.make((entry) => void errors.push(entry.message))])));
  }),
);

it.effect("snapshot breaks 4: folding again and again gives the same bytes as folding once", () =>
  Effect.gen(function* () {
    const store = new Map();
    const process = yield* open(Notes, "n", store);
    for (const n of [1, 2, 3, 4]) yield* process.send.save({ text: `note ${n}` }, { id: `m${n}` });
    yield* process.send.undo({});
    const lines = store.get("n")!;
    const twice = yield* Process.compact(yield* Process.compact(lines, 3), 1);
    expect(twice).toEqual(yield* Process.compact(lines, 1));
  }),
);
