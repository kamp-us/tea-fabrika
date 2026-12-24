/**
 * Undo and redo for any program.
 *
 * Add it to the declaration with {@link undoable} and provide {@link layer}. The program then takes two more messages,
 * `undo` and `redo`. Each takes back or puts back everything one step changed, in every state the step touched,
 * whichever library owns the state.
 *
 * **Example** (Notes with undo)
 *
 * ```ts
 * const Notes = Program.make("notes", { inputs: { save: { text: Schema.String } } }).pipe(Undo.undoable)
 *
 * const NotesLayer = Notes.toLayer({ save }).pipe(Layer.provide(Undo.layer()))
 * ```
 *
 * @stability experimental
 * @since 0.1.0
 */
import { Array, Context, Effect, Layer, Schema } from "effect"
import { Middleware, Program, State, Step } from "../kalfa/index.ts"

/**
 * The messages and events that {@link undoable} adds to a program.
 *
 * **Details**
 *
 * The events of a step that is taken back stay emitted: they said what was true then. `undone` and `redone` name the
 * states that changed.
 *
 * @stability experimental
 * @category models
 * @since 0.1.0
 */
export const Undo = Program.make("undo", {
  inputs: {
    undo: Schema.Struct({}).annotate({ description: "Take back what the last step changed." }),
    redo: Schema.Struct({}).annotate({ description: "Put back what the last undo took." })
  },
  events: {
    undone: { states: Schema.Array(Schema.String) },
    redone: { states: Schema.Array(Schema.String) },
    nothingToUndo: {},
    nothingToRedo: {}
  }
})

/**
 * The middleware that remembers what each step changed. {@link undoable} adds it.
 *
 * @stability experimental
 * @category middleware
 * @since 0.1.0
 */
export class Remember extends Middleware.Service<Remember>()("@kalfa/undo/Undo/Remember") {}

/**
 * Makes every step of the inputs declared so far one that `undo` can take back, and adds `undo` and `redo`.
 *
 * @stability experimental
 * @category combinators
 * @since 0.1.0
 */
export const undoable = <const P extends Program.Any>(self: P) =>
  self.pipe(Program.middleware(Remember), Program.merge(Undo))

const Changes = Schema.Array(Step.Change)
const stacks = State.make("@kalfa/undo/stacks", {
  schema: Schema.Struct({ done: Schema.Array(Changes), undone: Schema.Array(Changes) }),
  defaultValue: () => ({ done: [], undone: [] })
}).annotate(State.Reversible, false)

/**
 * Implements undo.
 *
 * **Details**
 *
 * `depth` is how many steps it remembers, 100 when left out. A state annotated `State.Reversible` as `false` is left
 * as it is.
 *
 * @stability experimental
 * @category layers
 * @since 0.1.0
 */
export const layer = (options?: {
  readonly depth?: number | undefined
}): Layer.Layer<Remember | Program.Implementation<"undo">> => {
  const depth = options?.depth ?? 100

  const remember = Effect.gen(function*() {
    const changes = Array.filter(yield* Step.changes, ({ annotations }) => Context.get(annotations, State.Reversible))
    if (changes.length === 0) return
    yield* State.update(stacks, ({ done }) => ({ done: Array.takeRight([...done, changes], depth), undone: [] }))
  })

  return Layer.merge(
    Layer.succeed(Remember, (step) => Effect.tap(step, () => remember)),
    Undo.toLayer({
      undo: Effect.fnUntraced(function*() {
        const changes = yield* State.modify(stacks, ({ done, undone }) => {
          const last = done.at(-1)
          return last === undefined
            ? [undefined, { done, undone }]
            : [last, { done: done.slice(0, -1), undone: [...undone, last] }]
        })
        if (changes === undefined) return yield* Undo.emit("nothingToUndo", {})
        yield* Step.apply(changes.map(Step.invert))
        yield* Undo.emit("undone", { states: changes.map(({ state }) => state) })
      }),
      redo: Effect.fnUntraced(function*() {
        const changes = yield* State.modify(stacks, ({ done, undone }) => {
          const last = undone.at(-1)
          return last === undefined
            ? [undefined, { done, undone }]
            : [last, { done: [...done, last], undone: undone.slice(0, -1) }]
        })
        if (changes === undefined) return yield* Undo.emit("nothingToRedo", {})
        yield* Step.apply(changes)
        yield* Undo.emit("redone", { states: changes.map(({ state }) => state) })
      })
    })
  )
}
