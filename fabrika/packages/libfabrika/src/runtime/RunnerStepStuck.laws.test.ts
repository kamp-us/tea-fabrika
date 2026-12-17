// T2993, fabrika/. A throw in a step's update or fresh check leaves a `stepping` or `checking` attempt;
// when its `threw` or `check_threw` save fails on storage, the same runner's next msg must start
// from a journal with no stale attempt: it records a second crash, or, when the program returns,
// answers with the journal idle. `booted` never runs here: the runner stays live.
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

/** The four kinds of step L1 runs: an update or a fresh check throws, and the second one throws again or returns. */
const cases = [
  {
    name: "(a) update throws, second update throws",
    where: "update",
    open: "stepping",
    second: "throws",
  },
  {
    name: "(b) update throws, second update returns",
    where: "update",
    open: "stepping",
    second: "returns",
  },
  {
    name: "(c) fresh check throws, second check throws",
    where: "refuse",
    open: "checking",
    second: "throws",
  },
  {
    name: "(d) fresh check throws, second check returns",
    where: "refuse",
    open: "checking",
    second: "returns",
  },
] as const;

describe("T2993 step leaves its attempt open", () => {
  // Enumerated, not drawn: the inputs are two choices of two values, so all four cases run every time.
  for (const c of cases) {
    it.effect(
      `T2993 L1 scenario ${c.name}: a failed crash save during a step does not wedge the same runner's next msg`,
      () =>
        Effect.gen(function* () {
          const w = world(c.where);
          yield* w.boot;

          yield* Effect.gen(function* () {
            const r = yield* ProgramRunner;

            // Init returns, so the runner is live before any msg.
            yield* r.open("one");

            const one = yield* Effect.exit(r.msg(w.input("first", 1)));
            expect(Exit.isFailure(one), "the program throws, so the first msg fails").toBe(true);
            expect(
              w.controls.failed,
              "exactly one recovery save failed: the attempt's crash",
            ).toHaveLength(1);
            expect(yield* journal(w.state.sql), "the failed save left the attempt open").toBe(
              c.open,
            );

            w.controls.throws = c.second === "throws";
            const two = yield* Effect.exit(r.msg(w.input("second", 1)));
            const error = Exit.isFailure(two) ? Cause.findError(two.cause) : null;
            const refused =
              error !== null &&
              Result.isSuccess(error) &&
              Schema.is(LedgerError)(error.success) &&
              error.success.reason === "bad_row";
            const after = yield* journal(w.state.sql);

            expect(
              { refused, failed: w.controls.failed.length },
              "the second msg refused nothing, and no other save failed",
            ).toEqual({ refused: false, failed: 1 });

            if (c.second === "throws") {
              // A recorded crash moves the journal into recovery: the successor's start waits.
              expect(after, "the second crash was recorded and recovery began").toBe(
                "waiting_start",
              );
            } else {
              expect(Exit.isSuccess(two) ? two.value._tag : two, "the second msg is accepted").toBe(
                "accepted",
              );
              expect(after, "the stale attempt is gone while the runner is live").toBe("idle");
            }
          }).pipe(Effect.provide(w.layer()));
        }).pipe(Effect.provide(TestClock.layer())),
    );
  }
});
