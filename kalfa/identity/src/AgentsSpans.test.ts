// T8 and X7, the spans of a summon and a leave, and no leak. T8: a kept `joined` and a kept `left` make `identity.submit` with the change's tag, its project and
// `kalfa.identity.agent`, the agent's id; a refused one carries its reason. X7: a `joined` and a `left`, kept and refused, put no signature in any form and
// no body in any span or refusal. They run in memory on every pull request.
import { inspect } from "node:util";

import { expect, it } from "@effect/vitest";
import { Cause, Effect, Exit, Predicate, type Tracer } from "effect";
import { Base64, Base64Url } from "effect/encoding";

import { agentScene, fresh, join, leave, signedW } from "./Agents.test-support.ts";
import { N, sceneTexture } from "./History.test-support.ts";
import { inviteTexture, V } from "./Invite.test-support.ts";
import { SEED, watched } from "./Keys.test-support.ts";
import { Membership } from "./Membership.ts";
import { MembershipLog } from "./MembershipLog.ts";
import * as MemoryLog from "./MemoryLog.ts";
import type * as Signed from "./Signed.ts";

const WHOLE = {
  depth: null,
  showHidden: true,
  breakLength: Infinity,
  maxArrayLength: null,
} as const;

/** The forms of a signature: as JSON writes its bytes, base64, base64url, hex, and its numbers as an array prints them. */
const byteForms = (found: Uint8Array): ReadonlyArray<string> => [
  JSON.stringify(found),
  Base64.encode(found),
  Base64Url.encode(found),
  Array.from(found, (each) => each.toString(16).padStart(2, "0")).join(""),
  Array.from(found).join(","),
  Array.from(found).join(", "),
];

/** Every way a program shows a thing as text. */
const displays = (thing: unknown): ReadonlyArray<string> => [
  String(thing),
  JSON.stringify(thing) ?? "",
  inspect(thing, WHOLE),
  inspect(thing, { ...WHOLE, customInspect: false }),
];

/** How a span ended, as an exporter would say it. */
const ending = (span: Tracer.Span): string => {
  const status = span.status;

  if (!Predicate.hasProperty(status, "exit")) {
    return "started";
  }

  const exit = status.exit;

  return Exit.isFailure(exit)
    ? `${Cause.pretty(exit.cause)}\n${inspect(exit.cause, WHOLE)}`
    : "ended";
};

/** The text a span holds: its name, its attributes, its events and how it ended. */
const spanText = (span: Tracer.Span): string =>
  [
    span.name,
    ...[...span.attributes].map(
      ([key, value]) => `${key}=${Predicate.isString(value) ? value : inspect(value, WHOLE)}`,
    ),
    inspect(Predicate.hasProperty(span, "events") ? span.events : [], WHOLE),
    ending(span),
  ].join("\n");

/** The needles that some text holds, cut short so a report never prints one in full. */
const showsAny = (
  texts: ReadonlyArray<string>,
  needles: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  const squeeze = (text: string): string => text.replaceAll(/\s+/gu, "");
  const all = squeeze(texts.join("\u0000"));

  return needles
    .filter((needle) => needle !== "" && all.includes(squeeze(needle)))
    .map((needle) => needle.slice(0, 16));
};

/** What must never show: a signed value's signature in every form, and its body. */
const needlesOf = (signed: Signed.Signed): ReadonlyArray<string> => [
  ...byteForms(signed.signature),
  signed.body,
  JSON.stringify(signed.body).slice(1, -1),
];

/** The attributes of a submit span this law reads. */
const NAMES = ["answer", "change", "project", "agent", "reason"] as const;

const attributesOf = (span: Tracer.Span | undefined): ReadonlyArray<unknown> =>
  NAMES.map((name) => span?.attributes.get(`kalfa.identity.${name}`));

// T8. Plant: leave out `agent` for a `left` (its line is red).
// X7. Plant: annotate the submit span with the body (red).
it.effect.prop(
  "T8 and X7 agent spans: a kept joined's and a kept left's submit span carries the answer kept, the change's tag, its project and kalfa.identity.agent the agent's id, a refused left carries its reason, and for a joined and a left, kept and refused, no signature in any form and no body is in any span name, attribute, event or end, or in a refusal however it is shown",
  { scene: sceneTexture, time: inviteTexture },
  ({ scene, time }) =>
    Effect.gen(function* () {
      const a = agentScene(scene, time.t0);
      const { ctx } = a;
      const named = fresh(ctx, "sp", 0);
      const never = fresh(ctx, "nv", 1);
      const cases = [
        {
          note: "a kept joined",
          signed: signedW(ctx, join(N.D, named.id, named.name)),
          expected: ["kept", "joined", ctx.project, named.id, undefined],
        },
        {
          note: "a kept left",
          signed: signedW(ctx, leave(N.L, named.id)),
          expected: ["kept", "left", ctx.project, named.id, undefined],
        },
        {
          note: "a left of an id never joined",
          signed: signedW(ctx, leave(N.D, never.id)),
          expected: ["refused", "left", ctx.project, never.id, "UnknownAgent"],
        },
        {
          note: "a left by the other human",
          signed: signedW(ctx, leave(V.L2, a.s.here.id)),
          expected: ["refused", "left", ctx.project, a.s.here.id, "OtherHuman"],
        },
        {
          note: "a joined of a name taken",
          signed: signedW(ctx, join(N.D, never.id, a.s.here.name)),
          expected: ["refused", "joined", ctx.project, never.id, "NameTaken"],
        },
      ] as const;
      const printed: Array<string> = [];
      const needles = cases.flatMap(({ signed }) => needlesOf(signed));

      const run = yield* watched(
        Effect.gen(function* () {
          const log = yield* MemoryLog.make;
          const membership = yield* Membership.make.pipe(Effect.provideService(MembershipLog, log));

          for (const signed of a.signed) {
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
        expect(attributesOf(submits[index]), `T8: ${note}`).toEqual(expected);
      }

      expect(showsAny(printed, needles), "X7: no signature or body, anywhere").toEqual([]);
    }),
  { arbitrary: { runs: 5, seed: SEED } },
);
