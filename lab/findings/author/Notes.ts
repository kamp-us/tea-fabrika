import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

/**
 * The author's page, as it is in `lab/findings/notes-undo/NOTES.md` at commit 4647ddf1. One line differs: the import of
 * the proposed `@kalfa/program` is the stand-in beside this file. Nothing else was changed, and there is no cast.
 */
import { Program, State } from "./kalfa.ts";

const Note = Schema.Struct({
  id: Schema.Int,
  text: Schema.NonEmptyString,
  archived: Schema.Boolean,
});
const List = Schema.Array(Note);
type NotesList = typeof List.Type;

class Missing extends Schema.TaggedError<Missing>()("Missing", { id: Schema.Int }) {}

export const Notes = Program.make("notes", {
  inputs: RpcGroup.make(
    Rpc.make("save", { payload: { text: Schema.NonEmptyString }, success: Note }),
    Rpc.make("find", { payload: { text: Schema.String }, success: List }),
    Rpc.make("archive", { payload: { id: Schema.Int }, success: Note, error: Missing }),
    Rpc.make("undo", { payload: {}, success: Schema.Boolean }),
  ),
  events: { archived: Schema.Struct({ id: Schema.Int }) },
  outputs: { active: List },
});

// Ordinary library code. The stored value explicitly includes one previous version.
const History = Schema.Struct({ current: List, previous: Schema.NullOr(List) });
const makeUndoable = (name: string) =>
  Effect.gen(function* () {
    const history = yield* State.make(name, {
      schema: History,
      defaultValue: () => ({ current: [], previous: null }),
    });
    const get = Effect.map(State.get(history), (h) => h.current);
    const update = (f: (rows: NotesList) => NotesList) =>
      State.update(history, (h) => ({ current: f(h.current), previous: h.current }));
    const undo = State.modify(history, (h) =>
      h.previous === null
        ? ([false, h] as const)
        : ([true, { current: h.previous, previous: null }] as const),
    );
    return { get, update, undo };
  });

export const NotesLive = Notes.toLayer(
  Effect.gen(function* () {
    const rows = yield* makeUndoable("notes");
    const ids = yield* State.make("next-id", { schema: Schema.Int, defaultValue: () => 1 });
    const next = State.modify(ids, (n) => [n, n + 1] as const);
    const active = Effect.map(rows.get, (all) => all.filter((n) => !n.archived));

    return {
      outputs: { active },
      inputs: {
        save: Effect.fnUntraced(function* ({ text }: { text: string }) {
          const note = { id: yield* next, text, archived: false };
          yield* rows.update((all) => [...all, note]);
          return note;
        }),
        find: ({ text }: { text: string }) =>
          Effect.map(active, (all) =>
            all.filter((n) => n.text.toLowerCase().includes(text.toLowerCase())),
          ),
        archive: Effect.fnUntraced(function* ({ id }: { id: number }) {
          const note = (yield* active).find((n) => n.id === id);
          if (!note) return yield* new Missing({ id });
          const archived = { ...note, archived: true };
          yield* rows.update((all) => all.map((n) => (n.id === id ? archived : n)));
          yield* Notes.emit("archived", { id });
          return archived;
        }),
        undo: () => rows.undo,
      },
    };
  }),
);
