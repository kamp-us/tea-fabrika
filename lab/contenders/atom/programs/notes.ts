import { Effect, Schema } from "effect";
import { Atom } from "effect/reactivity";
import * as Program from "../kernel.ts"; // the only Kalfa import
import * as Sequence from "../lib/sequence.ts";

export const Note = Schema.Struct({ id: Schema.Int, text: Schema.String, archived: Schema.Boolean });
export const Saved = Schema.TaggedStruct("saved", { note: Note });
export const Found = Schema.TaggedStruct("found", { text: Schema.String, notes: Schema.Array(Note) });
export const Archived = Schema.TaggedStruct("archived", { note: Note });
export const Missing = Schema.TaggedStruct("missing", { id: Schema.Int });

// A durable state is an upstream atom with a key. Nothing of Kalfa here.
export const notes = Atom.make<ReadonlyArray<typeof Note.Type>>([]).pipe(
  Atom.serializable({ key: "notes", schema: Schema.Array(Note) }),
);
// A view is a derived atom with a read function. It has no `write`, so `Atom.set(active, ...)` does not compile.
// (Not `Atom.map(notes, ...)`: over a writable atom that gives a writable one, see test/probe-map.test.ts.)
export const active = Atom.make((get) => get(notes).filter((note) => !note.archived));

export const ids = Sequence.make("notes/ids"); // a library's state, named by the caller

export const save = Effect.fnUntraced(function* ({ text }: { readonly text: string }) {
  const note = { id: yield* ids.next, text, archived: false };
  yield* Atom.update(notes, (all) => [...all, note]);
  yield* Program.say(Saved.make({ note }));
});

export const find = Effect.fnUntraced(function* ({ text }: { readonly text: string }) {
  const held = (yield* Atom.get(active)).filter((note) => note.text.includes(text));
  yield* Program.say(Found.make({ text, notes: held }));
});

export const archive = Effect.fnUntraced(function* ({ id }: { readonly id: number }) {
  const note = (yield* Atom.get(active)).find((each) => each.id === id);
  if (note === undefined) return yield* Program.say(Missing.make({ id }));
  const archived = { ...note, archived: true };
  yield* Atom.update(notes, (all) => all.map((each) => (each.id === id ? archived : each)));
  yield* Program.say(Archived.make({ note: archived }));
});

export const Notes = Program.make("notes", {
  events: Schema.Union([Saved, Found, Archived, Missing]),
  inputs: {
    save: Program.input(Schema.Struct({ text: Schema.String }), save),
    find: Program.input(Schema.Struct({ text: Schema.String }), find),
    archive: Program.input(Schema.Struct({ id: Schema.Int }), archive),
  },
});
