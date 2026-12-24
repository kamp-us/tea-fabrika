/** The stranger's test: two libraries the builder did not write, alone, together, and beside the builder's Undo. */
import { it } from "@effect/vitest";
import { Effect, Exit, Schema } from "effect";
import type { KeyValueStoreError } from "effect/persistence/KeyValueStore";
import { TestClock } from "effect/testing";
import { expect } from "vitest";
import { Cell, Process, Program } from "../../../contenders/tx/kernel/index.ts";
import * as Undo from "../../../contenders/tx/lib/Undo.ts";
import { Disk } from "../../../contenders/tx/test/Disk.ts";
import * as Audit from "./Audit.ts";
import * as RateLimit from "./RateLimit.ts";

const Empty = Program.make("empty", { inputs: {} });
const a = Cell.make("a", { schema: Schema.Int, initial: 0 });
const add = Cell.update(a, (n) => n + 1);
const life = <A, E>(disk: Disk, step: Effect.Effect<A, E, Process.Current>): Effect.Effect<A, E | KeyValueStoreError> =>
  Effect.flatMap(disk.life(Effect.flatMap(Process.open(Empty, "p"), (p) => p.transact(step))), (exit) => exit) as any;

it.effect("a rate limit holds across restarts, refuses with a typed error, and a refused step leaves nothing", () =>
  Effect.gen(function* () {
    const disk = new Disk();
    const limit = RateLimit.make("saves", { limit: 2, window: "1 minute" });
    const step = Effect.andThen(add, limit.take); // the write comes first, on purpose
    yield* life(disk, step);
    yield* life(disk, step);
    const refused = yield* Effect.flip(life(disk, step));
    expect(refused).toMatchObject({ _tag: "TooMany", retryAt: 60_000 });
    expect(yield* life(disk, Cell.get(a))).toBe(2);
    yield* TestClock.adjust("1 minute");
    yield* life(disk, step);
    expect(yield* life(disk, Cell.get(a))).toBe(3);
  }),
);

it.effect("an audit trail names the states a step changed, those of another library too, and not the message id's", () =>
  Effect.gen(function* () {
    const audit = Audit.make("audit", { keep: 2 });
    const limit = RateLimit.make("saves", { limit: 9, window: "1 minute" });
    const Audited = Program.make("audited", {
      inputs: { add: Program.input(Schema.Struct({}), () => Effect.andThen(limit.take, add).pipe(audit.audited("someone"))) },
    });
    const exit = yield* new Disk().life(
      Effect.gen(function* () {
        const p = yield* Process.open(Audited, "p");
        for (const id of ["1", "2", "3"]) yield* p.send("add", {}, { id });
        return yield* p.transact(Cell.get(audit.trail));
      }),
    );
    const entry = { at: 0, by: "someone", cells: ["a", "saves/taken"] };
    expect(exit).toEqual(Exit.succeed([entry, entry]));
  }),
);

it.effect("BREAKS: which way round Undo and Audit are wrapped decides if the trail survives an undo, and nothing says so", () =>
  Effect.gen(function* () {
    const audit = Audit.make("audit", { keep: 10 });
    const undo = Undo.make("undo");
    const trailAfterUndo = (step: Effect.Effect<void, never, Process.Current>) =>
      Effect.gen(function* () {
        const disk = new Disk();
        yield* life(disk, step);
        yield* life(disk, undo.undo);
        return (yield* life(disk, Cell.get(audit.trail))).map((entry) => entry.cells);
      });
    // Audit outside: the trail survives, and it lists Undo's own cell as a thing the person changed.
    expect(yield* trailAfterUndo(audit.audited("x")(undo.tracked(add)))).toEqual([["a", "undo/past"]]);
    // Undo outside: undoing the step also erases the record that it happened.
    expect(yield* trailAfterUndo(undo.tracked(audit.audited("x")(add)))).toEqual([]);
  }),
);

it.effect("BREAKS: undo of a limited step hands the allowance back, so the limit limits nothing", () =>
  Effect.gen(function* () {
    const disk = new Disk();
    const limit = RateLimit.make("saves", { limit: 1, window: "1 minute" });
    const undo = Undo.make("undo");
    const step = undo.tracked(Effect.andThen(limit.take, add));
    for (let i = 0; i < 5; i++) {
      yield* life(disk, step); // five times in one instant, with a limit of one a minute
      yield* life(disk, undo.undo);
    }
    expect((yield* Effect.flip(life(disk, Effect.andThen(step, step))))._tag).toBe("TooMany"); // the limit itself works
  }),
);
