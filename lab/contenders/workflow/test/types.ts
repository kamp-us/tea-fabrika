// T10: types. This file is only compiled (`npx tsc --noEmit -p contenders/workflow`). Each `@ts-expect-error` is a
// mistake a newcomer could make. If one of them started to compile, tsc would fail here. The real compiler messages
// are in REPORT.md.
import { Effect, Layer, Schema } from "effect"
import { engine, program, step, view } from "../kernel.ts"
import { notes, Notes } from "../programs/notes.ts"
import { Watch, WatchLive } from "../programs/watch.ts"

// 1. A missing requirement does not compile: Watch needs a Host and nobody gave one.
const noHost = WatchLive.pipe(Layer.provideMerge(engine("x.sqlite")))
// @ts-expect-error  Type 'Host' is not assignable to type 'never'
export const run1 = Effect.runPromise(Watch.send("w1", "m1", "scan", { folder: "src" }).pipe(Effect.provide(noHost)))

// 2. Read-only code cannot write: `view` does not provide `Writing`.
// @ts-expect-error  Type 'Writing' is not assignable to ...
export const bad2 = Notes.toLayer({ ...({} as any), find: () => view("find", notes.set([])) })
// @ts-expect-error  a write outside any step leaves `Writing` (and Store, Process) unprovided
export const bad2b: Effect.Effect<void, never, never> = notes.set([])

// 3. Errors are typed: a step's error must have a schema, and a handler must deal with it.
class TooLong extends Schema.TaggedError<TooLong>()("TooLong", { max: Schema.Number }) {}
const P = program("typed", { inputs: { go: Schema.Struct({}) }, events: {} })
const failing = step("go", Effect.fail(new TooLong({ max: 3 })), { error: TooLong })
export const typed: Effect.Effect<void, TooLong, unknown> = failing
// @ts-expect-error  a handler may not fail: Type 'TooLong' is not assignable to type 'never'
export const bad3 = P.toLayer({ go: () => failing })
// @ts-expect-error  a step that can fail with no error schema does not compile
export const bad3b = step("go", Effect.fail(new TooLong({ max: 3 })))

// 4. Inputs and events are typed by name and by shape.
// @ts-expect-error  "sav" is not an input of Notes
export const bad4 = Notes.send("n1", "m1", "sav", { text: "x" })
// @ts-expect-error  `text` must be a string
export const bad4b = Notes.send("n1", "m1", "save", { text: 1 })
// @ts-expect-error  `saved` carries an id, not a text
export const bad4c = Notes.say("saved", { text: "x" })

// NOT caught (compiles, wrong at run time): saying an event outside any step is a type error only because `Step`
// is unprovided at the handler, but two steps with one name in one handler compile and the second never runs.
export const notCaught = P.toLayer({
  go: () => Effect.andThen(step("same", Effect.void), step("same", Effect.void))
})
