// T2, the span: `make` makes one span, `identity.sign`, with the change's tag, the project and the key, and the signer's own span is its child; `Project.created` and `apply` make none. It runs in
// memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Effect, Exit, Option, Result } from "effect";
import {
  changesFor,
  contextFor,
  createdSigned,
  finalFixture,
  N,
  sceneTexture,
  signedMove,
} from "./History.test-support.ts";
import { SEED, watched } from "./Keys.test-support.ts";
import { Project } from "./Project.ts";
import * as Signed from "./Signed.ts";

// T2. Plant: name the span `identity.make`; leave out the project attribute; leave out the key attribute; make the span in `Project.apply` too; end the span outside the signer's span.
it.effect.prop(
  "T2 span: make makes one span, identity.sign, with the change's tag, the project and the signer's key as attributes, the signer's span is its child, and creating and applying make none",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.gen(function* () {
      const ctx = contextFor(scene);
      const pair = ctx.world(N.D);

      for (const change of changesFor(scene)) {
        // The signer makes a span of its own, as Secrets' sign does.
        const signer: Signed.Signer<never, never> = {
          key: pair.key,
          sign: (bytes) => pair.sign(bytes).pipe(Effect.withSpan("signer.sign")),
        };

        const { exit, spans } = yield* watched(Signed.make(change, signer));
        const ours = spans.filter((span) => span.name === "identity.sign");
        const theirs = spans.filter((span) => span.name === "signer.sign");

        expect(Exit.isSuccess(exit), `${change._tag}: it signs`).toBe(true);
        expect(
          spans.map((span) => span.name).toSorted(),
          `${change._tag}: its span and the signer's, and no other`,
        ).toEqual(["identity.sign", "signer.sign"]);

        const span = ours[0];

        expect(span?.attributes.get("kalfa.identity.change"), `${change._tag}: the tag of the change`).toBe(
          change._tag,
        );
        expect(span?.attributes.get("kalfa.identity.project"), `${change._tag}: the project`).toBe(ctx.project);
        expect(span?.attributes.get("kalfa.identity.key"), `${change._tag}: the signer's key`).toBe(pair.key);
        expect([...(span?.attributes.keys() ?? [])].toSorted(), `${change._tag}: these three and no other`).toEqual([
          "kalfa.identity.change",
          "kalfa.identity.key",
          "kalfa.identity.project",
        ]);
        expect(
          theirs[0]?.parent.pipe(Option.map((parent) => parent.spanId)),
          `${change._tag}: the signer's span is the child of ours`,
        ).toEqual(Option.map(Option.fromNullishOr(span), (found) => found.spanId));
      }

      // Creating and applying are plain calls: no span, and no Effect to put one in.
      const fixture = finalFixture(scene);

      const { spans } = yield* watched(
        Effect.sync(() => {
          const created = Project.created(createdSigned(ctx));

          const applied = fixture.project.apply(
            signedMove(ctx, { _: "grant", signer: N.D, target: 300, kind: "window" }),
          );

          return [Result.isSuccess(created), Result.isSuccess(applied)];
        }),
      );

      expect(spans.length, "Project.created and apply make no span").toBe(0);
    }),
  { arbitrary: { runs: 20, seed: SEED } },
);
