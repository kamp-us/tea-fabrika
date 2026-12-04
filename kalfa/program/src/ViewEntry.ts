/**
 * The entries on a pane's output stream, as a page reads them: `shown`, one output and the delivery ids it answers, and `refused`, a step that
 * failed with a typed error, the delivery id it answers and the error's tag.
 *
 * **Details**
 *
 * The entry's Ledger `type` is its `_tag`, and the body holds the `_tag` too. A `shown` entry's `value` is the output's JSON form, under the
 * codec a view's `data` holds; `decodeEntry` reads it back to the program's own type.
 */
import { Result, Schema } from "effect";
import { DeliveryId } from "./Step.ts";
import type { OutputOf, View } from "./ViewDefine.ts";

/**
 * A step's output, on the pane's output stream: the delivery ids it answers and the output's JSON form. Ledger `type`: `shown`.
 *
 * @category models
 */
export const Shown = Schema.TaggedStruct("shown", { answers: Schema.Array(DeliveryId), value: Schema.Json });

/**
 * A step that failed with a typed error: the delivery id it answers and the error's tag. Ledger `type`: `refused`.
 *
 * @category models
 */
export const Refused = Schema.TaggedStruct("refused", { answers: DeliveryId, error: Schema.String });

/**
 * One entry of a pane's output stream: `shown` or `refused`.
 *
 * @category models
 */
export const OutputEntry = Schema.Union([Shown, Refused]);

/**
 * An output entry as a page reads it: a `shown` entry's `value` decoded with the program's outputs codec.
 *
 * @category models
 */
export type Heard<Out> =
  | { readonly _tag: "shown"; readonly answers: ReadonlyArray<DeliveryId>; readonly value: Out }
  | typeof Refused.Type;

const readEntry = Schema.decodeUnknownResult(Schema.toCodecJson(OutputEntry));

/**
 * Decodes an output entry's body for this view. Pure: a body that fits neither entry, or a value the outputs schema refuses, is a failure.
 *
 * @category reads
 */
export const decodeEntry =
  <P, Node>(view: View<P, Node>) =>
  (body: unknown): Result.Result<Heard<OutputOf<P>>, Schema.SchemaError> =>
    Result.flatMap(readEntry(body), (entry): Result.Result<Heard<OutputOf<P>>, Schema.SchemaError> =>
      entry._tag === "refused"
        ? Result.succeed(entry)
        : Result.map(Schema.decodeUnknownResult(view.data)(entry.value), (value) => ({
            _tag: "shown",
            answers: entry.answers,
            value,
          })),
    );
