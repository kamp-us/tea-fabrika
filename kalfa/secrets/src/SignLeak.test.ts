// X13, the law that a key, its text and what it signs show nowhere once a sign can run: for every flow of a sign (it works, each class of the plan's
// generators that fails, a replaced key, the proof defect, and a key held as PKCS#8 text and as PKCS#1 text, each signed with and each read for its public
// keys) and every class of signed bytes, the key's PEM text, its DER body,
// the signed bytes and the held values are looked for in every form another system writes them in, in every place they could land: the facts, the
// kept public keys, the spans and what ends them, the logs, the rendered errors, the properties of the errors and the cause chain under them, and the
// display of a declaration, a private key, the contents and the service. The signature is looked for everywhere but the result. A failing store, slot
// and recorder quote the key's text in their own error, as a real client does. The same law runs on the stand-in `Signer` (many runs) and on Effect's
// own crypto (few), so a leak in the real read is seen.
import { inspect } from "node:util";

import { expect, it } from "@effect/vitest";
import {
  Array as Arr,
  Cause,
  Effect,
  Exit,
  Formatter,
  Option,
  Predicate,
  Redacted,
  Result,
  Schema,
} from "effect";
import { Base64, Base64Url, Hex } from "effect/encoding";

import * as Errors from "./Errors.ts";
import * as PublicKeys from "./PublicKeys.ts";
import * as Recorder from "./Recorder.ts";
import {
  needles,
  reachable,
  SEED,
  showsAny,
  shown,
  spanText,
  type Value,
  watched,
  written,
  writtenExit,
} from "./Secrets.test-support.ts";
import {
  armoredText,
  carrying,
  type KeySource,
  realSource,
  SIGN_FLOW_IDS,
  type SignFlow,
  type SignFlowId,
  type SignTexture,
  signFlow,
  signTexture,
  standInSource,
  heldValue,
} from "./Sign.test-support.ts";
import * as Signature from "./Signature.ts";
import { bytesClasses, VECTOR } from "./Signer.test-support.ts";
import * as Signer from "./Signer.ts";

/** Every typed failure a sign gives, as one schema, as an `Exit` that holds one is written. */
const Failures = Schema.Union([Errors.SecretMissing, Errors.SecretsUnavailable]);

/** The facts a sign leaves, as one schema. */
const Facts = Schema.Union([Recorder.Signed, Recorder.Rotated]);

/** Every way a program shows a thing as text, hidden properties included. */
const displays = (thing: object): ReadonlyArray<string> => [
  shown(() => String(thing)),
  shown(() => JSON.stringify(thing)),
  shown(() => Formatter.format(thing)),
  shown(() => inspect(thing, { depth: null, showHidden: true })),
];

/** What a flow's sign must end as: its first value, or the failure it gives. */
const ENDS: Readonly<
  Record<SignFlowId, "value" | "SecretMissing" | "SecretsUnavailable" | "defect">
> = {
  success: "value",
  e: "SecretMissing",
  l: "SecretMissing",
  m: "SecretMissing",
  n: "SecretMissing",
  r: "SecretsUnavailable",
  s: "SecretsUnavailable",
  t: "SecretsUnavailable",
  u: "SecretsUnavailable",
  w: "value",
  y: "defect",
  proof: "defect",
  held: "value",
  heldPkcs1: "value",
  reads: "value",
  readsPkcs1: "value",
};

/** How a flow ended, in the words of `ENDS`. */
const endedAs = (result: Exit.Exit<unknown, unknown>): string => {
  if (Exit.isSuccess(result)) {
    return "value";
  }

  const [error] = Option.toArray(Cause.findErrorOption(result.cause));

  return error === undefined
    ? "defect"
    : Predicate.hasProperty(error, "_tag")
      ? String(error._tag)
      : "untagged";
};

/** The failures of an exit: its typed error and its defect, as values. */
const failures = (result: Exit.Exit<unknown, unknown>): ReadonlyArray<unknown> =>
  Exit.isFailure(result)
    ? [
        ...Option.toArray(Cause.findErrorOption(result.cause)),
        ...Option.toArray(Result.getSuccess(Cause.findDefect(result.cause))),
      ]
    : [];

/** The base64 lines of a PEM text, joined: the DER body. */
const bodyFrom = (pem: string): string =>
  pem
    .split("\n")
    .filter((line) => line !== "" && !line.startsWith("-----"))
    .join("");

/** A value to look for: a text and the part of it that is unique to it. */
const lookedFor = (text: string, core: string): Value => ({ id: "c", text, core });

/** What a flow left, watched whole. */
interface Flowed {
  readonly id: SignFlowId;
  readonly flow: SignFlow;
  readonly result: Exit.Exit<unknown, unknown>;
  readonly facts: ReadonlyArray<Recorder.Fact>;
  readonly kept: ReadonlyArray<typeof PublicKeys.PublicKey.Type>;
  readonly spans: ReadonlyArray<import("effect").Tracer.Span>;
  readonly logs: ReadonlyArray<string>;
}

/** Runs one flow for one class of bytes under a tracer and a logger that keep everything. */
const flowed = (id: SignFlowId, input: Parameters<typeof signFlow>[1]): Effect.Effect<Flowed> =>
  Effect.gen(function* () {
    const { exit, spans, logs } = yield* watched(
      Effect.scoped(
        Effect.gen(function* () {
          const flow = yield* signFlow(id, input);
          const result = yield* flow.run.pipe(Effect.exit);

          return { flow, result, facts: yield* flow.facts, kept: yield* flow.kept };
        }),
      ),
    );

    if (Exit.isFailure(exit)) {
      return yield* Effect.die(
        `${id}: the flow itself failed: ${Cause.pretty(exit.cause).slice(0, 200)}`,
      );
    }

    return { id, ...exit.value, spans, logs };
  });

/**
 * The laws of what a sign shows, on one source of keys: the same flows, the same places, the same needles. `classes` says which classes of signed bytes
 * that carry a marker the law runs: the real crypto takes one, since each flow signs for real.
 */
const leakLaws = (
  label: string,
  source: (texture: SignTexture) => KeySource,
  runs: number,
  only: ReadonlyArray<string>,
) => {
  // Plant: annotate the span with the signed bytes; put the held text into `KeyRefused`'s message (the real source); give `PrivateKey` an enumerable `der`
  // field; log the PEM at debug in `Signer.read` (the real source); keep the key's text in a kept public key; put the signature in a fact; keep the
  // text in the failure of a store that fails; end a failed span with a failure that quotes the text; leave the key's text in the `Signed` fact's
  // version; log the signed bytes when the store fails; keep a copy of the key text in the declaration after a sign; log the text after the PKCS#1 decode
  // (the held PKCS#1 flow); log the held text where the public key of a held key is read (the reads flows).
  it.effect.prop(
    `X13 ${label} secrets: [secrets] a sign flow shows no key text, DER body, signed bytes or held value, in any form, in its facts, kept public keys, spans, logs, rendered errors, error properties and displays, and its signature only in the result`,
    { texture: signTexture },
    ({ texture }) =>
      Effect.gen(function* () {
        const keys = source(texture);
        const classes = carrying(bytesClasses(texture.bytes)).filter((each) =>
          only.includes(each.id),
        );

        expect(
          classes.map((each) => each.id),
          "the generator reaches the classes of signed bytes the subject runs",
        ).toEqual(only);

        // The key texts a person puts in a store, in each form, and what can be read of them: the whole text, the DER body, and a part of the body only a
        // private key holds.
        const texts = Signature.all.flatMap((algorithm) =>
          ([0, 1] as const).flatMap((index) =>
            (algorithm === Signature.rsaPkcs1v15Sha256
              ? (["pkcs1", "pkcs8"] as const)
              : (["pkcs8"] as const)
            ).map((form) => keys.text(algorithm, index, form)),
          ),
        );

        const keyValues = texts.flatMap((text) => {
          const body = bodyFrom(text);
          // A part of the body only the private key holds: its last bytes, where a public key has none.
          const inner = body.length > 120 ? body.slice(-90, -50) : (texture.seeds[0] ?? body);

          // The DER bytes the body is the base64 of, written the other ways a system writes bytes: hex, and base64url.
          const der = Result.getOrUndefined(Base64.decode(body)) ?? new TextEncoder().encode(body);
          const derHex = Hex.encode(der);
          const derUrl = Base64Url.encode(der);

          return [
            lookedFor(text, inner),
            lookedFor(body, inner),
            lookedFor(Hex.encode(new TextEncoder().encode(body)), inner),
            lookedFor(derHex, derHex.length > 200 ? derHex.slice(-120, -60) : inner),
            lookedFor(derUrl, derUrl.length > 120 ? derUrl.slice(-90, -50) : inner),
          ];
        });

        const held = [
          lookedFor(heldValue(texture), texture.value),
          lookedFor(armoredText(texture.value), texture.value),
        ];

        for (const each of classes) {
          const signedBytes = lookedFor(new TextDecoder().decode(each.bytes), each.core);
          // Every needle of every value, built once for the class and each text once: the forms of one key's core repeat
          // across its five texts, and every flow and place looks for the same set.
          const looked = Arr.dedupe([...keyValues, ...held, signedBytes].flatMap(needles));

          const input = {
            source: keys,
            value: heldValue(texture),
            armored: armoredText(texture.value),
            bytes: each.bytes,
          };

          const all = yield* Effect.forEach(SIGN_FLOW_IDS, (id) => flowed(id, input), {
            concurrency: 1,
          });

          for (const flow of all) {
            expect(
              endedAs(flow.result),
              `${each.id}: the ${flow.id} flow ends as the plan says`,
            ).toBe(ENDS[flow.id]);
          }

          for (const flow of all) {
            const given = Exit.isSuccess(flow.result) ? flow.result.value : undefined;

            const signature =
              Predicate.hasProperty(given, "signature") && given.signature instanceof Uint8Array
                ? given.signature
                : new Uint8Array(0);

            // What a signature looks like elsewhere: its hex, base64 and base64url. It may show in the result and nowhere else.
            const signatureNeedles =
              signature.length === 0
                ? []
                : [Hex.encode(signature), Base64.encode(signature), Base64Url.encode(signature)];

            const failed = failures(flow.result);

            const places: ReadonlyArray<{
              readonly place: string;
              readonly texts: ReadonlyArray<string>;
            }> = [
              {
                place: "facts",
                texts: flow.facts.flatMap((fact) => [
                  JSON.stringify(fact),
                  ...(Schema.is(Facts)(fact)
                    ? [JSON.stringify(Schema.encodeSync(Facts)(fact))]
                    : []),

                  ...displays(fact),
                  ...reachable(fact),
                ]),
              },
              {
                place: "kept public keys",
                texts: flow.kept.flatMap((kept) => [
                  JSON.stringify(kept),
                  JSON.stringify(Schema.encodeSync(PublicKeys.PublicKey)(kept)),
                  ...Object.keys(kept),
                  ...displays(kept),
                  ...reachable(kept),
                ]),
              },
              {
                place: "spans",
                texts: [
                  ...flow.spans.map(spanText),
                  ...(Exit.isFailure(flow.result) ? [Cause.pretty(flow.result.cause)] : []),
                ],
              },
              { place: "logs", texts: flow.logs },
              {
                place: "rendered errors",
                texts: [
                  ...(Exit.isFailure(flow.result)
                    ? [Cause.pretty(flow.result.cause), ...writtenExit(Failures, flow.result)]
                    : []),
                  ...failed
                    .filter(Schema.is(Failures))
                    .flatMap((failure) => written(Failures, failure)),
                  ...failed.flatMap((failure) => [
                    ...(Predicate.isObject(failure)
                      ? displays(failure)
                      : [shown(() => String(failure))]),
                    ...(failure instanceof Error
                      ? [
                          failure.message,
                          failure.stack ?? "",
                          Cause.pretty(Cause.fail(failure)),
                          Cause.pretty(Cause.die(failure)),
                        ]
                      : []),
                  ]),
                ],
              },
              {
                place: "error properties",
                texts: [
                  ...(Exit.isFailure(flow.result) ? reachable(flow.result.cause) : []),
                  ...failed.flatMap((failure) =>
                    Predicate.isObject(failure) ? reachable(failure) : [],
                  ),
                ],
              },
              {
                place: "displays",
                texts: flow.flow.carriers.flatMap(({ thing }) => [
                  ...displays(thing),
                  ...reachable(thing),
                ]),
              },
            ];

            for (const { place, texts: found } of places) {
              expect(
                showsAny(found, looked),
                `${each.id}: ${flow.id}: no key, byte or held value in ${place}`,
              ).toEqual([]);
              expect(
                showsAny(found, signatureNeedles),
                `${each.id}: ${flow.id}: no signature in ${place}`,
              ).toEqual([]);
            }

            // A kept public key holds a version, an algorithm and an SPKI, and nothing else: its own fields, and what its schema writes.
            for (const kept of flow.kept) {
              expect(
                Object.keys(kept).toSorted(),
                `${each.id}: ${flow.id}: a kept public key's fields`,
              ).toEqual(["algorithm", "spki", "version"]);
              expect(
                Object.keys(Schema.encodeSync(PublicKeys.PublicKey)(kept)).toSorted(),
                `${each.id}: ${flow.id}: and what its schema writes`,
              ).toEqual(["algorithm", "spki", "version"]);
            }

            expect(
              flow.flow.carriers.map((carrier) => carrier.name),
              `${each.id}: ${flow.id}: the carriers the flow leaves`,
            ).toEqual(
              expect.arrayContaining([
                "the declaration",
                "the Secrets service",
                "the contents",
                "the first key",
              ]),
            );
          }

          // The refusals of `read` itself, rendered every way: what it was handed is no key, and its error must not quote it.
          const refused = [armoredText(texture.value), heldValue(texture), texture.value];

          for (const text of refused) {
            const error = yield* Effect.flatMap(Signer.Signer, (signer) =>
              signer.read(Signature.rsaPkcs1v15Sha256, Redacted.make(text)),
            ).pipe(Effect.provide(keys.layer), Effect.flip);

            const rendered = [
              error.message,
              error.stack ?? "",
              Cause.pretty(Cause.fail(error)),
              Cause.pretty(Cause.die(error)),
              ...displays(error),
              ...reachable(error),
              ...written(Schema.Union([Signer.KeyRefused]), error),
            ];

            expect(
              showsAny(rendered, [...needles(lookedFor(text, texture.value))]),
              `${each.id}: a refused read does not quote the text it refused`,
            ).toEqual([]);
          }
        }

        expect(VECTOR.payload.length, "the vector is there for the real source").toBeGreaterThan(0);
      }),
    { arbitrary: { runs, seed: SEED } },
  );
};

// 50 runs: each run signs two classes of bytes through thirteen flows, and the law took 51 s at 300 runs.
leakLaws("stand-in", (texture) => standInSource(texture.seeds[0] ?? "seed"), 50, [
  "64 KB",
  "a key's text",
]);

leakLaws("real", () => realSource, 5, ["a key's text"]);
