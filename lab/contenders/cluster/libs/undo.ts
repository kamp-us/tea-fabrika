// An ordinary library: undo and redo of a whole step, across every state the step wrote, whoever owns that state.
// It imports the kernel's public face only: `observe`, `restore`, `state`.
import { Effect, Schema } from "effect";
import { Rpc } from "effect/rpc";
import { observe, restore, state } from "../kernel.ts";

const Change = Schema.Struct({
  name: Schema.String,
  before: Schema.UndefinedOr(Schema.String),
  after: Schema.UndefinedOr(Schema.String),
});
const Entry = Schema.Array(Change);
const Stacks = Schema.Struct({ done: Schema.Array(Entry), undone: Schema.Array(Entry) });

const key = Schema.String;
const Result = Schema.Struct({ changed: Schema.Array(Schema.String) });
export class NothingToUndo extends Schema.TaggedError<NothingToUndo>()("NothingToUndo", {}) {}
export class NothingToRedo extends Schema.TaggedError<NothingToRedo>()("NothingToRedo", {}) {}

/** The two inputs a program adds to its protocol. */
export const rpcs = [
  Rpc.make("undo", { payload: { key }, success: Result, error: NothingToUndo, primaryKey: (p) => p.key }),
  Rpc.make("redo", { payload: { key }, success: Result, error: NothingToRedo, primaryKey: (p) => p.key }),
] as const;

export const make = (options?: { readonly name?: string; readonly skip?: ReadonlyArray<string>; readonly limit?: number }) => {
  const stacks = state(`${options?.name ?? "undo"}/stacks`, { schema: Stacks, defaultValue: () => ({ done: [], undone: [] }) });
  const skip = new Set([stacks.name, ...(options?.skip ?? [])]);
  const limit = options?.limit ?? 50;

  /** Wrap a step: its writes become one undo entry. A step that fails records nothing. */
  const tracked = <A, E, R>(step: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const [result, writes] = yield* observe(step);
      const entry = writes.filter((w) => !skip.has(w.name));
      if (entry.length > 0) {
        yield* stacks.update((s) => ({ done: [...s.done, entry].slice(-limit), undone: [] }));
      }
      return result;
    });

  const undo = Effect.gen(function* () {
    const s = yield* stacks.get;
    const entry = s.done.at(-1);
    if (entry === undefined) return yield* new NothingToUndo();
    yield* Effect.forEach([...entry].reverse(), (w) => restore(w.name, w.before), { discard: true });
    yield* stacks.set({ done: s.done.slice(0, -1), undone: [...s.undone, entry] });
    return { changed: entry.map((w) => w.name) };
  });

  const redo = Effect.gen(function* () {
    const s = yield* stacks.get;
    const entry = s.undone.at(-1);
    if (entry === undefined) return yield* new NothingToRedo();
    yield* Effect.forEach(entry, (w) => restore(w.name, w.after), { discard: true });
    yield* stacks.set({ done: [...s.done, entry], undone: s.undone.slice(0, -1) });
    return { changed: entry.map((w) => w.name) };
  });

  return { tracked, undo, redo };
};
