// LG5, the Ledger's refusals: an admission's no is a refusal of the change, kept nowhere; an entry too big or bad is Identity's bug and dies; an id met
// again reads once to tell a lost race from a clash. It runs in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { RemoteLedger, Settings } from "@kalfa/ledger";
import {
  Cause,
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Predicate,
  Result,
  Schema,
} from "effect";
import { TestClock } from "effect/testing";

import {
  createdSigned,
  modelCreated,
  sceneTexture,
  signedMove,
  submittedFor,
  validGrants,
} from "./History.test-support.ts";
import { Held } from "./internal/held.ts";
import { Kept } from "./Kept.ts";
import { SEED } from "./Keys.test-support.ts";
import {
  doorStep,
  identityLedger,
  ledgerWith,
  logOverStub,
  streamOf,
  stubRemote,
  type Undoing,
} from "./Ledger.test-support.ts";
import { defectMessage } from "./Log.test-support.ts";
import { Membership } from "./Membership.ts";
import * as MembershipLedger from "./MembershipLedger.ts";
import { MembershipLog } from "./MembershipLog.ts";

/** A Membership over a new log on a built ledger, and the log. */
const serviceOn = (
  ledger: Context.Context<RemoteLedger>,
  wrap: (log: MembershipLog["Service"]) => MembershipLog["Service"] = (log) => log,
) =>
  Effect.gen(function* () {
    const built = yield* Layer.build(
      MembershipLedger.layer.pipe(Layer.provide(Layer.succeedContext(ledger))),
    );
    const log = wrap(Context.get(built, MembershipLog));

    return yield* Membership.make.pipe(Effect.provideService(MembershipLog, log));
  });

/** The typed failure of an exit, or undefined. */
const failureOf = <A, E>(exit: Exit.Exit<A, E>): E | undefined =>
  Exit.isFailure(exit) ? Result.getOrUndefined(Cause.findError(exit.cause)) : undefined;

// LG5. Plant: `AdmissionRefused` dies; `TooBig` answered as `IdentityUnavailable`; `IdReused` always `RevisionConflict` (the stub loops 8 times, not the defect);
// a `Placed` at another revision answered as it is (the race with 1 or 2 kept between dies).
it.effect.prop(
  "LG5 the Ledger's refusals: an admission's no is ChangeRefused NotAdmitted that keeps nothing, leaves view the very value and lands nothing; TooBig and BadEntry die naming their part; IdReused, or a resend placed 2 or more past the head read, reads again and answers the first revision, at one millisecond and at two; with the head still it dies at once naming the id",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.gen(function* () {
      const { ctx, items } = submittedFor(scene);
      const created = createdSigned(ctx);
      const grants = validGrants(modelCreated, 3, scene.picks[0] ?? 0).map((move) =>
        signedMove(ctx, move),
      );
      const values = [created, ...grants, ...items.slice(1).map((item) => item.signed)];

      // (u1): a test admission after Identity's undoes every third value the door keeps, the first grant among them.
      const control: Undoing = { refuse: () => false };
      const undoLedger = yield* Layer.build(ledgerWith(control));
      const remote = Context.get(undoLedger, RemoteLedger);
      const membership = yield* serviceOn(undoLedger);
      let held = Held.empty;
      let kept = 0;

      for (const [index, signed] of values.entries()) {
        const [answer, next] = doorStep(held, new Kept({ signed, keptAt: 0 }));
        const undo = answer === "kept" && kept % 3 === 1;
        const before = yield* membership.view;
        const length = (yield* streamOf(remote)).length;

        control.refuse = () => undo;
        const exit = yield* Effect.exit(membership.submit(signed));
        control.refuse = () => false;

        if (answer === "kept") {
          kept += 1;
        }

        if (!undo) {
          held = answer === "kept" ? next : held;
          continue;
        }

        const failure = failureOf(exit);

        expect(
          Predicate.isTagged(failure, "ChangeRefused") && failure.reason,
          `value ${index}: NotAdmitted`,
        ).toBe("NotAdmitted");
        expect(
          Option.getOrUndefined(yield* membership.view),
          `value ${index}: view is the very value`,
        ).toBe(Option.getOrUndefined(before));
        expect((yield* streamOf(remote)).length, `value ${index}: nothing kept`).toBe(length);
      }

      expect(
        Option.map(yield* membership.view, (project) => project.revision),
        "the service holds the door's project",
      ).toEqual(Option.map(held.project, (project) => project.revision));

      // (big): a ledger whose size limit is 200 bytes.
      const small = yield* Layer.build(
        identityLedger(Schema.decodeUnknownSync(Settings)({ limits: { bytes: 200 } })),
      );
      const tooBig = yield* Effect.exit((yield* serviceOn(small)).submit(created));

      expect(defectMessage(tooBig), "TooBig dies naming the limit").toMatch(/200/u);

      // (stub): BadEntry dies naming its part; IdReused with the head still dies at once, naming the id.
      for (const answer of ["BadEntry", "IdReused"] as const) {
        const counted = { appends: 0 };
        const stub = yield* Layer.build(logOverStub((inner) => stubRemote(inner, answer, counted)));
        const service = yield* Membership.make.pipe(
          Effect.provideService(MembershipLog, Context.get(stub, MembershipLog)),
        );
        const exit = yield* Effect.exit(service.submit(created));

        expect(defectMessage(exit), `${answer}: dies naming its part`).toMatch(
          answer === "BadEntry" ? /body/u : new RegExp(MembershipLedger.entryId(created), "u"),
        );
        expect(counted.appends, `${answer}: one append, no retry`).toBe(1);
      }

      // (race): two services over two logs on one ledger send one change G; the second read the head before the first kept it. The first may keep 0 to 2
      // other grants before G, so the second's resend lands at its first revision, 2 or more past the head the second read.
      const moves = validGrants(modelCreated, 3, scene.picks[1] ?? 0).map((move) =>
        signedMove(ctx, move),
      );
      const grant = moves[2];

      if (grant === undefined) {
        return expect.fail("three valid grants");
      }

      const races = [
        { apart: 0, before: 0 },
        { apart: 1, before: 0 },
        { apart: 0, before: 1 },
        { apart: 0, before: 2 },
      ];

      for (const { apart, before } of races) {
        const ledger = yield* Layer.build(identityLedger());
        const a = yield* serviceOn(ledger);
        const gate = yield* Deferred.make<void>();
        const meeting = { armed: false, reached: false };
        const b = yield* serviceOn(ledger, (log) =>
          MembershipLog.of({
            ...log,
            read: (after) =>
              log.read(after).pipe(
                Effect.tap(() =>
                  Effect.suspend(() => {
                    if (!meeting.armed) {
                      return Effect.void;
                    }

                    meeting.armed = false;
                    meeting.reached = true;

                    return Deferred.await(gate);
                  }),
                ),
              ),
          }),
        );

        yield* a.submit(created);
        yield* b.view;
        meeting.armed = true;
        const second = yield* b.submit(grant).pipe(Effect.forkChild({ startImmediately: true }));

        while (!meeting.reached) {
          yield* Effect.yieldNow;
        }

        for (const other of moves.slice(0, before)) {
          yield* a.submit(other);
        }

        const first = yield* a.submit(grant);

        yield* TestClock.adjust(apart);
        yield* Deferred.succeed(gate, undefined);

        const label = `${apart} ms apart, ${before} kept between`;

        expect(yield* Fiber.join(second), `${label}: the second answers the first revision`).toBe(
          first,
        );
        expect(
          (yield* streamOf(Context.get(ledger, RemoteLedger))).length,
          `${label}: kept once`,
        ).toBe(2 + before);
      }

      expect(kept > 1, "an undone append is reached").toBe(true);
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 50, seed: SEED }, timeout: 120_000 },
);
