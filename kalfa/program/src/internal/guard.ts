import { Context, Effect, type Schema } from "effect";

import type { DeliveryId, Metadata } from "../Step.ts";
import type { Ticket } from "./deferred.ts";
import type { Id, Name } from "./schemas.ts";

export interface Waiting {
  readonly _tag: "waiting";
  readonly wake: Effect.Effect<void>;
}

export interface Handoff {
  readonly id: DeliveryId;
  readonly key: string;
  readonly tool: string;
  readonly use: number;
  readonly params: Schema.Json;
  readonly token?: typeof Ticket.Type;
}

/** An installed host owns policy. An independent Program driver has no such requirement. */
export interface Guard {
  readonly parked: Effect.Effect<void>;
  readonly input: (message: {
    id: DeliveryId;
    metadata: Metadata;
    message: Schema.Json;
    inbox?: number;
  }) => Effect.Effect<boolean>;
  readonly handoff: (work: Handoff, metadata?: Metadata) => Effect.Effect<boolean>;
  readonly owner: { name: Name; id: Id };
}
export type GuardFor = (job: { name: Name; id: Id }, parked: Effect.Effect<void>) => Guard;
export const Guard = Context.Reference<Guard | undefined>("@kalfa/program/Guard", {
  defaultValue: () => undefined,
});
