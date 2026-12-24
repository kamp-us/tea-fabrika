/** The write set and the types: checks by routes the builder did not take. */
import { it } from "@effect/vitest";
import { Effect, Exit, JsonPatch, Schema } from "effect";
import { expect } from "vitest";
import { Process, Program, State } from "../../../contenders/ideal/kalfa/index.ts";
import * as Undo from "../../../contenders/ideal/lib/Undo.ts";
import { Notes } from "../../../contenders/ideal/programs/Notes.ts";
import { breaks, start } from "../kit.ts";

const drawn = (seed: number) => {
  let a = seed;
  const next = () => (a = (a * 48271) % 2147483647) / 2147483647;
  const keys = ["a", "b", "/", "~", "~1", "", "0", "1", "-", "__proto__", "constructor", "src/a.ts", "v"];
  const value = (depth: number): Schema.Json => {
    const roll = next();
    if (depth === 0 || roll < 0.35) return ([0, -0, 1, "", "x", null, true, 1e21, "0"] as const)[Math.floor(next() * 9)]!;
    if (roll < 0.65) return Array.from({ length: Math.floor(next() * 5) }, () => value(depth - 1));
    return Object.fromEntries(Array.from({ length: Math.floor(next() * 5) }, () => [keys[Math.floor(next() * keys.length)]!, value(depth - 1)]));
  };
  return { next, value };
};

it("holds: 20,000 drawn pairs of values go there and back through the write set's patches", () => {
  for (let seed = 1; seed <= 20_000; seed++) {
    const { value } = drawn(seed);
    const before = { v: value(3) };
    const after = { v: value(3) };
    expect(JSON.stringify(sorted(JsonPatch.apply(JsonPatch.get(before, after), before))), `seed ${seed}`).toBe(JSON.stringify(sorted(after)));
    expect(JSON.stringify(sorted(JsonPatch.apply(JsonPatch.get(after, before), after))), `seed ${seed}`).toBe(JSON.stringify(sorted(before)));
  }
});
const sorted = (value: any): any =>
  Array.isArray(value) ? value.map(sorted) : typeof value === "object" && value !== null ? Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, each]) => [key, sorted(each)]) : value;

const any = State.make("any", { schema: Schema.Json, initial: null });
const other = State.make("other", { schema: Schema.Json, initial: null });
const Any = Program.make("any", {
  set: Program.input({ payload: Schema.Struct({ any: Schema.Json, other: Schema.Json }), says: [] }, function* (next) {
    yield* State.set(any, next.any);
    yield* State.set(other, next.other);
  }),
  ...Undo.inputs(),
});

it.effect("holds: undo and redo of drawn values against a plain list of past states, restarted at random", () =>
  Effect.gen(function* () {
    for (let seed = 1; seed <= 60; seed++) {
      const { next, value } = drawn(seed);
      const store = new Map();
      let process = yield* start(Any, "p", store);
      let past: Array<Schema.Json> = [[null, null]];
      let at = 0;
      for (let turn = 0; turn < 40; turn++) {
        const roll = next();
        if (roll < 0.4) {
          const pair = [value(2), value(2)] as const;
          yield* process.send.set({ any: pair[0], other: pair[1] });
          // Setting both states to what they are is a step with no write, and so not a step to undo.
          if (JSON.stringify(sorted(pair)) !== JSON.stringify(sorted(past[at]))) past = [...past.slice(0, ++at), [...pair]];
        } else if (roll < 0.7) {
          yield* process.send.undo({});
          at = Math.max(0, at - 1);
        } else if (roll < 0.9) {
          yield* process.send.redo({});
          at = Math.min(past.length - 1, at + 1);
        } else process = yield* start(Any, "p", store);
        const now = yield* process.query(Effect.all([State.get(any), State.get(other)]));
        expect(JSON.stringify(sorted(now)), `seed ${seed}, turn ${turn}`).toBe(JSON.stringify(sorted(past[at])));
      }
    }
  }),
);

breaks("K-a: every error a sender can get is in the sender's type: a running old copy meets newer data", () =>
  Effect.gen(function* () {
    const store = new Map();
    const old = yield* start(Notes, "n", store);
    yield* old.send.save({ text: "one" });
    const newer = yield* start(Program.make("notes", Notes.inputs, { version: 2 }), "n", store);
    yield* newer.send.save({ text: "two" });
    yield* Effect.exit(old.send.save({ text: "three" })); // conflict
    const typed: Effect.Effect<unknown, Process.StepError> = old.send.save({ text: "three" });
    const exit = yield* Effect.exit(typed);
    // `StepError` is InvalidInput, StateError or JournalError. NewerData is none of them, and a `catchTags` misses it.
    expect(Exit.isFailure(exit) && (exit.cause.reasons[0] as any).error._tag).toMatch(/^(InvalidInput|StateError|JournalError)$/);
  }),
);
