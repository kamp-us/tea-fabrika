/** Notes with its states listed, a limiter from a library, and an audit line said from deep inside a helper. */
import { Array, Effect, Schema } from "effect";
import { Found, Missing, Note, Saved, Archived } from "../../../contenders/ideal/programs/Notes.ts";
import * as M from "./index.ts";

export const sequence = <const Name extends string>(name: Name) =>
  M.state(`Sequence/${name}` as const, { schema: Schema.Int, initial: 1, forwardOnly: true });
export const next = <Name extends string>(self: M.State<Name, number>) => M.modify(self, (n) => [n, n + 1] as const);

export class Full extends Schema.TaggedClass<Full>()("full", { held: Schema.Int }) {}

export const notes = M.state("notes", { schema: Schema.Array(Note), initial: [] });
export const noteIds = sequence("note-ids");

/** A helper far from any `says`. It can speak, and its type tells whoever calls it. */
const warnWhenFull = (held: number) => (held >= 3 ? M.say(new Full({ held })) : Effect.void as Effect.Effect<void, never, M.Says<Full>>);

export const Notes = M.make("notes", {
  states: [notes, noteIds],
  inputs: {
    save: M.input({ payload: Schema.Struct({ text: Schema.NonEmptyString }), says: [Saved, Full] }, function* ({ text }) {
      const note = new Note({ id: yield* next(noteIds), text, archived: false });
      yield* M.update(notes, Array.append(note));
      yield* warnWhenFull((yield* M.get(notes)).length);
      return new Saved({ note });
    }),
    find: M.input({ payload: Schema.Struct({ text: Schema.String }), says: [Found] }, function* ({ text }) {
      return new Found({ text, notes: (yield* M.get(notes)).filter((note) => !note.archived && note.text.includes(text)) });
    }),
    archive: M.input({ payload: Schema.Struct({ id: Schema.Int }), says: [Archived, Missing] }, function* ({ id }) {
      const before = yield* M.get(notes);
      const note = before.find((each) => each.id === id && !each.archived);
      if (note === undefined) return new Missing({ id });
      const archived = new Note({ ...note, archived: true });
      yield* M.set(notes, before.map((each) => (each.id === id ? archived : each)));
      return new Archived({ note: archived });
    }),
  },
});
