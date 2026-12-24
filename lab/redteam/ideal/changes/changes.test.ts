/**
 * The five changes a maintainer would make to Notes, made one after the other on a journal that the first Notes wrote,
 * against the builder's kernel. For each: the change made well, and the slip I came closest to making.
 */
import { it } from "@effect/vitest";
import { Array as Arr, Effect, Logger, Schema } from "effect";
import { expect } from "vitest";
import { Process, Program, State } from "../../../contenders/ideal/kalfa/index.ts";
import * as Sequence from "../../../contenders/ideal/lib/Sequence.ts";
import * as Undo from "../../../contenders/ideal/lib/Undo.ts";
import { Brief } from "../../../contenders/ideal/programs/Brief.ts";
import { Changed } from "../../../contenders/ideal/programs/Watch.ts";
import * as V1 from "../../../contenders/ideal/programs/Notes.ts";
import { breaks, quiet, start } from "../kit.ts";

const Text = Schema.NonEmptyString;
const tag = Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("none")));
class Note extends Schema.Class<Note>("Note")({ id: Schema.Int, text: Text, archived: Schema.Boolean, tag }) {}
class Saved extends Schema.TaggedClass<Saved>()("saved", { note: Note }) {}
class Found extends Schema.TaggedClass<Found>()("found", { text: Schema.String, notes: Schema.Array(Note) }) {}
class Linked extends Schema.TaggedClass<Linked>()("linked", { link: Schema.Int, from: Schema.Int, to: Schema.Int }) {}

// Change 4: `notes` is now `entries`.
const entries = State.make("entries", { schema: Schema.Array(Note), initial: [], renamedFrom: ["notes"] });
const noteIds = Sequence.make("note-ids");
// Change 3: a second sequence.
const linkIds = Sequence.make("link-ids");
const V2 = Program.make(
  "notes",
  {
    // Change 2: `save` is now `keep`.
    keep: Program.input({ payload: Schema.Struct({ text: Text, tag: Schema.String }), says: [Saved] }, function* ({ text, tag }) {
      const note = new Note({ id: yield* Sequence.next(noteIds), text, archived: false, tag });
      yield* State.update(entries, Arr.append(note));
      return new Saved({ note });
    }),
    // Change 1: find by tag.
    find: Program.input({ payload: Schema.Struct({ text: Schema.String, tag: Schema.optionalKey(Schema.String) }), says: [Found] }, function* ({ text, tag }) {
      const held = (yield* State.get(entries)).filter((note) => !note.archived && note.text.includes(text) && (tag === undefined || note.tag === tag));
      return new Found({ text, notes: held });
    }),
    link: Program.input({ payload: Schema.Struct({ from: Schema.Int, to: Schema.Int }), says: [Linked] }, function* (ends) {
      return new Linked({ link: yield* Sequence.next(linkIds), ...ends });
    }),
    ...Undo.inputs({ keep: [Sequence.state(noteIds), Sequence.state(linkIds)] }),
  },
  { version: 2 },
);
const saved = Effect.gen(function* () {
  const store = new Map();
  const notes = yield* start(V1.Notes, "n", store);
  yield* notes.send.save({ text: "tea" });
  yield* notes.send.save({ text: "read src/a.ts" });
  return store;
});

it.effect("all five made well: old notes are read, new ones carry a tag, undo goes back past the change", () =>
  Effect.gen(function* () {
    const store = yield* saved;
    const notes = yield* start(V2, "n", store);
    yield* notes.send.keep({ text: "milk", tag: "shop" });
    expect((yield* notes.send.find({ text: "", tag: "shop" }))[0]!.notes.map((note) => note.id)).toEqual([3]);
    expect((yield* notes.send.find({ text: "", tag: "none" }))[0]!.notes.map((note) => note.id)).toEqual([1, 2]);
    expect(yield* notes.send.link({ from: 1, to: 3 })).toEqual([new Linked({ link: 1, from: 1, to: 3 })]);
    // Change 5, the right way: another process hears `saved` through a connection. The type of `routes` checks it.
    const heard = State.make("heard", { schema: Schema.Array(Schema.String), initial: [] });
    const Log = Program.make("log", { note: Program.input({ payload: Saved, says: [] }, function* ({ note }) { yield* State.update(heard, Arr.append(note.text)); }) });
    const log = yield* start(Log, "log", store);
    yield* Process.connect(notes, log, { saved: "note" });
    yield* quiet;
    expect(yield* log.query(State.get(heard))).toEqual(["tea", "read src/a.ts", "milk"]); // it also hears all of the past
  }).pipe(Effect.scoped),
);

// Change 1, the slip: the tag has no default. Notes itself says so on first use. What nobody warns of is Brief.
class StrictNote extends Schema.Class<StrictNote>("Note")({ id: Schema.Int, text: Text, archived: Schema.Boolean, tag: Schema.String }) {}
class StrictFound extends Schema.TaggedClass<StrictFound>()("found", { text: Schema.String, notes: Schema.Array(StrictNote) }) {}
breaks("change 1: a field added to Note does not cost Brief, another program, a message", () =>
  Effect.gen(function* () {
    const store = yield* saved;
    const notes = yield* start(V1.Notes, "n", store);
    yield* notes.send.find({ text: "" }); // waits for Brief, which is down
    // Brief saves Notes' own class and takes Notes' own event, so it changes with them and has no line of its own to review.
    const list = State.make("brief/notes", { schema: Schema.Array(StrictNote), initial: [] });
    const Brief2 = Program.make("brief", {
      heard: Program.input({ payload: StrictFound, says: [] }, function* (found) {
        if (found.text === "") yield* State.set(list, found.notes);
      }),
    });
    const brief2 = yield* start(Brief2, "b", store);
    yield* Process.connect(notes as unknown as Process.Any, brief2 as Process.Any, { found: "heard" } as never);
    yield* quiet;
    // The deploy is rolled back. The message should still be there for the good build.
    const brief = yield* start(Brief, "b", store);
    yield* Process.connect(notes, brief, { found: "heard" });
    yield* quiet;
    expect((yield* brief.send.changed(new Changed({ path: "src/a.ts", change: "c1" })))[0]?._tag).toBe("matched");
  }).pipe(Effect.scoped, Effect.provide(Logger.layer([]))),
);

it.effect("change 2: a typed sender of the old name stops compiling, and an untyped one gets a clear error", () =>
  Effect.gen(function* () {
    const notes = yield* start(V2, "n", yield* saved);
    // @ts-expect-error `save` is gone
    const gone = notes.send.save;
    expect(gone).toBeUndefined();
    expect(yield* Effect.flip(notes.deliver("save", { text: "x" }))).toMatchObject({ _tag: "InvalidInput", message: '"notes" has no input "save"' });
  }),
);

breaks("change 4, on a library's state: a sequence can be given a better name", () =>
  Effect.gen(function* () {
    const better = Sequence.make("notes"); // was "note-ids". `Sequence.make` takes no old names, so this starts again at 1
    const list = State.make("notes", { schema: Schema.Array(V1.Note), initial: [] });
    const Renamed = Program.make("notes", {
      save: Program.input({ payload: Schema.Struct({ text: Text }), says: [V1.Saved] }, function* ({ text }) {
        const note = new V1.Note({ id: yield* Sequence.next(better), text, archived: false });
        yield* State.update(list, Arr.append(note));
        return new V1.Saved({ note });
      }),
    });
    const notes = yield* start(Renamed, "n", yield* saved);
    yield* notes.send.save({ text: "third" });
    const ids = (yield* notes.query(State.get(list))).map((note) => note.id);
    expect(new Set(ids).size).toBe(ids.length);
  }),
);

breaks("change 5, the slip: a handler that sends to another process, tried again after a store error, sends once", () =>
  Effect.gen(function* () {
    const store = new Map();
    const lines = State.make("lines", { schema: Schema.Array(Schema.String), initial: [] });
    const Log = Program.make("log", { add: Program.input({ payload: Schema.Struct({ line: Schema.String }), says: [] }, function* ({ line }) { yield* State.update(lines, Arr.append(line)); }) });
    const log = yield* start(Log, "log", store);
    const count = State.make("count", { schema: Schema.Int, initial: 0 });
    const Caller = Program.make("caller", {
      go: Program.input({ payload: Schema.Struct({}), says: [] }, function* () {
        yield* log.send.add({ line: "counted" });
        yield* State.update(count, (n) => n + 1);
      }),
    });
    let refused = false;
    const weather = { refuse: () => !refused && (refused = true), loseAnswer: () => false, slow: false };
    const caller = yield* start(Caller, "caller", store, { weather });
    yield* Effect.flip(caller.send.go({}, { id: "m1" }));
    yield* caller.send.go({}, { id: "m1" });
    expect(yield* log.query(State.get(lines))).toEqual(["counted"]);
  }),
);

breaks("a library's answer that a handler forgets to use does not compile, or does not pass", () =>
  Effect.gen(function* () {
    const RateLimit = yield* Effect.promise(() => import("../lib/RateLimit.ts"));
    const limit = RateLimit.make("saves", { limit: 1, window: "1 minute" });
    const count = State.make("count", { schema: Schema.Int, initial: 0 });
    const Careless = Program.make("careless", {
      save: Program.input({ payload: Schema.Struct({}), says: [] }, function* () {
        yield* RateLimit.take(limit); // gives back an event to return. Dropping it compiles, and the limit does nothing
        yield* State.update(count, (n) => n + 1);
      }),
    });
    const process = yield* start(Careless, "c", new Map());
    for (let i = 0; i < 3; i++) yield* process.send.save({});
    expect(yield* process.query(State.get(count))).toBe(1);
  }),
);
