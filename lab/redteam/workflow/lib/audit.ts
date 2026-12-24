// Audit: an ordinary library by a stranger. Which step changed which state, and when, in a log that only grows.
// It imports the public kernel only. Same trick as the builder's Undo: a Layer that wraps Store.
import { Clock, Context, Effect, Layer, Option, Schema } from "effect"
import { Process, Step, Store } from "../../../contenders/workflow/kernel.ts"

const Line = Schema.Struct({ at: Schema.Number, step: Schema.String, state: Schema.String })
const text = Schema.fromJsonString(Schema.Array(Line))
const key = "audit/lines"

export class Audit extends Context.Service<Audit, {
  readonly lines: Effect.Effect<ReadonlyArray<typeof Line.Type>, never, Process>
}>()("redteam/Audit") {}

export const layer = Layer.effectContext(Effect.gen(function*() {
  const inner = yield* Store
  const load = (process: string) =>
    Effect.flatMap(inner.get(process, key), (row) =>
      Option.isNone(row) ? Effect.succeed([]) : Effect.orDie(Schema.decodeEffect(text)(row.value)))
  const note = (process: string, state: string) =>
    Effect.gen(function*() {
      const step = yield* Effect.serviceOption(Step) // not in the type of Store.set, so it can only be looked for
      const lines = [...(yield* load(process)), {
        at: yield* Clock.currentTimeMillis,
        step: Option.match(step, { onNone: () => "outside any step", onSome: (s) => s.id }),
        state
      }]
      yield* inner.set(process, key, yield* Effect.orDie(Schema.encodeEffect(text)(lines)))
    })
  return Context.make(Store, Store.of({
    get: inner.get,
    set: (p, n, v) => Effect.andThen(inner.set(p, n, v), note(p, n)),
    remove: (p, n) => Effect.andThen(inner.remove(p, n), note(p, n))
  })).pipe(Context.add(Audit, { lines: Effect.flatMap(Process, (p) => load(p.id)) }))
}))
