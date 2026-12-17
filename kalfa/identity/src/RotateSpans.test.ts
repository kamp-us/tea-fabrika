// T7 and X6, the rotate's spans and no leak. T7: a kept `rotated`'s submit span carries the change, the next key and the key it replaces. X6: the next key's
// signature over a `rotated`, in any form, its body and the stamp's JSON are in no span and no refusal, whether a rotate is signed, applied and submitted with
// its stamp, or a rotate of each refused class is applied. They run in memory on every pull request.
import { inspect } from "node:util";

import { expect, it } from "@effect/vitest";
import { Arbitrary, Cause, Effect, Exit, Predicate, Result, type Tracer } from "effect";
import { Base64, Base64Url } from "effect/encoding";

import * as Change from "./Change.ts";
import { sceneTexture } from "./History.test-support.ts";
import { Kept } from "./Kept.ts";
import { between, SEED, watched } from "./Keys.test-support.ts";
import { Membership } from "./Membership.ts";
import { MembershipLog } from "./MembershipLog.ts";
import * as MemoryLog from "./MemoryLog.ts";
import {
  keptX,
  knownSignerProbes,
  rotateProbes,
  rotateScene,
  senderOf,
  T,
  tryX,
  validRotates,
} from "./Rotate.test-support.ts";
import * as Signed from "./Signed.ts";

const texture = Arbitrary.all({ scene: sceneTexture, t0: between(0, 1_000_000_000) });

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

/** What must never show: a kept value's signature in every form, its body, and its stamp's JSON. */
const needlesOf = (kept: Kept): ReadonlyArray<string> => [
  ...byteForms(kept.signed.signature),
  kept.signed.body,
  JSON.stringify(kept.signed.body).slice(1, -1),
  ...(kept.sentBy === undefined ? [] : [JSON.stringify(kept.sentBy)]),
];

// T7. Plant: leave out `replaces` on the submit span.
// X6. Plant: annotate the submit span with the signature; annotate it with the stamp.
it.effect.prop(
  "T7 and X6 rotate spans: a kept rotated's submit span carries kalfa.identity.change rotated, kalfa.identity.key the next key and kalfa.identity.replaces the old key; and for a rotate signed, applied and submitted with its stamp, and a rotate of each refused class applied, the next key's signature in any form, the body and the stamp's JSON are in no span name, attribute, event or end, and in no refusal however it is shown",
  { drawn: texture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const s = rotateScene(drawn.scene, drawn.t0);
      const { ctx } = s;
      const printed: Array<string> = [];
      const needles: Array<string> = [];
      const record = (run: {
        readonly spans: ReadonlyArray<Tracer.Span>;
        readonly logs: ReadonlyArray<string>;
      }) => printed.push(...run.spans.map(spanText), ...run.logs);
      const [valid] = validRotates(s);
      const move = valid?.move ?? expect.fail("a rotate");
      const stamp = senderOf(ctx, move.stamp ?? expect.fail("a stamp"));
      const next = ctx.world(move.next);

      // A rotate signed by the next key through `Signed.make`, applied, then submitted with its stamp through a service.
      const signing = yield* watched(
        Signed.make(
          Change.Rotated.make({
            project: ctx.project,
            key: ctx.world(move.key).key,
            next: next.key,
          }),
          next,
        ),
      );
      record(signing);

      if (Exit.isFailure(signing.exit)) {
        return expect.fail("the rotate was not signed");
      }

      const rotated = signing.exit.value;
      const kept = new Kept({ signed: rotated, keptAt: s.at, sentBy: stamp });
      needles.push(...needlesOf(kept));

      const applied = yield* watched(Effect.sync(() => s.project.apply(kept)));
      record(applied);

      expect(
        Exit.isSuccess(applied.exit) && Result.isSuccess(applied.exit.value),
        "the rotate is applied",
      ).toBe(true);

      const submitted = yield* watched(
        Effect.gen(function* () {
          const log = yield* MemoryLog.make;
          const membership = yield* Membership.make.pipe(Effect.provideService(MembershipLog, log));

          for (const signed of s.signed) {
            yield* membership.submit(signed);
          }

          return yield* membership.submit(rotated, stamp);
        }),
      );
      record(submitted);

      const last = submitted.spans.filter((span) => span.name === "identity.submit").at(-1);

      expect(
        ["answer", "change", "key", "replaces"].map((name) =>
          last?.attributes.get(`kalfa.identity.${name}`),
        ),
        "T7: the submit span of a kept rotate",
      ).toEqual(["kept", "rotated", next.key, ctx.world(T.W).key]);

      // Each class of (o2) and (o3), applied to the scene.
      const probes = [...rotateProbes(s), ...knownSignerProbes(s)];

      for (const probe of probes) {
        needles.push(...needlesOf(keptX(ctx, probe.move, s.at)));

        const { exit, spans, logs } = yield* watched(
          Effect.sync(() => tryX(probe.base, probe.move)),
        );
        record({ spans, logs });

        if (Exit.isSuccess(exit) && Result.isFailure(exit.value)) {
          const error = exit.value.failure;
          printed.push(...displays(error), error.message, Cause.pretty(Cause.fail(error)));
        } else {
          return expect.fail(`${probe.note} was not refused`);
        }
      }

      expect(printed.length > probes.length, "the flows printed what the law looks through").toBe(
        true,
      );
      expect(showsAny(printed, needles), "no signature, body or stamp, anywhere").toEqual([]);
    }),
  { arbitrary: { runs: 10, seed: SEED } },
);
