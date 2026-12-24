// Undo: an ordinary library. It imports the public kernel only: the Store service, the Step service, Process.
// It works by wrapping Store. Every write of every state goes through Store, whoever owns the state, so the wrapper
// sees them all. It keeps its journal in the same store, so the journal commits in the same transaction as the step.
import { Context, Effect, Layer, Option, Schema } from "effect"
import { Process, Step, Store, Writing } from "../kernel.ts"

const Write = Schema.Struct({ name: Schema.String, before: Schema.NullOr(Schema.String), after: Schema.String })
const Entry = Schema.Struct({ step: Schema.String, writes: Schema.Array(Write) })
const Journal = Schema.Struct({ done: Schema.Array(Entry), undone: Schema.Array(Entry) })
type Journal = typeof Journal.Type
const text = Schema.fromJsonString(Journal)
const key = "undo/journal"

export class Undo extends Context.Service<Undo, {
  /** Take back everything the last step wrote. False when there is nothing to take back. */
  readonly undo: Effect.Effect<boolean, never, Process | Writing>
  /** Put back what the last undo took. False when there is nothing to put back. */
  readonly redo: Effect.Effect<boolean, never, Process | Writing>
}>()("lab/Undo") {}

/** Opt in: provide this layer to a program. `skip` names the states undo leaves alone. */
export const layer = (options: { readonly skip?: (name: string) => boolean } = {}) =>
  Layer.effectContext(Effect.gen(function*() {
    const inner = yield* Store
    const load = (process: string) =>
      Effect.flatMap(inner.get(process, key), (row): Effect.Effect<Journal> =>
        Option.isNone(row) ? Effect.succeed({ done: [], undone: [] }) : Effect.orDie(Schema.decodeEffect(text)(row.value)))
    const save = (process: string, journal: Journal) =>
      Effect.flatMap(Effect.orDie(Schema.encodeEffect(text)(journal)), (value) => inner.set(process, key, value))

    const wrapped = Store.of({
      get: inner.get,
      remove: inner.remove,
      set: (process, name, value) =>
        Effect.gen(function*() {
          const step = yield* Effect.serviceOption(Step)
          if (Option.isSome(step) && !options.skip?.(name)) {
            const before = Option.getOrNull(yield* inner.get(process, name))
            const journal = yield* load(process)
            const last = journal.done.at(-1)
            const write = { name, before, after: value }
            // The step's id, never its position, says which writes belong together.
            const done = last?.step === step.value.id
              ? [...journal.done.slice(0, -1), { step: last.step, writes: [...last.writes, write] }]
              : [...journal.done, { step: step.value.id, writes: [write] }]
            yield* save(process, { done, undone: [] })
          }
          yield* inner.set(process, name, value)
        })
    })

    const move = (from: "done" | "undone") =>
      Effect.gen(function*() {
        const process = yield* Process
        yield* Writing
        const journal = yield* load(process.id)
        const entry = journal[from].at(-1)
        if (!entry) return false
        const writes = from === "done" ? entry.writes.toReversed() : entry.writes
        for (const write of writes) {
          const value = from === "done" ? write.before : write.after
          yield* value === null ? inner.remove(process.id, write.name) : inner.set(process.id, write.name, value)
        }
        yield* save(process.id, from === "done"
          ? { done: journal.done.slice(0, -1), undone: [...journal.undone, entry] }
          : { done: [...journal.done, entry], undone: journal.undone.slice(0, -1) })
        return true
      })

    return Context.make(Store, wrapped).pipe(Context.add(Undo, { undo: move("done"), redo: move("undone") }))
  }))
