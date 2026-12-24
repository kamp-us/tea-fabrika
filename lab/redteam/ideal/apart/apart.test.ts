/** Notes in two pieces, on the builder's kernel, and a typed sender that never loads a handler. */
import { readFileSync } from "node:fs";
import { it } from "@effect/vitest";
import { Array as Arr, Effect, Schema } from "effect";
import { expect } from "vitest";
import { State } from "../../../contenders/ideal/kalfa/index.ts";
import * as Sequence from "../../../contenders/ideal/lib/Sequence.ts";
import { start } from "../kit.ts";
import * as Protocol from "./Protocol.ts";

// The declaration. This part would be its own file, and it is all that Brief, a page or another machine imports.
class Note extends Schema.Class<Note>("Note")({ id: Schema.Int, text: Schema.NonEmptyString }) {}
class Saved extends Schema.TaggedClass<Saved>()("saved", { note: Note }) {}
class Found extends Schema.TaggedClass<Found>()("found", { notes: Schema.Array(Note) }) {}
const NotesProtocol = Protocol.declare("notes", {
  save: { payload: Schema.Struct({ text: Schema.NonEmptyString }), says: [Saved] },
  find: { payload: Schema.Struct({ text: Schema.String }), says: [Found] },
});

// The implementation.
const notes = State.make("notes", { schema: Schema.Array(Note), initial: [] });
const ids = Sequence.make("ids");
const Notes = Protocol.implement(NotesProtocol, {
  *save({ text }) {
    const note = new Note({ id: yield* Sequence.next(ids), text });
    yield* State.update(notes, Arr.append(note));
    return new Saved({ note });
  },
  *find({ text }) {
    return new Found({ notes: (yield* State.get(notes)).filter((note) => note.text.includes(text)) });
  },
});

it.effect("a sender with the declaration alone reaches a process through plain text", () =>
  Effect.gen(function* () {
    const process = yield* start(Notes, "n", new Map());
    const remote = Protocol.sender(NotesProtocol, (input, text) => Effect.map(process.deliver(input, JSON.parse(text)), (events) => JSON.stringify(events)));
    expect((yield* remote.save({ text: "tea" }))[0]).toEqual(new Saved({ note: new Note({ id: 1, text: "tea" }) }));
    expect((yield* remote.find({ text: "" }))[0]?.notes.length).toBe(1);
  }),
);

export const typed = () => {
  // @ts-expect-error a handler is missing
  Protocol.implement(NotesProtocol, { *save({ text }) { return new Saved({ note: new Note({ id: 1, text }) }); } });
  Protocol.implement(NotesProtocol, {
    // @ts-expect-error the wrong event, checked against the declaration
    *save() { return new Found({ notes: [] }); },
    *find() { return new Found({ notes: [] }); },
  });
};

it("today Brief's file loads Notes' handlers, Undo and Sequence, and Watch's, to know two event shapes", () => {
  const source = readFileSync(new URL("../../../contenders/ideal/programs/Brief.ts", import.meta.url), "utf8");
  expect(source).toContain('import { Found, Note } from "./Notes.ts"');
  expect(source).toContain('import { Changed } from "./Watch.ts"');
});
