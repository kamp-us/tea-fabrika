/**
 * Hands out whole numbers that are never given twice, also across restarts.
 *
 * @stability experimental
 * @since 0.1.0
 */
import { type Effect, Schema } from "effect"
import { State, type Step } from "../kalfa/index.ts"

const TypeId = "~@kalfa/sequence/Sequence"

/**
 * A saved sequence of whole numbers.
 *
 * @stability experimental
 * @category models
 * @since 0.1.0
 */
export interface Sequence {
  readonly [TypeId]: { readonly next: State.State<number> }
}

/**
 * Declares a sequence that starts at 1.
 *
 * **Details**
 *
 * The caller names it. Two names are two sequences, and each process counts on its own.
 *
 * It only moves forward: a library that takes steps back leaves it alone, so an undone step does not give its number
 * back.
 *
 * **Example** (Two sequences in one program)
 *
 * ```ts
 * const noteIds = Sequence.make("note-ids")
 * const listIds = Sequence.make("list-ids")
 * ```
 *
 * @stability experimental
 * @category constructors
 * @since 0.1.0
 */
export const make = (key: string): Sequence => ({
  [TypeId]: {
    next: State.make(`${key}/next`, { schema: Schema.Int, defaultValue: () => 1 }).annotate(State.Reversible, false)
  }
})

/**
 * Takes the next number. The number is used up when the step is kept, so a step that fails skips none.
 *
 * @stability experimental
 * @category operations
 * @since 0.1.0
 */
export const next = (self: Sequence): Effect.Effect<number, never, Step.CurrentStep> =>
  State.modify(self[TypeId].next, (n) => [n, n + 1])
