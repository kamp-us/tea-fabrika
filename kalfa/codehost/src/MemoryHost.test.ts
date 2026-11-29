// M1 and M2: the memory host. M1 is its own value and controls; M2 runs the shared laws of `/test` on it. They run in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Effect, Option, Result } from "effect";
import type * as ChangeRequest from "./ChangeRequest.ts";
import { byId, listing, plain, scene, SEED, worldFrom } from "./CodeHost.test-support.ts";
import * as CodeHostTest from "./CodeHostTest.ts";
import { HostRefused } from "./Errors.ts";
import * as MemoryHost from "./MemoryHost.ts";

const RUNS = { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 };

/** A host holding these change requests, built through `add`. */
const holding = (held: ReadonlyArray<ChangeRequest.ChangeRequest>): MemoryHost.Host =>
  held.reduce((host, each) => Result.getOrThrow(MemoryHost.add(host, each)), MemoryHost.empty);

/** The held change requests of a host as plain data, in order of number: what a host value shows. */
const shownBy = (host: MemoryHost.Host) =>
  [...host.changeRequests]
    .map(([, each]) => each)
    .toSorted(byId)
    .map(plain);

// M1. Plant: let `add` replace a held change request; let `change` add one that is not held; change the host's map in place, so a value read before an
// `update` shows the step.
it.effect.prop(
  "M1 the memory host: add of a held id and change of an id not held fail BadHost with their reason and change nothing, and a host value read before an update is unchanged after it",
  { drawn: scene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = worldFrom(drawn);
      const [first, ...rest] = world.held;
      const [extra] = listing(world, world.empty, 1, drawn.number);

      if (first === undefined || extra === undefined) {
        return yield* Effect.die("the world holds change requests");
      }

      const host = holding(world.held);

      const twice = MemoryHost.add(host, first);
      const unheld = MemoryHost.change(host, extra);

      expect(Result.isFailure(twice) ? twice.failure.reason : undefined, "add of a held id: held").toBe("held");
      expect(Result.isFailure(unheld) ? unheld.failure.reason : undefined, "change of an id not held: not held").toBe(
        "not held",
      );
      expect(shownBy(host), "and the host is what it was").toEqual(world.held.toSorted(byId).map(plain));
      expect(rest.length, "the world holds more than one").toBeGreaterThan(0);

      const added = MemoryHost.add(host, extra);

      expect(Result.isSuccess(added), "add of an id not held is a host").toBe(true);
      expect(shownBy(host), "adding to a value leaves the value as it was").toEqual(shownBy(holding(world.held)));

      // The failing reads are a value too: a step on it makes another and leaves the first as it was.
      const refused = MemoryHost.fail(host, "changeRequest", new HostRefused({}));

      expect([...host.failing], "a value before fail has no failing read").toEqual([]);
      expect(
        [...refused.failing].map(([name]) => name),
        "and the value after has one",
      ).toEqual(["changeRequest"]);
      expect([...MemoryHost.answer(refused, "changeRequest").failing], "answer takes it off").toEqual([]);
      expect(
        [...refused.failing].map(([name]) => name),
        "and leaves the value it was given",
      ).toEqual(["changeRequest"]);

      const seen = yield* Effect.gen(function* () {
        const controls = yield* MemoryHost.MemoryHost;
        const before = yield* controls.get;
        const shown = shownBy(before);

        yield* controls.update((each) => MemoryHost.add(each, extra));

        const failed = yield* Effect.result(controls.update((each) => MemoryHost.add(each, first)));
        const after = yield* controls.get;

        return { before, shown, failed, after, afterShown: shownBy(after) };
      }).pipe(Effect.provide(MemoryHost.layer(holding(world.held), world.settings)));

      expect(shownBy(seen.before), "a host value read before an update is unchanged after it").toEqual(seen.shown);
      expect(seen.afterShown.length, "the update added one").toBe(seen.shown.length + 1);
      expect(
        Result.isFailure(seen.failed) ? seen.failed.failure._tag : undefined,
        "a step that fails fails the update",
      ).toBe("BadHost");
      expect(shownBy(seen.after), "and changes nothing").toEqual(seen.afterShown);
    }),
  RUNS,
);

// M2. Plant: leave the suite call out of this file, so no C law runs and the tally below fails.
CodeHostTest.suite(
  "memory",
  {
    host: (held, settings) => MemoryHost.layer(holding(held), settings),
    change: (changeRequest) =>
      MemoryHost.MemoryHost.use((controls) => controls.update((host) => MemoryHost.change(host, changeRequest))).pipe(
        Effect.orDie,
      ),
    fail: (name, error) =>
      MemoryHost.MemoryHost.use((controls) =>
        controls.update((host) =>
          Result.succeed(
            Option.match(error, {
              onNone: () => MemoryHost.answer(host, name),
              onSome: (each) => MemoryHost.fail(host, name, each),
            }),
          ),
        ),
      ).pipe(Effect.orDie),
  },
  { runs: 100, timeout: 60_000 },
);

// Vitest runs the tests of a file in order, so this one runs after every law the suite call above made.
it("M2 scenario: the suite ran every law it holds to its end on the memory host", () => {
  // scenario: the suite's own tally; no generated input says which laws a suite names.
  expect(CodeHostTest.lawsRun("memory"), "every law of the shared suite ran to its end on /memory").toEqual(
    CodeHostTest.LAWS,
  );
});
