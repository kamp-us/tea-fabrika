import { Context, Effect, Schema } from "effect";

import type { DeliveryId, Metadata } from "../Step.ts";
import type { Ticket } from "./deferred.ts";
import type { Id, Name } from "./schemas.ts";

/** The host refuses this step for its sender. The step fails with it, its input is dropped, and the process goes on. */
export class HandoffDenied extends Schema.TaggedError<HandoffDenied>()("HandoffDenied", {}) {}
export const isDenied = Schema.is(HandoffDenied);
/** Refuse the running step so from inside a call it made. The call has no error of its own, so its type names none. */
export const deny: Effect.Effect<never> = Effect.fail(
  new HandoffDenied({}),
) as Effect.Effect<never>;

export interface Waiting {
  readonly _tag: "waiting";
  readonly wake: Effect.Effect<void>;
}

/** The saved timer that woke the process, and the process's saved states then. */
interface Due {
  readonly ref: string;
  readonly states: Readonly<Record<string, Schema.Json>>;
}

interface Handoff {
  readonly id: DeliveryId;
  readonly key: string;
  readonly tool: string;
  readonly use: number;
  readonly params: Schema.Json;
  readonly token?: typeof Ticket.Type;
}

/** An installed host owns policy. An independent Program driver has no such requirement. */
export interface Guard {
  readonly timer: (origin: Effect.Effect<Metadata | "init" | undefined>) => Effect.Effect<Metadata>;
  readonly parked: Effect.Effect<void>;
  readonly input: (
    message: {
      id: DeliveryId;
      metadata: Metadata;
      message: Schema.Json;
      inbox?: number;
      /** Set by the process itself for its own timer, never read from a message. */
      due?: Due;
    },
    outstanding?: {
      readonly after: number;
      readonly matches: (message: Schema.Json) => boolean;
    },
  ) => Effect.Effect<boolean | { id: DeliveryId; metadata: Metadata; message: Schema.Json }>;
  readonly retry: (metadata: Metadata) => Effect.Effect<boolean>;
  readonly handoff: (work: Handoff, metadata?: Metadata) => Effect.Effect<boolean>;
  readonly owner: { name: Name; id: Id };
}
/** `program` is the installed program this life runs, as the host gave it, never a name a record says. */
export type GuardFor = (
  job: { name: Name; id: Id },
  parked: Effect.Effect<void>,
  program?: object,
) => Guard;
export const Guard = Context.Reference<Guard | undefined>("@kalfa/program/Guard", {
  defaultValue: () => undefined,
});
