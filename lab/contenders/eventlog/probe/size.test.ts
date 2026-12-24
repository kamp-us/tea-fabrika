// How long does a restart take when the only truth is the log? Numbers are printed, not asserted (they vary by machine).
import { it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { expect } from "vitest";
import { disk, layerDisk } from "../journals.ts";
import { program, read, spawn, step } from "../kernel.ts";
import * as Sequence from "../lib/sequence.ts";
import * as Undo from "../lib/undo.ts";

it.effect("probe: 50,000 commits, then a restart, then an undo", () =>
  Effect.gen(function* () {
    const d = disk();
    const ids = Sequence.make("big");
    const undo = Undo.make();
    const Big = program("big", { tick: step(Schema.Struct({}), () => Effect.asVoid(ids.next)), ...undo.steps });
    const n = 50_000;
    let t = performance.now();
    yield* Effect.gen(function* () {
      const p = yield* spawn(Big, "b");
      for (let i = 0; i < n; i++) yield* p.send("tick", {});
    }).pipe(Effect.provide(layerDisk(d)));
    const write = performance.now() - t;
    const bytes = d.lines.get("b")!.reduce((sum, line) => sum + line.length + 1, 0);
    yield* Effect.gen(function* () {
      t = performance.now();
      const p = yield* spawn(Big, "b");
      const load = performance.now() - t;
      t = performance.now();
      expect(yield* p.query(read(ids.last))).toBe(n);
      const firstFold = performance.now() - t;
      t = performance.now();
      yield* p.send("undo", {});
      const undoStep = performance.now() - t;
      t = performance.now();
      yield* p.send("tick", {});
      const afterUndo = performance.now() - t;
      (yield* Effect.sync(() => process.stderr)).write(
        `size probe: ${n} commits, ${(bytes / 1e6).toFixed(1)} MB. write all ${write.toFixed(0)} ms. restart: parse ${load.toFixed(0)} ms, first fold ${firstFold.toFixed(0)} ms. undo ${undoStep.toFixed(0)} ms, next step after undo ${afterUndo.toFixed(1)} ms\n`,
      );
    }).pipe(Effect.provide(layerDisk(d)));
  }),
);
