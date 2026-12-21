import { Cause, Effect, Redacted, Schema } from "effect";
import { Mac } from "effect/crypto";
import { Headers } from "effect/http";

import { inOutcomeSpan } from "./internal/span.ts";

type Payload = Schema.Codec<unknown, unknown, never, unknown>;
type Event<Name extends string, S extends Payload> = { readonly name: Name; readonly payload: S };
type Delivery = { readonly headers: Headers.Input; readonly body: Uint8Array };
/** What `verify` gives for one of the declared events: its delivery id, its event name as `_tag`, and its decoded payload. */
export type Verified<E> =
  E extends Event<infer Name, infer S>
    ? { readonly id: string; readonly _tag: Name; readonly payload: S["Type"] }
    : never;

const Reason = Schema.Union([
  Schema.TaggedStruct("NoSignature", {}),
  Schema.TaggedStruct("BadSignature", {}),
  Schema.TaggedStruct("UnknownEvent", {}),
  Schema.TaggedStruct("BadPayload", {}),
]);

/** A refusal with its reason and any usable delivery id and event name. */
export class WebhookRefused extends Schema.TaggedError<
  WebhookRefused,
  { readonly brand: unique symbol }
>()("WebhookRefused", {
  reason: Reason,
  id: Schema.optionalKey(Schema.String),
  event: Schema.optionalKey(Schema.String),
}) {
  override get message(): string {
    return this.reason._tag;
  }
}

/** Declares one exact GitHub event name and its JSON payload schema. */
export const event = <const Name extends string, S extends Payload>(
  name: Name,
  payload: S,
): Event<Name, S> => ({
  name,
  payload,
});

const normalizeHeaders = (input: Headers.Input) =>
  Headers.fromInput(
    Symbol.iterator in input
      ? input
      : Object.entries(input).flatMap(
          ([name, values]): ReadonlyArray<readonly [string, string]> => {
            if (values === undefined) return [];
            if (typeof values === "string") return [[name, values]];
            return (values.length === 0 ? [""] : values).map((value) => [name, value] as const);
          },
        ),
  );

const single = (value: string | undefined) =>
  value !== undefined && value.trim() !== "" && !/[,\r\n]/.test(value) ? value : undefined;

const decodeTag = Schema.decodeUnknownEffect(Schema.Uint8ArrayFromHex);

const sanitize = (refusal: WebhookRefused) =>
  Effect.catchCause((cause) =>
    Cause.hasInterrupts(cause)
      ? Effect.failCause(Cause.fromReasons<never>(cause.reasons.filter(Cause.isInterruptReason)))
      : Effect.fail(refusal),
  );

/**
 * Authenticates the exact body bytes with the caller's Mac, then decodes one declared event.
 * The delivery id and event name are unsigned headers. The caller checks for replay.
 */
export const verify = <const Events extends ReadonlyArray<Event<string, Payload>>>(
  secret: Redacted.Redacted<string>,
  delivery: Delivery,
  events: Events,
): Effect.Effect<Verified<Events[number]>, WebhookRefused, Mac.Mac> =>
  inOutcomeSpan(
    "github.webhook.verify",
    Effect.gen(function* () {
      const headers = normalizeHeaders(delivery.headers);
      const name = single(headers["x-github-event"]);
      const id = single(headers["x-github-delivery"]);
      const refuse = (reason: typeof Reason.Type._tag) =>
        new WebhookRefused({
          reason: { _tag: reason },
          ...(id === undefined ? {} : { id }),
          ...(name === undefined ? {} : { event: name }),
        });

      const signature = headers["x-hub-signature-256"];
      if (signature === undefined) return yield* refuse("NoSignature");
      const prefix = "sha256=";
      const badSignature = refuse("BadSignature");
      if (signature.length !== prefix.length + 64 || !/^sha256=[0-9A-Fa-f]{64}$/.test(signature)) {
        return yield* badSignature;
      }

      const body = yield* Effect.gen(function* () {
        const snapshot = new Uint8Array(delivery.body);
        const tag = yield* decodeTag(signature.slice(prefix.length));
        const mac = yield* Mac.Mac;
        const key = yield* Mac.key(
          Mac.hmacSha256,
          new TextEncoder().encode(Redacted.value(secret)),
        );
        const valid = yield* mac.verify(key, tag, snapshot);
        if (!valid) return yield* badSignature;
        return snapshot;
      }).pipe(sanitize(badSignature));

      const matches = events.filter((declaration) => declaration.name === name);
      const [declaration] = matches;
      if (matches.length !== 1 || declaration === undefined) return yield* refuse("UnknownEvent");
      const badPayload = refuse("BadPayload");
      if (id === undefined) return yield* badPayload;

      const payload = yield* Effect.suspend(() => {
        const text = new TextDecoder("utf-8", { fatal: true }).decode(body);
        return Schema.decodeUnknownEffect(Schema.fromJsonString(declaration.payload))(text);
      }).pipe(sanitize(badPayload));
      // The tag and decoder come from the same member of Events, a relation lost by the array constraint.
      return { id, _tag: declaration.name, payload } as Verified<Events[number]>;
    }),
  );
