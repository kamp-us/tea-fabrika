// M14, a resend of a summon and of a leave through `Membership` on the memory log: the same signed `joined` and the same signed `left`, each submitted twice,
// answer the revision each was first kept at and are kept once, while a fresh `left` of the same agent is AgentLeft. It runs in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Cause, Effect, Exit, Option, Predicate } from "effect";

import { fresh, fromInvite, join, leave, signedW } from "./Agents.test-support.ts";
import { N, sceneTexture } from "./History.test-support.ts";
import { Revision } from "./Ids.ts";
import { inviteFixture } from "./Invite.test-support.ts";
import { SEED } from "./Keys.test-support.ts";
import { Membership } from "./Membership.ts";
import { MembershipLog } from "./MembershipLog.ts";
import * as MemoryLog from "./MemoryLog.ts";

const answered = (exit: Exit.Exit<Revision, unknown>): string =>
  Exit.isSuccess(exit)
    ? `revision ${exit.value}`
    : Option.match(Cause.findErrorOption(exit.cause), {
        onNone: () => "died",
        onSome: (error) =>
          Predicate.hasProperty(error, "reason") ? `refused ${String(error.reason)}` : "failed",
      });

// M14. Plant: in `submit`, decide before the resend lookup (the second left answers AgentLeft, the second joined AgentKnown).
it.effect.prop(
  "M14 the resend: a signed joined submitted twice, then a signed left submitted twice, each answer the revision they were first kept at, the log is one longer after each pair, and a fresh left of the same agent by another key of its human is AgentLeft and keeps nothing",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.gen(function* () {
      const log = yield* MembershipLog;
      const membership = yield* Membership.make;
      const a = fromInvite(inviteFixture(scene, 0));
      const length = () => Effect.map(log.read(Revision.make(0)), (kept) => kept.length);

      for (const signed of a.signed) {
        yield* membership.submit(signed);
      }

      const named = fresh(a.ctx, "rs", 0);
      const joined = signedW(a.ctx, join(N.D, named.id, named.name));
      const left = signedW(a.ctx, leave(N.D, named.id));

      for (const [note, signed] of [
        ["the joined", joined],
        ["the left", left],
      ] as const) {
        const before = yield* length();
        const first = yield* membership.submit(signed);

        expect(first, `${note}: kept at the next revision`).toBe(before + 1);
        expect(answered(yield* Effect.exit(membership.submit(signed))), `${note} again`).toBe(
          `revision ${first}`,
        );
        expect(yield* length(), `${note}: the log is one longer`).toBe(before + 1);
      }

      const before = yield* length();

      expect(
        answered(yield* Effect.exit(membership.submit(signedW(a.ctx, leave(N.L, named.id))))),
        "a fresh left by L",
      ).toBe("refused AgentLeft");
      expect(yield* length(), "keeps nothing").toBe(before);
    }).pipe(Effect.provide(MemoryLog.layer)),
  { arbitrary: { runs: 5, seed: SEED } },
);
