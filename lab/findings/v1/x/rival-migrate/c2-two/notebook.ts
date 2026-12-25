/**
 * The notebook: saves notes, lists them, searches them, and gives a note's words. It knows nothing of Brief.
 * Storage after a second change: one list again, each note with its words, in the one state `notes`. Two
 * migrations stand: list to by-id, then by-id to the new list. From the director's probe.
 */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import { Program, State } from "../../../candidate2/kalfa.ts";

const Note = Schema.Struct({ id: Schema.Int, text: Schema.String });
const List = Schema.Array(Note);
const Kept = Schema.Struct({ text: Schema.String, words: Schema.Array(Schema.String) });
const ById = Schema.Record(Schema.String, Kept);
const Fulls = Schema.Array(Schema.Struct({ ...Note.fields, words: Schema.Array(Schema.String) }));
export class Empty extends Schema.TaggedError<Empty>()("Empty", {}) {}

const wordsOf = (text: string): ReadonlyArray<string> =>
  text
    .toLowerCase()
    .split(" ")
    .filter((part) => part !== "");

export const Notebook = Program.make("notebook", {
  inputs: RpcGroup.make(
    Rpc.make("save", { payload: { text: Schema.String }, success: Note, error: Empty }),
  ),
  reads: RpcGroup.make(
    Rpc.make("search", { payload: { word: Schema.String }, success: Schema.Array(Schema.Int) }),
    Rpc.make("words", {
      payload: { id: Schema.Int },
      // A read cannot fail with a declared error on this API, so `null` stands for "no such note".
      success: Schema.NullOr(Schema.Array(Schema.String)),
    }),
  ),
  events: { saved: Schema.Struct({ id: Schema.Int }) },
  outputs: { notes: List },
});

export const NotebookLive = Notebook.toLayer(
  Effect.gen(function* () {
    const notes = yield* State.make("notes", {
      schema: Fulls,
      defaultValue: () => [],
      migrations: {
        1: State.migration(List, (old) =>
          Object.fromEntries(
            old.map(({ id, text }) => [String(id), { text, words: wordsOf(text) }]),
          ),
        ),
        2: State.migration(ById, (old) =>
          Object.keys(old)
            .map(Number)
            .sort((a, b) => a - b)
            .map((id) => ({ id, ...old[String(id)]! })),
        ),
      },
    });
    const load = State.get(notes);
    const list = Effect.map(load, (all) => all.map(({ id, text }) => ({ id, text })));
    return {
      outputs: { notes: list },
      reads: {
        search: ({ word }) =>
          Effect.map(list, (all) =>
            all.filter((note) => note.text.includes(word)).map((note) => note.id),
          ),
        words: ({ id }) =>
          Effect.map(load, (kept) => kept.find((note) => note.id === id)?.words ?? null),
      },
      inputs: {
        save: Effect.fnUntraced(function* ({ text }) {
          if (text.trim() === "") return yield* new Empty();
          const kept = yield* load;
          const note = { id: kept.length + 1, text };
          yield* State.set(notes, [...kept, { ...note, words: wordsOf(text) }]);
          yield* Notebook.emit("saved", { id: note.id });
          return note;
        }),
      },
    };
  }),
);
