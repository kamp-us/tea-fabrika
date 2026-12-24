/**
 * A connection carries one event of one process to one input of another.
 *
 * @stability experimental
 * @since 0.1.0
 */
import { Effect, type Scope, Stream } from "effect"
import type * as Process from "./Process.ts"
import type * as Program from "./Program.ts"

/**
 * The inputs of a program that take an event as it is.
 *
 * @stability experimental
 * @category utility types
 * @since 0.1.0
 */
export type InputFor<P extends Program.Any, Event> = {
  [K in keyof Program.Payloads<P> & string]: Event extends Program.Payloads<P>[K] ? K : never
}[keyof Program.Payloads<P> & string]

/**
 * Connects an event to an input, until the scope closes.
 *
 * **Details**
 *
 * Every event is delivered once, from the first one the sender ever emitted. The message id is made from the sender's
 * id and the event's number, so an event delivered again after a restart is not handled again.
 *
 * A message the receiver refuses with a typed error is logged, and the connection goes on with the next one.
 *
 * **Example** (Brief hears what Notes found)
 *
 * ```ts
 * yield* Connection.make({ from: notes, event: "found", to: brief, input: "heard" })
 * ```
 *
 * @stability experimental
 * @category constructors
 * @since 0.1.0
 */
export const make = <
  From extends Program.Any,
  const Tag extends keyof From["events"] & string,
  To extends Program.Any
>(options: {
  readonly from: Process.Process<From>
  readonly event: Tag
  readonly to: Process.Process<To>
  readonly input: NoInfer<InputFor<To, Program.Event<From, Tag>>>
}): Effect.Effect<void, never, Scope.Scope> =>
  options.from.events.pipe(
    Stream.zipWithIndex,
    Stream.filter(([event]) => event._tag === options.event),
    Stream.runForEach(([{ _tag: _, ...payload }, index]) =>
      options.to.send(options.input as never, payload as never, { id: `${options.from.id}/${index}` }).pipe(
        Effect.catch((error) => Effect.logWarning(`${options.to.id} refused "${options.input}"`, error))
      )
    ),
    Effect.forkScoped,
    Effect.asVoid
  )
