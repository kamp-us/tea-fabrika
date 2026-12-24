/** The state library alone: no program, no process, no message. */
import { it } from "@effect/vitest";
import { Context, Effect, Exit, Schema } from "effect";
import { describe, expect } from "vitest";
import { Journal, State, Step, Store } from "../state/index.ts";

const count = State.make("count", { schema: Schema.Int, defaultValue: () => 0 });
const told = State.family("told", { schema: Schema.String });

const life = <A, E>(disk: Store.Disk, effect: Effect.Effect<A, E, Store.Store>) =>
  Effect.provideService(effect, Store.Store, Store.makeMemory(disk));

describe("a journal in a script", () => {
  it.effect("keeps steps over a restart", () =>
    Effect.gen(function* () {
      const disk = new Store.Disk();
      yield* life(disk, Effect.gen(function* () {
        const journal = yield* Journal.open("script", { states: [count, told] });
        yield* journal.step(State.update(count, (n) => n + 1));
        yield* journal.step(State.set(told("a.ts"), "c1"));
        yield* journal.step(Effect.exit(Step.attempt(Effect.andThen(State.set(count, 9), Effect.fail("no")))));
      }));
      const seen = yield* life(disk, Effect.gen(function* () {
        const journal = yield* Journal.open("script", { states: [told, count] });
        return yield* journal.query(Effect.all([State.get(count), State.entries(told), State.get(told("b.ts"))]));
      }));
      expect(seen).toEqual([1, [["a.ts", "c1"]], undefined]);
    }));
  it.effect("runs a step once for an id", () =>
    Effect.gen(function* () {
      const disk = new Store.Disk();
      const add = (journal: Journal.Journal<"count">) => journal.once("m1", Schema.Int, State.modify(count, (n) => [n + 1, n + 1]));
      const opened = Journal.open("script", { states: [count] });
      const one = yield* life(disk, opened);
      const two = yield* life(disk, opened);
      expect([yield* add(one), yield* add(one), yield* add(two)]).toEqual([1, 1, 1]);
      expect(yield* two.step(State.modify(count, (n) => [n + 1, n + 1]))).toBe(2);
      expect(yield* one.step(State.modify(count, (n) => [n + 1, n + 1]))).toBe(3);
    }));
});
