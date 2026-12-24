import { Effect, Schema } from "effect";
import { ClusterSchema, Entity } from "effect/cluster";
import { Rpc } from "effect/rpc";
import { event, inProcess, state } from "../kernel.ts";
import * as Sequence from "../libs/sequence.ts";
import * as Undo from "../libs/undo.ts";

export const Note = Schema.Struct({ id: Schema.Int, text: Schema.NonEmptyString, archived: Schema.Boolean });
export const Found = Schema.Struct({ text: Schema.String, notes: Schema.Array(Note) });
export class Missing extends Schema.TaggedError<Missing>()("Missing", { id: Schema.Int }) {}

// state: a name and a schema. The name is the identity.
const notes = state("notes", { schema: Schema.Array(Note), defaultValue: () => [] });
const noteIds = Sequence.make("noteIds");
const undo = Undo.make({ skip: [noteIds.name] }); // an undone save does not give its id back

// events other programs can be connected to
export const saved = event("saved", Note);
export const found = event("found", Found);
export const archived = event("archived", Note);

// inputs: plain Rpcs. `key` is the caller's message id: the same key twice is one step.
const key = Schema.String;
const Save = Rpc.make("save", { payload: { key, text: Schema.NonEmptyString }, success: Note, primaryKey: (p) => p.key });
const Find = Rpc.make("find", { payload: { key, text: Schema.String }, success: Found, primaryKey: (p) => p.key });
const Archive = Rpc.make("archive", {
  payload: { key, id: Schema.Int },
  success: Note,
  error: Missing,
  primaryKey: (p) => p.key,
});

export const Notes = Entity.make("Notes", [Save, Find, Archive, ...Undo.rpcs])
  .annotateRpcs(ClusterSchema.Persisted, true) // upstream: stored before handled, survives a restart
  .annotateRpcs(ClusterSchema.WithTransaction, true); // upstream: writes + reply + sends commit together

export const NotesLive = Notes.toLayer(
  Notes.of({
    save: ({ payload }) =>
      undo.tracked(
        Effect.gen(function* () {
          const note = { id: yield* noteIds.next, text: payload.text, archived: false };
          yield* notes.update((all) => [...all, note]);
          yield* saved.say(note);
          return note;
        }),
      ),
    find: Effect.fnUntraced(function* ({ payload }) {
      const text = payload.text.toLowerCase();
      const held = (yield* notes.get).filter((n) => !n.archived && n.text.toLowerCase().includes(text));
      const result = { text: payload.text, notes: held };
      yield* found.say(result);
      return result;
    }),
    archive: ({ payload }) =>
      undo.tracked(
        Effect.gen(function* () {
          const all = yield* notes.get;
          const note = all.find((n) => n.id === payload.id && !n.archived);
          if (note === undefined) return yield* new Missing({ id: payload.id }); // the typed error is `missing`
          const done = { ...note, archived: true };
          yield* notes.set(all.map((n) => (n.id === done.id ? done : n)));
          yield* archived.say(done);
          return done;
        }),
      ),
    undo: () => undo.undo,
    redo: () => undo.redo,
  }),
).pipe(inProcess);
