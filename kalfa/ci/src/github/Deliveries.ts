/** The repository listener verifies a delivery, checks its journal and decides whether to wake CI's readers. */
import * as Webhook from "@kalfa/github/Webhook";
import { Context, Effect, Option, PubSub, type Redacted, Schema, Tracer } from "effect";
import type { Mac } from "effect/crypto";
import type { Headers } from "effect/http";

import type { Repository } from "./GitHubBuildHost.ts";

const repository = Schema.Struct({ full_name: Schema.NonEmptyString });
const runId = Schema.Int.check(Schema.isGreaterThan(0));
const events = [
  Webhook.event(
    "workflow_run",
    Schema.Struct({
      repository,
      workflow_run: Schema.Struct({ id: runId }),
    }),
  ),
  Webhook.event(
    "workflow_job",
    Schema.Struct({
      repository,
      workflow_job: Schema.Struct({ run_id: runId }),
    }),
  ),
  Webhook.event(
    "deployment_protection_rule",
    Schema.Struct({
      repository,
      action: Schema.Literal("requested"),
      environment: Schema.NonEmptyString,
    }),
  ),
] as const;

type Delivery = { readonly headers: Headers.Input; readonly body: Uint8Array };
type Ready = {
  readonly id: string;
  readonly _tag: (typeof events)[number]["name"];
  readonly wake: Effect.Effect<void>;
};

/**
 * Verify GitHub's signature and event payload. Another repository gives None.
 * The id and event name come from unsigned headers. The listener handles repeats.
 *
 * @category services
 */
export class Deliveries extends Context.Service<
  Deliveries,
  {
    readonly verify: (
      secret: Redacted.Redacted<string>,
      delivery: Delivery,
    ) => Effect.Effect<Option.Option<Ready>, Webhook.WebhookRefused, Mac.Mac>;
  }
>()("@kalfa/ci/github/Deliveries") {}

export const make = ({ owner, name }: Repository, wakes: PubSub.PubSub<Tracer.SpanLink>) => {
  const fullName = (owner + "/" + name).toLowerCase();
  return Deliveries.of({
    verify: (secret, delivery) =>
      Webhook.verify(secret, delivery, events).pipe(
        Effect.map(({ id, _tag, payload }) => {
          if (payload.repository.full_name.toLowerCase() !== fullName) return Option.none();
          const wake = Effect.useSpan(
            "ci.github.delivery",
            { attributes: { "kalfa.ci.github.event": _tag } },
            ({ spanId, traceId, sampled }) =>
              PubSub.publish(wakes, {
                span: Tracer.externalSpan({ spanId, traceId, sampled }),
                attributes: {},
              }).pipe(Effect.asVoid),
          );
          return Option.some({ id, _tag, wake });
        }),
      ),
  });
};
