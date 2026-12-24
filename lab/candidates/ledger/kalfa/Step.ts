/**
 * A step is one message handled all or nothing.
 *
 * What a handler writes and what it emits is kept together when the handler succeeds, in one append to the
 * `Journal`, and dropped when it fails. A process takes one step at a time.
 *
 * @stability experimental
 * @since 0.1.0
 */
import { Context, Effect, Option, Schema } from "effect"
import { Patch } from "./Patch.ts"
import type * as State from "./State.ts"

/**
 * What one step did to one state, in saved form.
 *
 * **Details**
 *
 * `redo` makes the change again and `undo` takes it back. Both are small: they hold what changed and not the whole
 * value. `from` and `to` are prints of the value before and after. The value is a schema, so a library can keep
 * changes in a state of its own.
 *
 * @see {@link invert} to turn a change around
 * @see {@link apply} to make a change again
 *
 * @stability experimental
 * @category models
 * @since 0.1.0
 */
export const Change = Schema.Struct({
  state: Schema.String,
  redo: Patch,
  undo: Patch,
  from: Schema.Int,
  to: Schema.Int
})

/**
 * What one step did to one state, in saved form.
 *
 * @stability experimental
 * @category models
 * @since 0.1.0
 */
export type Change = typeof Change.Type

/**
 * A `Change` of the current step, with the annotations of the state it changed.
 *
 * @stability experimental
 * @category models
 * @since 0.1.0
 */
export interface AnnotatedChange extends Change {
  readonly annotations: Context.Context<never>
}

/**
 * The step that is running. Code that writes a state or emits an event requires it.
 *
 * **Details**
 *
 * Only a process provides it, around a handler or around {@link run}. An effect that still requires `CurrentStep` when
 * it reaches a runtime is a write outside a step, and it does not compile.
 *
 * @stability experimental
 * @category services
 * @since 0.1.0
 * @effect-leakable-service
 */
export class CurrentStep extends Context.Service<CurrentStep, {
  /** The id of the message this step handles. A step made by `Step.run` has none. */
  readonly messageId: Option.Option<string>
  /** Every state changed so far in this step, whoever owns the state. */
  readonly changes: Effect.Effect<ReadonlyArray<AnnotatedChange>>
  /** @internal */
  readonly modify: <A, B>(state: State.State<A>, f: (value: A) => readonly [B, A]) => Effect.Effect<B>
  /** @internal */
  readonly put: (change: Change) => Effect.Effect<void>
  /** @internal */
  readonly emit: (tag: string, event: Schema.Json) => Effect.Effect<void>
}>()("@kalfa/program/Step/CurrentStep") {}

/**
 * The running process, as code beside its handlers sees it: a timer, a subscription, a poller.
 *
 * @see {@link run} for the one thing it is for
 *
 * @stability experimental
 * @category services
 * @since 0.1.0
 */
export class Self extends Context.Service<Self, {
  /** @internal */
  readonly run: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, Exclude<R, CurrentStep>>
}>()("@kalfa/program/Step/Self") {}

/**
 * Reads every change the current step has made so far.
 *
 * **When to use**
 *
 * Use in a library that records steps, such as undo or an audit trail, inside a `Middleware` and after the handler.
 *
 * **Details**
 *
 * It holds one entry for each state whose saved form differs from what it was when the step began, whichever library
 * owns the state. It says what will be kept, so a step that later fails kept none of it.
 *
 * @stability experimental
 * @category accessors
 * @since 0.1.0
 */
export const changes: Effect.Effect<ReadonlyArray<AnnotatedChange>, never, CurrentStep> = CurrentStep.use((step) =>
  step.changes
)

/**
 * Turns a change around, so that applying it puts back what was there before.
 *
 * @stability experimental
 * @category combinators
 * @since 0.1.0
 */
export const invert = (self: Change): Change => ({
  state: self.state,
  redo: self.undo,
  undo: self.redo,
  from: self.to,
  to: self.from
})

/**
 * Makes changes again, as writes of the current step.
 *
 * **Details**
 *
 * A change that holds the whole value sets it, whatever the state holds now. A small change needs the value it was made
 * from: when something else has written the state since, the step is refused and nothing of it is kept.
 *
 * @stability experimental
 * @category combinators
 * @since 0.1.0
 */
export const apply = (changes: Iterable<Change>): Effect.Effect<void, never, CurrentStep> =>
  CurrentStep.use((step) => Effect.forEach(changes, step.put, { discard: true }))

/**
 * Runs an effect as one step of the running process.
 *
 * **When to use**
 *
 * Use in work that runs beside the handlers, when an answer from outside is ready to be kept.
 *
 * **Details**
 *
 * The step waits for its turn like any message. All that the effect writes and emits is kept together or not at all.
 *
 * @stability experimental
 * @category running
 * @since 0.1.0
 */
export const run = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, Exclude<R, CurrentStep> | Self> =>
  Self.use((self) => self.run(effect))
