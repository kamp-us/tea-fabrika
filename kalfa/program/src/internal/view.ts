import { Schema } from "effect";

import { DeliveryId } from "../Step.ts";
import type { Parts } from "./parts.ts";

/**
 * A kept schema's JSON form, typed as its caller's public types say. The parts were erased when the program was made, so the caller names the
 * type its own generics carry, as `build` gives `any`; `Schema.make` rebuilds the codec over the same AST with that said. Neither a page nor the
 * Ledger provides a decoding service, and the journal provides none either, so the codec needs none.
 */
const jsonOf = <A>(schema: Schema.Top): Schema.Codec<A, Schema.Json> =>
  Schema.make<Schema.Codec<A, Schema.Json>>(Schema.toCodecJson(schema).ast);

/**
 * The codec of what a program shows, to and from the JSON a `shown` entry holds: the one place a page and the code that writes `shown` entries
 * read it from. None for a program with no outputs.
 */
export const showCodec = <Out>(parts: Parts): Schema.Codec<Out, Schema.Json> | undefined =>
  parts.outputs === undefined ? undefined : jsonOf<Out>(parts.outputs);

/** The codec of a program's messages, to and from the JSON an inbox entry holds. None for a program with no inputs. */
export const inputCodec = <In>(parts: Parts): Schema.Codec<In, Schema.Json> | undefined =>
  parts.input === undefined ? undefined : jsonOf<In>(parts.input);

/** A step's output, on the pane's output stream: the delivery ids it answers and the output's JSON form. Ledger `type`: `shown`. */
export const Shown = Schema.TaggedStruct("shown", {
  answers: Schema.Array(DeliveryId),
  value: Schema.Json,
});

/** A step that failed with a typed error: the delivery id it answers and the error's tag. Ledger `type`: `refused`. */
export const Refused = Schema.TaggedStruct("refused", {
  answers: DeliveryId,
  error: Schema.String,
});

/** One entry of a pane's output stream: `shown` or `refused`. The view entry reads them, and the Cloudflare runner writes them. */
export const OutputEntry = Schema.Union([Shown, Refused]);
