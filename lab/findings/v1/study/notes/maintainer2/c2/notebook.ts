/**
 * The notebook: saves notes, lists them, searches them. It knows nothing of Brief.
 * The changed layout: notes are kept by id, each with its words, under the same saved key `notes`. A record saved
 * by the old version holds a list there. It is still read, and the first save writes it back by id.
 */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import { Program, State } from "../../../../candidate2/kalfa.ts";

const Note = Schema.Struct({ id: Schema.Int, text: Schema.String });
const List = Schema.Array(Note);
const Kept = Schema.Struct({
  id: Schema.Int,
  text: Schema.String,
  words: Schema.Array(Schema.String),
});
const ById = Schema.Record(Schema.String, Kept);
/** What may be on record: the new layout, or the old list. */
const Saved = Schema.Union([ById, List]);
export class Empty extends Schema.TaggedError<Empty>()("Empty", {}) {}

const wordsOf = (text: string) =>
  text
    .toLowerCase()
    .split(" ")
    .filter((word) => word !== "");
/** Every note by id, whichever version saved it. */
const byId = (saved: typeof Saved.Type): typeof ById.Type =>
  Array.isArray(saved)
    ? Object.fromEntries(
        (saved as typeof List.Type).map(({ id, text }) => [
          String(id),
          { id, text, words: wordsOf(text) },
        ]),
      )
    : (saved as typeof ById.Type);
/** Oldest first. */
const listed = (saved: typeof Saved.Type) =>
  Object.values(byId(saved)).toSorted((a, b) => a.id - b.id);

export const Notebook = Program.make("notebook", {
  inputs: RpcGroup.make(
    Rpc.make("save", { payload: { text: Schema.String }, success: Note, error: Empty }),
  ),
  reads: RpcGroup.make(
    Rpc.make("search", { payload: { word: Schema.String }, success: Schema.Array(Schema.Int) }),
    // `null` when there is no such note. A read cannot fail, so `open.ts` turns `null` into `NoNote`.
    Rpc.make("words", {
      payload: { id: Schema.Int },
      success: Schema.NullOr(Schema.Array(Schema.String)),
    }),
  ),
  events: { saved: Schema.Struct({ id: Schema.Int }) },
  outputs: { notes: List },
});

export const NotebookLive = Notebook.toLayer(
  Effect.gen(function* () {
    const notes = yield* State.make("notes", { schema: Saved, defaultValue: () => ({}) });
    return {
      outputs: {
        notes: Effect.map(State.get(notes), (saved) =>
          listed(saved).map(({ id, text }) => ({ id, text })),
        ),
      },
      reads: {
        search: ({ word }) =>
          Effect.map(State.get(notes), (saved) =>
            listed(saved)
              .filter((note) => note.text.includes(word))
              .map((note) => note.id),
          ),
        words: ({ id }) =>
          Effect.map(State.get(notes), (saved) => byId(saved)[String(id)]?.words ?? null),
      },
      inputs: {
        save: Effect.fnUntraced(function* ({ text }) {
          if (text.trim() === "") return yield* new Empty();
          const all = byId(yield* State.get(notes));
          const note = { id: Object.keys(all).length + 1, text };
          yield* State.set(notes, { ...all, [String(note.id)]: { ...note, words: wordsOf(text) } });
          yield* Notebook.emit("saved", { id: note.id });
          return note;
        }),
      },
    };
  }),
);
