// T9 and X8, the spans of a link, and no leak. T9: a kept `linked` makes `identity.submit` with the change's tag, its project, its key,
// `kalfa.identity.site` and `kalfa.identity.account`, the account's number; a refused one carries its reason too. X8: a `linked`, kept and refused, puts no
// signature in any form and no body in any span, log line or refusal. They run in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Cause, Effect, Exit, type Tracer } from "effect";

import { byteForms, displays, showsAny, spanText } from "./Accounts.test-support.ts";
import { N, sceneTexture } from "./History.test-support.ts";
import { V } from "./Invite.test-support.ts";
import { SEED, watched } from "./Keys.test-support.ts";
import { link, linkScene, linkTexture, SITES, signedL } from "./Links.test-support.ts";
import { Membership } from "./Membership.ts";
import { MembershipLog } from "./MembershipLog.ts";
import * as MemoryLog from "./MemoryLog.ts";
import type * as Signed from "./Signed.ts";

/** What must never show: a signed value's signature in every form, and its body, whole, without its line feed, and as JSON writes it inside a string. */
const needlesOf = (signed: Signed.Signed): ReadonlyArray<string> => [
  ...byteForms(signed.signature),
  signed.body,
  signed.body.trimEnd(),
  JSON.stringify(signed.body).slice(1, -1),
];

/** The attributes of a submit span this law reads. */
const NAMES = ["answer", "change", "project", "key", "site", "account", "reason"] as const;

const attributesOf = (span: Tracer.Span | undefined): ReadonlyArray<unknown> =>
  NAMES.map((name) => span?.attributes.get(`kalfa.identity.${name}`));

// T9. Plant: leave out the site for a `linked` (every line is red).
// X8. Plant: annotate the submit span with the body (red).
it.effect.prop(
  "T9 and X8 link spans: a kept linked's submit span carries the answer kept, the change's tag, its project, its key, kalfa.identity.site and kalfa.identity.account the account's number, a refused one its reason too, and for a linked kept and refused no signature in any form and no body is in any span name, attribute, event or end, any log line, or a refusal however it is shown",
  { scene: sceneTexture, draw: linkTexture },
  ({ scene, draw }) =>
    Effect.gen(function* () {
      const s = linkScene(scene, draw);
      const { ctx } = s;
      const [, , Z] = s.drawn.ids;
      const key = (n: number) => ctx.world(n).key;
      const cases = [
        {
          note: "a kept linked",
          signed: signedL(ctx, link(N.D, SITES.slack, Z)),
          expected: ["kept", "linked", ctx.project, key(N.D), SITES.slack, Z, undefined],
        },
        {
          note: "a kept linked of h2, on github",
          signed: signedL(ctx, link(V.L2, SITES.github, Z)),
          expected: ["kept", "linked", ctx.project, key(V.L2), SITES.github, Z, undefined],
        },
        {
          note: "a linked of an account here",
          signed: signedL(ctx, link(N.L, SITES.github, s.X)),
          expected: ["refused", "linked", ctx.project, key(N.L), SITES.github, s.X, "AccountKnown"],
        },
        {
          note: "a linked on a site its human linked",
          signed: signedL(ctx, link(V.L2, s.drawn.long, s.X)),
          expected: ["refused", "linked", ctx.project, key(V.L2), s.drawn.long, s.X, "SiteLinked"],
        },
      ] as const;
      const printed: Array<string> = [];
      const needles = cases.flatMap(({ signed }) => needlesOf(signed));

      const run = yield* watched(
        Effect.gen(function* () {
          const log = yield* MemoryLog.make;
          const membership = yield* Membership.make.pipe(Effect.provideService(MembershipLog, log));

          for (const signed of s.signed) {
            yield* membership.submit(signed);
          }

          const answers: Array<Exit.Exit<unknown, unknown>> = [];

          for (const { signed } of cases) {
            answers.push(yield* Effect.exit(membership.submit(signed)));
          }

          return answers;
        }),
      );

      printed.push(...run.spans.map(spanText), ...run.logs);

      if (Exit.isFailure(run.exit)) {
        return expect.fail("the submits ran");
      }

      for (const exit of run.exit.value) {
        if (Exit.isFailure(exit)) {
          const error = Cause.squash(exit.cause);
          printed.push(...displays(error), Cause.pretty(exit.cause));
        }
      }

      const submits = run.spans
        .filter((span) => span.name === "identity.submit")
        .slice(-cases.length);

      for (const [index, { note, expected }] of cases.entries()) {
        expect(attributesOf(submits[index]), `T9: ${note}`).toEqual(expected);
      }

      expect(showsAny(printed, needles), "X8: no signature or body, anywhere").toEqual([]);
    }),
  { arbitrary: { runs: 5, seed: SEED } },
);
