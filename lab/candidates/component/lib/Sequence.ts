/** Ids that are never given twice. A field of the Model: two sequences are two fields. */
import { Effect, Schema } from "effect"
import { forwardOnly } from "../kalfa/Library.ts"

const first = { next: 1 }
/** The field. Data saved before the program had it starts at 1. Undo leaves it alone. */
export const Sequence = forwardOnly(Schema.Struct({ next: Schema.Int })).pipe(Schema.withDecodingDefaultKey(Effect.succeed(first)))
export type Sequence = typeof Sequence.Type
export const start: Sequence = first
/** The next id, and the sequence after it. */
export const take = (self: Sequence): readonly [id: number, after: Sequence] => [self.next, { next: self.next + 1 }]
