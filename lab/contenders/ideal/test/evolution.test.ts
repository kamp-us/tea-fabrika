/** T7: evolution. Saved data meets changed code. */
import { it } from "@effect/vitest";
import { Effect, Schema, SchemaTransformation } from "effect";
import { expect } from "vitest";
import { Process, Program, State } from "../kalfa/index.ts";
import * as Sequence from "../lib/Sequence.ts";
import { Notes } from "../programs/Notes.ts";
import { start } from "./kit.ts";

/** A store that today's Notes wrote: two notes, one archived. */
const saved = Effect.gen(function* () {
  const store = new Map();
  const notes = yield* start(Notes, "notes-1", store);
  yield* notes.send.save({ text: "tea at four" });
  yield* notes.send.save({ text: "buy milk" });
  yield* notes.send.archive({ id: 1 });
  return store;
});

class Listed extends Schema.TaggedClass<Listed>()("listed", { notes: Schema.Unknown }) {}
const Nothing = Schema.Struct({});
const Old = { id: Schema.Int, text: Schema.NonEmptyString, archived: Schema.Boolean };

/** A later Notes with one state, given by the test, and two inputs. */
const noteIds = Sequence.make("note-ids");
const later = <A>(state: State.State<A>, add: (all: A, id: number, text: string) => A, version = 1) =>
  Program.make(
    "notes",
    {
      list: Program.input({ payload: Nothing, says: [Listed] }, function* () {
        return new Listed({ notes: yield* State.get(state) });
      }),
      save: Program.input({ payload: Schema.Struct({ text: Schema.String }), says: [] }, function* ({ text }) {
        const id = yield* Sequence.next(noteIds);
        yield* State.update(state, (all) => add(all, id, text));
      }),
    },
    { version },
  );
const listed = (process: { readonly send: { readonly list: (payload: {}) => Effect.Effect<ReadonlyArray<Listed>, unknown> } }) =>
  Effect.map(process.send.list({}), (said) => said[0]?.notes);

it.effect("T7a Note gains a field: a decoding default reads the old notes, and new writes carry the field", () =>
  Effect.gen(function* () {
    const store = yield* saved;
    const Note = Schema.Struct({ ...Old, color: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("plain"))) });
    const notes = State.make("notes", { schema: Schema.Array(Note), initial: [] });
    const process = yield* start(later(notes, (all, id, text) => [...all, { id, text, archived: false, color: "red" }]), "notes-1", store);
    yield* process.send.save({ text: "new" });
    expect(yield* listed(process)).toEqual([
      { id: 1, text: "tea at four", archived: true, color: "plain" },
      { id: 2, text: "buy milk", archived: false, color: "plain" },
      { id: 3, text: "new", archived: false, color: "red" },
    ]);
  }),
);

it.effect("T7a the mistake: a new required field with no default stops the step with a message that names the state", () =>
  Effect.gen(function* () {
    const store = yield* saved;
    const Note = Schema.Struct({ ...Old, color: Schema.String });
    const notes = State.make("notes", { schema: Schema.Array(Note), initial: [] });
    const process = yield* start(later(notes, (all) => all), "notes-1", store);
    const error = yield* Effect.flip(process.send.list({}));
    expect(error).toBeInstanceOf(Process.StateError);
    expect((error as Process.StateError).message).toMatch(/^the saved value of state "notes" does not fit its schema: /);
    expect((error as Process.StateError).message).toContain('["color"]');
  }),
);

it.effect("T7b a state gets a new name: `renamedFrom` reads the old value, and writes go to the new name", () =>
  Effect.gen(function* () {
    const store = yield* saved;
    const entries = State.make("entries", { schema: Schema.Array(Schema.Struct(Old)), initial: [], renamedFrom: ["notes"] });
    const process = yield* start(later(entries, (all, id, text) => [...all, { id, text, archived: false }]), "notes-1", store);
    expect(((yield* listed(process)) as ReadonlyArray<unknown>).length).toBe(2);
    yield* process.send.save({ text: "new" });
    expect((yield* process.history).at(-1)?.writes.map((write) => write.state)).toEqual(["Sequence/note-ids", "entries"]);
    expect(((yield* listed(yield* start(later(entries, (all) => all), "notes-1", store))) as ReadonlyArray<unknown>).length).toBe(3);
  }),
);

it.effect("T7b the mistake: a rename with no `renamedFrom` is a new, empty state, and nothing says so", () =>
  Effect.gen(function* () {
    const store = yield* saved;
    const entries = State.make("entries", { schema: Schema.Array(Schema.Struct(Old)), initial: [] });
    expect(yield* listed(yield* start(later(entries, (all) => all), "notes-1", store))).toEqual([]);
  }),
);

it.effect("T7c notes changes from a list to a map by id: a union schema decodes both shapes and writes the new one", () =>
  Effect.gen(function* () {
    const store = yield* saved;
    const Note = Schema.Struct(Old);
    const ById = Schema.Record(Schema.String, Note);
    const FromList = Schema.Array(Note).pipe(
      Schema.decodeTo(
        ById,
        SchemaTransformation.transform({
          decode: (list) => Object.fromEntries(list.map((note) => [String(note.id), note])),
          encode: (map) => Object.values(map),
        }),
      ),
    );
    const notes = State.make("notes", { schema: Schema.Union([ById, FromList]), initial: {} });
    const process = yield* start(later(notes, (all, id, text) => ({ ...all, [id]: { id, text, archived: false } })), "notes-1", store);
    expect(Object.keys((yield* listed(process)) as object)).toEqual(["1", "2"]);
    yield* process.send.save({ text: "new" });
    const write = (yield* process.history).at(-1)?.writes.find((each) => each.state === "notes");
    // The first write after the change replaces the saved list with the map, in one patch.
    expect(write?.forward.map((op) => [(op as { op: string }).op, (op as { path: string }).path])).toEqual([["replace", "/v"]]);
    expect(Object.keys((yield* listed(yield* start(later(notes, (all) => all), "notes-1", store))) as object)).toEqual(["1", "2", "3"]);
  }),
);

it.effect("T7d a state is removed: the code stops naming it, its last value stays in the journal and harms nothing", () =>
  Effect.gen(function* () {
    const store = yield* saved;
    const other = State.make("other", { schema: Schema.Int, initial: 0 });
    const process = yield* start(later(other, (all) => all + 1), "notes-1", store);
    yield* process.send.save({ text: "ignored" });
    expect(yield* listed(process)).toBe(1);
    expect(store.get("notes-1")![2]).toContain('"state":"notes"'); // still there, never read
  }),
);

it.effect("T7e old code meets new data: with a raised version the old code refuses to start", () =>
  Effect.gen(function* () {
    const store = yield* saved;
    const Note = Schema.Struct({ ...Old, color: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("plain"))) });
    const notes = State.make("notes", { schema: Schema.Array(Note), initial: [] });
    const v2 = later(notes, (all, id, text) => [...all, { id, text, archived: false, color: "red" }], 2);
    yield* (yield* start(v2, "notes-1", store)).send.save({ text: "new" });
    const error = yield* Effect.flip(start(Notes, "notes-1", store));
    expect(error.message).toBe(
      'process "notes-1" was saved by version 2 of "notes", and this code is version 1. Run the newer code.',
    );
  }),
);

it.effect("T7e BREAKS without a raised version: old code reads new data, and its next write drops the new field", () =>
  Effect.gen(function* () {
    const store = yield* saved;
    const Note = Schema.Struct({ ...Old, color: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("plain"))) });
    const notes = State.make("notes", { schema: Schema.Array(Note), initial: [] });
    const same = later(notes, (all, id, text) => [...all, { id, text, archived: false, color: "red" }]); // version not raised
    yield* (yield* start(same, "notes-1", store)).send.save({ text: "new" });
    yield* (yield* start(Notes, "notes-1", store)).send.save({ text: "from old code" }); // old code runs and writes
    const after = (yield* listed(yield* start(same, "notes-1", store))) as ReadonlyArray<{ readonly color: string }>;
    expect(after.map((note) => note.color)).toEqual(["plain", "plain", "plain", "plain"]); // "red" is gone
  }),
);

it.effect("T7f Notes becomes a new version with no copy step: new code opens the same journal", () =>
  Effect.gen(function* () {
    const store = yield* saved;
    const notes = State.make("notes", { schema: Schema.Array(Schema.Struct(Old)), initial: [] });
    const Notes2 = Program.make("notes2", { ...later(notes, (all, id, text) => [...all, { id, text, archived: false }]).inputs }, { version: 2 });
    const process = yield* start(Notes2, "notes-1", store);
    yield* process.send.save({ text: "saved by notes2" });
    expect(((yield* listed(process)) as ReadonlyArray<{ readonly id: number }>).map((note) => note.id)).toEqual([1, 2, 3]);
  }),
);
