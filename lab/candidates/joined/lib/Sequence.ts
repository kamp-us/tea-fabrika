/** Hands out whole numbers that are never given twice. The caller names it, and undo gives no number back. */
import { Effect, Schema } from "effect"
import { State } from "../kalfa/index.ts"

export const make = (name: string) =>
  State.library(name, `Sequence.make("${name}")`, Effect.map(
    State.make(`${name}/next`, { schema: Schema.Int, defaultValue: () => 1, reversible: false }),
    (next) => ({
      /** Takes the next number. It is used up when the step is kept. */
      next: State.modify(next, (n) => [n, n + 1])
    })
  ))
