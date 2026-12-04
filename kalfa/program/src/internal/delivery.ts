import { Effect, Predicate } from "effect";
import { SecureRandom, WebCrypto } from "effect/crypto";
import { type Delivery, DeliveryId } from "../Step.ts";

/** The mark on a delivery. `Symbol.for`, so two copies of the package know each other's deliveries. */
export const DeliveryTypeId: unique symbol = Symbol.for("@kalfa/program/Delivery");

/** Whether a value from the input stream is a delivery, made by `deliver`, and not a plain message. */
export const isDelivery = (value: unknown): value is Delivery<unknown> => Predicate.hasProperty(value, DeliveryTypeId);

/**
 * A new delivery id: a random UUID, from the random bytes of Effect's `WebCrypto` reference, so it adds no requirement and a test can swap
 * it. Never a count: a count starts again in a new process, and an id that repeats is a resend to the Ledger.
 */
export const mint: Effect.Effect<DeliveryId> = Effect.service(WebCrypto.WebCrypto).pipe(
  Effect.flatMap((crypto) => SecureRandom.make((size) => crypto.getRandomValues(new Uint8Array(size))).uuidV4()),
  Effect.map((uuid) => DeliveryId.make(uuid)),
);
