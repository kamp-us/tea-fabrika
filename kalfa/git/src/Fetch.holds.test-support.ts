// F21: a fetch cut short at every hold its subject has. One group of the laws of fetch: Fetch.test-support.ts's `suite` runs it second.

import { it, expect } from "@effect/vitest";
import { Arbitrary, Schema, Effect, Fiber, Option, Result, Duration } from "effect";
import { TestClock } from "effect/testing";

import {
  fetchCarrier,
  type Scenario,
  EMPTY,
  found,
  call,
  modelRefs,
  readBack,
} from "./Fetch.carrier.test-support.ts";
import { recorder, type Hold, type FetchSubject } from "./Fetch.subject.test-support.ts";
import { textureArb, refsModel } from "./History.test-support.ts";
import { settings, expectFailure } from "./Repository.test-support.ts";
import * as Repository from "./Repository.ts";
import { settle } from "./Settle.test-support.ts";
import type { Laws } from "./SharedChecks.test-support.ts";

/** A drawn remote limit in whole seconds, as F18 and F14 draw theirs. */
const remoteArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 3600 })),
);

// How long the law waits, in real time, for a cut call to end. It is the most a hung call costs, never a time the call is given: a call that ends
// ends the wait at once. The test clock cannot bound it, since the call's end is real file work (its fetch folder is removed from the disk), which no
// number of yields waits for.
const ENDS_WITHIN = "30 seconds";

/** Whether the fiber ended, waiting for it as long as it takes up to `ENDS_WITHIN` of real time. */
const endsSoon = <A, E>(fiber: Fiber.Fiber<A, E>): Effect.Effect<boolean> =>
  Effect.raceFirst(
    Effect.as(Fiber.await(fiber), true),
    TestClock.withLive(Effect.as(Effect.sleep(ENDS_WITHIN), false)),
  );

export const holds: Laws<FetchSubject> = (subject, run) => {
  // The call's end is waited for, never guessed: a cut call ends after its fetch folder is removed from the real disk, which no count of yields waits for, so (a) waits on the fiber itself.
  // Plant (F21): copy the commits into the store before the limit ends, as a finalizer, so a fetch that timed out before its read answered adds commits, red at (a);
  // run the stow inside the remote limit (`Effect.timeoutOrElse` around it), so a limit that fires after the listing or a rename answers TimedOut, red at (b) to (e) and
  // at (c) with a `.pack` and no `.idx`, garbage 1; drop the `pack.writeReverseIndex` pin, so no `.rev` is written, red on every git before 2.41 (the hold at (d) is never reached). F19 and F20 hold the rename order, not this law.
  it.effect.prop(
    "F21 cut short at every hold the subject has: before the read answers, the call fails TimedOut, each remote commit this repository lacked still reads NoSuchCommit and no pack file was added; at any hold inside or after the stow, the call answers the refs, every answered commit reads back, every pack the fetch added has its .pack, .rev and .idx, and git count-objects -v says garbage: 0; the carrier reached every hold its subject names",
    { texture: textureArb, remote: remoteArb },
    ({ texture, remote }) =>
      Effect.gen(function* () {
        const carrier = fetchCarrier(texture);

        // The remote limit is drawn, so the clock moves by the limit the repository holds and by no number the law knows.
        const scenario: Scenario = {
          ...carrier.scenarios.plain,
          local: EMPTY,
          settings: settings({ remote: `${remote} seconds` }),
        };

        const under = "refs/heads/main";
        const answered = refsModel(scenario.remote, under);
        const slot = yield* recorder(Option.none());
        const places: Array<Hold> = [];
        let named: ReadonlyArray<Hold> = [];

        // One fresh repository for each hold, since a fetch that answered has added what the next one would have added. The first seed says which holds there are.
        for (let at = 0; at === 0 || at < named.length; at += 1) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const seeded = yield* subject.seed(
                scenario.remote,
                scenario.local,
                scenario.settings,
              );
              named = seeded.holds;
              const hold = found(seeded.holds[at], "hold");
              const place = `the hold at ${hold}`;
              const before = yield* seeded.packs;

              const missing = yield* Effect.filter(
                seeded.remoteIds,
                (id) =>
                  Effect.map(Effect.result(seeded.repository.readCommit(id)), Result.isFailure),
                { concurrency: 1 },
              );

              expect(
                missing.length,
                `${place}: the repository lacks the remote's commits`,
              ).toBeGreaterThan(0);

              const gate = yield* seeded.hold(hold);
              const fiber = yield* Effect.forkDetach(
                Effect.result(call(seeded, seeded.named, under, slot.layer)),
              );

              const there = yield* Effect.raceFirst(
                Effect.as(gate.reached, true),
                Effect.as(Fiber.await(fiber), false),
              );

              expect(there, `${place}: the fetch reached it`).toBe(true);

              // The remote limit fires while the fetch waits.
              yield* settle;
              yield* TestClock.adjust(Duration.seconds(remote));
              yield* settle;

              if (hold === "read" || hold === "alternates") {
                expect(yield* endsSoon(fiber), `${place}: the call has ended`).toBe(true);
                const result = yield* Fiber.join(fiber);
                expect(Result.isFailure(result), `${place}: the call fails`).toBe(true);

                if (Result.isFailure(result)) {
                  expectFailure(result.failure, Repository.TimedOut, {}, place);
                }

                for (const id of missing) {
                  const read = yield* Effect.result(seeded.repository.readCommit(id));
                  expect(Result.isFailure(read), `${place}: ${id} is still missing`).toBe(true);

                  if (Result.isFailure(read)) {
                    expect(
                      Schema.is(Repository.NoSuchCommit)(read.failure),
                      `${place}: ${id} is NoSuchCommit`,
                    ).toBe(true);
                  }
                }

                expect(yield* seeded.packs, `${place}: no pack file was added`).toEqual(before);
              } else {
                expect(
                  fiber.pollUnsafe(),
                  `${place}: the stow is not cut by the limit`,
                ).toBeUndefined();
                yield* gate.open;
                const result = yield* Fiber.join(fiber);
                expect(Result.isSuccess(result), `${place}: the call answers`).toBe(true);

                if (Result.isSuccess(result)) {
                  expect(result.success, `${place}: the refs`).toEqual(modelRefs(seeded, answered));
                }

                yield* readBack(seeded, scenario, answered, place);

                const added = (yield* seeded.packs).filter(
                  (name) => !before.includes(name) && name.startsWith("pack-"),
                );

                for (const stem of new Set(added.map((name) => name.replace(/\.[^.]+$/, "")))) {
                  for (const kind of ["pack", "rev", "idx"]) {
                    expect(added, `${place}: ${stem} has its .${kind}`).toContain(
                      `${stem}.${kind}`,
                    );
                  }
                }

                expect(yield* seeded.garbage, `${place}: git counts no garbage`).toBe(0);
              }

              places.push(hold);
            }),
          );
        }

        expect(places, "the carrier reached every hold its subject names").toEqual(named);
      }),
    run,
  );
};
