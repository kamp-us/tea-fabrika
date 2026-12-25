/**
 * Undo and redo for any program, with a private history.
 *
 * A program makes it while it is constructed, and hands it its handlers. The history's name and schema are here alone.
 */
import { Array, Context, Effect, Schema } from "effect"
import { State, Step } from "../kalfa/index.ts"
import * as UndoHistory from "./UndoHistory.ts"

const Stacks = UndoHistory.of(Step.Change)

/** What it adds to the messages a program takes, and to the events it emits. */
export const inputs = {
  undo: Schema.Struct({}).annotate({ description: "Take back what the last step changed." }),
  redo: Schema.Struct({}).annotate({ description: "Put back what the last undo took." })
}
export const events = {
  undone: { states: Schema.Array(Schema.String) },
  redone: { states: Schema.Array(Schema.String) },
  nothingToUndo: {},
  nothingToRedo: {}
}
const emit = (tag: keyof typeof events, event: Schema.Json) => Step.CurrentStep.use((step) => step.emit(tag, event))

type Handler = (payload: any) => Effect.Effect<void, any, any>
type Own = (payload: {}) => Effect.Effect<void, never, Step.CurrentStep>

export const make = Effect.fnUntraced(function*({ depth = 100 }: { readonly depth?: number } = {}) {
  const history = yield* State.make("@kalfa/undo/stacks", Stacks.History.pipe(Schema.withConstructorDefault(Effect.succeed({}))), {
    reversible: false
  })

  const remember = Effect.gen(function*() {
    const changes = Array.filter(yield* Step.changes, ({ annotations }) => Context.get(annotations, State.Reversible))
    if (changes.length > 0) yield* State.update(history, (all) => Stacks.remember(all, changes, depth))
  })
  const undo: Own = Effect.fnUntraced(function*() {
    const changes = yield* State.modify(history, Stacks.back)
    if (changes === undefined) return yield* emit("nothingToUndo", {})
    yield* Step.apply(changes.map(Step.invert))
    yield* emit("undone", { states: changes.map(({ state }) => state) })
  })
  const redo: Own = Effect.fnUntraced(function*() {
    const changes = yield* State.modify(history, Stacks.forward)
    if (changes === undefined) return yield* emit("nothingToRedo", {})
    yield* Step.apply(changes)
    yield* emit("redone", { states: changes.map(({ state }) => state) })
  })

  return {
    /** Makes every step of these handlers one that `undo` can take back, and adds `undo` and `redo`. */
    around: <const H extends Record<string, Handler>>(handlers: H) =>
      ({
        ...Object.fromEntries(
          Object.entries(handlers).map(([tag, handler]) => [tag, (payload: any) => Effect.tap(handler(payload), () => remember)])
        ),
        undo,
        redo
      }) as unknown as H & { readonly undo: Own; readonly redo: Own }
  }
})
