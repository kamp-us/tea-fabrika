/**
 * The notebook: saves notes, lists them, searches them, and gives a note's words. It knows nothing of Brief.
 * Storage: the notes are kept by id in `byId`, each with its words. The old layout, one list in `notes`, is still
 * read: while `byId` was never written, the notes come from the old list. The first save writes `byId`.
 */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import { Program, State } from "../../../../candidate2/kalfa.ts";

const Note = Schema.Struct({ id: Schema.Int, text: Schema.String });
const List = Schema.Array(Note);
const Kept = Schema.Struct({ text: Schema.String, words: Schema.Array(Schema.String) });
const ById = Schema.NullOr(Schema.Record(Schema.String, Kept));
export class Empty extends Schema.TaggedError<Empty>()("Empty", {}) {}
export class NoNote extends Schema.TaggedError<NoNote>()("NoNote", {}) {}

const wordsOf = (text: string): ReadonlyArray<string> =>
  text
    .toLowerCase()
    .split(" ")
    .filter((part) => part !== "");

type Kept = { readonly text: string; readonly words: ReadonlyArray<string> };

export const Notebook = Program.make("notebook", {
  inputs: RpcGroup.make(
    Rpc.make("save", { payload: { text: Schema.String }, success: Note, error: Empty }),
  ),
  reads: RpcGroup.make(
    Rpc.make("search", { payload: { word: Schema.String }, success: Schema.Array(Schema.Int) }),
    Rpc.make("words", {
      payload: { id: Schema.Int },
      success: Schema.Array(Schema.String),
      error: NoNote,
    }),
  ),
  events: { saved: Schema.Struct({ id: Schema.Int }) },
  outputs: { notes: List },
});

export const NotebookLive = Notebook.toLayer(
  Effect.gen(function* () {
    const old = yield* State.make("notes", { schema: List, defaultValue: () => [] });
    const byId = yield* State.make("byId", { schema: ById, defaultValue: () => null });
    /** The notes by id. Before the first save of this version, they are built from the old list. */
    const load = Effect.gen(function* () {
      const kept = yield* State.get(byId);
      if (kept !== null) return kept as Readonly<Record<string, Kept>>;
      const out: Record<string, Kept> = {};
      for (const note of yield* State.get(old))
        out[String(note.id)] = { text: note.text, words: wordsOf(note.text) };
      return out as Readonly<Record<string, Kept>>;
    });
    const list = Effect.map(load, (kept) =>
      Object.keys(kept)
        .map(Number)
        .sort((a, b) => a - b)
        .map((id) => ({ id, text: kept[String(id)]!.text })),
    );
    return {
      outputs: { notes: list },
      reads: {
        search: ({ word }) =>
          Effect.map(list, (all) =>
            all.filter((note) => note.text.includes(word)).map((note) => note.id),
          ),
        words: Effect.fnUntraced(function* ({ id }) {
          const kept = (yield* load)[String(id)];
          if (kept === undefined) return yield* new NoNote();
          return kept.words;
        }),
      },
      inputs: {
        save: Effect.fnUntraced(function* ({ text }) {
          if (text.trim() === "") return yield* new Empty();
          const kept = yield* load;
          const note = { id: Object.keys(kept).length + 1, text };
          yield* State.set(byId, { ...kept, [String(note.id)]: { text, words: wordsOf(text) } });
          yield* Notebook.emit("saved", { id: note.id });
          return note;
        }),
      },
    };
  }),
);
