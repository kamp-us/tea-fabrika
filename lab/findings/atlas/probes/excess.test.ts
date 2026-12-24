// A candidate cure for "old code drops what it does not know", with nothing but upstream's own option.
import { Effect, Schema } from "effect";
import { expect, it } from "vitest";

const Old = Schema.Array(Schema.Struct({ id: Schema.Int, text: Schema.String }));
const saved = [{ id: 1, text: "tea", color: "red" }];

it("by default old code reads newer data and loses the field", () => {
  expect(Schema.decodeUnknownSync(Schema.toCodecJson(Old))(saved)).toEqual([{ id: 1, text: "tea" }]);
});
it("with onExcessProperty: error the same read is refused, and names the field", async () => {
  const exit = await Effect.runPromise(Effect.result(Schema.decodeUnknownEffect(Schema.toCodecJson(Old), { onExcessProperty: "error" })(saved)));
  expect(exit._tag).toBe("Failure");
  if (exit._tag === "Failure") expect(String(exit.failure)).toContain("color");
});
it("data of today's shape still reads", () => {
  expect(Schema.decodeUnknownSync(Schema.toCodecJson(Old), { onExcessProperty: "error" })([{ id: 1, text: "tea" }])).toEqual([{ id: 1, text: "tea" }]);
});
it("limit: Schema.Class is guarded too", () => {
  class Note extends Schema.Class<Note>("Note")({ id: Schema.Int, text: Schema.String }) {}
  expect(() => Schema.decodeUnknownSync(Schema.toCodecJson(Schema.Array(Note)), { onExcessProperty: "error" })(saved)).toThrow(/color/);
});
it("limit: a new meaning under the old shape passes, and so does a new member that an old open schema takes", () => {
  expect(Schema.decodeUnknownSync(Schema.toCodecJson(Schema.Struct({ price: Schema.Number })), { onExcessProperty: "error" })({ price: 3 })).toEqual({ price: 3 });
});
