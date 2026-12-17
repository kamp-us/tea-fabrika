// LK8, a resend of a link through `Membership` on the memory log: the same signed `linked` submitted twice answers the revision it was first kept at and is
// kept once, while a fresh `linked` of the same account by another key of the same human is AccountKnown. It runs in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Cause, Effect, Exit, Option, Predicate } from "effect";

import { N, sceneTexture } from "./History.test-support.ts";
import { Revision } from "./Ids.ts";
import { SEED } from "./Keys.test-support.ts";
import { drawnOf, link, linkFixture, linkTexture, signedL } from "./Links.test-support.ts";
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

// LK8. Plant: in `submit`, decide before the resend lookup (the second submit answers AccountKnown).
it.effect.prop(
  "LK8 the resend: a signed linked submitted twice answers the revision it was first kept at both times, the log is one longer, and a fresh linked of the same account by L, another key of the same human, is AccountKnown and keeps nothing",
  { scene: sceneTexture, draw: linkTexture },
  ({ scene, draw }) =>
    Effect.gen(function* () {
      const log = yield* MembershipLog;
      const membership = yield* Membership.make;
      const l = linkFixture(scene, draw.t0);
      const drawn = drawnOf(draw);
      const length = () => Effect.map(log.read(Revision.make(0)), (kept) => kept.length);

      for (const signed of l.signed) {
        yield* membership.submit(signed);
      }

      const [site] = drawn.sites;
      const [id] = drawn.ids;
      const linked = signedL(l.ctx, link(N.D, site, id));
      const before = yield* length();
      const first = yield* membership.submit(linked);

      expect(first, "kept at the next revision").toBe(before + 1);
      expect(answered(yield* Effect.exit(membership.submit(linked))), "the same linked again").toBe(
        `revision ${first}`,
      );
      expect(yield* length(), "the log is one longer").toBe(before + 1);
      expect(
        answered(yield* Effect.exit(membership.submit(signedL(l.ctx, link(N.L, site, id))))),
        "a fresh linked by L",
      ).toBe("refused AccountKnown");
      expect(yield* length(), "keeps nothing").toBe(before + 1);
    }).pipe(Effect.provide(MemoryLog.layer)),
  { arbitrary: { runs: 5, seed: SEED } },
);
