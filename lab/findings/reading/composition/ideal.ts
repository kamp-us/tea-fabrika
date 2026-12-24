/** Notes with four libraries, in the `ideal` model. Audit and RateLimit are written here as a stranger would. */
import { Array, Clock, Duration, Effect, Schema } from "effect"
import { Program, State, Step } from "../../../contenders/ideal/kalfa/index.ts"
import * as Sequence from "../../../contenders/ideal/lib/Sequence.ts"
import * as Undo from "../../../contenders/ideal/lib/Undo.ts"

// ---- the two libraries ----
// Audit needs no state of its own: the kernel keeps every step in memory and hands them out.
export const Audit = {
  entries: Effect.map(Step.history, (steps) => steps.filter((step) => step.writes.length > 0).map((step) => step.input))
}
export class RateLimited extends Schema.TaggedError<RateLimited>()("RateLimited", { retryAfterMillis: Schema.Number }) {}
export const RateLimit = {
  make: (name: string, options: { readonly limit: number; readonly window: Duration.Input }) => {
    const state = State.make(`${name}/window`, {
      schema: Schema.Struct({ startedAt: Schema.Number, count: Schema.Int }),
      initial: { startedAt: 0, count: 0 }
    })
    const length = Duration.toMillis(Duration.fromInputUnsafe(options.window))
    const check = Effect.gen(function*() {
      const now = yield* Clock.currentTimeMillis
      const was = yield* State.get(state)
      const is = now - was.startedAt < length ? { ...was, count: was.count + 1 } : { startedAt: now, count: 1 }
      yield* State.set(state, is)
      if (is.count > options.limit) return yield* new RateLimited({ retryAfterMillis: is.startedAt + length - now })
    })
    return { state, check }
  }
}

// ---- the program ----
export class Saved extends Schema.TaggedClass<Saved>()("saved", { id: Schema.Int }) {}
export const notes = State.make("notes", { schema: Schema.Array(Schema.String), initial: [] })
const ids = Sequence.make("note-ids") // Sequence 1
const saves = RateLimit.make("saves", { limit: 3, window: "1 minute" }) // RateLimit 1

export const Notes = (keep: ReadonlyArray<State.Any> = [Sequence.state(ids), saves.state]) => // Undo 2: name what to keep
  Program.make("notes", {
    save: Program.input({ payload: Schema.Struct({ text: Schema.String }), says: [Saved] }, function*({ text }) {
      yield* saves.check // RateLimit 2: in every handler it limits
      yield* State.update(notes, Array.append(text))
      return new Saved({ id: yield* Sequence.next(ids) }) // Sequence 2
    }),
    ...Undo.inputs({ keep }) // Undo 1
  })
