import { it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { expect } from "vitest";
import { Disk } from "../../../contenders/tx/test/Disk.ts";
import { Cell, Process, Program } from "./index.ts";

it.effect("a part of a step that fails leaves nothing, and the rest of the step is stored", () =>
  Effect.gen(function* () {
    const a = Cell.make("a", { schema: Schema.Int, initial: 0 });
    const Said = Schema.TaggedStruct("said", { n: Schema.Int });
    const part = Effect.andThen(Cell.update(a, (n) => n + 10), Effect.andThen(Process.say(Said, { n: 10 }), Effect.fail("no")));
    const disk = new Disk();
    const open = Process.open(Program.make("empty", { inputs: {} }), "p");
    yield* disk.life(
      Effect.flatMap(open, (p) => p.transact(Effect.andThen(Cell.set(a, 1), Effect.exit(Cell.attempt(part))) as Effect.Effect<any>)),
    );
    const woke = yield* disk.life(Effect.flatMap(open, (p) => Effect.all([p.transact(Cell.get(a) as Effect.Effect<number>), p.events])));
    expect(woke).toMatchObject({ value: [1, []] });
  }),
);
