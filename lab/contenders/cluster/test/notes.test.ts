import { it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { expect } from "vitest";
import { layer } from "../kernel.ts";
import { Notes, NotesLive } from "../programs/notes.ts";
import { tmpFile } from "./util.ts";

export const app = (filename: string) => NotesLive.pipe(Layer.provideMerge(layer({ filename })));

it.live("Notes: save, find, archive, missing", () =>
  Effect.gen(function* () {
    const notes = (yield* Notes.client)("mine");
    const a = yield* notes.save({ key: "m1", text: "buy tea" });
    const b = yield* notes.save({ key: "m2", text: "sell tea" });
    expect([a.id, b.id]).toEqual([1, 2]);
    expect((yield* notes.find({ key: "m3", text: "BUY" })).notes).toEqual([a]);
    expect((yield* notes.archive({ key: "m4", id: 1 })).archived).toBe(true);
    expect((yield* notes.find({ key: "m5", text: "" })).notes).toEqual([b]);
    const missing = yield* Effect.flip(notes.archive({ key: "m6", id: 1 }));
    expect(missing._tag).toBe("Missing");
  }).pipe(Effect.provide(app(tmpFile()))));

it.live("Notes survive a restart: the layer is torn down, the file is kept, a new layer is built", () => {
  const file = tmpFile();
  const first = Effect.gen(function* () {
    const notes = (yield* Notes.client)("mine");
    yield* notes.save({ key: "m1", text: "buy tea" });
  }).pipe(Effect.provide(app(file)));
  const second = Effect.gen(function* () {
    const notes = (yield* Notes.client)("mine");
    const b = yield* notes.save({ key: "m2", text: "sell tea" });
    expect(b.id).toBe(2); // the sequence went on, the id is not reused
    expect((yield* notes.find({ key: "m3", text: "" })).notes.map((n) => n.text)).toEqual(["buy tea", "sell tea"]);
  }).pipe(Effect.provide(app(file)));
  return Effect.andThen(first, second);
});
