/** T9: undo. Undo is an ordinary library: it reads write sets from the history and restores them in one step. */
import { it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { expect } from "vitest";
import { Program, State } from "../kalfa/index.ts";
import * as Sequence from "../lib/Sequence.ts";
import * as Undo from "../lib/Undo.ts";
import { Found, Note, Notes } from "../programs/Notes.ts";
import { said, start } from "./kit.ts";

// A second stranger's library, with its own state.
const total = State.make("Tally/total", { schema: Schema.Int, initial: 0 });
const lineIds = Sequence.make("line-ids");
const lines = State.make("cart/lines", { schema: Schema.Array(Schema.String), initial: [] });
class Added extends Schema.TaggedClass<Added>()("added", { line: Schema.String }) {}

const Cart = Program.make("cart", {
  add: Program.input({ payload: Schema.Struct({ item: Schema.String, price: Schema.Int }), says: [Added] }, function* (payload) {
    const line = `${yield* Sequence.next(lineIds)}: ${payload.item}`;
    yield* State.update(lines, (all) => [...all, line]);
    yield* State.update(total, (sum) => sum + payload.price);
    return new Added({ line });
  }),
  ...Undo.inputs(), // nothing kept out: the sequence goes back too
});
const view = Effect.all([State.get(lines), State.get(total), State.get(lineIds.next)]);

it.effect("T9 undo takes back three states of three owners in one step, redo puts them back, both survive a restart", () =>
  Effect.gen(function* () {
    const store = new Map();
    const first = yield* start(Cart, "cart-1", store);
    yield* first.send.add({ item: "tea", price: 4 });
    yield* first.send.add({ item: "milk", price: 2 });
    expect(yield* first.query(view)).toEqual([["1: tea", "2: milk"], 6, 3]);

    expect(yield* first.send.undo({})).toEqual([new Undo.Undone({ step: 2, input: "add" })]);
    expect(yield* first.query(view)).toEqual([["1: tea"], 4, 2]);
    const undo = (yield* first.history).at(-1);
    expect(undo?.writes.map((write) => write.state)).toEqual(["Sequence/line-ids", "cart/lines", "Tally/total", "Undo/stacks"]);

    const second = yield* start(Cart, "cart-1", store); // restart
    expect(yield* second.send.redo({})).toEqual([new Undo.Redone({ step: 2, input: "add" })]);
    expect(yield* second.query(view)).toEqual([["1: tea", "2: milk"], 6, 3]);

    const third = yield* start(Cart, "cart-1", store); // restart, then undo twice
    yield* third.send.undo({});
    expect(yield* third.send.undo({})).toEqual([new Undo.Undone({ step: 1, input: "add" })]);
    expect(yield* third.query(view)).toEqual([[], 0, 1]);
    expect(yield* third.send.undo({})).toEqual([new Undo.NothingToUndo()]);

    yield* third.send.redo({});
    expect(yield* third.query(view)).toEqual([["1: tea"], 4, 2]);
    yield* third.send.add({ item: "jam", price: 3 }); // a new step makes the remaining redo stale
    expect(yield* third.send.redo({})).toEqual([new Undo.NothingToRedo()]);
    expect(yield* third.query(view)).toEqual([["1: tea", "2: jam"], 7, 3]);
  }),
);

it.effect("T9 the events of an undone step stay said: undo adds `undone`, it unsays nothing", () =>
  Effect.gen(function* () {
    const cart = yield* start(Cart, "cart-1", new Map());
    yield* cart.send.add({ item: "tea", price: 4 });
    yield* cart.send.undo({});
    expect(yield* said(cart)).toEqual(["added", "undone"]);
  }),
);

it.effect("T9 Notes keeps its sequence out of undo, so an undone note's id is never used again", () =>
  Effect.gen(function* () {
    const store = new Map();
    const notes = yield* start(Notes, "notes-1", store);
    yield* notes.send.save({ text: "first" });
    yield* notes.send.undo({});
    yield* notes.send.save({ text: "second" });
    expect(yield* notes.send.find({ text: "" })).toEqual([
      new Found({ text: "", notes: [new Note({ id: 2, text: "second", archived: false })] }),
    ]);
  }),
);

it.effect("T9 an undo that fails half way changes nothing: undo is itself one step", () =>
  Effect.gen(function* () {
    const store = new Map();
    const cart = yield* start(Cart, "cart-1", store);
    yield* cart.send.add({ item: "tea", price: 4 });
    const lines = store.get("cart-1")!;
    const dead = yield* start(Cart, "cart-1", store, { faults: { calls: 0, killAt: { call: 2, when: "before" }, log: [], dead: false, beforeAppend: Effect.void } });
    yield* Effect.exit(dead.send.undo({}));
    expect(store.get("cart-1")).toEqual(lines);
    expect(yield* (yield* start(Cart, "cart-1", store)).query(view)).toEqual([["1: tea"], 4, 2]);
  }),
);
