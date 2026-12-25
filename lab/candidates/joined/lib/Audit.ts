/** Keeps a line for each step that changed something: when, what for, and which states. */
import { Array, Clock, Effect, Schema } from "effect"
import { State, Step } from "../kalfa/index.ts"

export const Line = Schema.Struct({ at: Schema.Finite, step: Schema.String, states: Schema.Array(Schema.String) })

export const make = (name: string, { keep = 1000 }: { readonly keep?: number } = {}) => State.library(name, `Audit.make("${name}")`, Effect.gen(function*() {
  const trail = yield* State.make(`${name}/trail`, { schema: Schema.Array(Line), defaultValue: () => [], reversible: false })
  yield* Step.after(name, Effect.fnUntraced(function*(step) {
    if (step.changes.length === 0) return
    const line = { at: yield* Clock.currentTimeMillis, step: `${step.kind} ${step.name}`, states: step.changes.map(({ state }) => state) }
    yield* State.update(trail, (all) => Array.takeRight([...all, line], keep))
  }))
  return trail
}))
