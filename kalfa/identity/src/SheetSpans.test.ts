// T6, the sheet's spans: `Sheet.make` makes one span, `identity.sheet`, with the new sheet's key and nothing else; `Sheet.signer` and the sheet signer's `sign`
// make none; and a kept `added`'s submit span carries the revision the device read. It runs in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Exit, Result, Schema } from "effect";

import { sceneTexture } from "./History.test-support.ts";
import { between, SEED, watched } from "./Keys.test-support.ts";
import { Membership } from "./Membership.ts";
import { MembershipLog } from "./MembershipLog.ts";
import * as MemoryLog from "./MemoryLog.ts";
import { recoveryScene, signedR, validRecoveries } from "./Recovery.test-support.ts";
import { derivations, typed, wordsOf } from "./Sheet.test-support.ts";
import * as Sheet from "./Sheet.ts";

const texture = Arbitrary.all({
  scene: sceneTexture,
  t0: between(0, 1_000_000_000),
  drawn: derivations,
});

// T6. Plant: annotate `identity.sheet` with the label; leave out `seen` on the submit span.
it.effect.prop(
  "T6 span: Sheet.make makes one span, identity.sheet, with only kalfa.identity.key, the new sheet's key; Sheet.signer and the sheet signer's sign make none; and a kept added's submit span carries kalfa.identity.seen",
  { drawn: texture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const label = Schema.decodeSync(Sheet.Label)(drawn.drawn.label);
      const made = yield* watched(Sheet.make(label));

      if (Exit.isFailure(made.exit)) {
        return expect.fail("Sheet.make failed");
      }

      expect(
        made.spans.map((span) => span.name),
        "one span",
      ).toEqual(["identity.sheet"]);
      expect(
        Object.fromEntries(made.spans[0]?.attributes ?? []),
        "only the new sheet's key",
      ).toEqual({
        "kalfa.identity.key": made.exit.value.key,
      });

      const signing = yield* watched(
        Effect.gen(function* () {
          const signer = Sheet.signer(typed(wordsOf(drawn.drawn.entropy)), label);

          return Result.isSuccess(signer)
            ? yield* signer.success.sign(drawn.drawn.message)
            : new Uint8Array();
        }),
      );

      expect(
        signing.spans.map((span) => span.name),
        "Sheet.signer and sign make none",
      ).toEqual([]);

      const r = recoveryScene(drawn.scene, drawn.t0);
      const [valid] = validRecoveries(r);
      const move = valid?.move ?? expect.fail("a recovery");
      const { spans } = yield* watched(
        Effect.gen(function* () {
          const log = yield* MemoryLog.make;
          const membership = yield* Membership.make.pipe(Effect.provideService(MembershipLog, log));

          for (const signed of r.signed) {
            yield* membership.submit(signed);
          }

          return yield* membership.submit(signedR(r.ctx, move));
        }),
      );
      const last = spans.filter((span) => span.name === "identity.submit").at(-1);

      expect(last?.attributes.get("kalfa.identity.answer"), "the added was kept").toBe("kept");
      expect(last?.attributes.get("kalfa.identity.change"), "an added").toBe("added");
      expect(last?.attributes.get("kalfa.identity.seen"), "with the revision the device read").toBe(
        move.seen,
      );
    }),
  { arbitrary: { runs: 20, seed: SEED } },
);
