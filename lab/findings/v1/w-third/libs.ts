/** Undo, Audit and Search for the third design. None imports another. */
import { Schema } from "effect";

import * as RivalUndo from "../rival/Undo.ts";
import { AuditLine } from "./contracts.ts";
import * as Pact from "./Pact.ts";

const mark = (value: unknown) => {
  const text = JSON.stringify(value) ?? "";
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = (hash * 33 + text.charCodeAt(i)) | 0;
  return `${text.length}.${hash >>> 0}`;
};

/** Undo by a held button, over the author's keys. It is the rival's library, taken as it is. */
export const undo = (over: ReadonlyArray<string>) =>
  Pact.adopt(
    { ...RivalUndo.use("edits", { over }), key: "edits" },
    { inputs: ["undo", "redo"], outputs: ["nextUndo", "nextRedo"] },
  );

const Trail = Schema.Struct({
  seen: Schema.Int,
  full: Schema.Boolean,
  lines: Schema.Array(AuditLine),
});
/** A test sets this to make Audit's fold throw, as a bug in it would. */
export const fault = { die: false };
/** One line for each step that changed a key of the author's. A full trail says so. It cannot refuse. */
export const audit = ({ limit }: { readonly limit?: number } = {}) =>
  Pact.library()("audit", {
    slice: Trail,
    init: () => ({ seen: 0, full: false, lines: [] }),
    fold: (slice, before, after, step) => {
      if (fault.die) throw new Error("audit: a bug in the library");
      const keys = Object.keys(after).filter(
        (name) =>
          !name.startsWith("$") && name !== "audit" && mark(before[name]) !== mark(after[name]),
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
    outputs: { trail: (slice) => slice.lines },
  });

const Index = Schema.Struct({
  words: Schema.Record(Schema.String, Schema.Array(Schema.Number)),
  mark: Schema.String,
});
const wordsOf = (text: string) => [
  ...new Set(
    text
      .toLowerCase()
      .split(/\W+/)
      .filter((word) => word !== ""),
  ),
];
/** An index of the words of the author's `notes`. A page with no `notes` of this shape does not compile. */
export const search = <A>(options: {
  readonly id: (item: A) => number;
  readonly text: (item: A) => string | undefined;
}) => {
  const build = (all: ReadonlyArray<A>): typeof Index.Type => {
    const words: Record<string, Array<number>> = {};
    for (const item of all)
      for (const word of wordsOf(options.text(item) ?? ""))
        (words[word] ??= []).push(options.id(item));
    return { words, mark: mark(all) };
  };
  return Pact.library<{ readonly notes: ReadonlyArray<A> }>()("search", {
    slice: Index,
    init: () => build([]),
    fold: (slice, _, after) => (slice.mark === mark(after.notes) ? slice : build(after.notes)),
    outputs: {
      find: (slice, model, word: string) =>
        (slice.mark === mark(model.notes) ? slice : build(model.notes)).words[word.toLowerCase()] ??
        [],
    },
  });
};
