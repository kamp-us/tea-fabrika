// M10 and M11, a recovery through `Membership` on the memory log, on `TestClock`: the owner's project is made with a sheet from `Sheet.make`, a new device
// types the words back, reads the project and submits an `added`. The classes run on the pure value in `Recovery.test.ts`; these show the words, a service
// and a log together. They run in memory on every pull request. They are not part of `/test`: the recovery rule is in the pure value, and a log only keeps
// what Membership kept.
import { expect, it } from "@effect/vitest";
import { Cause, Duration, Effect, Exit, Option, Predicate, Result, Schema } from "effect";
import { TestClock } from "effect/testing";

import * as Change from "./Change.ts";
import { contextFor, fixedScene, keysHeld } from "./History.test-support.ts";
import { Revision } from "./Ids.ts";
import { Origin, State } from "./Key.ts";
import { Membership } from "./Membership.ts";
import { MembershipLog } from "./MembershipLog.ts";
import * as MemoryLog from "./MemoryLog.ts";
import * as Sheet from "./Sheet.ts";
import * as Signed from "./Signed.ts";

const LABEL = Schema.decodeSync(Sheet.Label)("kalfa-test-recovery");

const D = 0;

const W = 3;

const L = 4;

const N = 500;

/** The owner's project, made with a sheet from `Sheet.make`, through a new service on the log in context. */
const start = (byte: number) =>
  Effect.gen(function* () {
    const log = yield* MembershipLog;
    const membership = yield* Membership.make;
    const ctx = contextFor(fixedScene(byte));
    const sheet = yield* Sheet.make(LABEL);
    const created = yield* Signed.make(
      Change.Created.make({
        project: ctx.project,
        human: ctx.human,
        device: ctx.world(D).key,
        sheet: sheet.key,
      }),
      ctx.world(D),
    );

    yield* membership.submit(created);

    const grant = (signer: number, target: number, kind: "window" | "human") =>
      Effect.flatMap(
        Signed.make(
          Change.Granted.make({ project: ctx.project, key: ctx.world(target).key, kind }),
          ctx.world(signer),
        ),
        membership.submit,
      );

    return { log, membership, ctx, sheet, grant };
  });

/** The words typed back on a new device: the signer they give. */
const typedBack = (sheet: Sheet.Sheet) => {
  const signer = Sheet.signer(sheet.words, LABEL);

  return Result.isSuccess(signer)
    ? signer.success
    : expect.fail(`the words were refused: ${signer.failure.reason}`);
};

const answered = (exit: Exit.Exit<Revision, unknown>): string =>
  Exit.isSuccess(exit)
    ? `revision ${exit.value}`
    : Option.match(Cause.findErrorOption(exit.cause), {
        onNone: () => "died",
        onSome: (error) =>
          Predicate.hasProperty(error, "reason") ? `refused ${String(error.reason)}` : "failed",
      });

// M10. Plant: append before `take` (the old words' KeyOut is kept in the log).
it.effect(
  "M10 scenario: a recovery through Membership: the words typed back on a new device sign an added, the device is in, the old keys out, the next sheet live, the same added sent again an hour later answers its first revision and the log does not grow, the old words used again for another device are KeyOut and keep nothing, and a new service over the same log views the same project",
  () =>
    // scenario: why not generated: the classes run on the pure value in B1 to B3; this shows the words, a service and a log together once.
    Effect.gen(function* () {
      const { log, membership, ctx, sheet, grant } = yield* start(71);

      yield* grant(D, W, "window");

      const old = typedBack(sheet);
      const read = Option.getOrUndefined(yield* membership.view) ?? expect.fail("a project");
      const next = yield* Sheet.make(LABEL);
      const added = yield* Signed.make(
        Change.Added.make({
          project: ctx.project,
          device: ctx.world(N).key,
          sheet: next.key,
          seen: read.revision,
        }),
        old,
      );
      const first = yield* membership.submit(added);
      const length = (yield* log.read(Revision.make(0))).length;
      const project = Option.getOrUndefined(yield* membership.view) ?? expect.fail("a project");
      const addedBy = Origin.cases.added.make({ addedBy: sheet.key });

      expect(first, "kept at the next revision").toBe(read.revision + 1);
      expect(
        project.keys.map((key) => [key.id, key.kind, key.origin._tag, key.state]),
        "the device in, the old keys out, the next sheet live",
      ).toEqual([
        [ctx.world(D).key, "human", "created", State.cases.recovered.make({ sheet: sheet.key })],
        [sheet.key, "recovery", "created", State.cases.spent.make({ device: ctx.world(N).key })],
        [ctx.world(W).key, "window", "granted", State.cases.recovered.make({ sheet: sheet.key })],
        [ctx.world(N).key, "human", addedBy._tag, State.cases.in.make({})],
        [next.key, "recovery", addedBy._tag, State.cases.in.make({})],
      ]);

      yield* TestClock.adjust(Duration.hours(1));

      expect(yield* membership.submit(added), "the added sent again an hour later").toBe(first);
      expect((yield* log.read(Revision.make(0))).length, "and the log does not grow").toBe(length);

      const reused = yield* Signed.make(
        Change.Added.make({
          project: ctx.project,
          device: ctx.world(N + 1).key,
          sheet: ctx.world(N + 2).key,
          seen: first,
        }),
        old,
      );

      expect(answered(yield* Effect.exit(membership.submit(reused))), "the old words again").toBe(
        "refused KeyOut",
      );
      expect((yield* log.read(Revision.make(0))).length, "keep nothing").toBe(length);

      const fresh = yield* Membership.make;
      const again = Option.getOrUndefined(yield* fresh.view);

      expect(
        again === undefined ? [] : keysHeld(again),
        "a new service views the same keys",
      ).toEqual(keysHeld(project));
    }).pipe(Effect.provide(MemoryLog.layer)),
);

// M11. Plant: drop the KeysChanged check (the first submit is kept).
it.effect(
  "M11 scenario: the race: a device reads at revision r, another key of that human submits a grant, the device's added with seen r is KeysChanged and keeps nothing, and read again and signed again it is kept",
  () =>
    // scenario: as M10.
    Effect.gen(function* () {
      const { log, membership, ctx, sheet, grant } = yield* start(72);

      yield* grant(D, L, "human");

      const old = typedBack(sheet);
      const next = yield* Sheet.make(LABEL);
      const signAt = (seen: Revision) =>
        Signed.make(
          Change.Added.make({
            project: ctx.project,
            device: ctx.world(N).key,
            sheet: next.key,
            seen,
          }),
          old,
        );
      const read = Option.getOrUndefined(yield* membership.view) ?? expect.fail("a project");

      yield* grant(L, W, "window");

      const length = (yield* log.read(Revision.make(0))).length;

      expect(
        answered(yield* Effect.exit(membership.submit(yield* signAt(read.revision)))),
        "seen before the grant",
      ).toBe("refused KeysChanged");
      expect((yield* log.read(Revision.make(0))).length, "nothing kept").toBe(length);

      const again = Option.getOrUndefined(yield* membership.view) ?? expect.fail("a project");

      expect(
        answered(yield* Effect.exit(membership.submit(yield* signAt(again.revision)))),
        "read again",
      ).toBe(`revision ${again.revision + 1}`);
    }).pipe(Effect.provide(MemoryLog.layer)),
);
