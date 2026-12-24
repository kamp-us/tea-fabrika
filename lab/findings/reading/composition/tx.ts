/** Notes with four libraries, in the `tx` model. Audit and RateLimit are written here as a stranger would. */
import { Clock, Duration, Effect, Schema } from "effect"
import { Cell, Process, Program } from "../../../contenders/tx/kernel/index.ts"
import * as Sequence from "../../../contenders/tx/lib/Sequence.ts"
import * as Undo from "../../../contenders/tx/lib/Undo.ts"

// ---- the two libraries ----
export const Audit = {
  make: (name: string) => {
    const cell = Cell.make(`${name}/trail`, { schema: Schema.Array(Schema.String), initial: [] })
    const recorded = (input: string) => <A, E, R>(step: Effect.Effect<A, E, R>) =>
      Effect.tap(step, () => Cell.update(cell, (all) => [...all, input]))
    return { cell, recorded }
  }
}
export class RateLimited extends Schema.TaggedError<RateLimited>()("RateLimited", { retryAfterMillis: Schema.Number }) {}
export const RateLimit = {
  make: (name: string, options: { readonly limit: number; readonly window: Duration.Input }) => {
    const cell = Cell.make(`${name}/window`, {
      schema: Schema.Struct({ startedAt: Schema.Number, count: Schema.Int }),
      initial: { startedAt: 0, count: 0 }
    })
    const length = Duration.toMillis(Duration.fromInputUnsafe(options.window))
    const limited = <A, E, R>(step: Effect.Effect<A, E, R>) =>
      Effect.gen(function*() {
        const now = yield* Clock.currentTimeMillis
        const was = yield* Cell.get(cell)
        const is = now - was.startedAt < length ? { ...was, count: was.count + 1 } : { startedAt: now, count: 1 }
        yield* Cell.set(cell, is)
        if (is.count > options.limit) return yield* new RateLimited({ retryAfterMillis: is.startedAt + length - now })
        return yield* step
      })
    return { cell, limited }
  }
}

// ---- the program ----
export const Saved = Schema.TaggedStruct("saved", { id: Schema.Int })
export const notes = Cell.make("notes", { schema: Schema.Array(Schema.String), initial: [] })
const ids = Sequence.make("notes/ids") // Sequence 1
export const audit = Audit.make("notes/audit") // Audit 1
const saves = RateLimit.make("notes/saves", { limit: 3, window: "1 minute" }) // RateLimit 1

export const Notes = (except: ReadonlyArray<Cell.ReadOnly<any>> = [ids.cell, audit.cell, saves.cell]) => { // Undo 1
  const undo = Undo.make("notes/undo", { except }) // Undo 2
  return Program.make("notes", {
    inputs: {
      save: Program.input(Schema.Struct({ text: Schema.String }), ({ text }) =>
        Effect.gen(function*() {
          yield* Cell.update(notes, (all) => [...all, text])
          yield* Process.say(Saved, { id: yield* ids.next }) // Sequence 2
        }).pipe(undo.tracked, audit.recorded("save"), saves.limited)), // Undo 3, Audit 2, RateLimit 2: in every handler
      undo: Program.input(Schema.Struct({}), () => Effect.asVoid(undo.undo).pipe(audit.recorded("undo"))), // Undo 4, Audit 3
      redo: Program.input(Schema.Struct({}), () => Effect.asVoid(undo.redo).pipe(audit.recorded("redo"))) // Undo 5, Audit 4
    }
  })
}
