// Ticket 3504, kalfa/cli, fix round 1: `route` (internal/copy.ts), what `kalfa` does with the copy `decide` chose.
// What the code does, as this law holds it to: this copy runs the work once and starts nothing; the nearest copy is
// started and this copy does none of the work; a nearest copy that names no `kalfa` bin is one `kalfa: warning:` line on
// standard error, and then this copy runs the work once and starts nothing.
import { expect, it } from "@effect/vitest";
import { Effect, Ref } from "effect";

import { foundOf, Handoff, run } from "./copy.run.test-support.ts";
import { Facts, given } from "./copy.test-support.ts";
import { decide, route } from "./internal/copy.ts";

const check = { arbitrary: { seed: 119120, runs: 100 } };

// D5. Plants: run this copy's work on a `broken` choice without the warning line: red on the line; leave the warning out
// of standard error (print it to standard output): red on both streams; run the work as well as the other copy on a
// deferred choice: red on the count.
it.effect.prop(
  "D5: route runs this copy's work once and starts nothing for here, warns on standard error and then runs it once for a copy with no kalfa bin, and starts the other copy and does none of the work for a copy with one",
  { facts: Facts, handoff: Handoff },
  ({ facts, handoff }) =>
    Effect.gen(function* () {
      const decision = decide(given(facts));
      const worked = yield* Ref.make(0);
      const work = Effect.as(
        Ref.update(worked, (n) => n + 1),
        "ran here" as const,
      );

      const ran = yield* run(
        route(decision, { args: handoff.args, found: foundOf(handoff), here: work }),
        {
          there: true,
          ending: 0,
        },
      );

      const count = yield* Ref.get(worked);

      switch (decision._tag) {
        case "here": {
          expect(count).toBe(1);
          expect(ran.value).toBe("ran here");
          expect(ran.spawned).toEqual([]);
          expect(ran.stderr).toEqual([]);
          expect(ran.stdout).toEqual([]);

          break;
        }
        case "broken": {
          expect(count).toBe(1);
          expect(ran.value).toBe("ran here");
          expect(ran.spawned).toEqual([]);
          expect(ran.stdout).toEqual([]);
          expect(ran.stderr).toHaveLength(1);
          expect(ran.stderr[0]).toMatch(/^kalfa: warning: [^\n]+$/u);

          break;
        }
        case "defer": {
          expect(count).toBe(0);
          expect(ran.spawned).toHaveLength(1);
          expect(ran.value).toBe(0);

          break;
        }
      }
    }),
  check,
);
