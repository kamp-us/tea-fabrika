/**
 * Keeps a trail of what each step of a program changed.
 *
 * @stability experimental
 * @since 0.1.0
 */
import { DateTime, Effect, Layer, Option, Schema } from "effect"
import { Middleware, Program, State, Step } from "../kalfa/index.ts"

/**
 * One line of the trail.
 *
 * @stability experimental
 * @category schemas
 * @since 0.1.0
 */
export class Entry extends Schema.Class<Entry>("@kalfa/audit/Audit/Entry")({
  at: Schema.DateTimeUtc,
  input: Schema.String,
  messageId: Schema.NullOr(Schema.String),
  states: Schema.Array(Schema.String)
}) {}

/**
 * The middleware that writes the trail. {@link audited} adds it.
 *
 * @stability experimental
 * @category middleware
 * @since 0.1.0
 */
export class Trail extends Middleware.Service<Trail>()("@kalfa/audit/Audit/Trail") {}

/**
 * Writes one line for every step that changed something, for the inputs declared so far.
 *
 * @stability experimental
 * @category combinators
 * @since 0.1.0
 */
export const audited: <const P extends Program.Any>(self: P) => Program.AddMiddleware<P, typeof Trail> = Program
  .middleware(Trail)

const trail = State.make("@kalfa/audit/trail", { schema: Schema.Array(Entry), defaultValue: () => [] })
  .annotate(State.Reversible, false)

/**
 * Reads the trail, oldest line first.
 *
 * @stability experimental
 * @category accessors
 * @since 0.1.0
 */
export const entries: Effect.Effect<ReadonlyArray<Entry>, never, State.CurrentProcess> = State.get(trail)

/**
 * Implements the trail, in the process's own states.
 *
 * @stability experimental
 * @category layers
 * @since 0.1.0
 */
export const layer: Layer.Layer<Trail> = Layer.succeed(Trail, (step, { input }) =>
  Effect.tap(step, () =>
    Effect.gen(function*() {
      const { changes, messageId } = yield* Step.CurrentStep
      const states = (yield* changes).map(({ state }) => state)
      if (states.length === 0) return
      const entry = new Entry({ at: yield* DateTime.now, input, messageId: Option.getOrNull(messageId), states })
      yield* State.update(trail, (all) => [...all, entry])
    })))
