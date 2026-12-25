/**
 * Undo and redo for any program, with a private history.
 *
 * One undo takes back the person's last act: its step, and the answers of the outside work it asked for. An answer that came
 * late, after something else had changed the same place, stands alone: it is taken back by itself first, and the act with
 * the next undo. What the process did of its own, such as a timer's step, is never taken back.
 */
import { Effect, Schema } from "effect"
import { State, Step } from "../kalfa/index.ts"

const Act = Schema.Struct({
  /** The input or the command it is named after. */
  of: Schema.String,
  /** The place of the input that led to it. The process's own work has none. */
  root: Schema.optionalKey(Schema.Int),
  /** An answer that stands alone. */
  late: Schema.optionalKey(Schema.Literal(true)),
  /** It is never taken back, and stands in the way of what it touched before. Only the places are kept. */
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
/** Two that stand next to each other are one, so that a timer that ticks for a year takes the room of one. */
const PLACES = 64
const standing = (acts: ReadonlyArray<Act>, { changes, of }: Act): ReadonlyArray<Act> => {
  const last = acts.at(-1)
  if (last === undefined) return []
  const all = [...(last.stands ? last.changes : []), ...changes.map(Step.place)]
  const places = [...new Map(all.map((change) => [JSON.stringify(change), change])).values()]
  const few = places.length <= PLACES ? places : [...new Set(places.map(({ state }) => state))].map((state) => ({ state, redo: { set: null }, undo: { set: null } }))
  return [...(last.stands ? acts.slice(0, -1) : acts), { of, stands: true, changes: few }]
}

/** Makes undo for the program that is being constructed. It gives the two handlers: `{ save, archive, ...undo }`. */
export const make = ({ depth = 100 }: { readonly depth?: number } = {}) => State.library("undo", "Undo.make()", Effect.gen(function*() {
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
      const acts = all.filter((act) => act.stands === undefined)
      const from = acts.length <= depth ? 0 : all.indexOf(acts.at(-depth)!)
      return yield* State.set(history, { done: all.slice(from), undone: [], forgotten: Math.max(forgotten, ...all.slice(0, from).map((act) => act.root ?? 0)) })
    }
    // What was undone can still come back if this touched other places.
    const redo = undone.some((act) => !apart(act, own)) ? [] : undone
    const cause = root === undefined ? -1 : done.findIndex((act) => act.root === root && act.late === undefined && act.stands === undefined)
    if (cause >= 0 && done.slice(cause + 1).every((act) => apart(act, own))) {
      const whole = done.with(cause, { ...done[cause]!, changes: [...done[cause]!.changes, ...changes] })
      return yield* State.set(history, { done: whole, undone: redo, forgotten })
    }
    const next = root === undefined || root <= forgotten ? standing(done, own) : [...done, { ...own, late: true as const }]
    yield* State.set(history, { done: next, undone: redo, forgotten })
  }))

  const undo = Effect.fnUntraced(function*() {
    const { done, undone, forgotten } = yield* State.get(history)
    const act = done.findLastIndex((act) => act.late === undefined && act.stands === undefined)
    const late = done.findLastIndex((act) => act.late === true)
    const at = act >= 0 && (isFree(done, act) || late < act) ? act : late
    if (at < 0) return yield* say("nothingToUndo")
    const { changes, of } = done[at]!
    // A list that something else has moved may hold an item that looks right at the place of another. So this is not tried.
    const under = done.slice(at + 1).flatMap((later) => later.changes).find((later) => changes.some((change) => !Step.apart(change, later)))
    const lift = under === undefined ? Step.apply(changes.toReversed().map(Step.invert)) : Effect.fail(new Step.CannotApply({ state: under.state, reason: "moved" }))
    yield* lift.pipe(
      Effect.andThen(State.set(history, { done: done.toSpliced(at, 1), undone: [...undone, done[at]!], forgotten })),
      Effect.andThen(say("undone", { of })),
      // It stands from now on, so that the next undo goes on to the act before it.
      Effect.catch(({ reason, state }) =>
        Effect.andThen(State.set(history, { done: done.with(at, { of, stands: true, changes: changes.map(Step.place) }), undone, forgotten }), say("cannotUndo", { of, state, reason })))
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
}))
