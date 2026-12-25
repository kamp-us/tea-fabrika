/**
 * A step is one message handled all or nothing. It is kept as one record: what changed, what was said, what was asked of
 * the outside, and the reply. It never waits and never touches the world, so it can be looked at whole before it is kept.
 */
import { Context, Effect, Schema } from "effect"
import { claim, type Construction } from "./Construction.ts"
import * as Patch from "./Patch.ts"
import type * as State from "./State.ts"

type Json = Schema.Json

/**
 * What one step did to one state, in saved form and small. `redo` makes the change again and `undo` takes it back. It is a
 * schema, so a library can keep changes in a state of its own.
 */
export const Change = Schema.Struct({
  state: Schema.String,
  /** The version the state had. A change of another version is never applied. */
  version: Schema.optionalKey(Schema.Int),
  redo: Patch.Patch,
  undo: Patch.Patch
})
export type Change = typeof Change.Type

/** A whole step, after its handler is done and before it is kept. */
export interface Whole {
  /** `input`: a message. `answer`: the outside world answered a command. `start`: the first requests of the program's commands. */
  readonly kind: "input" | "answer" | "start"
  /** The name of the input or of the command. */
  readonly name: string
  /** The payload of the input, or of the request that was answered. */
  readonly payload: Json
  /** The step's place among all messages of the process. It only grows. */
  readonly at: number
  /** The place of the input that led to this step: its own, or that of the input whose request was answered. None for the process's own work. */
  readonly root: number | undefined
  /** Every state that changed, whoever owns it. */
  readonly changes: ReadonlyArray<Change & { readonly reversible: boolean }>
  readonly events: ReadonlyArray<{ readonly tag: string; readonly event: Json }>
  /** The outside work it asks for. None of it has begun. */
  readonly requests: ReadonlyArray<{ readonly command: string; readonly payload: Json }>
}

/** The step was refused, not by its own code. Nothing of it is kept, and the process goes on. */
export class StepRefused extends Schema.TaggedError<StepRefused>("@kalfa/lab/joined/StepRefused")("StepRefused", {
  reason: Schema.String
}) {
  override get message() {
    return `the step was refused: ${this.reason}`
  }
}

/** A change cannot be applied to what the state holds now. Nothing was written. */
export class CannotApply extends Schema.TaggedError<CannotApply>("@kalfa/lab/joined/CannotApply")("CannotApply", {
  state: Schema.String,
  /** `moved`: something else is there now. `unknown`: no state has the name. `version`: the value means something else now. `unreadable`: today's schema cannot read it. */
  reason: Schema.Literals(["moved", "unknown", "version", "unreadable"])
}) {
  override get message() {
    return `a change of the state "${this.state}" cannot be applied: ${this.reason}`
  }
}

/** The step that is running. Code that writes a state, says an event or asks for a command requires it. */
export class CurrentStep extends Context.Service<CurrentStep, {
  /** @internal */
  readonly modify: <A, B>(state: State.State<A>, f: (value: A) => readonly [B, A]) => Effect.Effect<B>
  /** @internal */
  readonly remove: (state: State.Any) => Effect.Effect<void>
  /** @internal */
  readonly apply: (changes: ReadonlyArray<Change>) => Effect.Effect<void, CannotApply>
  /** @internal Keeps a value, or removes it with `undefined`, if the step ends in its declared failure, when nothing else of it is kept. */
  readonly keepIfFailed: <A>(state: State.State<A>, value: A | undefined) => Effect.Effect<void>
  /** @internal */
  readonly emit: (tag: string, event: Json) => Effect.Effect<void>
  /** @internal */
  readonly request: (command: string, payload: Json) => Effect.Effect<void>
}>()("@kalfa/lab/joined/CurrentStep") {}

/** The message that the step handles: its id, the same each time the message is handled, and the step's place, which is new in a replay. */
export class CurrentMessage extends Context.Service<CurrentMessage, { readonly id: string; readonly at: number }>()("@kalfa/lab/x-ids/CurrentMessage") {}

export type Watcher = (step: Whole) => Effect.Effect<void, StepRefused, CurrentStep | CurrentMessage | State.CurrentProcess>

/**
 * Looks at every step of the program when its handler is done: inputs, answers of commands, undo, all of them.
 *
 * **Details**
 *
 * - It may refuse: with `StepRefused` nothing of the step is kept, no work it asked for begins, and the program cannot catch it.
 * - It may write states of its own, that are not reversible, and say events. That is kept with the step.
 * - Every watcher sees the same step: what the handler did, and nothing that another watcher adds. So their order does not matter.
 *
 * There is no "before", because a step that is refused afterwards has done nothing.
 */
export const after = <R = never>(
  name: string,
  watcher: (step: Whole) => Effect.Effect<void, StepRefused, R>
): Effect.Effect<void, never, Construction | Exclude<R, CurrentStep | CurrentMessage | State.CurrentProcess>> =>
  claim(name, (names, full) => void names.add("watchers", names.watchers, full, watcher as Watcher))

/** Turns a change around, so that applying it puts back what was there. */
export const invert = ({ redo, undo, ...self }: Change): Change => ({ ...self, redo: undo, undo: redo })

/**
 * Makes changes again, all of them or none. Each has to fit: what it takes away must be what is there now, and today's code
 * must be able to read the result.
 */
export const apply = (changes: ReadonlyArray<Change>): Effect.Effect<void, CannotApply, CurrentStep> =>
  CurrentStep.use((step) => step.apply(changes))

/** Where a change was made, without what was there. */
export const place = ({ redo, state }: Change): Change => ({ state, redo: Patch.place(redo), undo: Patch.place(redo) })

/** Whether two changes touch different places, so that either can be taken back while the other stays. */
export const apart = (a: Change, b: Change): boolean => a.state !== b.state || Patch.apart(a.redo, b.redo)
