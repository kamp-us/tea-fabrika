// E9 of ticket 4320: a project that is killed with SIGKILL, on a real file and in a process of its own, says and saves everything once.
import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { Digest } from "effect/crypto";
import { TestClock } from "effect/testing";

import { dies, pointsOf, type Row, rows, starts } from "./Settle.process.test-support.ts";
import { lands, scene } from "./Settle.test-support.ts";

// Fixed: every moment is hit once, and each script's ending waits for a look that comes every ten seconds (4000).
// Plant: save under a new request at each start of the project.
for (const row of Object.keys(rows) as readonly Row[])
  it.effect(
    `E9 scenario: a project killed at each moment after ${row} was saved keeps one row, and its step and script each end once`,
    () =>
      Effect.gen(function* () {
        const f = yield* scene;
        yield* f.files;
        const what =
          row === "meet"
            ? starts.meet((yield* lands(f, "while the project is down")).m1!)
            : starts[row];
        yield* Effect.forEach(
          pointsOf(row),
          Effect.fnUntraced(function* (point) {
            const { isKilled, atDeath, first, second, after } = yield* dies(f, row, point, what);
            expect(isKilled, point).toBe(true);
            // A `meet` for the first line is there from the start.
            expect(atDeath.length, point).toBe(row === "meet" ? 2 : 1);
            expect(after, point).toEqual(atDeath);
            const names = [first.step, first.script].map((all) => all.map(({ name }) => name));
            expect(names, point).toEqual(rows[row].ends.map((name) => [name]));
            expect(second, point).toEqual(first);
          }),
          { concurrency: "unbounded", discard: true },
        );
      }).pipe(
        Effect.scoped,
        Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
        TestClock.withLive,
      ),
    180_000,
  );
