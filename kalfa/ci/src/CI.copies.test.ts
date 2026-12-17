// C13, the two-copies law of the CI service: two real CI layers over one memory ledger and one memory host, the second copy's read made before the first
// copy's seat lands. It draws its whole class, the plan's (az) and (ba), through `CI.catchup.test-support.ts`. It runs in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Array as Arr, Effect } from "effect";

import { asBuildId, commitsFrom } from "./BuildHost.test-support.ts";
import { catchUpTexture, counted, factsIn } from "./CI.catchup.test-support.ts";
import { copiesRun, copiesScenes } from "./CI.copies.test-support.ts";
import { foldEntries } from "./CI.test-support.ts";
import { RUNS, withMicrotasks } from "./CI.world.test-support.ts";
import { Seated, toEntry } from "./Fact.ts";
import { startedValues } from "./Settings.test-support.ts";

// C13. Plant: (1) append Seated with no expected revision: (az) red. (2) on a conflict, append the same seat again at the new head without folding again:
// (az) red. (3) start a build when its seat append fails or conflicts: (az) red on the host's list. (4) drop the bound on conflicts
// in a row: (az) at bound 1 red.
it.effect.prop(
  "C13 two copies: two layers over one ledger and one host, the second copy's read made before the first copy's seat lands, the second copy's request at ci.conflicts 1 failing CiUnavailable with that RevisionConflict, never hold more running builds than ci.slots at any revision of the stream; the stale seat ends RevisionConflict and is never kept; every Seated either copy appended named the head it read; the same choice from both is one entry; the host's list holds each seated build once, and changes reported it running once",
  { drawn: catchUpTexture },
  ({ drawn }) =>
    withMicrotasks(
      Effect.gen(function* () {
        const commit = Arr.getUnsafe(commitsFrom(drawn.commits, 1), 0);

        for (const scene of copiesScenes(drawn)) {
          const values = yield* startedValues(scene.raw);
          const seen = yield* copiesRun(scene, values, commit);
          const problems: Array<string> = [];
          const facts = factsIn(seen.after);

          for (let revision = 1; revision <= seen.after.length; revision += 1) {
            const { running } = counted(foldEntries(seen.after.slice(0, revision), values));

            if (running > scene.raw.slots) {
              problems.push(`revision ${revision}: ${running} running in ${scene.raw.slots} slots`);
            }
          }

          const seated = facts.flatMap(({ fact }) => (fact._tag === "Seated" ? [fact.build] : []));
          const seats = seen.log.filter((each) => each.kind === "append" && each.type === "Seated");
          const seatId = toEntry(Seated.make({ build: asBuildId(seen.contested) })).id;

          for (const [index, each] of seats.entries()) {
            const resend = seats
              .slice(0, index)
              .some((earlier) => earlier.id === each.id && earlier.outcome === "kept");

            if (each.expected === undefined) {
              problems.push(`${each.id}: a seat appended with no expected revision`);
            } else if (each.outcome === "kept" && each.expected !== each.head && !resend) {
              problems.push(
                `${each.id}: kept at head ${each.head}, though it named ${each.expected}`,
              );
            } else if (each.outcome === "RevisionConflict" && each.expected >= each.head) {
              problems.push(
                `${each.id}: a conflict at head ${each.head} for expected ${each.expected}`,
              );
            }
          }

          if (new Set(seated).size !== seated.length) {
            problems.push(`a build is seated twice: ${seated.join(",")}`);
          }

          const onHost = seen.hostAfter.map((each) => each.build).toSorted();

          if (JSON.stringify(onHost) !== JSON.stringify(seated.toSorted())) {
            problems.push(
              `the host holds ${onHost.join(",")}, the stream seated ${seated.join(",")}`,
            );
          }

          for (const build of seated) {
            const reported = seen.changes.filter(
              (each) => each.build === build && each._tag === "HostRunning",
            ).length;

            if (reported !== 1) {
              problems.push(`${build}: changes reported it running ${reported} times`);
            }
          }

          if (scene.label === "(az) different choices") {
            const stale = seats.filter((each) => each.id === seatId);

            if (
              JSON.stringify(stale.map((each) => each.outcome)) !==
              JSON.stringify(["RevisionConflict"])
            ) {
              problems.push(
                `the stale seat ended ${stale.map((each) => each.outcome).join(",")}, not one RevisionConflict`,
              );
            }

            // At bound 1 the one conflict is the last the call takes: copy B's request fails, and its build waits on record.
            const answer =
              scene.raw.conflicts === 1 ? "CiUnavailable RevisionConflict" : seen.contested;

            if (seated.some((build) => build === seen.contested) || seen.answered !== answer) {
              problems.push(
                `the stale seat is on record, or its request answered ${seen.answered}, not ${answer}`,
              );
            }
          } else {
            const both = seats.filter((each) => each.id === seatId);

            if (both.length !== 2 || new Set(both.map((each) => each.expected)).size !== 1) {
              problems.push(
                `both copies did not seat ${seen.contested} at one head: ${JSON.stringify(both)}`,
              );
            }

            if (seated.filter((build) => build === seen.contested).length !== 1) {
              problems.push(`${seen.contested}: the same choice from both is not one entry`);
            }
          }

          expect(problems.join("\n"), scene.label).toBe("");
        }
      }),
    ),
  RUNS,
);
