// T3 by a route the builder did not take: an interrupt at every one of the first sixty turns of the scheduler.
import { it } from "@effect/vitest";
import { Effect, Fiber, Layer } from "effect";
import { expect } from "vitest";

import { disk, layerDisk } from "../../../contenders/eventlog/journals.ts";
import { Journal, read, spawn } from "../../../contenders/eventlog/kernel.ts";
import { active, noteIds, Notes } from "../../../contenders/eventlog/programs/notes.ts";

it.effect("I1 HOLDS: an interrupt at any turn, with a store slow on both sides of its write, leaves memory and disk the same", () =>
  Effect.gen(function* () {
    const wait = (turns: number) => Effect.repeat(Effect.yieldNow, { times: turns });
    const landed = new Set<number>();
    for (let turn = 0; turn < 60; turn++) {
      const d = disk();
      const slow = Layer.effect(
        Journal,
        Effect.map(Journal, (inner) =>
          Journal.of({
            read: inner.read,
            append: (...args) => wait(10).pipe(Effect.andThen(inner.append(...args)), Effect.andThen(wait(10))),
          }),
        ),
      ).pipe(Layer.provide(layerDisk(d)));
      yield* Effect.gen(function* () {
        const notes = yield* spawn(Notes, "n");
        const fibers = yield* Effect.forEach([1, 2, 3], (i) => Effect.forkChild(notes.send("save", { text: `${i}` }, `m${i}`)));
        yield* wait(turn);
        yield* Effect.forEach(fibers, Fiber.interrupt, { concurrency: "unbounded" });
        const view = Effect.all([read(active), read(noteIds.last)]);
        const live = yield* notes.query(view);
        const again = yield* spawn(Notes, "n");
        expect(live).toEqual(yield* again.query(view));
        landed.add(live[1]);
        yield* notes.send("save", { text: "after" }); // the turn was given back
      }).pipe(Effect.provide(slow));
    }
    expect(landed.size).toBeGreaterThan(1); // some interrupts came before a write and some after one
  }),
);
