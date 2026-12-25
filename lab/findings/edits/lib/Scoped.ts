/**
 * The challenger: one log of whole steps, and any number of undo commands over it.
 *
 * It watches every step and keeps what the step changed, in every state that can go back, whoever wrote it. So no writer
 * can be left out. An undo command is made `over` some states: it takes back the last step that touched one of them, and it
 * takes back all of that step. A step that something later has written over is not taken back: the command says so.
 * A read changes nothing, so it is not in the log. An answer that comes late is in the log and no command starts from it.
 *
 * Nothing in the kernel knows of it. It uses `Step.after`, `Step.apply`, `Step.invert` and `Step.apart`.
 */
import { Effect, Schema } from "effect"
import { State, Step } from "../../../candidates/joined/kalfa/index.ts"
import { say } from "./Words.ts"

/** `late`: the step was an answer of the outside world. It is kept, so that what it wrote over is not taken back, and no command starts from it. */
const Act = Schema.Struct({ of: Schema.String, late: Schema.optionalKey(Schema.Literal(true)), changes: Schema.Array(Step.Change) })
type Act = typeof Act.Type
const Log = Schema.Struct({ done: Schema.Array(Act), undone: Schema.Array(Act) })

const apart = (a: Act, b: Act) => a.changes.every((one) => b.changes.every((two) => Step.apart(one, two)))

export const make = (name = "edits") => State.library(name, `Scoped.make("${name}")`, Effect.gen(function*() {
  const log = yield* State.make(`${name}/log`, { schema: Log, defaultValue: () => ({ done: [], undone: [] }), reversible: false })

  /** Every state that some undo command is over. A step that touched none of them is not kept. */
  const scoped = new Set<string>()

  yield* Step.after(name, Effect.fnUntraced(function*(step) {
    // A step that wrote the log is an undo or a redo of ours.
    if (step.changes.some(({ state }) => state === log.name)) return
    const changes = step.changes.flatMap(({ reversible, ...change }) => (reversible ? [change] : []))
    if (!changes.some(({ state }) => scoped.has(state))) return
    const { done, undone } = yield* State.get(log)
    const act = { of: step.name, changes, ...(step.kind === "input" ? {} : { late: true as const }) }
    // What was undone can still come back if this step touched other places.
    yield* State.set(log, { done: [...done, act], undone: undone.filter((old) => apart(old, act)) })
  }))

  /**
   * Undo and redo for the steps that touched one of these states. A step that also touched a state of another command is
   * taken back whole by whichever command comes to it first. With `shared: "refuse"` this command leaves such a step to the other.
   */
  const over = (states: ReadonlyArray<State.Any>, { shared = "take" }: { readonly shared?: "take" | "refuse" } = {}) => {
    const names = new Set(states.map((state) => state.name))
    for (const name of names) scoped.add(name)
    const touches = (act: Act) => act.late !== true && act.changes.some(({ state }) => names.has(state))
    const foreign = (act: Act) => (shared === "refuse" ? act.changes.find(({ state }) => !names.has(state) && scoped.has(state)) : undefined)
    const undo = Effect.fnUntraced(function*() {
      const { done, undone } = yield* State.get(log)
      const at = done.findLastIndex(touches)
      if (at < 0) return yield* say("nothingToUndo")
      const act = done[at]!
      const other = foreign(act)
      if (other !== undefined) return yield* say("cannotUndo", { of: act.of, state: other.state, reason: "shared" })
      const written = done.slice(at + 1).flatMap((later) => later.changes).find((later) => act.changes.some((change) => !Step.apart(change, later)))
      if (written !== undefined) return yield* say("cannotUndo", { of: act.of, state: written.state, reason: "moved" })
      yield* Step.apply(act.changes.toReversed().map(Step.invert)).pipe(
        Effect.andThen(State.set(log, { done: done.toSpliced(at, 1), undone: [...undone, act] })),
        Effect.andThen(say("undone", { of: act.of })),
        Effect.catch(({ reason, state }) => say("cannotUndo", { of: act.of, state, reason }))
      )
    })
    const redo = Effect.fnUntraced(function*() {
      const { done, undone } = yield* State.get(log)
      const at = undone.findLastIndex(touches)
      if (at < 0) return yield* say("nothingToRedo")
      const act = undone[at]!
      const other = foreign(act)
      if (other !== undefined) return yield* say("cannotRedo", { of: act.of, state: other.state, reason: "shared" })
      yield* Step.apply(act.changes).pipe(
        Effect.andThen(State.set(log, { done: [...done, act], undone: undone.toSpliced(at, 1) })),
        Effect.andThen(say("redone", { of: act.of })),
        Effect.catch(({ reason, state }) => Effect.andThen(State.set(log, { done, undone: undone.toSpliced(at, 1) }), say("cannotRedo", { of: act.of, state, reason })))
      )
    })
    return { undo, redo }
  }
  return { over, log }
}))
