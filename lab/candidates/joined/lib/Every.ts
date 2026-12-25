/**
 * Work that comes round by itself, also across restarts. It is a command that asks for itself again: its waiting is outside
 * work, so the time of the next round is saved with the request.
 */
import { Clock, Duration, Effect, Schema } from "effect"
import { Command, type Construction, type Outside, State, type Step } from "../kalfa/index.ts"

type InStep = Step.CurrentStep | State.CurrentProcess

/** A wait that is longer than the interval means that the clock was set back. Then it is over. */
const sleepUntil = (at: number, every: number): Effect.Effect<void> =>
  Effect.flatMap(Clock.currentTimeMillis, (now) => (now >= at || at - now > every ? Effect.void : Effect.sleep(at - now)))
const millis = (interval: Duration.Input) => Duration.toMillis(Duration.fromInputUnsafe(interval))

/** Takes a step at the first start, and then each time the interval has passed. Time that passed while the process was down is one step. */
export const make = <R>(name: string, interval: Duration.Input, step: Effect.Effect<void, never, R>) => {
  const every = millis(interval)
  return State.library(name, `Every.make("${name}")`, Effect.gen(function*() {
    const timer: Command.Command<{ readonly at: number }> = yield* Command.make(name, {
      payload: { at: Schema.Finite },
      success: Schema.Void,
      start: { at: 0 },
      run: ({ at }) => sleepUntil(at, every),
      onSuccess: () => Effect.andThen(again, step)
    })
    const again: Effect.Effect<void, never, InStep> = Effect.flatMap(Clock.currentTimeMillis, (now) => Command.request(timer, { at: now + every }))
  })) as Effect.Effect<void, never, Construction | Exclude<R, InStep>>
}

/**
 * Looks at something outside every so often, and takes a step only when the answer is another one than last time. A look
 * that finds nothing new leaves nothing on record. A look that fails is made again next time.
 *
 * The first look is made at once. The others fall at fixed times after the last answer that was new, so a restart neither
 * looks early nor puts a look off. One that was missed while the process was down is not made up.
 */
export const look = <S extends Schema.Codec<any, any>, E, Needs, R>(name: string, options: {
  readonly every: Duration.Input
  readonly success: S
  readonly run: Effect.Effect<S["Type"], E, Needs>
  readonly onChange: (now: S["Type"]) => Effect.Effect<void, never, R>
}) => {
  const every = millis(options.every)
  const saved = Schema.toCodecJson(options.success) as unknown as Schema.Codec<S["Type"], Schema.Json>
  const same = Schema.toEquivalence(options.success)
  return State.library(name, `Every.look("${name}")`, Effect.gen(function*() {
    const looking: Command.Command<{ readonly at: number; readonly last: Schema.Json }> = yield* Command.make(name, {
      payload: { at: Schema.Finite, last: Schema.Json },
      success: options.success,
      start: { at: 0, last: null },
      run: Effect.fnUntraced(function*({ at, last }) {
        const before = last === null ? undefined : Schema.decodeUnknownOption(saved)(last)
        for (let next = at;; next += every) {
          const now = yield* Clock.currentTimeMillis
          // The first look, or a clock that was set back: now. Late: at the next of the fixed times.
          if (before === undefined || next - now > every) next = now
          else if (now > next) next += Math.ceil((now - next) / every) * every
          yield* sleepUntil(next, every)
          const found = yield* Effect.option(Effect.tapError(options.run, (error) => Effect.logWarning(`"${name}" failed, and looks again next time`, error)))
          if (found._tag === "Some" && !(before?._tag === "Some" && same(before.value, found.value))) return found.value
        }
      }),
      onSuccess: (now) =>
        Effect.gen(function*() {
          const last = yield* Effect.orDie(Schema.encodeUnknownEffect(saved)(now))
          yield* Command.request(looking, { at: (yield* Clock.currentTimeMillis) + every, last: last as Schema.Json })
          yield* options.onChange(now)
        })
    })
  })) as Effect.Effect<void, never, Construction | Outside<Needs> | Exclude<R, InStep>>
}
