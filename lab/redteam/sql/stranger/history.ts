/**
 * A second Undo with another rule: only a state whose owner made it with `history.cell` is history. It imports the
 * prototype's public surface only, uses no trigger, no SQL and no kernel table, and forgets steps past a limit.
 *
 * The images are kept as the cell's own encoded value and go back through its current Schema, so a state whose Schema
 * can still read its old shape can still be undone after an upgrade.
 */
import { Effect, Schema } from "effect";

import { Cell, type InStep, type Input, Program, say, Step } from "../../../contenders/sql/kernel.ts";

const Images = Schema.Record(Schema.String, Schema.Any);
const Entry = Schema.Struct({ step: Schema.Int, before: Images, after: Images });
const Log = Schema.Struct({ done: Schema.Array(Entry), undone: Schema.Array(Entry) });

export const Undone = Program.event("undone", {});
export const Redone = Program.event("redone", {});

export interface HistoryCell<A> {
  readonly get: Effect.Effect<A, any, InStep>;
  readonly update: (f: (value: A) => A) => Effect.Effect<A, any, InStep>;
}

export const make = (name: string, options: { readonly limit: number }) => {
  const log = Cell.make(`history/${name}`, Log, { initial: { done: [], undone: [] } });
  const cells = new Map<string, Cell<any>>();

  const cell = <A>(key: string, schema: Schema.Codec<A, any>, made: { readonly initial: A }): HistoryCell<A> => {
    const own = Cell.make(`history/${name}/${key}`, schema, made);
    if (cells.has(key)) throw new Error(`history "${name}" already has a cell "${key}"`);
    cells.set(key, own);
    return {
      get: Cell.get(own),
      update: (f) =>
        Effect.gen(function* () {
          const { number } = yield* Step;
          const before = yield* Cell.get(own);
          const after = f(before);
          yield* Cell.set(own, after);
          const encode = Schema.encodeEffect(schema);
          const [was, is] = [yield* encode(before), yield* encode(after)];
          yield* Cell.update(log, ({ done }) => {
            const last = done.at(-1);
            const entry = last?.step === number
              ? { ...last, before: { [key]: was, ...last.before }, after: { ...last.after, [key]: is } } // the first image of the step stays
              : { step: number, before: { [key]: was }, after: { [key]: is } };
            return { done: [...(last?.step === number ? done.slice(0, -1) : done), entry].slice(-options.limit), undone: [] };
          });
          return after;
        }),
    };
  };
  const put = (images: typeof Images.Type) =>
    Effect.gen(function* () {
      for (const [key, image] of Object.entries(images)) {
        const own = cells.get(key);
        if (own === undefined) return yield* Effect.fail(`history "${name}" has no cell "${key}"`);
        yield* Cell.set(own, yield* Schema.decodeUnknownEffect(own.schema as Schema.Codec<any>)(image));
      }
    });

  const inputs: { readonly undo: Input<{}>; readonly redo: Input<{}> } = {
    undo: Program.input(Schema.Struct({}), function* () {
      const { done, undone } = yield* Cell.get(log);
      const last = done.at(-1);
      if (last === undefined) return;
      yield* put(last.before);
      yield* Cell.set(log, { done: done.slice(0, -1), undone: [...undone, last] });
      yield* say(Undone, {});
    }),
    redo: Program.input(Schema.Struct({}), function* () {
      const { done, undone } = yield* Cell.get(log);
      const last = undone.at(-1);
      if (last === undefined) return;
      yield* put(last.after);
      yield* Cell.set(log, { done: [...done, last], undone: undone.slice(0, -1) });
      yield* say(Redone, {});
    }),
  };
  return { cell, inputs };
};
