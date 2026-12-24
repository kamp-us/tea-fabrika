/** The naming breaks (I-a to I-e, T7b), with the program's states listed. */
import { it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { expect } from "vitest";
import { Journal } from "../fixed/kalfa/index.ts";
import { Note } from "../../../contenders/ideal/programs/Notes.ts";
import * as M from "./index.ts";
import { next, notes, noteIds, Notes, sequence } from "./Notes.ts";

const Nothing = Schema.Struct({});
class Got extends Schema.TaggedClass<Got>()("got", { n: Schema.Int }) {}
class Other extends Schema.TaggedClass<Other>()("other", {}) {}
const open = <Ins extends import("../fixed/kalfa/Program.ts").Inputs>(program: M.Program<Ins>, store: Journal.MemoryStore) =>
  M.start(program, { id: "p" }).pipe(Effect.provide(Journal.layerMemory(store)));

it.effect("a helper deep in a handler says an event, and it is saved with the step in order", () =>
  Effect.gen(function* () {
    const process = yield* open(Notes, new Map());
    yield* process.send.save({ text: "a" });
    yield* process.send.save({ text: "b" });
    expect((yield* process.send.save({ text: "c" })).map((event) => event._tag)).toEqual(["full", "saved"]);
  }),
);

const counter = <const Name extends string>(name: Name) => {
  const count = M.state(name, { schema: Schema.Int, initial: 0 });
  return { states: [count], bump: M.input({ payload: Nothing, says: [Got] }, function* () { return new Got({ n: yield* M.modify(count, (n) => [n, n + 1] as const) }); }) } as const;
};

it("I-a, I-b, I-c: two states with one name are refused when the program is made, with no process and no message", () => {
  const one = counter("count");
  const two = counter("count");
  expect(() => M.make("clash", { states: [...one.states, ...two.states], inputs: { mine: one.bump, theirs: two.bump } })).toThrow('two states named "count"');
});

it("I-e: two parts with one input name are refused when the program is made", () => {
  const library = (name: "x" | "y") => { const each = counter(name); return M.part({ states: each.states, inputs: { reset: each.bump } }); };
  expect(() => M.make("both", { states: [], inputs: {}, with: [library("x"), library("y")] })).toThrow('two inputs named "reset"');
});

it.effect("T7b: a renamed state with no `renamedFrom` stops the start and names both ways out", () =>
  Effect.gen(function* () {
    const store: Journal.MemoryStore = new Map();
    yield* (yield* open(Notes, store)).send.save({ text: "tea" });
    const make = (options: { readonly renamedFrom?: ReadonlyArray<string> }, retired: ReadonlyArray<string>) => {
      const entries = M.state("entries", { schema: Schema.Array(Note), initial: [], ...options });
      return M.make("notes", { states: [entries, noteIds], retired, inputs: { count: M.input({ payload: Nothing, says: [Got] }, function* () { return new Got({ n: (yield* M.get(entries)).length }); }) } });
    };
    expect((yield* Effect.flip(open(make({}, []), store))).message).toContain('say renamedFrom: ["notes"]');
    expect(yield* (yield* open(make({ renamedFrom: ["notes"] }, []), store)).send.count({})).toEqual([new Got({ n: 1 })]);
    expect(yield* (yield* open(make({}, ["notes"]), store)).send.count({})).toEqual([new Got({ n: 0 })]);
  }),
);

// Types. Each `@ts-expect-error` is checked by `npx tsc --noEmit -p redteam/ideal`.
export const typed = () => {
  const linkIds = sequence("link-ids");
  const link = M.input({ payload: Nothing, says: [Got] }, function* () { return new Got({ n: yield* next(linkIds) }); });
  // @ts-expect-error a state that is used and not listed
  M.make("notes", { states: [notes, noteIds], inputs: { link } });
  M.make("notes", { states: [notes, noteIds, linkIds], inputs: { link } });
  // @ts-expect-error a helper says an event that the input does not list
  M.input({ payload: Nothing, says: [Got] }, function* () { yield* M.say(new Other()); return new Got({ n: 1 }); });
};
