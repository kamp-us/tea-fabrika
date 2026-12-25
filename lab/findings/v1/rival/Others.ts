/** Audit and Search for the rival, each one `Use`. Neither imports the other, or Undo. */
import { Schema } from "effect";

import type { Model, Use } from "./Machine.ts";

const mark = (value: unknown) => {
  const text = JSON.stringify(value) ?? "";
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = (hash * 33 + text.charCodeAt(i)) | 0;
  return `${text.length}.${hash >>> 0}`;
};
const Line = Schema.Struct({
  name: Schema.String,
  keys: Schema.Array(Schema.String),
  missed: Schema.optionalKey(Schema.Int),
});
const Trail = Schema.Struct({ seen: Schema.Int, full: Schema.Boolean, lines: Schema.Array(Line) });
type Trail = typeof Trail.Type;
/** A test sets this to make Audit's fold throw, as a bug in it would. */
export const fault = { die: false };

/** One line for each step that changed a key of the author's. With `limit`, a full trail says so. It cannot refuse. */
export const audit = (key = "audit", { limit }: { readonly limit?: number } = {}): Use => ({
  key,
  slice: Trail,
  init: (): Trail => ({ seen: 0, full: false, lines: [] }),
  fold: (slice: Trail, before, after, step): Trail => {
    if (fault.die) throw new Error(`${key}: a bug in the library`);
    const keys = Object.keys(after).filter(
      (name) => !name.startsWith("$") && name !== key && mark(before[name]) !== mark(after[name]),
    );
    // The count jumped: steps ran while this library was out of the program.
    const missed = step.count === slice.seen + 1 ? {} : { missed: step.count - slice.seen - 1 };
    if (keys.length === 0 && !("missed" in missed)) return { ...slice, seen: step.count };
    if (limit !== undefined && slice.lines.length >= limit)
      return { ...slice, seen: step.count, full: true };
    return {
      seen: step.count,
      full: false,
      lines: [...slice.lines, { name: step.name, keys: keys.toSorted(), ...missed }],
    };
  },
  outputs: {
    trail: { schema: Schema.Array(Line), read: (model: Model) => (model[key] as Trail).lines },
  },
});

const Index = Schema.Struct({
  words: Schema.Record(Schema.String, Schema.Array(Schema.Number)),
  mark: Schema.String,
});
type Index = typeof Index.Type;
const wordsOf = (text: string) => [
  ...new Set(
    text
      .toLowerCase()
      .split(/\W+/)
      .filter((word) => word !== ""),
  ),
];

/** An index of the words of one list. `find` is an output with an argument: a read, and no step. */
export const search = <A>(
  key: string,
  options: {
    readonly of: string;
    readonly id: (item: A) => number;
    readonly text: (item: A) => string | undefined;
  },
): Use => {
  const build = (all: ReadonlyArray<A>): Index => {
    const words: Record<string, Array<number>> = {};
    for (const item of all)
      for (const word of wordsOf(options.text(item) ?? ""))
        (words[word] ??= []).push(options.id(item));
    return { words, mark: mark(all) };
  };
  return {
    key,
    slice: Index,
    init: () => build([]),
    fold: (slice: Index, _, after) =>
      slice.mark === mark(after[options.of]) ? slice : build(after[options.of] as ReadonlyArray<A>),
    outputs: {
      find: {
        schema: Schema.Array(Schema.Number),
        read: (model: Model, word: string) => {
          const index = model[key] as Index;
          const fresh =
            index.mark === mark(model[options.of])
              ? index
              : build(model[options.of] as ReadonlyArray<A>);
          return fresh.words[word.toLowerCase()] ?? [];
        },
      },
    },
  };
};
