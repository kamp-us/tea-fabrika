/** The notebook: saves notes, lists them, searches them. It knows nothing of Brief. */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import { Program, State } from "../../../candidate2/kalfa.ts";

export const Note = Schema.Struct({ id: Schema.Int, text: Schema.String });
const List = Schema.Array(Note);
export class Empty extends Schema.TaggedError<Empty>()("Empty", {}) {}
export class NoNote extends Schema.TaggedError<NoNote>()("NoNote", {}) {}

export const Notebook = Program.make("notebook", {
  inputs: RpcGroup.make(
    Rpc.make("save", { payload: { text: Schema.String }, success: Note, error: Empty }),
    Rpc.make("edit", {
      payload: { id: Schema.Int, text: Schema.String },
      success: Note,
      error: Schema.Union([Empty, NoNote]),
    }),
    // Says `wrote` for the first note past `after`, and answers its id, or `null` when there is none. For a record
    // from before a listener. One note for each message: all of them in one step can be too big to keep.
    Rpc.make("retell", { payload: { after: Schema.Int }, success: Schema.NullOr(Schema.Int) }),
  ),
  reads: RpcGroup.make(
    Rpc.make("search", { payload: { word: Schema.String }, success: Schema.Array(Schema.Int) }),
  ),
  // `saved` and `edited` are the spec's announcements. `wrote` is the feed for a listener: a note as it now reads.
  events: {
    saved: Schema.Struct({ id: Schema.Int }),
    edited: Schema.Struct({ id: Schema.Int }),
    wrote: Note,
  },
  outputs: { notes: List },
});

export const NotebookLive = Notebook.toLayer(
  Effect.gen(function* () {
    const notes = yield* State.make("notes", { schema: List, defaultValue: () => [] });
    return {
      outputs: { notes: State.get(notes) },
      reads: {
        search: ({ word }) =>
          Effect.map(State.get(notes), (all) =>
            all.filter((note) => note.text.includes(word)).map((note) => note.id),
          ),
      },
      inputs: {
        save: Effect.fnUntraced(function* ({ text }) {
          if (text.trim() === "") return yield* new Empty();
          const all = yield* State.get(notes);
          const note = { id: all.length + 1, text };
          yield* State.set(notes, [...all, note]);
          yield* Notebook.emit("saved", { id: note.id });
          yield* Notebook.emit("wrote", note);
          return note;
        }),
        edit: Effect.fnUntraced(function* ({ id, text }) {
          const all = yield* State.get(notes);
          if (!all.some((note) => note.id === id)) return yield* new NoNote();
          if (text.trim() === "") return yield* new Empty();
          const note = { id, text };
          yield* State.set(
            notes,
            all.map((old) => (old.id === id ? note : old)),
          );
          yield* Notebook.emit("edited", { id });
          yield* Notebook.emit("wrote", note);
          return note;
        }),
        retell: Effect.fnUntraced(function* ({ after }) {
          const note = (yield* State.get(notes)).find(({ id }) => id > after);
          if (note === undefined) return null;
          yield* Notebook.emit("wrote", note);
          return note.id;
        }),
      },
    };
  }),
);
