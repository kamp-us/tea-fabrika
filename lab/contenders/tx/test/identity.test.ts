import { it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { describe, expect } from "vitest";
import { Cell, Process, Program } from "../kernel/index.ts";
import * as Sequence from "../lib/Sequence.ts";
import { Disk } from "./Disk.ts";

const Empty = Program.make("empty", { inputs: {} });

describe("T8 identity", () => {
  it.effect("one library used twice: two sequences do not share a counter, across a restart", () =>
    Effect.gen(function* () {
      const disk = new Disk();
      const first = Sequence.make("orders");
      const second = Sequence.make("invoices");
      yield* disk.life(
        Effect.flatMap(Process.open(Empty, "p"), (process) => process.transact(Effect.all([first.next, first.next, second.next]))),
      );
      const woke = yield* disk.life(
        Effect.flatMap(Process.open(Empty, "p"), (process) => process.transact(Effect.all([first.next, second.next]))),
      );
      expect(woke).toMatchObject({ value: [3, 2] });
    }),
  );

  it.effect("two libraries pick the same name with different schemas: a defect at the second one's first use", () =>
    Effect.gen(function* () {
      const disk = new Disk();
      const mine = Cell.make("state", { schema: Schema.Int, initial: 0 });
      const theirs = Cell.make("state", { schema: Schema.String, initial: "" });
      const seen = yield* disk.life(
        Effect.gen(function* () {
          const process = yield* Process.open(Empty, "p");
          yield* process.transact(Cell.set(mine, 1));
          return String(yield* Effect.exit(process.transact(Cell.set(theirs, "x"))));
        }),
      );
      expect(seen).toMatchObject({ value: expect.stringContaining('both named "state"') });
    }),
  );

  it.effect("BREAKS: two libraries pick the same name and the same schema object: they silently share one state", () =>
    Effect.gen(function* () {
      const disk = new Disk();
      const mine = Cell.make("count", { schema: Schema.Int, initial: 0 });
      const theirs = Cell.make("count", { schema: Schema.Int, initial: 100 });
      const seen = yield* disk.life(
        Effect.gen(function* () {
          const process = yield* Process.open(Empty, "p");
          yield* process.transact(Cell.set(mine, 1));
          return yield* process.transact(Cell.get(theirs));
        }),
      );
      expect(seen).toMatchObject({ value: 1 });
    }),
  );

  it.effect("declarations reordered, a state used only in a branch, a state per key made in a loop", () =>
    Effect.gen(function* () {
      const disk = new Disk();
      const perPath = Cell.make("seen", { schema: Schema.Int, initial: 0 });
      yield* disk.life(
        Effect.gen(function* () {
          const x = Cell.make("x", { schema: Schema.Int, initial: 0 });
          const y = Cell.make("y", { schema: Schema.Int, initial: 0 });
          const rare = Cell.make("rare", { schema: Schema.String, initial: "never" });
          const process = yield* Process.open(Empty, "p");
          yield* process.transact(
            Effect.gen(function* () {
              yield* Cell.set(x, 1);
              yield* Cell.set(y, 2);
              if ((yield* Cell.get(x)) === 1) yield* Cell.set(rare, "once");
              for (const path of ["a.ts", "b/c.ts", "b/c.ts"]) yield* Cell.update(Cell.at(perPath, path), (n) => n + 1);
            }),
          );
        }),
      );
      const woke = yield* disk.life(
        Effect.gen(function* () {
          // The same names, declared in the other order, and the branch is not taken in this life.
          const rare = Cell.make("rare", { schema: Schema.String, initial: "never" });
          const y = Cell.make("y", { schema: Schema.Int, initial: 0 });
          const x = Cell.make("x", { schema: Schema.Int, initial: 0 });
          const process = yield* Process.open(Empty, "p");
          const paths = yield* process.transact(
            Effect.forEach(["b/c.ts", "a.ts", "new.ts"], (path) => Cell.get(Cell.at(perPath, path))),
          );
          return { xy: yield* process.transact(Effect.all([Cell.get(x), Cell.get(y)])), paths, rare: yield* process.transact(Cell.get(rare)) };
        }),
      );
      expect(woke).toMatchObject({ value: { xy: [1, 2], paths: [2, 1, 0], rare: "once" } });
    }),
  );
});
