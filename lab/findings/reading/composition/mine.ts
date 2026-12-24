/** Notes with four libraries, in the API this study would ship. Audit and RateLimit are in `../lib`. */
import { Array, Effect, Layer, Schema } from "effect"
import { Program, State } from "../kalfa/index.ts"
import * as Audit from "../lib/Audit.ts"
import * as RateLimit from "../lib/RateLimit.ts"
import * as Sequence from "../lib/Sequence.ts"
import * as Undo from "../lib/Undo.ts"

export const Notes = Program.make("notes", {
  inputs: { save: { text: Schema.String } },
  events: { saved: { id: Schema.Int } }
}).pipe(Undo.undoable, Audit.audited, RateLimit.limited) // Undo 1, Audit 1, RateLimit 1

export const notes = State.make("notes", { schema: Schema.Array(Schema.String), defaultValue: () => [] })
const ids = Sequence.make("note-ids") // Sequence 1

export const NotesLayer = Notes.toLayer({
  save: Effect.fnUntraced(function*({ text }) {
    yield* State.update(notes, Array.append(text))
    yield* Notes.emit("saved", { id: yield* Sequence.next(ids) }) // Sequence 2
  })
}).pipe(Layer.provide([Undo.layer(), Audit.layer, RateLimit.layer({ limit: 3, window: "1 minute" })])) // Undo 2, Audit 2, RateLimit 2
