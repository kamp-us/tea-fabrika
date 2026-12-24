/**
 * Undo for any program. Written as a stranger would: it knows `Cell` and `Process.say`, and nothing about the program.
 * `tracked` reads what a step changed from the transaction's journal (`Cell.changes`) and keeps it in a cell of its own.
 */
import { Effect, Schema } from "effect";
import { Cell, Process } from "../kernel/index.ts";

// `[]` is "nothing stored", `[value]` is a stored value. JSON has no other way to tell `null` from absent.
const Slot = Schema.Array(Schema.Json);
const Change = Schema.Struct({ name: Schema.String, before: Slot, after: Slot });
const Steps = Schema.Array(Schema.Array(Change));

export const Undone = Schema.TaggedStruct("undone", { cells: Schema.Array(Schema.String) });
export const Redone = Schema.TaggedStruct("redone", { cells: Schema.Array(Schema.String) });
export const Nothing = Schema.TaggedStruct("nothing", { to: Schema.Literals(["undo", "redo"]) });

const slot = (value: Schema.Json | undefined): ReadonlyArray<Schema.Json> => (value === undefined ? [] : [value]);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export const make = (name: string, options?: { readonly except?: ReadonlyArray<Cell.ReadOnly<any>> }) => {
  const past = Cell.make(`${name}/past`, { schema: Steps, initial: [] });
  const future = Cell.make(`${name}/future`, { schema: Steps, initial: [] });
  const skip = new Set([past.name, future.name, ...(options?.except ?? []).map((cell) => cell.name)]);

  /** Marks a step as one that `undo` can take back. */
  const tracked = <A, E, R>(step: Effect.Effect<A, E, R>): Effect.Effect<A, E, R | Process.Current> =>
    Effect.gen(function* () {
      const before = new Map((yield* Cell.changes).map((change) => [change.name, change.after]));
      const result = yield* step;
      const mine = (yield* Cell.changes)
        .filter((change) => !skip.has(change.name))
        .map((change) => ({
          name: change.name,
          before: slot(before.has(change.name) ? before.get(change.name) : change.before),
          after: slot(change.after),
        }))
        .filter((change) => !same(change.before, change.after));
      if (mine.length > 0) {
        yield* Cell.update(past, (steps) => [...steps, mine]);
        yield* Cell.set(future, []);
      }
      return result;
    }).pipe(Effect.tx);

  const move = (from: typeof past, to: typeof past, side: "before" | "after", said: typeof Undone | typeof Redone) =>
    Effect.gen(function* () {
      const step = (yield* Cell.get(from)).at(-1);
      if (step === undefined) {
        yield* Process.say(Nothing, { to: side === "before" ? "undo" : "redo" });
        return false;
      }
      yield* Effect.forEach(step, (change) => Cell.restore(change.name, change[side][0]), { discard: true });
      yield* Cell.update(from, (steps) => steps.slice(0, -1));
      yield* Cell.update(to, (steps) => [...steps, step]);
      yield* Process.say(said, { cells: step.map((change) => change.name) });
      return true;
    }).pipe(Effect.tx);

  return { tracked, undo: move(past, future, "before", Undone), redo: move(future, past, "after", Redone) };
};
