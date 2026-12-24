/**
 * Runs work every so often, across restarts.
 *
 * @stability experimental
 * @since 0.1.0
 */
import { Clock, Duration, Effect, Schema, type Scope } from "effect"
import { State, Step } from "../kalfa/index.ts"

/**
 * Starts work that runs every so often, for as long as the process lives.
 *
 * **When to use**
 *
 * Use inside the effect that builds a program's handlers.
 *
 * **Details**
 *
 * The time of the next run is saved under `key`, so a restart neither runs early nor forgets. Time that passed while
 * the process was stopped is one run, not one for each time it missed.
 *
 * The work runs outside any step, so the process takes messages meanwhile. It keeps what it learned with `Step.run`.
 *
 * **Gotchas**
 *
 * A process that stops after the work and before the next time is saved does the work again. Work that must not be
 * told twice remembers what it told.
 *
 * @stability experimental
 * @category constructors
 * @since 0.1.0
 */
export const make = <E, R>(
  key: string,
  interval: Duration.Input,
  work: Effect.Effect<void, E, R>
): Effect.Effect<void, never, R | Scope.Scope | State.CurrentProcess | Step.Self> => {
  const nextRun = State.make(`${key}/next-run`, { schema: Schema.Finite, defaultValue: () => 0 })
    .annotate(State.Reversible, false)
  const millis = Duration.toMillis(Duration.fromInputUnsafe(interval))
  return Effect.gen(function*() {
    const wait = (yield* State.get(nextRun)) - (yield* Clock.currentTimeMillis)
    if (wait > 0) yield* Effect.sleep(wait)
    yield* Effect.catchCause(work, (cause) => Effect.logWarning(`"${key}" failed and runs again next time`, cause))
    yield* Step.run(State.set(nextRun, (yield* Clock.currentTimeMillis) + millis))
  }).pipe(Effect.forever, Effect.forkScoped, Effect.asVoid)
}
