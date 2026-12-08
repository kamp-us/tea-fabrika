// PROTOTYPE, throwaway, never merged. build in variant A: the face, then the work.
import { Effect, Schema } from "effect";
import * as Face from "./variant-a-face.ts";
import { Edited, Files, Fix, Now, Pushed, pay, Round, RunTests, Spent, setupRuns, Status, touch, Write } from "./shared.ts";

// ── program: start ──
export const Build = Face.make("build", {
  args: Schema.Struct({ ticket: Schema.Finite }),
  inputs: [Fix, Edited, Pushed],
  outputs: { status: Now, files: Files, spent: Spent, round: Round },
});

export const build = Build.toProgram(
  Effect.gen(function* () {
    const { ticket } = yield* Build.args;
    setupRuns.count += 1;

    return Build.of({
      started: () => Write({ ticket, notes: [] }),
      edited: ({ file, spent }) => touch(file).pipe(Effect.andThen(pay(spent))),
      pushed: Effect.fn(function* ({ head, spent }) {
        yield* pay(spent);
        const { passed, failed } = yield* RunTests({ head }); // way A: wait
        yield* Now.set(failed === 0 ? Status.cases.pushed.make({ head }) : Status.cases.testing.make({ passed, failed }));
      }),
      fix: ({ notes }) =>
        Effect.all(
          [Round.update((r) => r + 1), Now.set(Status.cases.writing.make({})), Write({ ticket, notes })], // way B: hand off
          { discard: true },
        ),
    });
  }),
);
// ── program: end ──
