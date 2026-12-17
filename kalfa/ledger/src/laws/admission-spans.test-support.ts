// The admission span and log laws (R12, R13).
import { describe, expect, it } from "@effect/vitest";
import { Array as Arr, Effect, Layer, Option, References } from "effect";

import {
  admittedSecret,
  admittedSecretTexture,
  admittedSpanTexture,
  admitting,
  BREAK_TYPE,
  broken,
  type Given,
  QUOTAS,
  quoting,
  recorder,
  type Rule,
  RuleTwo,
  STOP_TYPE,
} from "../Admissions.test-support.ts";
import { draw } from "../Draw.test-support.ts";
import type * as Errors from "../Errors.ts";
import {
  asId,
  attempt,
  failedWith,
  ledgerAttributes,
  settingsWithLimit,
  needles,
  recording,
  type Service,
  send,
  showsAny,
  spanText,
  answerKind,
  watching,
} from "../Ledger.test-support.ts";
import { Ledger, type Transaction } from "../Ledger.ts";
import type { AdmissionSubject } from "./admissions.test-support.ts";
import { type SuiteOptions, ROOMY, REQUESTS } from "./common.test-support.ts";
import { answerTexts } from "./stamp-kit.test-support.ts";

export const admissionSpans = <E>(
  name: string,
  subject: AdmissionSubject<E>,
  options: SuiteOptions,
): void => {
  const run = draw(options.runs, options.timeout);

  /** The subject's ledger under a list of admissions, with their layers. */
  const under = (rules: ReadonlyArray<Rule | Given>): Layer.Layer<Ledger, E> => {
    const made = admitting(rules, recorder());

    return subject.ledger(settingsWithLimit(ROOMY), made.tags).pipe(Layer.provide(made.layer));
  };

  describe(`${name}: the admission span and log laws of a Ledger`, () => {
    // Plant: make a span around the admissions (l); set the admission's key on every append span (l); count only the step's own appends in the batch count (l).
    it.effect.prop(
      "R12 spans: for (l), a refused append ends exactly one ledger.append span, failed, with error.type AdmissionRefused and kalfa.ledger.admission the key, and no answer, revision or position; a refused transaction's one ledger.transaction span has the same two; a broken call has error.type _OTHER; a kept or resent call has no kalfa.ledger.admission; no admission and no charge makes a span; and a kept transaction's messaging.batch.message_count counts its charges",
      { texture: admittedSpanTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const reason = `stop ${texture.word}`;
          const charge: Rule = {
            kind: "charge",
            quota: Arr.getUnsafe(QUOTAS, 0),
            limit: 1_000,
            reason: "full",
          };
          const rules: ReadonlyArray<Rule | Given> = [
            charge,
            { kind: "refuse", types: [STOP_TYPE], reason },
            {
              kind: "given",
              admission: broken("throws an Error", { ledger: undefined }, texture.word),
            },
          ];

          const entry = (type: string) => ({ type, body: { leaf: texture.leaf } });
          const step = (types: ReadonlyArray<string>, caught: boolean) => (tx: Transaction) =>
            types.map((type, at) => {
              const append = () => tx.append(REQUESTS, asId(`t-${type}-${at}`), entry(type));

              return caught ? attempt(append) : append();
            });

          const plain = Arr.replicate("T", texture.appends);

          const calls: ReadonlyArray<{
            readonly id: string;
            readonly span: string;
            readonly outcome: string;
            readonly call: (
              ledger: Service,
            ) => Effect.Effect<unknown, Errors.Refusal | Errors.Failure>;
            readonly attributes: Readonly<Record<string, unknown>>;
          }> = [
            {
              id: "a kept append",
              span: "ledger.append",
              outcome: "placed",
              call: (ledger) => send(ledger, REQUESTS, "k1", entry("T")),
              attributes: {
                "kalfa.ledger.answer": "placed",
                "kalfa.ledger.revision": 1,
                "kalfa.ledger.position": 2,
              },
            },
            {
              id: "a resent append",
              span: "ledger.append",
              outcome: "placed",
              call: (ledger) => send(ledger, REQUESTS, "k1", entry("T")),
              attributes: { "kalfa.ledger.answer": "resent" },
            },
            {
              id: "a refused append",
              span: "ledger.append",
              outcome: "AdmissionRefused",
              call: (ledger) => send(ledger, REQUESTS, "r1", entry(STOP_TYPE)),
              attributes: {
                "error.type": "AdmissionRefused",
                "kalfa.ledger.admission": RuleTwo.key,
              },
            },
            {
              id: "a broken append",
              span: "ledger.append",
              outcome: "defect",
              call: (ledger) => send(ledger, REQUESTS, "b1", entry(BREAK_TYPE)),
              attributes: { "error.type": "_OTHER" },
            },
            {
              id: "a kept transaction",
              span: "ledger.transaction",
              outcome: "ok",
              call: (ledger) => ledger.transaction(step(plain, false)),
              attributes: { "messaging.batch.message_count": 2 * texture.appends },
            },
            {
              id: "a refused transaction",
              span: "ledger.transaction",
              outcome: "AdmissionRefused",
              call: (ledger) => ledger.transaction(step([...plain, STOP_TYPE], false)),
              attributes: {
                "error.type": "AdmissionRefused",
                "kalfa.ledger.admission": RuleTwo.key,
              },
            },
            {
              id: "a refused transaction whose step caught it",
              span: "ledger.transaction",
              outcome: "AdmissionRefused",
              call: (ledger) => ledger.transaction(step([STOP_TYPE, ...plain], true)),
              attributes: {
                "error.type": "AdmissionRefused",
                "kalfa.ledger.admission": RuleTwo.key,
              },
            },
            {
              id: "a broken transaction",
              span: "ledger.transaction",
              outcome: "defect",
              call: (ledger) => ledger.transaction(step([...plain, BREAK_TYPE], true)),
              attributes: { "error.type": "_OTHER" },
            },
          ];

          const watch = yield* watching;

          const exits = yield* Effect.gen(function* () {
            const ledger = yield* Ledger;

            return yield* Effect.forEach(calls, (each) => Effect.exit(each.call(ledger)), {
              concurrency: 1,
            });
          }).pipe(Effect.provide(under(rules)), Effect.withTracer(watch.tracer));

          expect(
            watch.spans.map((span) => span.name),
            "each call ends exactly one span, and no admission or charge makes one",
          ).toEqual(calls.map((each) => each.span));

          for (const [at, each] of calls.entries()) {
            const span = Arr.getUnsafe(watch.spans, at);
            const attributes = ledgerAttributes(span);

            expect(answerKind(Arr.getUnsafe(exits, at)), `${each.id}: the answer`).toBe(
              each.outcome,
            );
            expect(span.status._tag, `${each.id}: the span ended`).toBe("Ended");
            expect(
              Object.fromEntries(Object.keys(each.attributes).map((key) => [key, attributes[key]])),
              `${each.id}: the attributes of its answer`,
            ).toEqual(each.attributes);

            if (each.outcome === "AdmissionRefused") {
              expect(
                Option.map(failedWith(span), (error) => error._tag),
                `${each.id}: the span ends failed with the refusal`,
              ).toEqual(Option.some("AdmissionRefused"));
              expect(
                ["kalfa.ledger.answer", "kalfa.ledger.revision", "kalfa.ledger.position"].filter(
                  (key) => key in attributes,
                ),
                `${each.id}: no answer, revision or position`,
              ).toEqual([]);
            } else {
              expect("kalfa.ledger.admission" in attributes, `${each.id}: no admission named`).toBe(
                false,
              );
            }
          }
        }),
      run,
    );

    // Plant: put the refused entry's type and body in `reason` from the ledger's side (y); `Effect.logDebug` the incoming entry (y); annotate the span with the
    // reason (y), red where the reason quotes the body.
    it.effect.prop(
      "R13 [secrets] no body or metadata: for every flow of (y), a secret in a body and in a slot of an append an admission refuses, one it lets in with a charge, and a transaction that fails by refusal, no span name, attribute, event, log line at any level, or text of the answer holds it in any form; and where the admission's own reason quotes the body, no span or log line holds it",
      { texture: admittedSecretTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const secret = admittedSecret(texture);
          const charge: Rule = {
            kind: "charge",
            quota: Arr.getUnsafe(QUOTAS, 0),
            limit: 1_000,
            reason: "full",
          };
          const rules: ReadonlyArray<Rule> = [
            charge,
            { kind: "refuse", types: [STOP_TYPE], reason: texture.reason },
          ];
          const entry = (type: string) => ({
            type,
            body: { note: secret },
            metadata: { slot: secret },
          });

          const flows: ReadonlyArray<{
            readonly id: string;
            readonly rules: ReadonlyArray<Rule | Given>;
            readonly answer: string;
            readonly answerShown: boolean;
            readonly call: (
              ledger: Service,
            ) => Effect.Effect<unknown, Errors.Refusal | Errors.Failure>;
          }> = [
            {
              id: "refused by an admission",
              rules,
              answer: "AdmissionRefused",
              answerShown: false,
              call: (ledger) => send(ledger, REQUESTS, "y1", entry(STOP_TYPE)),
            },
            {
              id: "let in with a charge",
              rules,
              answer: "placed",
              answerShown: false,
              call: (ledger) => send(ledger, REQUESTS, "y1", entry("T")),
            },
            {
              id: "a transaction that fails by refusal",
              rules,
              answer: "AdmissionRefused",
              answerShown: false,
              call: (ledger) =>
                ledger.transaction((tx) => [
                  tx.append(REQUESTS, asId("y1"), entry("T")),
                  tx.append(REQUESTS, asId("y2"), entry(STOP_TYPE)),
                ]),
            },
            {
              id: "refused with a reason that quotes the body",
              rules: [{ kind: "given", admission: quoting }],
              answer: "AdmissionRefused",
              answerShown: true,
              call: (ledger) => send(ledger, REQUESTS, "y1", entry("T")),
            },
          ];

          for (const flow of flows) {
            const watch = yield* watching;
            const log = recording();

            const exit = yield* Effect.gen(function* () {
              const ledger = yield* Ledger;

              return yield* Effect.exit(flow.call(ledger));
            }).pipe(
              Effect.provide(under(flow.rules).pipe(Layer.provideMerge(log.layer))),
              Effect.provideService(References.MinimumLogLevel, "All"),
              Effect.withTracer(watch.tracer),
            );

            expect(answerKind(exit), `${flow.id}: the answer`).toBe(flow.answer);
            expect(
              showsAny(
                [
                  ...watch.spans.map(spanText),
                  ...log.lines,
                  ...(flow.answerShown ? [] : answerTexts(exit)),
                ],
                needles(texture.secret),
              ),
              `${flow.id}: no span, log line${flow.answerShown ? "" : " or answer"} holds the secret in any form`,
            ).toEqual([]);

            if (flow.answerShown) {
              expect(
                showsAny(answerTexts(exit), needles(texture.secret)).length > 0,
                `${flow.id}: the refusal carries the admission's own reason`,
              ).toBe(true);
            }
          }
        }),
      run,
    );
  });
};
