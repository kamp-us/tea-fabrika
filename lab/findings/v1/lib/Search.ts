/**
 * Search, a library that knows the kernel and nothing else: it keeps an index of the words of one list, and follows
 * every step that changes the list, whoever made it.
 *
 * `checked` keeps a mark of the list with the index. A read that finds another mark knows that the index is old (the
 * library was out of the program for a while) and reads the list itself.
 */
import { Effect, Schema } from "effect";

import { State, Step } from "../../../candidates/joined/kalfa/index.ts";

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
const mark = (value: unknown) => {
  const text = JSON.stringify(value) ?? "";
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = (hash * 33 + text.charCodeAt(i)) | 0;
  return `${text.length}.${hash >>> 0}`;
};

export const make = <A>(
  name: string,
  options: {
    readonly of: State.State<ReadonlyArray<A>>;
    readonly key: (item: A) => number;
    readonly text: (item: A) => string | undefined;
    readonly checked?: boolean;
  },
) =>
  State.library(
    name,
    `Search.make("${name}")`,
    Effect.gen(function* () {
      const index = yield* State.make(`${name}/index`, {
        schema: Index,
        defaultValue: () => ({ words: {}, mark: mark([]) }),
        reversible: false,
      });
      const build = (all: ReadonlyArray<A>) => {
        const words: Record<string, Array<number>> = {};
        for (const item of all)
          for (const word of wordsOf(options.text(item) ?? ""))
            (words[word] ??= []).push(options.key(item));
        return { words, mark: mark(all) };
      };
      yield* Step.after(`${name}/follow`, (step) =>
        step.changes.some(({ state }) => state === options.of.name)
          ? Effect.flatMap(State.get(options.of), (all) => State.set(index, build(all)))
          : Effect.void,
      );
      return {
        /** The keys of the items that hold the word. */
        find: Effect.fnUntraced(function* (word: string) {
          const kept = yield* State.get(index);
          if (options.checked === true) {
            const all = yield* State.get(options.of);
            if (kept.mark !== mark(all)) return build(all).words[word.toLowerCase()] ?? [];
          }
          return kept.words[word.toLowerCase()] ?? [];
        }),
      };
    }),
  );
