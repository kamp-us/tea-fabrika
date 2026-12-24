/**
 * Refuses messages that come too fast.
 *
 * @stability experimental
 * @since 0.1.0
 */
import { Clock, Duration, Effect, Layer, Schema } from "effect"
import { Middleware, Program, State } from "../kalfa/index.ts"

/**
 * A message was refused because the limit was reached.
 *
 * @stability experimental
 * @category errors
 * @since 0.1.0
 */
export class RateLimited extends Schema.TaggedError<RateLimited>("@kalfa/rate-limit/RateLimit/RateLimited")(
  "RateLimited",
  { input: Schema.String, retryAfter: Schema.DurationFromMillis }
) {}

/**
 * The middleware that counts and refuses. {@link limited} adds it.
 *
 * @stability experimental
 * @category middleware
 * @since 0.1.0
 */
export class Limit extends Middleware.Service<Limit>()("@kalfa/rate-limit/RateLimit/Limit", { error: RateLimited }) {}

/**
 * Limits the inputs declared so far. Sending to the program can then fail with `RateLimited`.
 *
 * @stability experimental
 * @category combinators
 * @since 0.1.0
 */
export const limited: <const P extends Program.Any>(self: P) => Program.AddMiddleware<P, typeof Limit> = Program
  .middleware(Limit)

const Window = Schema.Struct({ startedAt: Schema.Finite, count: Schema.Int })
const window = State.family((input: string) =>
  State.make(`@kalfa/rate-limit/${input}`, {
    schema: Window,
    defaultValue: () => ({ startedAt: 0, count: 0 })
  }).annotate(State.Reversible, false)
)

/**
 * Allows `limit` messages of each input in each `window`.
 *
 * **Details**
 *
 * Only a message whose step is kept counts. The counters are saved, so a restart does not open a new window.
 *
 * @stability experimental
 * @category layers
 * @since 0.1.0
 */
export const layer = (options: {
  readonly limit: number
  readonly window: Duration.Input
}): Layer.Layer<Limit> => {
  const length = Duration.toMillis(Duration.fromInputUnsafe(options.window))
  return Layer.succeed(Limit, (step, { input }) =>
    Effect.gen(function*() {
      const now = yield* Clock.currentTimeMillis
      const { count, startedAt } = yield* State.updateAndGet(window(input), ({ count, startedAt }) =>
        now - startedAt < length ? { startedAt, count: count + 1 } : { startedAt: now, count: 1 })
      if (count > options.limit) {
        return yield* new RateLimited({ input, retryAfter: Duration.millis(startedAt + length - now) })
      }
    }).pipe(Effect.andThen(step)))
}
