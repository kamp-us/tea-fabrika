// PROTOTYPE, throwaway, never merged. build in variant B: one pipe, one combinator per input.
import { Effect, Schema } from "effect";
import * as P from "./variant-b-pipe.ts";
import { Edited, Files, Fix, Now, Pushed, pay, Round, RunTests, Spent, Started, Status, touch, Write } from "./shared.ts";

// ── program: start ──
export const build = P.make("build", { args: Schema.Struct({ ticket: Schema.Finite }) }).pipe(
  P.input(Started, (_, { args }) => Write({ ticket: args.ticket, notes: [] })),
  P.input(Edited, ({ file, spent }) => touch(file).pipe(Effect.andThen(pay(spent)))),
  P.input(
    Pushed,
    Effect.fn(function* ({ head, spent }) {
      yield* pay(spent);
      const { passed, failed } = yield* RunTests({ head }); // way A: wait
      yield* Now.set(failed === 0 ? Status.cases.pushed.make({ head }) : Status.cases.testing.make({ passed, failed }));
    }),
  ),
  P.input(Fix, ({ notes }, { args }) =>
    Effect.all(
      [Round.update((r) => r + 1), Now.set(Status.cases.writing.make({})), Write({ ticket: args.ticket, notes })], // way B
      { discard: true },
    ),
  ),
  P.outputs({ status: Now, files: Files, spent: Spent, round: Round }),
);
// ── program: end ──
