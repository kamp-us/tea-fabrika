import { assert, expect, it } from "@effect/vitest";
import * as Webhook from "@kalfa/github/Webhook";
import {
  Arbitrary,
  Cause,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Redacted,
  Result,
  Schema,
  SchemaGetter,
  type Tracer,
} from "effect";
import { CryptoError, Mac, SecureRandom } from "effect/crypto";
import type { Headers } from "effect/http";

import { between, endsInterrupted, recordedRun, SEED } from "./GitHub.test-support.ts";

const signature = "X-Hub-Signature-256";
const eventName = "X-GitHub-Event";
const deliveryId = "X-GitHub-Delivery";
const syntheticSecret = "fixture-secret";
const secret = Redacted.make(syntheticSecret);
const bytes = (text: string) => new TextEncoder().encode(text);
const hex = Schema.encodeSync(Schema.Uint8ArrayFromHex);
const macLayer = Mac.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto));
const tagShape = "sha256=" + "a1".repeat(32);
const sign = Effect.fnUntraced(function* (body: Uint8Array, keyText = syntheticSecret) {
  const mac = yield* Mac.Mac;
  const key = yield* Mac.key(Mac.hmacSha256, bytes(keyText));
  return `sha256=${hex(yield* mac.sign(key, body))}`;
});

const ping = Webhook.event("ping", Schema.Struct({ zen: Schema.String }));
const count = Webhook.event("count", Schema.Struct({ count: Schema.FiniteFromString }));
const named = [ping, count] as const;
const envelope = (tag: string, name = "ping", id = "fixture-id") => ({
  [signature]: tag,
  [eventName]: name,
  [deliveryId]: id,
});

const standIn = (verify: Mac.Mac["Service"]["verify"]) =>
  Layer.succeed(Mac.Mac, {
    generateKey: () => Effect.die("Unexpected key generation"),
    sign: () => Effect.die("Unexpected signing"),
    verify,
  });

const changedTag = (tag: string, byteIndex: number) => {
  const index = "sha256=".length + 2 * byteIndex;
  return `${tag.slice(0, index)}${tag[index] === "0" ? "1" : "0"}${tag.slice(index + 1)}`;
};

type Reason = Webhook.WebhookRefused["reason"]["_tag"];
const checkRefusal = <A>(
  exit: Exit.Exit<A, Webhook.WebhookRefused>,
  reason: Reason,
  id?: string,
  name?: string,
) => {
  assert(Exit.isFailure(exit), `expected ${reason}, not success`);
  const found = Cause.findError(exit.cause);
  assert(Result.isSuccess(found), `expected a typed ${reason} failure`);
  const error = found.success;
  assert(Schema.is(Webhook.WebhookRefused)(error), `expected ${reason} on WebhookRefused`);
  const wire = Schema.encodeSync(Webhook.WebhookRefused)(error);
  expect(wire, `expected ${reason} and only usable metadata`).toEqual({
    _tag: "WebhookRefused",
    reason: { _tag: reason },
    ...(id === undefined ? {} : { id }),
    ...(name === undefined ? {} : { event: name }),
  });
  return error;
};

const counted = (decode: () => void) =>
  Webhook.event(
    "ping",
    Schema.Struct({
      zen: Schema.String.pipe(
        Schema.decodeTo(Schema.String, {
          decode: SchemaGetter.transform((value) => {
            decode();
            return value;
          }),
          encode: SchemaGetter.passthrough(),
        }),
      ),
    }),
  );

const marker = between(1, 0x7fffffff).pipe(Arbitrary.map((n) => `marker-${n.toString(36)}`));
const letter = Arbitrary.schema(Schema.Literals(["é", "𐐷", "漢", "ø"]));
const whitespace = Arbitrary.schema(Schema.Literals([" ", "  ", "\t", "\r\n"]));
const depth = { arbitrary: { seed: SEED, runs: 300 } };
const cryptoError = (detail: string) =>
  new CryptoError.CryptoError({
    module: "Mac",
    method: "verify",
    reason: new CryptoError.InvalidKey({ description: detail, cause: new Error(detail) }),
  });

it.effect(
  "W1 vector: the published signature authenticates the non-JSON body, and an altered tag does not",
  () =>
    Effect.gen(function* () {
      // GitHub's validating-webhook-deliveries guide publishes these three fixture values.
      const key = Redacted.make("It's a Secret to Everybody");
      const body = bytes("Hello, World!");
      const tag = "sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17";
      const verify = (value: string) =>
        Webhook.verify(key, { headers: envelope(value), body }, named).pipe(Effect.exit);
      checkRefusal(yield* verify(tag), "BadPayload", "fixture-id", "ping");
      checkRefusal(yield* verify(changedTag(tag, 0)), "BadSignature", "fixture-id", "ping");
    }).pipe(Effect.provide(macLayer)),
);

it.effect.prop(
  "W2 matching bytes decode the selected event, and byte, key and tag changes fail",
  { id: marker, letter, whitespace, n: between(-10000, 10000), position: between(0, 31) },
  ({ id, letter, whitespace, n, position }) =>
    Effect.gen(function* () {
      const zen = `${letter}-${id}`;
      const text = `{${whitespace}"zen":${JSON.stringify(zen)}}`;
      const body = bytes(text);
      const keyText = `synthetic-${letter}-${id}`;
      const key = Redacted.make(keyText);
      const tag = yield* sign(body, keyText);
      const countBody = bytes(`{${whitespace}"count":${JSON.stringify(String(n))}}`);
      const countTag = yield* sign(countBody, keyText);
      const upperHex = (value: string) => `sha256=${value.slice("sha256=".length).toUpperCase()}`;

      for (const headers of [
        { "x-HuB-signature-256": tag, "X-GitHub-eVent": "ping", "X-Github-delivery": [id] },
        new Map([
          ["x-hUb-signature-256", upperHex(tag)],
          ["X-GitHub-eVent", "ping"],
          ["X-Github-delivery", id],
        ]),
      ]) {
        expect(yield* Webhook.verify(key, { headers, body }, named)).toEqual({
          _tag: "ping",
          id,
          payload: { zen },
        });
      }
      expect(
        yield* Webhook.verify(
          key,
          { headers: envelope(countTag, "count", id), body: countBody },
          named,
        ),
      ).toEqual({
        _tag: "count",
        id,
        payload: { count: n },
      });

      const wrongSecretTag = yield* sign(body, `wrong-${id}`);
      const failures = [
        { body: bytes(JSON.stringify({ zen })), headers: envelope(tag, "ping", id) },
        ...[
          changedTag(tag, 0),
          changedTag(tag, 16),
          changedTag(tag, 31),
          changedTag(tag, position),
          wrongSecretTag,
        ].map((wrong) => ({ body, headers: envelope(wrong, "ping", id) })),
      ];
      for (const delivery of failures) {
        checkRefusal(
          yield* Webhook.verify(key, delivery, named).pipe(Effect.exit),
          "BadSignature",
          id,
          "ping",
        );
      }
    }).pipe(Effect.provide(macLayer)),
  depth,
);

it.effect.prop(
  "W2 a paused Mac and the decoder read the same snapshot of mutable delivery bytes",
  { zen: marker },
  ({ zen }) =>
    Effect.gen(function* () {
      const input = JSON.stringify({ zen });
      const original = bytes(input);
      const buffer = Buffer.alloc(original.length + 2, 255);
      buffer.set(original, 1);
      for (const body of [new Uint8Array(original), buffer.subarray(1, -1)]) {
        const received = yield* Deferred.make<Uint8Array>();
        const release = yield* Deferred.make<void>();
        const layer = standIn((_key, _tag, data) =>
          Deferred.succeed(received, data).pipe(
            Effect.andThen(Deferred.await(release)),
            Effect.as(true),
          ),
        );
        const fiber = yield* Effect.forkChild(
          Webhook.verify(secret, { headers: envelope(tagShape), body }, named).pipe(
            Effect.provide(layer),
          ),
        );
        const data = yield* Deferred.await(received);
        body.set(bytes(input.replace("marker-", "mutate-")));
        expect([...data]).toEqual([...original]);
        yield* Deferred.succeed(release, undefined);
        expect(yield* Fiber.join(fiber)).toEqual({
          _tag: "ping",
          id: "fixture-id",
          payload: { zen },
        });
      }
    }),
  depth,
);

it.effect.prop(
  "W3 absent and malformed signatures refuse distinctly before Mac or the decoder, retaining known metadata",
  { id: marker, name: marker, n: between(0, 63), padding: whitespace },
  ({ id, name, n, padding }) =>
    Effect.gen(function* () {
      let macCalls = 0;
      let decodes = 0;
      const layer = standIn(() => {
        macCalls++;
        return Effect.succeed(true);
      });
      const declarations = [{ ...counted(() => decodes++), name }, ping];
      const body = bytes('{"zen":"valid"}');
      const cases: ReadonlyArray<readonly [Reason, ReadonlyArray<readonly [string, string]>]> = [
        ["NoSignature", []],
        ["NoSignature", [["X-Hub-Signature", "sha1=" + "a1".repeat(20)]]],
        ...[
          "",
          tagShape.replace("sha256=", "SHA256="),
          tagShape.replace("sha256=", "sha1="),
          tagShape.slice(0, -1),
          `${tagShape}0`,
          `sha256=${"a".repeat(n)}g${"a".repeat(63 - n)}`,
          `${padding}${tagShape}`,
          `${tagShape}${padding}`,
          `${tagShape}\n`,
          `${tagShape}, ${tagShape}`,
        ].map((value) => ["BadSignature", [[signature, value]]] as const),
        [
          "BadSignature",
          [
            [signature, tagShape],
            [signature, "bad"],
          ],
        ],
        [
          "BadSignature",
          [
            [signature, "bad"],
            [signature.toLowerCase(), tagShape],
          ],
        ],
      ];
      for (const [event, delivery] of [
        [name, id],
        [name, undefined],
        [undefined, id],
        [undefined, undefined],
      ]) {
        const metadata: Array<readonly [string, string]> = [];
        if (event !== undefined) metadata.push([eventName, event]);
        if (delivery !== undefined) metadata.push([deliveryId, delivery]);
        const verify = (headers: Headers.Input) =>
          Webhook.verify(secret, { headers, body }, declarations).pipe(
            Effect.provide(layer),
            Effect.exit,
          );
        for (const [reason, entries] of cases) {
          checkRefusal(yield* verify([...metadata, ...entries]), reason, delivery, event);
        }
        checkRefusal(
          yield* verify({ ...Object.fromEntries(metadata), [signature]: undefined }),
          "NoSignature",
          delivery,
          event,
        );
        for (const duplicate of [
          { [signature]: [] },
          { [signature]: [tagShape, "bad"] },
          { [signature]: "bad", [signature.toLowerCase()]: tagShape },
          { [signature]: tagShape, [signature.toLowerCase()]: "bad" },
        ]) {
          checkRefusal(
            yield* verify({ ...Object.fromEntries(metadata), ...duplicate }),
            "BadSignature",
            delivery,
            event,
          );
        }
      }
      expect(macCalls).toBe(0);
      expect(decodes).toBe(0);
    }),
  depth,
);

it.effect.prop(
  "W4 Mac rules before event selection or decoding and its failures are safe",
  { detail: marker, id: marker },
  ({ detail, id }) =>
    Effect.gen(function* () {
      const body = bytes('{"zen":"valid"}');
      for (const verify of [
        () => Effect.succeed(false),
        () => Effect.fail(cryptoError(detail)),
        () => Effect.die(new Error(detail)),
        (): Effect.Effect<boolean> => {
          throw new Error(detail);
        },
      ]) {
        for (const name of ["ping", "unlisted", undefined]) {
          for (const delivery of [id, undefined]) {
            let macCalls = 0;
            let decodes = 0;
            const layer = standIn(() => {
              macCalls++;
              return verify();
            });
            const headers = { [signature]: tagShape, [eventName]: name, [deliveryId]: delivery };
            const exit = yield* Webhook.verify(secret, { body, headers }, [
              counted(() => decodes++),
            ]).pipe(Effect.provide(layer), Effect.exit);
            checkRefusal(exit, "BadSignature", delivery, name);
            expect(macCalls).toBe(1);
            expect(decodes).toBe(0);
          }
        }
      }
      const tag = yield* sign(body);
      checkRefusal(
        yield* Webhook.verify(
          Redacted.make(""),
          { body, headers: envelope(tag, "unlisted", id) },
          named,
        ).pipe(Effect.exit),
        "BadSignature",
        id,
        "unlisted",
      );
    }).pipe(Effect.provide(macLayer)),
  depth,
);

it.effect(
  "W4 scenario: a Mac interruption stays an interruption and the span ends interrupted, keeping no cause",
  () =>
    Effect.gen(function* () {
      const body = bytes('{"zen":"valid"}');
      const headers = envelope(tagShape);
      const work = Webhook.verify(secret, { body, headers }, named);
      // A reported interrupt must not be caught as if it were a Mac error.
      const reported = yield* recordedRun(
        work.pipe(Effect.provide(standIn(() => Effect.failCause(Cause.interrupt(42))))),
      );
      assert(Exit.isFailure(reported.exit));
      expect(Cause.hasInterruptsOnly(reported.exit.cause)).toBe(true);
      expect(Cause.interruptors(reported.exit.cause)).toEqual(new Set([42]));
      expect(reported.spans.map((span) => span.name)).toEqual(["github.webhook.verify"]);
      endsInterrupted("the reported interruption's span", reported.spans[0], "");

      const started = yield* Deferred.make<void>();
      const canceled = yield* recordedRun(
        Effect.gen(function* () {
          const fiber = yield* Effect.forkChild(
            work.pipe(
              Effect.provide(
                standIn(() =>
                  Deferred.succeed(started, undefined).pipe(Effect.andThen(Effect.never)),
                ),
              ),
            ),
          );
          yield* Deferred.await(started);
          yield* Fiber.interrupt(fiber);
          return yield* Fiber.await(fiber);
        }),
      );
      assert(Exit.isSuccess(canceled.exit));
      assert(Exit.isFailure(canceled.exit.value));
      expect(Cause.hasInterruptsOnly(canceled.exit.value.cause)).toBe(true);
      expect(canceled.spans.map((span) => span.name)).toEqual(["github.webhook.verify"]);
      endsInterrupted("the interrupted check's span", canceled.spans[0], "");
    }),
);

it.effect.prop(
  "W5 authenticated deliveries need exactly one matching event and one usable id before decoding",
  { id: marker, extra: marker, blank: whitespace },
  ({ id, extra, blank }) =>
    Effect.gen(function* () {
      let decodes = 0;
      const selected = counted(() => decodes++);
      const another = { ...selected, name: "another" };
      const declarations = [selected, another];
      const body = bytes(JSON.stringify({ zen: extra, id: "not-from-headers" }));
      const tag = yield* sign(body);
      const inputs: ReadonlyArray<readonly [Headers.Input, string | undefined]> = [
        [{ [signature]: tag, [deliveryId]: id }, undefined],
        [{ ...envelope(tag, "", id) }, undefined],
        [{ ...envelope(tag, blank, id) }, undefined],
        [{ ...envelope(tag, "ping\nping", id) }, undefined],
        [{ ...envelope(tag, "Ping", id) }, "Ping"],
        [{ ...envelope(tag, `other-${extra}`, id) }, `other-${extra}`],
        [{ ...envelope(tag, "ping, ping", id) }, undefined],
        [{ ...envelope(tag, "ping", id), [eventName]: ["ping", "ping"] }, undefined],
        [{ ...envelope(tag, "ping", id), [eventName.toLowerCase()]: "ping" }, undefined],
        [[...Object.entries(envelope(tag, "ping", id)), [eventName, "ping"]], undefined],
      ];
      for (const [headers, name] of inputs) {
        checkRefusal(
          yield* Webhook.verify(secret, { headers, body }, declarations).pipe(Effect.exit),
          "UnknownEvent",
          id,
          name,
        );
      }
      for (const events of [[...declarations, ping], []]) {
        checkRefusal(
          yield* Webhook.verify(secret, { headers: envelope(tag, "ping", id), body }, events).pipe(
            Effect.exit,
          ),
          "UnknownEvent",
          id,
          "ping",
        );
      }
      const badJson = bytes(`not JSON ${extra}`);
      const badJsonTag = yield* sign(badJson);
      checkRefusal(
        yield* Webhook.verify(
          secret,
          { body: badJson, headers: envelope(badJsonTag, "unlisted", id) },
          declarations,
        ).pipe(Effect.exit),
        "UnknownEvent",
        id,
        "unlisted",
      );

      for (const headers of [
        { [signature]: tag, [eventName]: "ping" },
        envelope(tag, "ping", ""),
        envelope(tag, "ping", blank),
        envelope(tag, "ping", `${id}\r`),
        envelope(tag, "ping", `${id}, ${id}`),
        { ...envelope(tag), [deliveryId]: [id, id] },
        { ...envelope(tag), [deliveryId.toLowerCase()]: id },
        [...Object.entries(envelope(tag, "ping", id)), [deliveryId, id]] as const,
      ]) {
        checkRefusal(
          yield* Webhook.verify(secret, { headers, body }, declarations).pipe(Effect.exit),
          "BadPayload",
          undefined,
          "ping",
        );
      }
      expect(decodes).toBe(0);
    }).pipe(Effect.provide(macLayer)),
  depth,
);

it.effect.prop(
  "W6 authenticated bytes must decode as UTF-8, JSON and the selected schema",
  { zen: marker, invalidByte: between(0x80, 0xbf) },
  ({ zen, invalidByte }) =>
    Effect.gen(function* () {
      let decodes = 0;
      const events = [Webhook.event("anything", Schema.Unknown), counted(() => decodes++)];
      const invalidUtf8 = new Uint8Array([...bytes(`{"zen":"${zen}`), invalidByte, ...bytes('"}')]);
      const validPrefix = JSON.stringify({ zen });
      const cases = [
        invalidUtf8,
        bytes(validPrefix.slice(0, -1)),
        bytes(JSON.stringify({ zen: { value: zen } })),
      ];
      for (const body of cases) {
        const tag = yield* sign(body);
        checkRefusal(
          yield* Webhook.verify(secret, { body, headers: envelope(tag) }, events).pipe(Effect.exit),
          "BadPayload",
          "fixture-id",
          "ping",
        );
      }
      expect(decodes).toBe(0);
      const body = bytes(validPrefix);
      const tag = yield* sign(body);
      expect(yield* Webhook.verify(secret, { body, headers: envelope(tag) }, events)).toEqual({
        _tag: "ping",
        id: "fixture-id",
        payload: { zen },
      });
      expect(decodes).toBe(1);
    }).pipe(Effect.provide(macLayer)),
  depth,
);

it.effect.prop(
  "W7 the completed span, logs and rendered refusals expose only safe outcomes",
  { seed: marker },
  ({ seed }) =>
    Effect.gen(function* () {
      const key = `secret-${seed}`;
      const zen = `body-${seed}`;
      const decoded = `decoded-${seed}`;
      const extraHeader = `header-${seed}`;
      const lower = `failure-${seed}`;
      // This conspicuous valid-shape tag need not authenticate: these cases use a Mac stand-in.
      const tag = `sha256=${hex(bytes(seed.padEnd(32, "z")))}`;
      const body = bytes(JSON.stringify({ zen }));
      const headers = { ...envelope(tag), "X-Unrelated": extraHeader };
      const good = standIn(() => Effect.succeed(true));
      const returnsDecoded = counted(() => {}).payload.pipe(
        Schema.decodeTo(Schema.String, {
          decode: SchemaGetter.transform(() => decoded),
          encode: SchemaGetter.transform(() => ({ zen })),
        }),
      );
      const dies = counted(() => {
        throw new Error(lower);
      });
      const markers = [
        key,
        zen,
        decoded,
        extraHeader,
        lower,
        tag,
        tag.slice("sha256=".length),
        lower.slice("failure-".length),
      ];

      const verify = (given: Headers.Input, raw: Uint8Array, events = named, layer = good) =>
        Webhook.verify(Redacted.make(key), { headers: given, body: raw }, events).pipe(
          Effect.provide(layer),
        );
      const success = recordedRun(
        Webhook.verify(Redacted.make(key), { headers, body }, [
          Webhook.event("ping", returnsDecoded),
        ]).pipe(Effect.provide(good)),
      );
      const checkSpan = (
        run: {
          readonly spans: ReadonlyArray<Tracer.NativeSpan>;
          readonly logs: ReadonlyArray<string>;
        },
        ok: boolean,
      ) => {
        expect(run.logs).toEqual([]);
        expect(run.spans.map((span) => span.name)).toEqual(["github.webhook.verify"]);
        const [span] = run.spans;
        assert(span?.status._tag === "Ended");
        expect([...span.attributes]).toEqual([]);
        expect(span.events).toEqual([]);
        expect(span.status.exit).toEqual(ok ? Exit.void : Exit.failCause(Cause.empty));
      };
      const verified = yield* success;
      checkSpan(verified, true);
      expect(verified.exit).toEqual(
        Exit.succeed({ _tag: "ping", id: "fixture-id", payload: decoded }),
      );

      for (const [program, reason, id, name] of [
        [verify({ ...headers, [signature]: undefined }, body), "NoSignature", "fixture-id", "ping"],
        [
          verify({ ...headers, [signature]: `bad-${seed}` }, body),
          "BadSignature",
          "fixture-id",
          "ping",
        ],
        [
          verify({ [signature]: tag, "X-Unrelated": extraHeader }, body),
          "UnknownEvent",
          undefined,
          undefined,
        ],
        [
          verify({ [signature]: tag, [eventName]: "ping", "X-Unrelated": extraHeader }, body),
          "BadPayload",
          undefined,
          "ping",
        ],
        [verify(headers, bytes(`not json ${zen}`)), "BadPayload", "fixture-id", "ping"],
        [
          verify({ ...headers, [eventName]: "count" }, bytes(JSON.stringify({ count: lower }))),
          "BadPayload",
          "fixture-id",
          "count",
        ],
        [
          Webhook.verify(Redacted.make(key), { headers, body }, [dies]).pipe(Effect.provide(good)),
          "BadPayload",
          "fixture-id",
          "ping",
        ],
        [
          verify(
            headers,
            body,
            named,
            standIn(() => Effect.fail(cryptoError(lower))),
          ),
          "BadSignature",
          "fixture-id",
          "ping",
        ],
        [
          verify(
            headers,
            body,
            named,
            standIn(() => Effect.die(new Error(lower))),
          ),
          "BadSignature",
          "fixture-id",
          "ping",
        ],
      ] as const) {
        const run = yield* recordedRun(program);
        checkSpan(run, false);
        const refusal = checkRefusal(run.exit, reason, id, name);
        expect(refusal.message).toBe(reason);
        expect(refusal.cause).toBeUndefined();
        assert(Exit.isFailure(run.exit));
        const printed = [
          String(refusal),
          JSON.stringify(refusal),
          JSON.stringify(Schema.encodeSync(Webhook.WebhookRefused)(refusal)),
          Cause.pretty(run.exit.cause),
          ...Cause.prettyErrors(run.exit.cause).map(
            (error) => `${error.name}\n${error.message}\n${error.stack ?? ""}`,
          ),
        ];
        for (const text of printed) {
          for (const token of markers) expect(text).not.toContain(token);
        }
        expect(run.exit.cause.reasons).toHaveLength(1);
      }
    }),
  depth,
);
