/** Hands out whole numbers that are never given twice. The caller names it, and undo gives no number back. */
import { Effect, Schema } from "effect"
import { State } from "../kalfa/index.ts"

const Next = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(1)))

/** `renamedFrom` is a name the caller gave it before. The library turns it into the private name it saved under then. */
export const make = (name: string, { renamedFrom = [] }: { readonly renamedFrom?: ReadonlyArray<string> } = {}) =>
  Effect.map(State.make(`${name}/next`, Next, { reversible: false, renamedFrom: renamedFrom.map((old) => `${old}/next`) }), (next) => ({
    /** Takes the next number. It is used up when the step is kept. */
    next: State.modify(next, (n) => [n, n + 1])
  }))
