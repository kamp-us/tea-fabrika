/** What looked wrong in the library, found by the stranger. Both were red, and were fixed after. */
import { Effect, Schema } from "effect";
import { expect, test } from "vitest";
import { Process, Program } from "../program/index.ts";
import { lab, mailHost, pass } from "./host.ts";
import { RemindersImpl } from "./Reminders.ts";

test("cannot-undo names the input it could not take back, as undone does", () =>
  lab(Effect.gen(function* () {
    const process = yield* Process.make(RemindersImpl({ every: "1 second" }), { id: "reminders" });
    yield* process.send("remind", { text: "tea", at: 1_000 });
    yield* pass("5 seconds");
    const [said] = yield* process.send("undo", {});
    expect(said).toMatchObject({ _tag: "cannot-undo", input: "remind" });
  }), mailHost()));

class Put extends Schema.TaggedClass<Put>()("put", { n: Schema.Int }) {}
const old = Program.implement(Program.make("p", { inputs: { put: { n: Schema.Int } }, events: [Put] }), {
  uses: [],
  handlers: { put: ({ n }) => Effect.succeed(new Put({ n })) },
});
const withDefault = { n: Schema.Int, size: Schema.Int.pipe(Schema.withDecodingDefaultKey(Effect.succeed(0))) };
const now = Program.implement(Program.make("p", { inputs: { put: withDefault }, events: [Put] }), {
  uses: [],
  handlers: { put: ({ n }) => Effect.succeed(new Put({ n })) },
});

test("a message sent again after its input got a field with a default is the same message", () =>
  lab(Effect.gen(function* () {
    yield* Effect.scoped(Effect.flatMap(Process.make(old, { id: "p" }), (p) => p.send("put", { n: 1 }, { id: "m1" })));
    const p = yield* Process.make(now, { id: "p" });
    // `size` must be given here: the type asks for it.
    expect(yield* p.send("put", { n: 1, size: 0 }, { id: "m1" })).toMatchObject([{ _tag: "put" }]);
  }), mailHost()));
