// X5, no leak of a sheet: the 12 words, their 16 bytes and the seed (the private key) are in no span, no refusal, no `Sheet`, no signer, no `Signed`, no `Kept`
// and no field of a project, as they are, as JSON writes them, base64, base64url, hex or a byte string's numbers. Sheets are made, typed back, refused, used
// for a recovery that is applied and submitted, and each class of refused recovery and new sheet is applied. It runs in memory on every pull request.
import { inspect } from "node:util";

import { expect, it } from "@effect/vitest";
import {
  Arbitrary,
  Cause,
  Effect,
  Exit,
  Predicate,
  Redacted,
  Result,
  Schema,
  type Tracer,
} from "effect";
import { Base64, Base64Url } from "effect/encoding";

import * as Change from "./Change.ts";
import { kept, sceneTexture } from "./History.test-support.ts";
import { Revision } from "./Ids.ts";
import * as KeptFile from "./Kept.ts";
import { between, SEED, utf8, watched } from "./Keys.test-support.ts";
import { Membership } from "./Membership.ts";
import { MembershipLog } from "./MembershipLog.ts";
import * as MemoryLog from "./MemoryLog.ts";
import { Project } from "./Project.ts";
import { newSheetProbes, R, recoveryProbes, recoveryScene, tryR } from "./Recovery.test-support.ts";
import {
  derivations,
  entropyOf,
  nodeSeed,
  refusals,
  typed,
  typedForms,
  wordsOf,
} from "./Sheet.test-support.ts";
import * as Sheet from "./Sheet.ts";
import * as Signed from "./Signed.ts";

const texture = Arbitrary.all({
  scene: sceneTexture,
  t0: between(0, 1_000_000_000),
  drawn: derivations,
});

const WHOLE = {
  depth: null,
  showHidden: true,
  breakLength: Infinity,
  maxArrayLength: null,
} as const;

/** The forms of a byte string: JSON's object of its numbers, base64, base64url, hex, and its numbers as an array prints them. */
const byteForms = (found: Uint8Array): ReadonlyArray<string> => [
  JSON.stringify(found),
  Base64.encode(found),
  Base64Url.encode(found),
  Array.from(found, (each) => each.toString(16).padStart(2, "0")).join(""),
  Array.from(found).join(","),
  Array.from(found).join(", "),
];

/** The forms of a text: as it is, as JSON writes it, and its UTF-8 bytes' forms. */
const textForms = (found: string): ReadonlyArray<string> => [
  found,
  JSON.stringify(found).slice(1, -1),
  ...byteForms(utf8(found)),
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

/** The needles that some text holds, cut short so a report never prints a secret in full. */
const showsAny = (
  texts: ReadonlyArray<string>,
  needles: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  const squeeze = (text: string): string => text.replaceAll(/\s+/gu, "");
  const all = squeeze(texts.join("\u0000"));

  return needles
    .filter((needle) => needle !== "" && all.includes(squeeze(needle)))
    .map((needle) => needle.slice(0, 12));
};

// X5. Plant: annotate `identity.sheet` with the words; keep `words` as a plain string; put the seed on the signer object.
it.effect.prop(
  "X5 leaks: no span, refusal, Sheet, signer, Signed, Kept or project holds a sheet's words, their bytes or its seed, in any form, whether a sheet is made, typed back, refused, used for a recovery that is applied and submitted, or a recovery or new sheet of each class is refused",
  { drawn: texture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const label = Schema.decodeSync(Sheet.Label)(drawn.drawn.label);
      const printed: Array<string> = [];
      const secrets: Array<{ readonly words: string; readonly entropy: Uint8Array }> = [];
      const record = (watchedRun: {
        readonly spans: ReadonlyArray<Tracer.Span>;
        readonly logs: ReadonlyArray<string>;
      }) => printed.push(...watchedRun.spans.map(spanText), ...watchedRun.logs);

      // Two sheets made: the one a recovery spends and the next.
      const made = yield* watched(Effect.all([Sheet.make(label), Sheet.make(label)]));
      record(made);

      if (Exit.isFailure(made.exit)) {
        return expect.fail("Sheet.make failed");
      }

      const [first, next] = made.exit.value;

      for (const sheet of [first, next]) {
        const words = Redacted.value(sheet.words);
        secrets.push({ words, entropy: entropyOf(words) });
        printed.push(...displays(sheet), ...displays([sheet]));
      }

      // Typed back: every form of (w1), and every refusal of (w2).
      const drawnWords = wordsOf(drawn.drawn.entropy);
      secrets.push({ words: drawnWords, entropy: drawn.drawn.entropy });

      const typedBack = yield* watched(
        Effect.sync(() => [
          ...typedForms(drawnWords).map(({ typed: text }) => Sheet.signer(typed(text), label)),
          ...refusals(drawn.drawn.entropy, drawn.drawn.entropy32, drawn.drawn.at).map(
            ({ typed: text }) => Sheet.signer(typed(text), label),
          ),
          Sheet.signer(first.words, label),
        ]),
      );
      record(typedBack);

      if (Exit.isFailure(typedBack.exit)) {
        return expect.fail("Sheet.signer threw");
      }

      let refused = 0;

      for (const answer of typedBack.exit.value) {
        if (Result.isFailure(answer)) {
          refused += 1;
          printed.push(
            ...displays(answer.failure),
            answer.failure.message,
            Cause.pretty(Cause.fail(answer.failure)),
          );
        } else {
          printed.push(...displays(answer.success));
        }
      }

      expect(refused, "every refusal of (w2)").toBe(7);

      // A recovery with the first sheet: a project made with it, the added signed, applied, then submitted through a service.
      const old = Sheet.signer(first.words, label);

      if (Result.isFailure(old)) {
        return expect.fail("the made words were refused");
      }

      const r = recoveryScene(drawn.scene, drawn.t0);
      const { ctx } = r;
      const createdSigned = yield* Signed.make(
        Change.Created.make({
          project: ctx.project,
          human: ctx.human,
          device: ctx.world(R.D).key,
          sheet: first.key,
        }),
        ctx.world(R.D),
      );
      const recovery = yield* watched(
        Signed.make(
          Change.Added.make({
            project: ctx.project,
            device: ctx.world(R.FRESH).key,
            sheet: next.key,
            seen: Revision.make(1),
          }),
          old.success,
        ),
      );
      record(recovery);

      if (Exit.isFailure(recovery.exit)) {
        return expect.fail("the recovery was not signed");
      }

      const recoverySigned = recovery.exit.value;
      const applied = yield* watched(
        Effect.sync(() =>
          Result.flatMap(Project.created(createdSigned), (project) =>
            project.apply(kept(recoverySigned)),
          ),
        ),
      );
      record(applied);

      if (Exit.isSuccess(applied.exit) && Result.isSuccess(applied.exit.value)) {
        const project = applied.exit.value.success;
        printed.push(...displays(project), ...project.keys.flatMap((key) => displays(key)));
      } else {
        return expect.fail("the recovery was refused");
      }

      printed.push(
        ...displays(recoverySigned),
        ...displays(kept(recoverySigned)),
        Schema.encodeSync(KeptFile.Json)(kept(recoverySigned)),
        Schema.encodeSync(Signed.Json)(recoverySigned),
      );

      const submitted = yield* watched(
        Effect.gen(function* () {
          const log = yield* MemoryLog.make;
          const membership = yield* Membership.make.pipe(Effect.provideService(MembershipLog, log));
          yield* membership.submit(createdSigned);
          yield* membership.submit(recoverySigned);

          return yield* log.read(Revision.make(0));
        }),
      );
      record(submitted);

      // Each class of (e2) and (j2), applied to the scene.
      for (const probe of [...recoveryProbes(r), ...newSheetProbes(r)]) {
        const { exit, spans, logs } = yield* watched(
          Effect.sync(() => tryR(probe.base, probe.move)),
        );
        record({ spans, logs });

        if (Exit.isSuccess(exit) && Result.isFailure(exit.value)) {
          const error = exit.value.failure;
          printed.push(...displays(error), error.message, Cause.pretty(Cause.fail(error)));
        }
      }

      const needles = secrets.flatMap(({ words, entropy }) => [
        ...textForms(words),
        ...byteForms(entropy),
        ...byteForms(nodeSeed(entropy, label)),
      ]);

      expect(printed.length > 100, "the flows printed what the law looks through").toBe(true);
      expect(showsAny(printed, needles), "no words, bytes or seed, anywhere").toEqual([]);
    }),
  { arbitrary: { runs: 50, seed: SEED } },
);
