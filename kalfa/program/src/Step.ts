/**
 * A step's delivery: the id of the message it handles, and the metadata that came with it.
 *
 * **Details**
 *
 * The code that reads an inbox hands each message in with `deliver`, so the step's delivery id is the inbox entry's id. A plain value in the
 * input stream gets a new id when it arrives, and no metadata. A step reads both with `yield* Program.Step`; nothing outside a step can, so
 * reading it in an init, an output or plain code does not compile. The program carries the metadata to the step and reads none of it.
 */
import { Context, Schema } from "effect";

import { DeliveryTypeId } from "./internal/delivery.ts";

/**
 * The id of the message a step handles: 1 to 255 letters, digits, `-`, `_`, `.` and `:`, the Ledger entry id's shape, so an inbox entry id
 * is one as it is.
 *
 * @category models
 */
export const DeliveryId = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_.:-]{1,255}$/u)).pipe(
  Schema.brand("@kalfa/program/DeliveryId"),
);

export type DeliveryId = typeof DeliveryId.Type;

/**
 * What came with a message beside its body, in named slots that other packages own, each holding JSON.
 *
 * @category models
 */
export const Metadata = Schema.Record(Schema.String, Schema.Json);

export type Metadata = typeof Metadata.Type;

/**
 * Inside a step: its delivery id and its metadata. It is missing everywhere else, so code outside a step that reads it does not compile.
 *
 * @category services
 */
export class Step extends Context.Service<
  Step,
  {
    /** The delivery id: the one handed in with `deliver`, or one made when the message arrived. A step run again reads the same one. */
    readonly id: DeliveryId;
    /** The metadata handed in with `deliver`, the same object, or `{}`. */
    readonly metadata: Metadata;
  }
>()("@kalfa/program/Step") {}

/**
 * A message with its delivery id and metadata, as the code that reads an inbox hands it in.
 *
 * @category models
 */
export interface Delivery<M> {
  readonly [DeliveryTypeId]: typeof DeliveryTypeId;
  readonly message: M;
  /** The id the step reads, or none, and the message gets a new one when it arrives. */
  readonly id: DeliveryId | undefined;
  readonly metadata: Metadata;
}

/**
 * Hands a message to a process with its delivery id and metadata. Left out, the id is made when the message arrives and the metadata is
 * `{}`. The metadata object is kept as it is, not copied.
 *
 * @category constructors
 */
export const deliver = <M>(
  message: M,
  options: { readonly id?: DeliveryId | undefined; readonly metadata?: Metadata | undefined },
): Delivery<M> => ({
  [DeliveryTypeId]: DeliveryTypeId,
  message,
  id: options.id,
  metadata: options.metadata ?? {},
});
