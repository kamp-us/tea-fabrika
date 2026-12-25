/**
 * The notebook: saves notes, lists them, searches them, and gives a note's words. It knows nothing of Brief.
 * Storage: the notes are kept by id, each with its words, in the one state `notes`. A record saved in the old
 * layout, one list, is moved by the kernel's own migration when it opens. The director's probe, not the maintainer's.
 */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import { Program, State } from "../../../../candidate2/kalfa.ts";

const Note = Schema.Struct({ id: Schema.Int, text: Schema.String });
const List = Schema.Array(Note);
const Kept = Schema.Struct({ text: Schema.String, words: Schema.Array(Schema.String) });
const ById = Schema.Record(Schema.String, Kept);
export class Empty extends Schema.TaggedError<Empty>()("Empty", {}) {}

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
      // A read cannot fail with a declared error on this API, so `null` stands for "no such note".
      success: Schema.NullOr(Schema.Array(Schema.String)),
    }),
  ),
  events: { saved: Schema.Struct({ id: Schema.Int }) },
  outputs: { notes: List },
});

export const NotebookLive = Notebook.toLayer(
  Effect.gen(function* () {
    const byId = yield* State.make("notes", {
      schema: ById,
      defaultValue: () => ({}),
      migrations: {
        1: State.migration(List, (old) =>
          Object.fromEntries(
            old.map(({ id, text }) => [String(id), { text, words: wordsOf(text) }]),
          ),
        ),
      },
    });
    const load = State.get(byId);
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
        words: ({ id }) => Effect.map(load, (kept) => kept[String(id)]?.words ?? null),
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
