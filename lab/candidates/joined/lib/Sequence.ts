/** Hands out whole numbers that are never given twice. The caller names it, and undo gives no number back. */
import { Effect, Schema } from "effect"
import { State } from "../kalfa/index.ts"

/** `renamedFrom` is a name the caller gave it before. */
export const make = (name: string, { renamedFrom = [] }: { readonly renamedFrom?: ReadonlyArray<string> } = {}) =>
  Effect.map(
    State.make(`${name}/next`, {
      schema: Schema.Int,
      defaultValue: () => 1,
      reversible: false,
      renamedFrom: renamedFrom.map((old) => `${old}/next`)
    }),
    (next) => ({
      /** Takes the next number. It is used up when the step is kept. */
      next: State.modify(next, (n) => [n, n + 1])
    })
  )
