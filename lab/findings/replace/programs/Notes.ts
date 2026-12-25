/**
 * Other implementations of the one Notes contract. The contract is the declaration `Notes` of the joined kernel, unchanged:
 * its inputs, its reply, its events and its view.
 *
 * - `words`: the same saved states, another search. A note is found when it has every word.
 * - `cards`: other saved states. The notes are a map by id under another name, and the counter has another name.
 *   With `lines`, it has the lines that carry the old data over. Without, it has none.
 */
import { Array, Effect, Schema } from "effect";

import { State } from "../../../candidates/joined/kalfa/index.ts";
import * as Sequence from "../../../candidates/joined/lib/Sequence.ts";
import * as Undo from "../../../candidates/joined/lib/Undo.ts";
import { Note, Notes } from "../../../candidates/joined/programs/Notes.ts";

export { Note, Notes };
export { NotesLayer } from "../../../candidates/joined/programs/Notes.ts";

const has = (text: string, query: string) =>
  query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => text.toLowerCase().includes(word));

export const NotesWordsLayer = Notes.toLayer(
  Effect.gen(function* () {
    const notes = yield* State.make("notes", {
      schema: Schema.Array(Note),
      defaultValue: () => [],
    });
    const ids = yield* Sequence.make("note-ids");
    const undo = yield* Undo.make();
    const active = Effect.map(
      State.get(notes),
      Array.filter((note) => !note.archived),
    );
    yield* Notes.view("active", active);
    return Notes.of({
      save: Effect.fnUntraced(function* ({ text }) {
        const note = new Note({ id: yield* ids.next, text, archived: false });
        yield* State.update(notes, Array.append(note));
        yield* Notes.emit("saved", { note });
      }),
      find: Effect.fnUntraced(function* ({ text }) {
        const found = (yield* active).filter((note) => has(note.text, text));
        yield* Notes.emit("found", { text, notes: found });
        return found;
      }),
      archive: Effect.fnUntraced(function* ({ id }) {
        const note = (yield* active).find((note) => note.id === id);
        if (note === undefined) return yield* Notes.emit("missing", { id });
        const archived = new Note({ ...note, archived: true });
        yield* State.update(
          notes,
          Array.map((note) => (note.id === id ? archived : note)),
        );
        yield* Notes.emit("archived", { note: archived });
      }),
      ...undo,
    });
  }),
);

const Card = Schema.Struct({ text: Schema.NonEmptyString, archived: Schema.Boolean });
const Cards = Schema.Record(Schema.String, Card);

export const notesCardsLayer = ({ lines }: { readonly lines: boolean }) =>
  Notes.toLayer(
    Effect.gen(function* () {
      const cards = yield* State.make("cards", {
        schema: Cards,
        defaultValue: () => ({}),
        ...(lines
          ? {
              renamedFrom: ["notes"],
              migrations: {
                1: State.migration(Schema.Array(Note), (old) =>
                  Object.fromEntries(
                    old.map(({ archived, id, text }) => [String(id), { text, archived }]),
                  ),
                ),
              },
            }
          : {}),
      });
      if (lines) yield* State.rename("note-ids", "card-ids");
      const ids = yield* Sequence.make("card-ids");
      const undo = yield* Undo.make();
      const active = Effect.map(State.get(cards), (all) =>
        Object.entries(all)
          .flatMap(([id, card]) => (card.archived ? [] : [new Note({ id: Number(id), ...card })]))
          .sort((a, b) => a.id - b.id),
      );
      yield* Notes.view("active", active);
      return Notes.of({
        save: Effect.fnUntraced(function* ({ text }) {
          const note = new Note({ id: yield* ids.next, text, archived: false });
          yield* State.update(cards, (all) => ({
            ...all,
            [String(note.id)]: { text, archived: false },
          }));
          yield* Notes.emit("saved", { note });
        }),
        find: Effect.fnUntraced(function* ({ text }) {
          const found = (yield* active).filter((note) => has(note.text, text));
          yield* Notes.emit("found", { text, notes: found });
          return found;
        }),
        archive: Effect.fnUntraced(function* ({ id }) {
          const card = (yield* State.get(cards))[String(id)];
          if (card === undefined || card.archived) return yield* Notes.emit("missing", { id });
          yield* State.update(cards, (all) => ({
            ...all,
            [String(id)]: { ...card, archived: true },
          }));
          yield* Notes.emit("archived", { note: new Note({ id, ...card, archived: true }) });
        }),
        ...undo,
      });
    }),
  );
