import { expectTypeOf, it } from "@effect/vitest";
import * as Webhook from "@kalfa/github/Webhook";
import { Context, Effect, Redacted, Schema, SchemaGetter } from "effect";
import type { Mac } from "effect/crypto";

const ping = Webhook.event("ping", Schema.Struct({ zen: Schema.String }));
const count = Webhook.event("count", Schema.Struct({ count: Schema.FiniteFromString }));
const events = [ping, count] as const;
const secret = Redacted.make("fixture");
const delivery = { headers: {}, body: new Uint8Array() };

class DecodeLabel extends Context.Service<DecodeLabel, string>()("Webhook.type/DecodeLabel") {}

const withService = Schema.String.pipe(
  Schema.decodeTo(Schema.String, {
    decode: SchemaGetter.transformEffect((text) =>
      Effect.map(DecodeLabel, (label) => `${label}:${text}`),
    ),
    encode: SchemaGetter.passthrough(),
  }),
);

it("W8 type: the workspace verifier narrows decoded payloads by literal event and requires only Mac", () => {
  const verified = Webhook.verify(secret, delivery, events);
  type Value = Effect.Success<typeof verified>;
  expectTypeOf<Value["_tag"]>().toEqualTypeOf<"ping" | "count">();
  expectTypeOf((value: Value) => {
    if (value._tag === "ping") {
      expectTypeOf(value.id).toEqualTypeOf<string>();
      expectTypeOf(value.payload).toEqualTypeOf<{ readonly zen: string }>();
    } else {
      expectTypeOf(value.payload).toEqualTypeOf<{ readonly count: number }>();
    }
  }).toBeFunction();
  expectTypeOf<Effect.Error<typeof verified>>().toEqualTypeOf<Webhook.WebhookRefused>();
  expectTypeOf<Webhook.WebhookRefused["reason"]["_tag"]>().toEqualTypeOf<
    "NoSignature" | "BadSignature" | "UnknownEvent" | "BadPayload"
  >();
  expectTypeOf<Effect.Services<typeof verified>>().toEqualTypeOf<Mac.Mac>();

  // These functions are typechecked but never evaluated.
  expectTypeOf(() => {
    // @ts-expect-error the verifier does not provide a Mac service
    // @effect-diagnostics-next-line missingEffectContext:off -- the missing service is what this assignment tests
    const noService: Effect.Effect<Value, Webhook.WebhookRefused> = verified;
    return noService;
  }).toBeFunction();
  expectTypeOf(() =>
    // @ts-expect-error text would not preserve the delivered bytes
    Webhook.verify(secret, { headers: {}, body: "{}" }, events),
  ).toBeFunction();
  expectTypeOf(() =>
    // @ts-expect-error selected payloads cannot require decode services
    Webhook.event("requires-service", withService),
  ).toBeFunction();
});
