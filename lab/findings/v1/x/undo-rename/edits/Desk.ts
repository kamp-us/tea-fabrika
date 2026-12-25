/**
 * One small program with two things a person edits: pinned notes, and a scratchpad draft.
 *
 * - `type` and `clear` change the draft.
 * - `copy` reads the draft and saves it as a pinned note. The draft stays.
 * - `save` does the same and clears the draft. It is the one edit that both histories share.
 * - `archive` archives a note and unpins it, in one edit. `unpin` only unpins. `drop` takes a note out of the list. `find` only reads.
 * - `tick` counts in a state that has nothing to do with either.
 * - `check` asks the outside world to look at a note. The answer comes later, as its own step, and marks the note.
 *
 * `DeskBefore` is the program with no undo. `Desk` declares the four undo commands, and each file in `after/` gives them
 * in another way. Both have the name `desk`, so each can open what the other saved.
 */
import { Array, Effect, Schema } from "effect";

import { Command, Program, State } from "../../../../../candidates/joined/kalfa/index.ts";
import * as Sequence from "../../../../../candidates/joined/lib/Sequence.ts";
import { events as undoEvents } from "./lib/Words.ts";

export const Note = Schema.Struct({
  id: Schema.Int,
  text: Schema.NonEmptyString,
  archived: Schema.Boolean,
});
export type Note = typeof Note.Type;
export class EmptyDraft extends Schema.TaggedError<EmptyDraft>()("EmptyDraft", {}) {}

const inputs = {
  type: { text: Schema.String },
  clear: {},
  copy: {},
  save: {},
  archive: { id: Schema.Int },
  unpin: { id: Schema.Int },
  drop: { id: Schema.Int },
  tick: {},
  check: { id: Schema.Int },
  find: { text: Schema.String },
};
const replies = { find: Schema.Array(Note) };
const events = { saved: { note: Note }, archived: { note: Note }, missing: { id: Schema.Int } };
const Screen = Schema.Struct({
  notes: Schema.Array(Note),
  pins: Schema.Array(Schema.Int),
  draft: Schema.String,
});
const views = { screen: Screen };

/** The outside world of `check`. A test holds the answer back by putting a promise here. */
export const speller = { hold: Promise.resolve() };

export const DeskBefore = Program.make("desk", {
  inputs,
  replies,
  events,
  views,
  error: EmptyDraft,
});
export const Desk = Program.make("desk", {
  inputs: { ...inputs, undoNotes: {}, redoNotes: {}, undoDraft: {}, redoDraft: {} },
  replies,
  events: { ...events, ...undoEvents },
  views,
  error: EmptyDraft,
});

/** The program with the draft's undo commands and without those of the notes. */
export const DeskDraft = Program.make("desk", {
  inputs: { ...inputs, undoDraft: {}, redoDraft: {} },
  replies,
  events: { ...events, ...undoEvents },
  views,
  error: EmptyDraft,
});

/** What a button is shown: nothing to undo, an edit that cannot go back, or an edit and its name. */
export const Choice = Schema.Union([
  Schema.TaggedStruct("Empty", {}),
  Schema.TaggedStruct("Blocked", { of: Schema.String, reason: Schema.String }),
  Schema.TaggedStruct("Ready", { of: Schema.String, edit: Schema.String }),
]);
export const Result = Schema.Literals(["undone", "changed", "blocked"]);
/** The program whose undo for the notes names the edit it means, and answers what became of it. */
export const DeskChecked = Program.make("desk", {
  inputs: { ...inputs, undoNotes: { edit: Schema.String } },
  replies: { ...replies, undoNotes: Result },
  events: { ...events, ...undoEvents },
  views: { ...views, nextInNotes: Choice },
  error: EmptyDraft,
});

/** A test puts `true` here to make `save` die between saving the note and clearing the draft. No handler's body differs for it. */
export const fault = { betweenSaveAndClear: false };

/** The states and the plain handlers, with nothing of undo in them. `hiddenClear` makes `copy` clear the draft too, as a mistake would. */
export const parts = ({ hiddenClear = false }: { readonly hiddenClear?: boolean } = {}) =>
  Effect.gen(function* () {
    const notes = yield* State.make("notes", {
      schema: Schema.Array(Note),
      defaultValue: () => [],
    });
    const pins = yield* State.make("pins", {
      schema: Schema.Array(Schema.Int),
      defaultValue: () => [],
    });
    const draft = yield* State.make("draft", { schema: Schema.String, defaultValue: () => "" });
    const ticks = yield* State.make("ticks", { schema: Schema.Int, defaultValue: () => 0 });
    const ids = yield* Sequence.make("note-ids");

    yield* DeskBefore.view(
      "screen",
      Effect.all({
        notes: Effect.map(
          State.get(notes),
          Array.filter((note) => !note.archived),
        ),
        pins: State.get(pins),
        draft: State.get(draft),
      }),
    );

    const spell = yield* Command.make("spell", {
      payload: { id: Schema.Int },
      success: Schema.Void,
      run: () => Effect.promise(() => speller.hold),
      onSuccess: (_, { id }) =>
        State.update(
          notes,
          Array.map((note) =>
            note.id === id ? { ...note, text: `${note.text} (checked)` } : note,
          ),
        ),
    });

    const keep = (clear: boolean) =>
      Effect.fnUntraced(function* () {
        // The id is taken first, so that a failure after it shows whether the number comes back.
        const id = yield* ids.next;
        const text = yield* State.get(draft);
        if (text === "") return yield* new EmptyDraft();
        const note = { id, text, archived: false };
        yield* State.update(notes, Array.append(note));
        yield* State.update(pins, Array.append(id));
        if (clear && fault.betweenSaveAndClear) return yield* Effect.die(new Error("injected"));
        if (clear) yield* State.set(draft, "");
        yield* DeskBefore.emit("saved", { note });
      });

    return {
      notes,
      pins,
      draft,
      handlers: {
        type: ({ text }: { readonly text: string }) => State.set(draft, text),
        clear: () => State.set(draft, ""),
        copy: keep(hiddenClear),
        save: keep(true),
        archive: Effect.fnUntraced(function* ({ id }: { readonly id: number }) {
          const note = (yield* State.get(notes)).find((note) => note.id === id && !note.archived);
          if (note === undefined) return yield* DeskBefore.emit("missing", { id });
          const archived = { ...note, archived: true };
          yield* State.update(
            notes,
            Array.map((note) => (note.id === id ? archived : note)),
          );
          yield* State.update(
            pins,
            Array.filter((pin) => pin !== id),
          );
          yield* DeskBefore.emit("archived", { note: archived });
        }),
        unpin: ({ id }: { readonly id: number }) =>
          State.update(
            pins,
            Array.filter((pin) => pin !== id),
          ),
        drop: Effect.fnUntraced(function* ({ id }: { readonly id: number }) {
          yield* State.update(
            notes,
            Array.filter((note) => note.id !== id),
          );
          yield* State.update(
            pins,
            Array.filter((pin) => pin !== id),
          );
        }),
        tick: () => State.update(ticks, (n) => n + 1),
        check: ({ id }: { readonly id: number }) => Command.request(spell, { id }),
        find: Effect.fnUntraced(function* ({ text }: { readonly text: string }) {
          return (yield* State.get(notes)).filter(
            (note) => !note.archived && note.text.includes(text),
          );
        }),
      },
    };
  });

/** Before: no undo at all. `retired` are the names of undo libraries that were there once and were taken out on purpose. */
export const withoutUndo = (retired: ReadonlyArray<string> = []) =>
  DeskBefore.toLayer(
    Effect.gen(function* () {
      const { handlers } = yield* parts();
      for (const name of retired) yield* State.retire(name);
      return DeskBefore.of(handlers);
    }),
  );
export const DeskBeforeLayer = withoutUndo();
