/** What Undo would be with two more calls in the product. See `proposal/changes.ts`. */
import { State } from "@kalfa/program";
import { Effect, Schema } from "effect";
import { expect, it } from "vitest";

import * as Undo from "../proposal/undo.ts";
import { folder, one, program, saved } from "./support.ts";

const Empty = Schema.Struct({});
const Num = { schema: Schema.Int, defaultValue: () => 0 };

it("with `changes` and `restore`, a state nobody listed is undone and redone, after a restart too", async () => {
  const dir = folder();
  const count = State.make("count", Num);
  const hidden = State.make("secret/n", Num); // A library that never exports its state.
  const past = Undo.make(State.make("undo", Undo.history));
  const pair = program("p", { go: Empty, undo: Empty, redo: Empty }, {}, () => ({
    inputs: {
      go: () => past.step(Effect.andThen(count.update((n) => n + 1), hidden.update((n) => n + 10))),
      undo: () => past.undo,
      redo: () => past.redo,
    },
  }));
  const values = () => [saved(dir).count, saved(dir)["secret/n"]];
  let p = await one(dir, pair);
  await p.tell("go");
  await p.tell("go");
  await p.kill();
  p = await one(dir, pair);
  await p.tell("undo");
  expect(values()).toEqual([1, 10]);
  await p.tell("undo");
  expect(values()).toEqual([0, 0]);
  await p.tell("redo");
  expect(values()).toEqual([1, 10]);
  await p.tell("go");
  expect(values()).toEqual([2, 20]);
});
