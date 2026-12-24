import { Effect, Schema } from "effect";
import { emit, event, fold, program, read, step } from "../kernel.ts";
import * as Sequence from "../lib/sequence.ts";
import * as Undo from "../lib/undo.ts";

export const Note = Schema.Struct({ id: Schema.String, text: Schema.String });
export type Note = typeof Note.Type;

// Events: the only thing that is ever stored.
export const Saved = event("notes/saved", Note);
export const Archived = event(
  "notes/archived",
  Schema.Struct({ id: Schema.String }),
);
export const Missing = event(
  "notes/missing",
  Schema.Struct({ id: Schema.String }),
);
export const Found = event(
  "notes/found",
  Schema.Struct({ text: Schema.String, notes: Schema.Array(Note) }),
);

// State: a fold. Its shape is never stored, so it can change freely.
export const active = fold("notes/active", [] as ReadonlyArray<Note>)
  .on(Saved, (notes, note) => [...notes, note])
  .on(Archived, (notes, { id }) => notes.filter((note) => note.id !== id));

export const noteIds = Sequence.make("noteIds");
export const undo = Undo.make({ except: [Found, Missing] });

export const Notes = program("notes", {
  save: step(Schema.Struct({ text: Schema.String }), ({ text }) =>
    Effect.gen(function* () {
      const n = yield* noteIds.next;
      yield* emit(Saved({ id: `n${n}`, text }));
    }),
  ),
  find: step(Schema.Struct({ text: Schema.String }), ({ text }) =>
    Effect.gen(function* () {
      const notes = (yield* read(active)).filter((note) =>
        note.text.includes(text),
      );
      yield* emit(Found({ text, notes }));
    }),
  ),
  archive: step(Schema.Struct({ id: Schema.String }), ({ id }) =>
    Effect.gen(function* () {
      const notes = yield* read(active);
      yield* emit(
        notes.some((note) => note.id === id)
          ? Archived({ id })
          : Missing({ id }),
      );
    }),
  ),
  ...undo.steps,
});
