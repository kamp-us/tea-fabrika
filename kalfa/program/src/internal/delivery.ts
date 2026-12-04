import { Predicate } from "effect";
import type { Delivery } from "../Step.ts";

/** The mark on a delivery. `Symbol.for`, so two copies of the package know each other's deliveries. */
export const DeliveryTypeId: unique symbol = Symbol.for("@kalfa/program/Delivery");

/** Whether a value from the input stream is a delivery, made by `deliver`, and not a plain message. */
export const isDelivery = (value: unknown): value is Delivery<unknown> => Predicate.hasProperty(value, DeliveryTypeId);
