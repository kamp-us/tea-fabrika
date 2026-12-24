/** Notes with four libraries, in the `service` model. Audit and RateLimit are written here as a stranger would. */
import { Clock, Duration, Effect, Schema } from "effect"
import { Program, State, Step } from "../../../contenders/service/kernel/index.ts"
import * as Sequence from "../../../contenders/service/lib/Sequence.ts"
import * as Undo from "../../../contenders/service/lib/Undo.ts"

// ---- the two libraries ----
export const Audit = {
  make: <const Name extends string>(name: Name) => {
    const state = State.make(`${name}/trail`, { schema: Schema.Array(Schema.String), defaultValue: () => [] })
    /** Goes in `around`. It cannot say which input ran: `around` is told nothing but the step. */
    const track = <A, E, R>(step: Effect.Effect<A, E, R>) =>
      Effect.tap(step, () =>
        Effect.flatMap(Step.changes, (changes) =>
          changes.length === 0
            ? Effect.void
            : state.update((all) => [...all, changes.map((change) => change.name).join()])))
    return { state, track }
  }
}
export class RateLimited extends Schema.TaggedError<RateLimited>()("RateLimited", { retryAfterMillis: Schema.Number }) {}
export const RateLimit = {
  make: <const Name extends string>(name: Name, options: { readonly limit: number; readonly window: Duration.Input }) => {
    const state = State.make(`${name}/window`, {
      schema: Schema.Struct({ startedAt: Schema.Number, count: Schema.Int }),
      defaultValue: () => ({ startedAt: 0, count: 0 })
    })
    const length = Duration.toMillis(Duration.fromInputUnsafe(options.window))
    const check = Effect.gen(function*() {
      const now = yield* Clock.currentTimeMillis
      const was = yield* state
      const is = now - was.startedAt < length ? { ...was, count: was.count + 1 } : { startedAt: now, count: 1 }
      yield* state.set(is)
      if (is.count > options.limit) return yield* new RateLimited({ retryAfterMillis: is.startedAt + length - now })
    })
    return { state, check }
  }
}

// ---- the program ----
export const notes = State.make("notes", { schema: Schema.Array(Schema.String), defaultValue: () => [] })
const ids = Sequence.make("notes/ids") // Sequence 1
export const audit = Audit.make("notes/audit") // Audit 1
const saves = RateLimit.make("notes/saves", { limit: 3, window: "1 minute" }) // RateLimit 1

export const Notes = Program.make("notes", {
  inputs: {
    save: Schema.Struct({ text: Schema.String }),
    undo: Schema.Struct({}), // Undo 1
    redo: Schema.Struct({}) // Undo 2
  },
  events: { saved: Schema.Struct({ id: Schema.Int }), ...Undo.events }, // Undo 3
  error: RateLimited // RateLimit 2
})

export const NotesLive = (except: ReadonlyArray<State.Any> = [ids.state, audit.state, saves.state]) => { // Undo 4
  const undo = Undo.make("notes/undo", { except }) // Undo 5
  return Program.implement(Notes, {
    around: (step) => audit.track(undo.track(step)), // Undo 6, Audit 2: the program nests the wrappers by hand
    inputs: {
      save: Effect.fnUntraced(function*({ text }) {
        yield* saves.check // RateLimit 3: `around` keeps the step's error type, so a limit cannot live there
        yield* notes.update((all) => [...all, text])
        yield* Notes.say("saved", { id: yield* ids.next }) // Sequence 2
      }),
      undo: () => Effect.flatMap(undo.undo, (out) => (out ? Notes.say("undone", out) : Notes.say("nothing", {}))), // Undo 7
      redo: () => Effect.flatMap(undo.redo, (out) => (out ? Notes.say("redone", out) : Notes.say("nothing", {}))) // Undo 8
    }
  })
}

// The claim beside `RateLimit 3`, held by the compiler: a wrapper that adds an error is not an `Around`.
// @ts-expect-error
export const cannot: Program.Around = (step) => Effect.andThen(saves.check, step)
