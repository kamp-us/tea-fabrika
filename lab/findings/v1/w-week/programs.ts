/**
 * The week's own programs: a Brief that listens to a notebook and reads it, and a second storage layout for
 * candidate 2's Notes under the same contract.
 */
import { Context, Effect, Schema } from "effect";

import { Command, Program as Joined } from "../../../candidates/joined/kalfa/index.ts";
import * as Sequence from "../../../candidates/joined/lib/Sequence.ts";
import { Watch } from "../../../candidates/joined/programs/Watch.ts";
import * as Undo from "../../edits/lib/Scoped.ts";
import { State } from "../candidate2/kalfa.ts";
import { Missing, Notes } from "../candidate2/pages.ts";

/** What Brief asks its host: the active notes of the notebook. No edge of the API reads an output, so the host fills this. */
export class Notebook extends Context.Service<
  Notebook,
  {
    readonly active: Effect.Effect<ReadonlyArray<{ readonly id: number; readonly text: string }>>;
  }
>()("w-week/Notebook") {}

export const Brief = Joined.make("brief", {
  inputs: {
    saved: Schema.Struct({ id: Schema.Int }),
    scanned: Watch.events.scanned,
  },
  events: {
    heard: { id: Schema.Int },
    matched: { path: Schema.String, notes: Schema.Array(Schema.Int) },
  },
});
export const BriefLayer = Brief.toLayer(
  Effect.gen(function* () {
    // A read of another program is outside work: a handler asks for it, and the answer comes back as a later step.
    const read = yield* Command.make("read", {
      payload: { paths: Schema.Array(Schema.String) },
      success: Schema.Array(Schema.Struct({ id: Schema.Int, text: Schema.String })),
      run: () => Notebook.use((notebook) => notebook.active),
      onSuccess: (notes, { paths }) =>
        Effect.forEach(
          paths,
          (path) =>
            Brief.emit("matched", {
              path,
              notes: notes.filter((note) => note.text.includes(path)).map((note) => note.id),
            }),
          { discard: true },
        ),
    });
    return Brief.of({
      saved: ({ id }) => Brief.emit("heard", { id }),
      scanned: ({ changes }) => Command.request(read, { paths: changes.map(({ path }) => path) }),
    });
  }),
);

const Note = Schema.Struct({ id: Schema.Int, text: Schema.String, archived: Schema.Boolean });
const List = Schema.Array(Note);
const Book = Schema.Struct({
  moved: Schema.Boolean,
  order: Schema.Array(Schema.Int),
  byId: Schema.Record(Schema.String, Note),
});

/**
 * Layout B: the notes live in `book`, by id. The old list `notes` is read until the first write, which moves it over.
 */
export const layoutB = () =>
  Notes.toLayer(
    Effect.gen(function* () {
      const old = yield* State.make("notes", { schema: List, defaultValue: () => [] });
      const book = yield* State.make("book", {
        schema: Book,
        defaultValue: () => ({ moved: false, order: [], byId: {} }),
      });
      const ids = yield* Sequence.make("note-ids");
      // The record refuses to open under new code until the old libraries' states are named as gone.
      yield* State.retire("audit");
      yield* State.retire("search");
      const edits = (yield* Undo.make("edits")).over([book], { restores: [] });
      const all = Effect.gen(function* () {
        const now = yield* State.get(book);
        return now.moved ? now.order.map((id) => now.byId[String(id)]!) : yield* State.get(old);
      });
      const write = (
        change: (notes: ReadonlyArray<typeof Note.Type>) => ReadonlyArray<typeof Note.Type>,
      ) =>
        Effect.gen(function* () {
          const next = change(yield* all);
          yield* State.set(book, {
            moved: true,
            order: next.map((note) => note.id),
            byId: Object.fromEntries(next.map((note) => [String(note.id), note])),
          });
        });
      const active = Effect.map(all, (notes) => notes.filter((note) => !note.archived));
      return {
        outputs: {
          active,
          trail: Effect.succeed({ full: false, lines: [] }),
          behind: Effect.succeed([]),
          ...edits.outputs,
        },
        reads: {
          find: ({ word }) =>
            Effect.map(active, (notes) =>
              notes
                .filter((note) => note.text.toLowerCase().split(/\W+/).includes(word.toLowerCase()))
                .map((note) => note.id),
            ),
        },
        inputs: {
          save: Effect.fnUntraced(function* ({ text }) {
            const note = { id: yield* ids.next, text, archived: false };
            yield* write((notes) => [...notes, note]);
            yield* Notes.emit("saved", { id: note.id });
            return note;
          }),
          archive: Effect.fnUntraced(function* ({ id }) {
            const note = (yield* active).find((note) => note.id === id);
            if (note === undefined) return yield* new Missing({ id });
            yield* write((notes) =>
              notes.map((each) => (each.id === id ? { ...each, archived: true } : each)),
            );
            return { ...note, archived: true };
          }),
          ...edits.inputs,
        },
      };
    }),
  );
