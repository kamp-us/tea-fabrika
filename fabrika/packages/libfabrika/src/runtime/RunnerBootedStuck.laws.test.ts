// T2952, fabrika/. A throw in init opens a `<pid>/init` attempt; when its `threw` save fails on
// storage, the same runner's next call must start from a journal with no stale attempt: it records
// a second crash, or, when init returns, answers with the journal idle.
import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";

import { LedgerError } from "../ledger/Ledger.ts";
import { ProgramRunner } from "./Runner.ts";
import { journal, world } from "./RunnerStuck.test-support.ts";

/** The four kinds of load L1 runs: fresh or restored, and a second init that throws again or returns. */
const cases = [
  { name: "(a) fresh load, second init throws", restored: false, second: "throws" },
  { name: "(b) restored load, second init throws", restored: true, second: "throws" },
  { name: "(c) fresh load, second init returns", restored: false, second: "returns" },
  { name: "(d) restored load, second init returns", restored: true, second: "returns" },
] as const;

describe("T2952 booted leaves its init attempt open", () => {
  // Enumerated, not drawn: the inputs are two booleans, so all four cases run every time.
  for (const c of cases) {
    it.effect(
      `T2952 L1 scenario ${c.name}: a failed threw save during booted does not wedge the same runner's next call`,
      () =>
        Effect.gen(function* () {
          const w = world("init");
          yield* w.boot;

          if (c.restored) {
            // An earlier life whose init returned saved a model, so the next life's booted restores it.
            w.controls.throws = false;
            yield* ProgramRunner.use((r) => r.msg(w.input("earlier", 1))).pipe(
              Effect.provide(w.layer()),
            );
            w.controls.inits = 0;
            w.controls.restored.length = 0;
            w.controls.throws = true;
          }

          yield* Effect.gen(function* () {
            const r = yield* ProgramRunner;

            const one = yield* Effect.exit(r.open("one"));
            expect(Exit.isFailure(one), "init throws, so the first call fails").toBe(true);
            expect(
              w.controls.failed,
              "exactly one recovery save failed: the init attempt's threw",
            ).toHaveLength(1);
            expect(yield* journal(w.state.sql), "the failed save left the init attempt open").toBe(
              "stepping",
            );

            w.controls.throws = c.second === "throws";
            const two = yield* Effect.exit(r.open("two"));
            const error = Exit.isFailure(two) ? Cause.findError(two.cause) : null;
            const refused =
              error !== null &&
              Result.isSuccess(error) &&
              Schema.is(LedgerError)(error.success) &&
              error.success.reason === "bad_row";
            const after = yield* journal(w.state.sql);

            expect(
              { refused, inits: w.controls.inits, failed: w.controls.failed.length },
              "the second call ran init again, refused nothing, and no other save failed",
            ).toEqual({ refused: false, inits: 2, failed: 1 });
            expect(
              w.controls.restored,
              c.restored ? "both inits got the saved model" : "no init got a model",
            ).toEqual([c.restored, c.restored]);

            if (c.second === "throws") {
              // A recorded crash moves the journal into recovery: the successor's start waits.
              expect(after, "the second crash was recorded and recovery began").toBe(
                "waiting_start",
              );
            } else {
              expect(Exit.isSuccess(two), "the second open answers").toBe(true);
              expect(after, "the stale init attempt is gone while the runner is live").toBe("idle");
            }
          }).pipe(Effect.provide(w.layer()));
        }).pipe(Effect.provide(TestClock.layer())),
    );
  }
});
