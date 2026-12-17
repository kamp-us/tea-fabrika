// C12, the catch-up law of the CI service at start over the memory host and a memory ledger: a new layer keeps what the host did while no layer ran. It draws its
// whole class, the plan's (au) to (ay), through the scenes of `CI.catchup.test-support.ts`; C14, C15 and C16: `CI.catchup-failures.test.ts`. It runs in memory
// on every pull request, on the test's own clock.
import { expect, it } from "@effect/vitest";
import { Array as Arr, Effect, Option } from "effect";

import { commitsFrom } from "./BuildHost.test-support.ts";
import {
  catchUpTexture,
  counted,
  downRun,
  downScenes,
  endingsIn,
  factsIn,
  reportOf,
} from "./CI.catchup.test-support.ts";
import { foldEntries } from "./CI.test-support.ts";
import { RUNS, withMicrotasks } from "./CI.world.test-support.ts";
import { startedValues } from "./Settings.test-support.ts";

// C12. Plant: (1) no catch-up, today's code: (au) red. (2) `since` is the newest `arrivedAt` on record: (ay) red. (3) `since` with no floor to the second:
// (ax) red. (4) keep a listed ending without the `Running` check: (aw) red. (5) list from the layer's start time: (au) red. (6) list even when nothing
// runs: the "no list" check red.
it.effect.prop(
  "C12 catch-up at start: after an old layer closes and the host ends, cancels or keeps running its builds, a new layer keeps each ending and cancel of a build it holds as running exactly once, keeps none for a build it does not hold as running, leaves a still-running build Running and keeps its later ending from changes, seats the next waiting builds, and endings(none) gives 1 to k with no gap; with nothing running it asks the host no list",
  { drawn: catchUpTexture },
  ({ drawn }) =>
    withMicrotasks(
      Effect.gen(function* () {
        const commit = Arr.getUnsafe(commitsFrom(drawn.commits, 1), 0);
        const reached = new Set<string>();

        for (const scene of downScenes(drawn)) {
          const values = yield* startedValues(scene.raw);
          const seen = yield* downRun(scene, values, commit, drawn.pool);
          const problems: Array<string> = [];
          const endedBefore = endingsIn(seen.before);
          const endedAfter = endingsIn(seen.after);
          const endedCaughtUp = endingsIn(seen.caughtUp);
          const said = (build: string) =>
            endedAfter.filter((each) => each.build === build).map((each) => each.said);

          for (const [index, build] of seen.builds.entries()) {
            const fate = seen.fates.get(build);
            const report = JSON.stringify(reportOf(scene.raw, build));

            if (fate !== undefined) {
              reached.add(fate);
            }

            if (fate === "end" || fate === "late") {
              if (JSON.stringify(said(build)) !== JSON.stringify([report])) {
                problems.push(
                  `${build} (${fate}): kept ${JSON.stringify(said(build))}, not its report once`,
                );
              }
              if (fate === "end" && !endedCaughtUp.some((each) => each.build === build)) {
                problems.push(
                  `${build} (end): not kept by the catch-up, before the host said it again`,
                );
              }
            } else if (fate === "cancel") {
              if (!endedCaughtUp.some((each) => each.build === build)) {
                problems.push(
                  `${build} (cancel): not kept by the catch-up, before the host said it again`,
                );
              }

              if (JSON.stringify(said(build)) !== JSON.stringify(["canceled by person"])) {
                problems.push(
                  `${build} (cancel): kept ${JSON.stringify(said(build))}, not one cancel by a person`,
                );
              }
            } else if (fate === "run") {
              if (said(build).length > 0 || seen.settledTags[index] !== "Running") {
                problems.push(
                  `${build} (run): ${seen.settledTags[index]} with ${said(build).length} endings kept`,
                );
              }
            } else {
              // Not running at close: whatever the host says of it now, CI keeps nothing more.
              const before = endedBefore.filter((each) => each.build === build).length;

              if (said(build).length !== before) {
                problems.push(
                  `${build} (${seen.atClose[index]} at close): ${said(build).length} endings, ${before} before`,
                );
              }
            }
          }

          for (const stranger of seen.strangers) {
            if (
              factsIn(seen.after).some(({ fact }) => "build" in fact && fact.build === stranger)
            ) {
              problems.push(`${stranger}: a build CI never asked for is on record`);
            }
          }

          if (scene.extras && Option.isNone(seen.hostEndedWaiting)) {
            problems.push("(aw): no build waited at close");
          }

          const held = counted(foldEntries(seen.after, values));

          if (held.running !== Math.min(scene.raw.slots, held.running + held.waiting)) {
            problems.push(`a slot is free while ${held.waiting} wait (${held.running} running)`);
          }

          if (
            JSON.stringify(seen.numbers) !== JSON.stringify(endedAfter.map((_, index) => index + 1))
          ) {
            problems.push(
              `endings(none) gives ${seen.numbers.join(",")} for ${endedAfter.length} endings`,
            );
          }

          if (scene.endAll) {
            if (seen.fates.size > 0) {
              problems.push("nothing runs: a build still ran at close");
            }

            if (seen.calls.some((each) => each.call === "list")) {
              problems.push("nothing runs: the new layer asked the host to list");
            }
          }

          expect(problems.join("\n"), `${scene.label}`).toBe("");
        }

        expect([...reached].toSorted(), "every fate is reached").toEqual([
          "cancel",
          "end",
          "late",
          "run",
        ]);
      }),
    ),
  RUNS,
);
