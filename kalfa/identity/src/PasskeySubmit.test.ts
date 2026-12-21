import { expect, it } from "@effect/vitest";
import { RemoteLedger } from "@kalfa/ledger";
import { Effect, Layer, Option } from "effect";

import { kept, signText } from "./History.test-support.ts";
import { Change, Membership, Revision } from "./index.ts";
import { identityLedger, rawAppend } from "./Ledger.test-support.ts";
import * as Ledger from "./MembershipLedger.ts";
import * as Memory from "./MemoryLog.ts";
import { credential, draw, proof, settings } from "./Presence.test-support.ts";

it.effect.prop(
  "P4 memory and Ledger replay a grant, refuse replacements and preserve the original resend revision",
  draw,
  ({ scene, text, count }) =>
    Effect.gen(function* () {
      const { ctx, first, signed, project, device } = proof(scene, text, count);
      const other = credential(ctx.project, text + "!");
      const replacement = signText(Change.text(other.grant), ctx.world(0));
      const revoke = signText(
        Change.text(Change.Revoked.make({ project: ctx.project, key: device.key })),
        ctx.world(0),
      );
      const run = Effect.gen(function* () {
        const membership = yield* Membership.make;
        yield* membership.submit(first);
        expect(yield* membership.submit(signed)).toBe(Revision.make(2));
        expect(Option.getOrThrow(yield* (yield* Membership.make).view).keys).toEqual(project.keys);
        yield* membership.submit(revoke);
        const before = yield* membership.view;
        const error = yield* Effect.flip(membership.submit(replacement));
        expect(error.reason).toBe("PasskeyRequired");
        expect(yield* membership.view).toEqual(before);
        const replay = yield* Membership.make;
        expect(yield* replay.submit(signed)).toBe(2);
        expect(Option.getOrThrow(yield* replay.view).revision).toBe(3);
      });
      yield* run.pipe(Effect.provide(Memory.layer));
      yield* Effect.gen(function* () {
        yield* run;
        const remote = yield* RemoteLedger;
        expect((yield* Effect.flip(rawAppend(remote, kept(replacement))))._tag).toBe(
          "AdmissionRefused",
        );
      }).pipe(Effect.provide(Ledger.layer.pipe(Layer.provideMerge(identityLedger()))));
    }),
  settings,
);
