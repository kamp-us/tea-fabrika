import { expect, it } from "@effect/vitest";
import { Effect, Layer, Stream } from "effect";
import { Process } from "../../../candidates/record/program/index.ts";
import { State, Store } from "../../../candidates/record/state/index.ts";
import * as New from "./Notes.ts";
import * as Old from "./NotesOld.ts";

const layer = Layer.merge(Store.layerMemory, Layer.succeed(New.Titles, { suggest: () => Effect.succeed("A title") }));

it.effect("a note is found by its tag", () =>
  Effect.gen(function* () {
    const notes = yield* Process.make(New.NotesImpl, { id: "notes" });
    yield* notes.send("save", { text: "green tea", tags: ["drink", "hot"] });
    yield* notes.send("save", { text: "cola", tags: ["drink"] });
    yield* notes.send("save", { text: "plain" });
    const [found] = yield* notes.send("findByTag", { tag: "hot" });
    expect(found).toMatchObject({ _tag: "tagged", tag: "hot", notes: [{ text: "green tea" }] });
    yield* notes.send("archive", { id: 1 });
    expect(yield* notes.send("findByTag", { tag: "drink" })).toMatchObject([{ notes: [{ text: "cola" }] }]);
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("notes saved by the old program go on working", () =>
  Effect.gen(function* () {
    yield* Effect.scoped(
      Effect.gen(function* () {
        const old = yield* Process.make(Old.NotesImpl, { id: "notes" });
        yield* old.send("save", { text: "tea" }, { id: "m1" });
        yield* old.send("save", { text: "coffee" }, { id: "m2" });
        yield* old.send("archive", { id: 2 }, { id: "m3" });
      }),
    );
    const notes = yield* Process.make(New.NotesImpl, { id: "notes" });
    // state
    expect(yield* notes.query(State.get(New.notes(1)))).toMatchObject({ text: "tea", archived: false, tags: [] });
    expect(yield* notes.send("find", { text: "" })).toMatchObject([{ notes: [{ id: 1, tags: [] }] }]);
    // events of the past
    const past = yield* Stream.runCollect(notes.events());
    expect(past.length).toBe(4);
    // an old message, sent again to the new program, is still not a second step
    expect(yield* notes.send("save", { text: "tea" }, { id: "m1" })).toMatchObject([{ note: { id: 1 } }]);
    // what the old program did can be taken back by the new one: the archiving of note 2
    yield* notes.send("undo", {});
    expect(yield* notes.query(State.get(New.notes(2)))).toMatchObject({ archived: false, tags: [] });
    // old and new notes side by side
    yield* notes.send("archive", { id: 1 });
    expect(yield* notes.send("save", { text: "cocoa", tags: ["hot"] })).toMatchObject([{ note: { id: 3 } }]);
    expect(yield* notes.send("findByTag", { tag: "hot" })).toMatchObject([{ notes: [{ id: 3 }] }]);
  }).pipe(Effect.scoped, Effect.provide(layer)),
);
