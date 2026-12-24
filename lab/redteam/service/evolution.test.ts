/** Saved data that meets code it was not written by, on routes the builder's three tests did not take. */
import { it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { expect } from "vitest";

import { Connection, Process, Program, State, Store } from "../../contenders/service/kernel/index.ts";
import * as Undo from "../../contenders/service/lib/Undo.ts";
import * as Sequence from "../../contenders/service/lib/Sequence.ts";
import { Note, NotesLive } from "../../contenders/service/programs/notes.ts";
import { life, log, settle, why } from "./kit.ts";

const Text = Schema.Struct({ text: Schema.String });
const Empty = Schema.Struct({});
const last = (disk: Store.Disk, name: string, state: string) =>
  log(disk, name).flatMap((record) => (record.writes?.[state] !== undefined ? [record.writes[state]] : [])).at(-1);

/** Notes with one more field, done just as the builder's T7 (a) does it: a default, no new version number. */
const Tagged = Schema.Struct({ ...Note.fields, tag: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("none"))) });
const taggedNotes = State.make("notes", { schema: Schema.Array(Tagged), defaultValue: () => [] });
const ids = Sequence.make("notes/ids");
const NotesTagged = Program.make("notes", { inputs: { save: Schema.Struct({ text: Schema.String, tag: Schema.String }) }, events: {} });
const NotesTaggedLive = Program.implement(NotesTagged, {
  inputs: {
    save: Effect.fnUntraced(function* ({ text, tag }) {
      const id = yield* ids.next;
      yield* taggedNotes.update((all) => [...all, { id, text, tag, archived: false }]);
    }),
  },
});

it.effect("BREAKS T7 (e): old code meets a new field, says nothing, and drops it at its next write", () =>
  Effect.gen(function* () {
    const disk = Store.makeDisk();
    yield* life(disk, Effect.flatMap(Process.make(NotesTaggedLive, "n"), (process) => process.call("save", { text: "one", tag: "urgent" })));
    expect(last(disk, "n", "notes").value).toMatchObject([{ text: "one", tag: "urgent" }]);
    yield* life(disk, Effect.flatMap(Process.make(NotesLive, "n"), (process) => process.call("save", { text: "two" })));
    expect(last(disk, "n", "notes").value).toEqual([
      { id: 1, text: "one", archived: false },
      { id: 2, text: "two", archived: false },
    ]);
  }),
);

/** One text state, an undo, and a later version where the state has a new name. */
const oldText = State.make("body", { schema: Schema.String, defaultValue: () => "" });
const newText = State.make("content", { schema: Schema.String, defaultValue: () => "", formerly: ["body"] });
const page = (text: State.State<any, string>) => {
  const undo = Undo.make("page/undo");
  const Page = Program.make("page", { inputs: { write: Text, undo: Empty, wipe: Empty }, events: { ...Undo.events } });
  const live = Program.implement(Page, {
    around: undo.track,
    inputs: {
      write: ({ text: next }) => text.set(next),
      wipe: () => text.clear,
      undo: () => Effect.flatMap(undo.undo, (out) => (out ? Page.say("undone", out) : Page.say("nothing", {}))),
    },
  });
  return { live, text };
};
const before = page(oldText);
const after = page(newText);

it.effect("BREAKS T7 with T9: after a state is renamed, undo says `undone` and changes nothing", () =>
  Effect.gen(function* () {
    const disk = Store.makeDisk();
    yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* Process.make(before.live, "p");
        yield* process.call("write", { text: "one" });
        yield* process.call("write", { text: "two" });
      }),
    );
    yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* Process.make(after.live, "p");
        yield* process.call("write", { text: "three" });
        yield* process.call("undo", {}); // the step that moved the name: this one works
        expect(yield* process.read(newText)).toBe("two");
        yield* process.call("write", { text: "four" });
        yield* process.call("write", { text: "five" });
      }),
    );
    // The same with the move made by something undo does not see: a tracked step before it, an untracked move, then undo.
    const disk2 = Store.makeDisk();
    yield* life(
      disk2,
      Effect.gen(function* () {
        const process = yield* Process.make(before.live, "p");
        yield* process.call("write", { text: "one" });
        yield* process.call("write", { text: "two" });
      }),
    );
    // Undo is kept but the program that moves the state has a short memory of one step.
    yield* life(
      disk2,
      Effect.gen(function* () {
        const undo = Undo.make("page/undo", { except: [newText, oldText] });
        const Page = Program.make("page", { inputs: { write: Text }, events: {} });
        const mover = Program.implement(Page, { around: undo.track, inputs: { write: ({ text }) => newText.set(text) } });
        yield* Effect.flatMap(Process.make(mover, "p"), (process) => process.call("write", { text: "three" }));
      }),
    );
    yield* life(
      disk2,
      Effect.gen(function* () {
        const process = yield* Process.make(after.live, "p");
        expect(yield* process.call("undo", {})).toMatchObject([{ name: "undone", payload: { states: ["body"] } }]);
        expect(yield* process.read(newText)).toBe("three"); // it wrote `body`, which is no longer read
        yield* process.call("write", { text: "four" });
        expect(last(disk2, "p", "body")).toBe(null); // and which the next write deletes
      }),
    );
  }),
);

it.effect("BREAKS T7 (b): `clear` on a renamed state brings the old value back", () =>
  Effect.gen(function* () {
    const disk = Store.makeDisk();
    yield* life(disk, Effect.flatMap(Process.make(before.live, "p"), (process) => process.call("write", { text: "secret" })));
    yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* Process.make(after.live, "p");
        yield* process.call("wipe", {});
        expect(yield* process.read(newText)).toBe("secret");
      }),
    );
  }),
);

it.effect("BREAKS T7 (b): a new state that takes a retired name is deleted by every write of the renamed one", () =>
  Effect.gen(function* () {
    const fresh = State.make("body", { schema: Schema.String, defaultValue: () => "" });
    const P = Program.make("page", { inputs: { both: Empty, content: Text }, events: {} });
    const live = Program.implement(P, {
      inputs: {
        both: () => Effect.andThen(newText.set("content"), fresh.set("a new body")),
        content: ({ text }) => newText.set(text),
      },
    });
    yield* life(
      Store.makeDisk(),
      Effect.gen(function* () {
        const process = yield* Process.make(live, "p");
        yield* process.call("both", {});
        expect(yield* process.read(fresh)).toBe("a new body");
        yield* process.call("content", { text: "x" });
        expect(yield* process.read(fresh)).toBe(""); // gone, with no word
      }),
    );
  }),
);

it.effect("BREAKS T7 (f): an input the old version accepted is thrown away by the new one", () =>
  Effect.gen(function* () {
    const disk = Store.makeDisk();
    const Next = Program.make("notes", { inputs: { save: Schema.Struct({ text: Schema.String, tag: Schema.String }) }, events: {} });
    const live = Program.implement(Next, { inputs: { save: () => Effect.void } });
    yield* life(disk, Process.post(NotesLive.program, "n", "save", { text: "keep me" }, { id: "m1" })); // durable: the sender is done
    yield* life(disk, Effect.flatMap(Process.make(live, "n"), () => settle));
    expect(log(disk, "n").filter((record) => record.input === "m1")).toMatchObject([{ writes: {}, failure: { _tag: "refused" } }]);
    // Going back to the old version does not help: the input is consumed.
    yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* Process.make(NotesLive, "n");
        expect(why(yield* Effect.exit(process.call("save", { text: "keep me" }, { id: "m1" })))._tag).toBe("Refused");
      }),
    );
  }),
);

const Say1 = Program.make("say", { inputs: { go: Empty }, events: { told: Text, gone: Empty } });
const Say1Live = Program.implement(Say1, { inputs: { go: () => Effect.andThen(Say1.say("told", { text: "a" }), Say1.say("gone", {})) } });
const Told2 = Schema.Struct({ text: Schema.String, by: Schema.String });
const Say2 = Program.make("say", { inputs: { go: Empty }, events: { told: Told2 } });
const Say2Live = Program.implement(Say2, { inputs: { go: () => Say2.say("told", { text: "b", by: "me" }) } });
const got = State.make("got", { schema: Schema.Array(Schema.String), defaultValue: () => [] });
const Hear = Program.make("hear", { inputs: { heard: Told2 }, events: {} });
const HearLive = Program.implement(Hear, { inputs: { heard: ({ text }) => got.update((all) => [...all, text]) } });

it.effect("BREAKS T7 (f): events are read through today's schema, so one changed event kills `events`, a resent `call` and every connection", () =>
  Effect.gen(function* () {
    const disk = Store.makeDisk();
    yield* life(disk, Effect.flatMap(Process.make(Say1Live, "s"), (process) => process.call("go", {}, { id: "m1" })));
    yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* Process.make(Say2Live, "s");
        const listener = yield* Process.make(HearLive, "h");
        const fiber = yield* Connection.make({ from: { program: Say2, process: "s" }, event: "told", to: { program: Hear, process: "h" }, input: "heard" });
        yield* process.call("go", {}); // a step of the new version, good in every way
        yield* settle;
        expect(yield* listener.read(got)).toEqual([]); // never delivered, in this life or any later one
        expect(why(fiber.pollUnsafe()!)).toBeDefined(); // the fiber is dead, and nothing else says so
        expect((yield* Effect.exit(process.events))._tag).toBe("Failure");
        expect((yield* Effect.exit(process.call("go", {}, { id: "m1" })))._tag).toBe("Failure");
      }),
    );
  }),
);
