/** Runs work every so often, also across restarts: the time of the next run is saved. */
import { Clock, Duration, Effect, Schema } from "effect"
import { State, Step } from "../kalfa/index.ts"

const Time = Schema.Finite.pipe(Schema.withConstructorDefault(Effect.succeed(0)))

export const make = Effect.fnUntraced(function*<E, R>(name: string, interval: Duration.Input, work: Effect.Effect<void, E, R>) {
  const nextRun = yield* State.make(`${name}/next-run`, Time, { reversible: false })
  const millis = Duration.toMillis(Duration.fromInputUnsafe(interval))
  yield* Effect.gen(function*() {
    const wait = (yield* State.get(nextRun)) - (yield* Clock.currentTimeMillis)
    if (wait > 0) yield* Effect.sleep(wait)
    yield* Effect.catchCause(work, (cause) => Effect.logWarning(`"${name}" failed and runs again next time`, cause))
    yield* Step.run(State.set(nextRun, (yield* Clock.currentTimeMillis) + millis))
  }).pipe(Effect.forever, Effect.forkScoped)
})
