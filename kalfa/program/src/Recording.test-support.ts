// The recording journal the laws of `@kalfa/program` share: the memory journal, with a note of the states of every Model the log of each opened
// process commits.
import type { FencedJournal } from "@demlik/tea/persistence";
import { Effect, Layer, Option, Schema } from "effect";
import { Journal } from "./index.ts";
import { fromJournal, logOf, type Saved } from "./internal/journal.ts";

/** The record a line of the log holds, read only as far as the states of a Model it commits. */
const Line = Schema.Struct({
  record: Schema.Struct({
    _tag: Schema.String,
    state: Schema.optionalKey(Schema.Struct({ states: Schema.Record(Schema.String, Schema.Json) })),
  }),
});

/** The Model a line commits: the first one, at the birth of the log, and one for each message the log folded. */
const committed = (text: string): ReadonlyArray<Saved> => {
  const line = Schema.decodeUnknownOption(Schema.fromJsonString(Line))(text);

  return Option.match(line, {
    onNone: () => [],
    onSome: ({ record }) =>
      (record._tag === "birth" || record._tag === "applied") && record.state !== undefined ? [record.state.states] : [],
  });
};

/** A text journal that notes each Model its log commits, in order, before it keeps the line. */
const noting = (journal: FencedJournal, saves: Array<Saved>): FencedJournal => ({
  fenced: true,
  read: (stream, after) => journal.read(stream, after),
  append: (stream, records) => journal.append(stream, records),
  appendFenced: (stream, records, expected) => {
    for (const text of records) {
      saves.push(...committed(text));
    }

    return journal.appendFenced(stream, records, expected);
  },
  close: () => journal.close(),
});

/** The memory journal, and a list per opened process of every Model its log committed, in order, and the name each open was given. */
export const recording = () => {
  const places: Array<Array<Saved>> = [];
  const names: Array<string> = [];

  const layer = Layer.effect(
    Journal,
    Effect.gen(function* () {
      const memory = yield* Journal;

      return Journal.of({
        open: (name) =>
          memory.open(name).pipe(
            Effect.map((opened) => {
              const saves: Array<Saved> = [];
              const log = logOf(opened);

              places.push(saves);
              names.push(name);

              return fromJournal({ ...log, journal: noting(log.journal, saves) });
            }),
          ),
      });
    }),
  ).pipe(Layer.provide(Layer.fresh(Journal.layerMemory)));

  return { layer, places, names };
};
