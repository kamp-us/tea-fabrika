// PROTOTYPE, throwaway, never merged. build in variant C: one class, its handlers beside its declaration.
import { Effect, Schema } from "effect";
import { Edited, Files, Fix, Now, Pushed, pay, Round, RunTests, Spent, setupRuns, Status, touch, Write } from "./shared.ts";
import * as Program from "./variant-c-class.ts";

// ── program: start ──
export class Build extends Program.Class<Build>()("build", {
  args: Schema.Struct({ ticket: Schema.Finite }),
  inputs: [Fix, Edited, Pushed],
  outputs: { status: Now, files: Files, spent: Spent, round: Round },
}, ({ ticket }) => {
      setupRuns.count += 1;
      return {
        started: () => Write({ ticket, notes: [] }),
        edited: ({ file, spent }) => touch(file).pipe(Effect.andThen(pay(spent))),
        pushed: Effect.fn(function* ({ head, spent }) {
          yield* pay(spent);
          const { passed, failed } = yield* RunTests({ head }); // way A: wait
          yield* Now.set(failed === 0 ? Status.cases.pushed.make({ head }) : Status.cases.testing.make({ passed, failed }));
        }),
        fix: ({ notes }) =>
          Effect.all(
            [Round.update((r) => r + 1), Now.set(Status.cases.writing.make({})), Write({ ticket, notes })], // way B
            { discard: true },
          ),
      };
    },
) {}

export const build = Build.program;
// ── program: end ──
