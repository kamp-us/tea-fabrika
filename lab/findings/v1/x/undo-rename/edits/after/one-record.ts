/**
 * The same program with its notes, pins and next id in ONE saved record, to compare a selected view of a record with
 * step-wide changes. `view` records edits through a part of the record that leaves the next id out. `stepwide` watches
 * whole steps, where the record is one state and goes back as one. `picked` watches whole steps too, and picks the fields
 * that go back out of each change.
 */
import { Array, Effect, Schema } from "effect";

import { State } from "../../../../../../candidates/joined/kalfa/index.ts";
import { Desk, EmptyDraft, Note } from "../Desk.ts";
import * as Recorded from "../lib/Recorded.ts";
import * as Scoped from "../lib/Scoped.ts";

const Book = Schema.Struct({
  notes: Schema.Array(Note),
  pins: Schema.Array(Schema.Int),
  next: Schema.Int,
});

export const layer = (how: "view" | "stepwide" | "picked") =>
  Desk.toLayer(
    Effect.gen(function* () {
      const book = yield* State.make("book", {
        schema: Book,
        defaultValue: () => ({ notes: [], pins: [], next: 1 }),
      });
      const draft = yield* State.make("draft", { schema: Schema.String, defaultValue: () => "" });
      yield* Desk.view(
        "screen",
        Effect.all({
          notes: Effect.map(State.get(book), ({ notes }) => notes.filter((note) => !note.archived)),
          pins: Effect.map(State.get(book), ({ pins }) => pins),
          draft: State.get(draft),
        }),
      );

      const keep = (clear: boolean) =>
        Effect.fnUntraced(function* () {
          const text = yield* State.get(draft);
          if (text === "") return yield* new EmptyDraft();
          const { next, notes, pins } = yield* State.get(book);
          const note = { id: next, text, archived: false };
          yield* State.set(book, {
            notes: [...notes, note],
            pins: [...pins, next],
            next: next + 1,
          });
          if (clear) yield* State.set(draft, "");
          yield* Desk.emit("saved", { note });
        });
      const handlers = {
        type: ({ text }: { readonly text: string }) => State.set(draft, text),
        clear: () => State.set(draft, ""),
        copy: keep(false),
        save: keep(true),
        archive: ({ id }: { readonly id: number }) =>
          State.update(book, (all) => ({
            ...all,
            notes: Array.map(all.notes, (note) =>
              note.id === id ? { ...note, archived: true } : note,
            ),
            pins: all.pins.filter((pin) => pin !== id),
          })),
        unpin: ({ id }: { readonly id: number }) =>
          State.update(book, (all) => ({ ...all, pins: all.pins.filter((pin) => pin !== id) })),
        // `drop 0` empties the book in one step. With many notes the kernel keeps that change as one whole value.
        drop: ({ id }: { readonly id: number }) =>
          id === 0 ? State.update(book, (all) => ({ ...all, notes: [], pins: [] })) : Effect.void,
        tick: () => Effect.void,
        check: () => Effect.void,
        find: ({ text }: { readonly text: string }) =>
          Effect.map(State.get(book), ({ notes }) =>
            notes.filter((note) => !note.archived && note.text.includes(text)),
          ),
      };

      if (how !== "view") {
        // `picked`: whole steps are watched, and of the record only the notes and the pins go back.
        const edits = yield* Scoped.make(
          "edits",
          how === "picked" ? { fields: { book: ["/notes", "/pins"] } } : {},
        );
        const inNotes = edits.over([book]);
        const inDraft = edits.over([draft]);
        return Desk.of({
          ...handlers,
          undoNotes: inNotes.undo,
          redoNotes: inNotes.redo,
          undoDraft: inDraft.undo,
          redoDraft: inDraft.redo,
        });
      }
      type Book = typeof Book.Type;
      const shown = Recorded.part(
        book,
        "notes and pins",
        ({ notes, pins }: Book) => ({ notes, pins }),
        (all: Book, view: Pick<Book, "notes" | "pins">) => ({ ...all, ...view }),
      );
      const edits = yield* Recorded.make("notes-edits", [shown], { compare: true });
      const drafts = yield* Recorded.make("draft-edits", [Recorded.whole(draft)], {
        compare: true,
      });
      return Desk.of({
        ...handlers,
        type: drafts.record("type", handlers.type),
        clear: drafts.record("clear", handlers.clear),
        copy: edits.record("copy", handlers.copy),
        save: edits.with(draft).record("save", handlers.save),
        archive: edits.record("archive", handlers.archive),
        unpin: edits.record("unpin", handlers.unpin),
        undoNotes: edits.undo,
        redoNotes: edits.redo,
        undoDraft: drafts.undo,
        redoDraft: drafts.redo,
      });
    }),
  );
