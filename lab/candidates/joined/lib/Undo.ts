/**
 * Undo and redo for any program, with a private history.
 *
 * One undo takes back the person's last act: its step, and the answers of the outside work it asked for. An answer that came
 * late, after something else had changed the same place, stands alone: it is taken back by itself first, and the act with
 * the next undo. What the process did of its own, such as a timer's step, is never taken back.
 */
import { Array, Effect, Schema } from "effect"
import { State, Step } from "../kalfa/index.ts"

const Act = Schema.Struct({
  /** The input or the command it is named after. */
  of: Schema.String,
  /** The place of the input that led to it. The process's own work has none. */
  root: Schema.optionalKey(Schema.Int),
  /** An answer that stands alone. */
  late: Schema.optionalKey(Schema.Literal(true)),
  /** It cannot be taken back any more, and stands in the way of what it touched. */
  stands: Schema.optionalKey(Schema.Literal(true)),
  changes: Schema.Array(Step.Change)
})
type Act = typeof Act.Type
const History = Schema.Struct({
  done: Schema.Array(Act),
  undone: Schema.Array(Act),
  /** Acts up to this place are forgotten. An answer to one of them could only be half of an act. */
  forgotten: Schema.Int
})

/** What it adds to the inputs a program takes, and to the events it says. */
export const inputs = {
  undo: Schema.Struct({}).annotate({ description: "Take back your last change." }),
  redo: Schema.Struct({}).annotate({ description: "Put back what the last undo took." })
}
const Cannot = { of: Schema.String, state: Schema.String, reason: Schema.String }
export const events = {
  undone: { of: Schema.String },
  redone: { of: Schema.String },
  nothingToUndo: {},
  nothingToRedo: {},
  cannotUndo: Cannot,
  cannotRedo: Cannot
}
const say = (tag: keyof typeof events, event: Schema.Json = {}) => Step.CurrentStep.use((step) => step.emit(tag, event))

const apart = (a: Act, b: Act) => a.changes.every((one) => b.changes.every((two) => Step.apart(one, two)))
/** Whether it can be lifted out from under all that came after it. */
const isFree = (acts: ReadonlyArray<Act>, at: number) => acts.slice(at + 1).every((later) => apart(acts[at]!, later))

/** Makes undo for the program that is being constructed. It gives the two handlers: `{ save, archive, ...undo }`. */
export const make = Effect.fnUntraced(function*({ depth = 100 }: { readonly depth?: number } = {}) {
  const history = yield* State.make("undo/history", {
    schema: History,
    defaultValue: () => ({ done: [], undone: [], forgotten: 0 }),
    reversible: false
  })

  yield* Step.after("undo", Effect.fnUntraced(function*(step) {
    if (step.kind === "input" && (step.name === "undo" || step.name === "redo")) return
    const changes = step.changes.flatMap(({ reversible, ...change }) => (reversible ? [change] : []))
    if (changes.length === 0) return
    const { done, forgotten, undone } = yield* State.get(history)
    const { name: of, root } = step
    const own: Act = root === undefined ? { of, changes } : { of, root, changes }
    if (step.kind === "input") {
      const all = [...done, own]
      const gone = all.slice(0, Math.max(0, all.length - depth)).map((act) => act.root ?? 0)
      return yield* State.set(history, { done: Array.takeRight(all, depth), undone: [], forgotten: Math.max(forgotten, ...gone) })
    }
    // What was undone can still come back if this touched other places.
    const redo = undone.some((act) => !apart(act, own)) ? [] : undone
    const cause = root === undefined ? -1 : done.findIndex((act) => act.root === root && act.late === undefined && act.stands === undefined)
    if (cause >= 0 && done.slice(cause + 1).every((act) => apart(act, own))) {
      const whole = done.with(cause, { ...done[cause]!, changes: [...done[cause]!.changes, ...changes] })
      return yield* State.set(history, { done: whole, undone: redo, forgotten })
    }
    const stands = root === undefined || root <= forgotten
    const act: Act = { ...own, ...(stands ? { stands: true } : { late: true }) }
    yield* State.set(history, { done: Array.takeRight([...done, act], depth), undone: redo, forgotten })
  }))

  const undo = Effect.fnUntraced(function*() {
    const { done, undone, forgotten } = yield* State.get(history)
    const act = done.findLastIndex((act) => act.late === undefined && act.stands === undefined)
    const late = done.findLastIndex((act) => act.late === true)
    const at = act >= 0 && (isFree(done, act) || late < act) ? act : late
    if (at < 0) return yield* say("nothingToUndo")
    const { changes, of } = done[at]!
    yield* Step.apply(changes.toReversed().map(Step.invert)).pipe(
      Effect.andThen(State.set(history, { done: done.toSpliced(at, 1), undone: [...undone, done[at]!], forgotten })),
      Effect.andThen(say("undone", { of })),
      // It stands from now on, so that the next undo goes on to the act before it.
      Effect.catch(({ reason, state }) =>
        Effect.andThen(State.set(history, { done: done.with(at, { ...done[at]!, stands: true }), undone, forgotten }), say("cannotUndo", { of, state, reason })))
    )
  })
  const redo = Effect.fnUntraced(function*() {
    const { done, undone, forgotten } = yield* State.get(history)
    const act = undone.at(-1)
    if (act === undefined) return yield* say("nothingToRedo")
    const rest = undone.slice(0, -1)
    yield* Step.apply(act.changes).pipe(
      Effect.andThen(State.set(history, { done: [...done, act], undone: rest, forgotten })),
      Effect.andThen(say("redone", { of: act.of })),
      Effect.catch(({ reason, state }) => Effect.andThen(State.set(history, { done, undone: rest, forgotten }), say("cannotRedo", { of: act.of, state, reason })))
    )
  })
  return { undo, redo }
})
