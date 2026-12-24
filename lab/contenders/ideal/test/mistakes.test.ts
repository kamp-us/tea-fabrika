/**
 * The readability test: the five mistakes an agent or a newcomer is most likely to make when changing Notes, and what
 * catches each. The ones the compiler catches are in types.ts. The ones here get past the compiler.
 */
import { writeFileSync } from "node:fs";
import { it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { expect } from "vitest";
import { Program, State } from "../kalfa/index.ts";
import * as Sequence from "../lib/Sequence.ts";
import { said, start } from "./kit.ts";

class Refused extends Schema.TaggedError<Refused>()("Refused", {}) {}
class Logged extends Schema.TaggedClass<Logged>()("logged", { line: Schema.String }) {}
const log = State.make("log", { schema: Schema.Array(Schema.String), initial: [] });
const Audit = Program.make("audit", {
  log: Program.input({ payload: Schema.Struct({ line: Schema.String }), says: [Logged] }, function* ({ line }) {
    yield* State.update(log, (all) => [...all, line]);
    return new Logged({ line });
  }),
});

it.effect("mistake 5, NOT CAUGHT: a handler that calls another process is not all or nothing with it", () =>
  Effect.gen(function* () {
    const store = new Map();
    const audit = yield* start(Audit, "audit-1", store);
    const count = State.make("count", { schema: Schema.Int, initial: 0 });
    const Caller = Program.make("caller", {
      go: Program.input({ payload: Schema.Struct({}), says: [] }, function* () {
        yield* State.update(count, (n) => n + 1);
        yield* audit.send.log({ line: "the caller counted one" }); // compiles, runs, and commits in the other process
        return yield* new Refused(); // then this step fails
      }),
    });
    const caller = yield* start(Caller, "caller-1", store);
    yield* Effect.flip(caller.send.go({}));
    expect(yield* caller.query(State.get(count))).toBe(0); // the caller's step left nothing
    expect(yield* said(audit)).toEqual(["logged"]); // the other process kept a line about a thing that never happened
  }),
);

it.effect("mistake 3b, NOT CAUGHT: one sequence value used for two kinds of id shares one counter", () =>
  Effect.gen(function* () {
    const ids = Sequence.make("ids");
    class Got extends Schema.TaggedClass<Got>()("got", { note: Schema.Int, change: Schema.Int }) {}
    const Shared = Program.make("shared", {
      go: Program.input({ payload: Schema.Struct({}), says: [Got] }, function* () {
        return new Got({ note: yield* Sequence.next(ids), change: yield* Sequence.next(ids) });
      }),
    });
    expect(yield* (yield* start(Shared, "shared-1", new Map())).send.go({})).toEqual([new Got({ note: 1, change: 2 })]);
  }),
);

it.effect("NOT CAUGHT: two libraries that export an input of one name, spread into one program: the last one wins", () =>
  Effect.gen(function* () {
    const one = { reset: Program.input({ payload: Schema.Struct({}), says: [Logged] }, function* () { return new Logged({ line: "one" }); }) };
    const two = { reset: Program.input({ payload: Schema.Struct({}), says: [Logged] }, function* () { return new Logged({ line: "two" }); }) };
    const Both = Program.make("both", { ...one, ...two });
    expect(yield* (yield* start(Both, "both-1", new Map())).send.reset({})).toEqual([new Logged({ line: "two" })]);
  }),
);

it.effect("facts: time to start a process and to handle 1,000 inputs, on this box", () =>
  Effect.gen(function* () {
    const { Notes } = yield* Effect.promise(() => import("../programs/Notes.ts"));
    const store = new Map();
    const notes = yield* start(Notes, "notes-1", store);
    const t0 = performance.now();
    for (let index = 0; index < 1000; index++) yield* notes.send.save({ text: `note ${index}` });
    const t1 = performance.now();
    yield* start(Notes, "notes-1", store);
    const t2 = performance.now();
    yield* start(Notes, "notes-2", store);
    const t3 = performance.now();
    const bytes = store.get("notes-1")!.reduce((sum: number, line: string) => sum + line.length, 0);
    writeFileSync(
      new URL("./FACTS.txt", import.meta.url),
      `1000 saves: ${(t1 - t0).toFixed(0)} ms. Start over a 1000-line journal: ${(t2 - t1).toFixed(0)} ms. Start empty: ${(t3 - t2).toFixed(1)} ms. Journal: ${(bytes / 1024).toFixed(0)} KiB.\n`,
    );
    expect(store.get("notes-1")!.length).toBe(1000);
  }),
);
