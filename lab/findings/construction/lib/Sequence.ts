/** Hands out whole numbers that are never given twice. The caller names it, and undo gives no number back. */
import { Effect, Schema } from "effect"
import { State } from "../kalfa/index.ts"

const Next = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(1)))

export const make = (name: string) =>
  Effect.map(State.make(`${name}/next`, Next, { reversible: false }), (next) => ({
    /** Takes the next number. It is used up when the step is kept. */
    next: State.modify(next, (n) => [n, n + 1])
  }))
