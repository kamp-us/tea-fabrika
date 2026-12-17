import { Effect, Predicate, type Schema } from "effect";
import { SecureRandom, WebCrypto } from "effect/crypto";

import { type Delivery, DeliveryId } from "../Step.ts";
import type { Link } from "./timers.ts";

/** The mark on a delivery. `Symbol.for`, so two copies of the package know each other's deliveries. */
export const DeliveryTypeId: unique symbol = Symbol.for("@kalfa/program/Delivery");

/** Whether a value from the input stream is a delivery, made by `deliver`, and not a plain message. */
export const isDelivery = (value: unknown): value is Delivery<unknown> =>
  Predicate.hasProperty(value, DeliveryTypeId);

/**
 * A new delivery id: a random UUID, from the random bytes of Effect's `WebCrypto` reference, so it adds no requirement and a test can swap
 * it. Never a count: a count starts again in a new process, and an id that repeats is a resend to the Ledger.
 */
export const mint: Effect.Effect<DeliveryId> = Effect.service(WebCrypto.WebCrypto).pipe(
  Effect.flatMap((crypto) =>
    SecureRandom.make((size) => crypto.getRandomValues(new Uint8Array(size))).uuidV4(),
  ),
  Effect.map((uuid) => DeliveryId.make(uuid)),
);

/** The mark on an encoded delivery. */
const EncodedTypeId: unique symbol = Symbol.for("@kalfa/program/Encoded");

/**
 * Inside the package only: a message already in its JSON form, with its delivery id, metadata and the writer's span, as an inbox on the
 * Ledger hands it in. The run decodes it with the program's own inputs before its journal saves it, and saves the JSON as it came.
 */
export interface Encoded {
  readonly [EncodedTypeId]: typeof EncodedTypeId;
  readonly json: Schema.Json;
  readonly id: string;
  readonly metadata: Readonly<Record<string, Schema.Json>>;
  readonly link: Link | undefined;
  /** The inbox revision it came from, when a host that sleeps reads the inbox itself: the journal keeps it with the message. */
  readonly inbox: number | undefined;
}

/** An encoded delivery of `json`. */
export const deliverEncoded = (
  json: Schema.Json,
  options: {
    readonly id: string;
    readonly metadata: Readonly<Record<string, Schema.Json>>;
    readonly link?: Link | undefined;
    readonly inbox?: number | undefined;
  },
): Encoded => ({
  [EncodedTypeId]: EncodedTypeId,
  json,
  id: options.id,
  metadata: options.metadata,
  link: options.link,
  inbox: options.inbox,
});

/** Whether a value from the input stream is an encoded delivery. */
export const isEncoded = (value: unknown): value is Encoded =>
  Predicate.hasProperty(value, EncodedTypeId);
