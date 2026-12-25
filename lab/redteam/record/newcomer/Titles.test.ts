import { expect, it } from "@effect/vitest";
import { Effect, Fiber, Layer } from "effect";
import { TestClock } from "effect/testing";
import { Process } from "../../../candidates/record/program/index.ts";
import { State, Store } from "../../../candidates/record/state/index.ts";
import * as New from "./Notes.ts";
import * as Old from "./NotesOld.ts";

/** Takes two seconds. `calls` counts, and the first `failures` calls fail. */
const slow = (failures = 0) => {
  const seen = { calls: 0 };
  const layer = Layer.succeed(New.Titles, {
    suggest: (text) =>
      Effect.gen(function* () {
        seen.calls++;
        yield* Effect.sleep("2 seconds");
        if (seen.calls <= failures) return yield* new New.TitleError({ message: "service is down" });
        return `About ${text}`;
      }),
  });
  return { seen, layer: Layer.merge(layer, Store.layerMemory) };
};
/** Lets forked work reach its first sleep, so that moving the clock counts from there. */
const settle = Effect.repeat(Effect.yieldNow, { times: 50 });
const open = Process.make(New.NotesImpl, { id: "notes" });
const noteOne = State.get(New.notes(1));
const titleOne = State.get(New.titles(1));

it.effect("save answers at once, and the title comes later", () => {
  const { layer } = slow();
  return Effect.gen(function* () {
    const notes = yield* open;
    expect(yield* notes.send("save", { text: "tea" })).toMatchObject([{ _tag: "saved" }]);
    expect(yield* notes.query(titleOne)).toBeUndefined();
    yield* TestClock.adjust("2 seconds");
    expect(yield* notes.send("find", { text: "tea" })).toMatchObject([{ notes: [{ text: "tea", title: "About tea" }] }]);
  }).pipe(Effect.scoped, Effect.provide(layer));
});

it.effect("ask waits for the title", () => {
  const { layer } = slow();
  return Effect.gen(function* () {
    const notes = yield* open;
    const asked = yield* Effect.forkChild(notes.ask("save", { text: "tea" }));
    yield* settle;
    yield* TestClock.adjust("2 seconds");
    expect(yield* Fiber.join(asked)).toMatchObject([{ _tag: "saved" }, { _tag: "titled", note: { title: "About tea" } }]);
  }).pipe(Effect.scoped, Effect.provide(layer));
});

it.effect("one failure is tried again; a service that stays down leaves the note untitled", () => {
  const once = slow(1);
  const down = slow(99);
  const run = Effect.gen(function* () {
    const notes = yield* open;
    const asked = yield* Effect.forkChild(notes.ask("save", { text: "tea" }));
    yield* settle;
    yield* TestClock.adjust("1 minute");
    return yield* Fiber.join(asked);
  }).pipe(Effect.scoped);
  return Effect.gen(function* () {
    expect(yield* run.pipe(Effect.provide(once.layer))).toMatchObject([{ _tag: "saved" }, { _tag: "titled" }]);
    expect(once.seen.calls).toBe(2);
    const events = yield* run.pipe(Effect.provide(down.layer));
    expect(events).toMatchObject([{ _tag: "saved" }, { _tag: "untitled", id: 1, reason: "service is down" }]);
    expect(down.seen.calls).toBe(3);
  });
});

it.effect("a service that crashes leaves the note untitled and says so", () =>
  Effect.gen(function* () {
    const notes = yield* open;
    const asked = yield* Effect.forkChild(notes.ask("save", { text: "tea" }));
    yield* settle;
    yield* TestClock.adjust("1 minute");
    expect(yield* Fiber.join(asked)).toMatchObject([{ _tag: "saved" }, { _tag: "untitled", reason: "boom" }]);
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.merge(Store.layerMemory, Layer.succeed(New.Titles, { suggest: () => Effect.die("boom") }))),
  ),
);

it.effect("a note archived while the title is under way gets it, stays archived, and both can be undone", () => {
  const { layer } = slow();
  return Effect.gen(function* () {
    const notes = yield* open;
    yield* notes.send("save", { text: "tea" });
    yield* TestClock.adjust("1 second");
    yield* notes.send("archive", { id: 1 });
    yield* TestClock.adjust("1 second");
    expect(yield* notes.query(noteOne)).toMatchObject({ archived: true });
    expect(yield* notes.query(titleOne)).toBe("About tea");
    expect(yield* notes.send("undo", {})).toMatchObject([{ _tag: "undone", input: "archive" }]);
    expect(yield* notes.send("find", { text: "" })).toMatchObject([{ notes: [{ archived: false, title: "About tea" }] }]);
    expect(yield* notes.send("undo", {})).toMatchObject([{ _tag: "undone", input: "save" }]);
    expect(yield* notes.query(noteOne)).toBeUndefined();
  }).pipe(Effect.scoped, Effect.provide(layer));
});

it.effect("a save undone while the title is under way stays undone, and redo brings the note without a title", () => {
  const { layer } = slow();
  return Effect.gen(function* () {
    const notes = yield* open;
    yield* notes.send("save", { text: "tea" });
    yield* TestClock.adjust("1 second");
    yield* notes.send("undo", {});
    yield* TestClock.adjust("1 second");
    expect(yield* notes.query(noteOne)).toBeUndefined();
    yield* notes.send("redo", {});
    expect(yield* notes.query(noteOne)).toMatchObject({ text: "tea" });
    expect(yield* notes.query(titleOne)).toBeUndefined();
  }).pipe(Effect.scoped, Effect.provide(layer));
});

it.effect("undo after the title takes back note and title, and redo brings both", () => {
  const { layer } = slow();
  return Effect.gen(function* () {
    const notes = yield* open;
    yield* notes.send("save", { text: "tea" });
    yield* TestClock.adjust("2 seconds");
    yield* notes.send("undo", {});
    expect(yield* notes.query(noteOne)).toBeUndefined();
    yield* notes.send("redo", {});
    expect(yield* notes.send("find", { text: "" })).toMatchObject([{ notes: [{ title: "About tea" }] }]);
  }).pipe(Effect.scoped, Effect.provide(layer));
});

it.effect("the same message twice asks for one title", () => {
  const { layer, seen } = slow();
  return Effect.gen(function* () {
    const notes = yield* open;
    yield* notes.send("save", { text: "tea" }, { id: "m1" });
    yield* notes.send("save", { text: "tea" }, { id: "m1" });
    yield* TestClock.adjust("1 minute");
    expect(seen.calls).toBe(1);
  }).pipe(Effect.scoped, Effect.provide(layer));
});

it.effect("a program stopped before the answer asks again when it is back", () => {
  const { layer, seen } = slow();
  return Effect.gen(function* () {
    yield* Effect.scoped(
      Effect.gen(function* () {
        const notes = yield* open;
        yield* notes.send("save", { text: "tea" });
        yield* TestClock.adjust("1 second");
      }),
    );
    const notes = yield* open;
    yield* TestClock.adjust("2 seconds");
    expect(yield* notes.send("find", { text: "" })).toMatchObject([{ notes: [{ title: "About tea" }] }]);
    expect(seen.calls).toBe(2);
  }).pipe(Effect.scoped, Effect.provide(layer));
});

it.effect("old notes have no title and are not asked about", () => {
  const { layer, seen } = slow();
  return Effect.gen(function* () {
    yield* Effect.scoped(Effect.flatMap(Process.make(Old.NotesImpl, { id: "notes" }), (old) => old.send("save", { text: "tea" })));
    const notes = yield* open;
    yield* TestClock.adjust("1 minute");
    expect(yield* notes.query(titleOne)).toBeUndefined();
    expect(seen.calls).toBe(0);
  }).pipe(Effect.scoped, Effect.provide(layer));
});
