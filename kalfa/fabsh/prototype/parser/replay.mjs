// Does resuming a step that already looked something up ask a fresh question?
import assert from "node:assert/strict";

import { Effect, Exit, Schema, Stream } from "effect";

import { Journal, Program, State, Tool } from "../../../program/src/index.ts";
import { complete } from "./complete.mjs";
import { Answer, ask } from "./local.mjs";
import { sample } from "./views.mjs";

let view = sample();
let reads = 0;
let cut = true;
const Lookup = Tool.make("Lookup", {
  parameters: Schema.String,
  success: Answer,
  execute: (line) =>
    Effect.sync(() => {
      reads++;
      return complete({ line }, view);
    }),
});
const Query = Schema.TaggedStruct("query", { line: Schema.String });
const Last = State.make("last", { schema: Answer, defaultValue: () => ({ _tag: "none" }) });
const session = Program.make("trial").pipe(
  Program.inputs(Query, function* ({ line }) {
    const result = yield* Lookup(line);
    if (cut) return yield* Effect.die(new Error("Trial stop after the tool answered"));
    yield* Last.set(result);
  }),
  Program.outputs(Answer, function* () {
    return yield* Last;
  }),
);
const line = "@t7:";
const query = Query.make({ line });
const run = (input) => input.pipe(session(), Stream.runCollect);
const { replayed, fresh } = await Effect.gen(function* () {
  const interrupted = yield* Effect.exit(run(Stream.make(query)));
  assert.ok(Exit.isFailure(interrupted));
  assert.equal(reads, 1);
  cut = false;
  view = sample({ limited: true });
  const [replayed] = yield* run(Stream.empty);
  assert.equal(reads, 1);
  const [fresh] = yield* run(Stream.make(query));
  assert.equal(reads, 2);
  return { replayed, fresh };
}).pipe(Effect.provide(Journal.layerMemory), Effect.runPromise);

assert.deepEqual(replayed, complete({ line }, sample()));
assert.deepEqual(fresh, { _tag: "no-match", kind: "event" });
assert.deepEqual(await ask({ line }, view), fresh);
console.log(
  "Resumed step",
  replayed.choices.map((c) => c.name),
);
console.log("New request after the view changed", fresh);
console.log("Two lookups across three runs. A replay remembers the original answer.");
