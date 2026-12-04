import { Predicate, type Schema } from "effect";
import type { Delivery } from "../Step.ts";
import type { Link } from "./timers.ts";

/** The mark on a delivery. `Symbol.for`, so two copies of the package know each other's deliveries. */
export const DeliveryTypeId: unique symbol = Symbol.for("@kalfa/program/Delivery");

/** Whether a value from the input stream is a delivery, made by `deliver`, and not a plain message. */
export const isDelivery = (value: unknown): value is Delivery<unknown> => Predicate.hasProperty(value, DeliveryTypeId);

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
}

/** An encoded delivery of `json`. */
export const deliverEncoded = (
  json: Schema.Json,
  options: {
    readonly id: string;
    readonly metadata: Readonly<Record<string, Schema.Json>>;
    readonly link?: Link | undefined;
  },
): Encoded => ({
  [EncodedTypeId]: EncodedTypeId,
  json,
  id: options.id,
  metadata: options.metadata,
  link: options.link,
});

/** Whether a value from the input stream is an encoded delivery. */
export const isEncoded = (value: unknown): value is Encoded => Predicate.hasProperty(value, EncodedTypeId);
