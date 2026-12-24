/** An audit trail, as a stranger would write it: who changed which states, and when. It imports the public surface only. */
import { Clock, Effect, Schema } from "effect";
import { Cell, type Process } from "../../../contenders/tx/kernel/index.ts";

export const Entry = Schema.Struct({ at: Schema.Number, by: Schema.String, cells: Schema.Array(Schema.String) });

export const make = (name: string, options: { readonly keep: number }) => {
  const trail = Cell.make(`${name}/trail`, { schema: Schema.Array(Entry), initial: [] });
  const text = (value: unknown) => JSON.stringify(value) ?? "";

  /** Wraps a step, or a part of one, and writes down what it changed. */
  const audited =
    (by: string) =>
    <A, E, R>(step: Effect.Effect<A, E, R>): Effect.Effect<A, E, R | Process.Current> =>
      Effect.gen(function* () {
        // `Cell.changes` is about the whole transaction so far, so what came before this part has to be taken off.
        const before = new Map((yield* Cell.changes).map((change) => [change.name, text(change.after)]));
        const result = yield* step;
        const cells = (yield* Cell.changes)
          .filter((change) => change.name !== trail.name && text(change.after) !== (before.get(change.name) ?? text(change.before)))
          .map((change) => change.name)
          .sort();
        const at = yield* Clock.currentTimeMillis;
        if (cells.length > 0) yield* Cell.update(trail, (all) => [...all, { at, by, cells }].slice(-options.keep));
        return result;
      });

  return { trail: Cell.readonly(trail), audited };
};
