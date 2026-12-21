import { expect, it } from "@effect/vitest";
import { Effect, Exit, Option, Result } from "effect";

import { byteForms, displays, showsAny, spanText } from "./Accounts.test-support.ts";
import { Membership, Presence, Signed } from "./index.ts";
import { watched } from "./Keys.test-support.ts";
import * as Memory from "./MemoryLog.ts";
import { draw, proof, settings } from "./Presence.test-support.ts";

it.effect.prop(
  "P9 sign and submit trace safe grant facts and pure checks expose no assertion",
  draw,
  ({ scene, text, count }) =>
    Effect.gen(function* () {
      const { ctx, project, device, first, message, assertion, signed } = proof(scene, text, count);
      const membership = yield* Membership.make;
      yield* membership.submit(first);
      const observed = yield* watched(
        Effect.gen(function* () {
          const grant = yield* Signed.make(device.grant, ctx.world(0));
          yield* membership.submit(grant);

          expect(Result.isSuccess(Presence.check(project, assertion, message))).toBe(true);
          return Option.getOrThrow(
            Result.getFailure(Presence.check(project, { ...assertion, signature: "AA" }, message)),
          );
        }),
      );
      if (Exit.isFailure(observed.exit)) return expect.fail("grant submitted");
      const spans = observed.spans.filter((span) => span.name.startsWith("identity."));
      expect(spans.map((span) => span.name)).toEqual(["identity.sign", "identity.submit"]);
      for (const span of spans) {
        expect(span.attributes.get("kalfa.identity.change")).toBe("granted");
        expect(span.attributes.get("kalfa.identity.key")).toBe(ctx.world(0).key);
        expect(span.attributes.get("kalfa.identity.project")).toBe(ctx.project);
      }
      const printed = [
        ...observed.spans.map(spanText),
        ...observed.logs,
        ...displays(observed.exit.value),
      ];
      const needles = [
        signed.body,
        device.key,
        message.body,
        ...byteForms(signed.signature),
        ...Object.values(assertion).flatMap((field) =>
          byteForms(new Uint8Array(Buffer.from(field, "base64url"))),
        ),
      ];
      expect(showsAny(printed, needles)).toEqual([]);
    }).pipe(Effect.provide(Memory.layer)),
  settings,
);
