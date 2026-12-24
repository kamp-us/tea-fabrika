/**
 * The mistakes an author is most likely to make, each held by `@ts-expect-error`. `errors/print.sh` takes those lines
 * out and writes what the compiler says to `errors/ERRORS.txt`.
 */
import { Effect, Layer, Schema } from "effect"
import { Connection, Journal, Process, Program, State } from "../kalfa/index.ts"
import * as Audit from "../lib/Audit.ts"
import * as RateLimit from "../lib/RateLimit.ts"
import * as Undo from "../lib/Undo.ts"
import { Brief } from "../programs/Brief.ts"
import { Notes, NotesLayer } from "../programs/Notes.ts"
import { Watch, WatchLayer } from "../programs/Watch.ts"

const count = State.make("count", { schema: Schema.Int, defaultValue: () => 0 })
declare const run: <A, E>(effect: Effect.Effect<A, E>) => void
declare const notes: Process.Process<typeof Notes>
declare const watch: Process.Process<typeof Watch>
declare const brief: Process.Process<typeof Brief>

const Tally = Program.make("tally", {
  inputs: { add: { by: Schema.Int }, reset: {} },
  events: { added: { total: Schema.Int } }
})

// 1a. An event the program did not declare.
// @ts-expect-error
export const m1a = Tally.emit("adde", { total: 1 })
// 1b. An event with the wrong fields.
// @ts-expect-error
export const m1b = Tally.emit("added", { count: 1 })

// 2. An input was added to the declaration, and its handler forgotten.
// @ts-expect-error
export const m2 = Tally.toLayer({ add: ({ by }) => State.update(count, (n) => n + by) })

// 3a. Read-only code that writes.
// @ts-expect-error
run(notes.query(State.set(count, 1)))
// 3b. A write with no step around it.
// @ts-expect-error
run(State.set(count, 1))

// 4a. Undo was added to the declaration, and its layer forgotten.
const Undoable = Tally.pipe(Undo.undoable)
const UndoableLayer = Undoable.toLayer({ add: () => Effect.void, reset: () => Effect.void })
const start = Effect.scoped(Process.make(Undoable, { id: "t" }))
// @ts-expect-error
run(start.pipe(Effect.provide(Layer.provideMerge(UndoableLayer, Journal.layerMemory))))
// 4b. The host capability was forgotten.
const startWatch = Effect.scoped(Process.make(Watch, { id: "w", args: { folder: "src" } }))
// @ts-expect-error
run(startWatch.pipe(Effect.provide(Layer.provideMerge(WatchLayer, Journal.layerMemory))))

// 5a. A state used as if it were its value.
export const m5a = Effect.gen(function*() {
  // @ts-expect-error
  const n = yield* count
  return n
})
// 5b. A value of the wrong type.
// @ts-expect-error
export const m5b = State.set(count, "one")

// 6. A library that brings an input the program already has.
const Clash = Program.make("editor", { inputs: { undo: { steps: Schema.Int } } }).pipe(Undo.undoable)
// @ts-expect-error
export const m6 = Clash.toLayer({ undo: () => Effect.void })

// 7. A handler that fails with an error the program did not declare.
class TooBig extends Schema.TaggedError<TooBig>()("TooBig", {}) {}
export const m7 = Tally.toLayer({
  // @ts-expect-error
  add: Effect.fnUntraced(function*({ by }) {
    if (by > 10) return yield* new TooBig()
  }),
  reset: () => Effect.void
})

// 8. A handler of one program that emits another program's event.
const Wrong = Brief.toLayer({ heard: () => Effect.void, changed: () => Notes.emit("missing", { id: 1 }) })
// @ts-expect-error
run(Effect.scoped(Process.make(Brief, { id: "b" })).pipe(Effect.provide(Layer.provideMerge(Wrong, Journal.layerMemory))))

// 9. A connection to an input that does not take the event.
// @ts-expect-error
run(Effect.scoped(Connection.make({ from: notes, event: "found", to: brief, input: "changed" })))

// 10. A message with a misspelled name, and one with a misspelled field.
// @ts-expect-error
run(notes.send("sav", { text: "tea" }))
// @ts-expect-error
run(notes.send("save", { txt: "tea" }))

// These are right, and compile. A test file of mistakes with no right use in it proves little.
run(Effect.scoped(Process.make(Notes, { id: "n" })).pipe(Effect.provide(Layer.provideMerge(NotesLayer, Journal.layerMemory))))
run(Effect.scoped(Connection.make({ from: watch, event: "changed", to: brief, input: "changed" })))
export const all = Tally.pipe(Undo.undoable, Audit.audited, RateLimit.limited)

// What the compiler does NOT catch, in this API and in every prototype.
export const notCaught = Tally.toLayer({
  // A forgotten `yield*`: the write is made and thrown away, and nothing says so.
  add: Effect.fnUntraced(function*() {
    State.set(count, 1)
  }),
  // A handler that emits nothing at all.
  reset: () => Effect.void
})
