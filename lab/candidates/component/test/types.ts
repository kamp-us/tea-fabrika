/** The mistakes a newcomer makes, each refused by the compiler. `test/compile-errors.sh` prints what it says. */
import { Effect, Schema } from "effect"
import { Component, UiSchema } from "effect/ui"
import { Process, Step } from "../kalfa/index.ts"
import { Brief } from "../programs/Brief.ts"
import { Events, Message, Notes, Plain } from "../programs/Notes.ts"
import { Look, Watch, Worktree } from "../programs/Watch.ts"

const Msg = UiSchema.TaggedEnum({ go: {} })
const Def = Component.define({ name: "X", model: Schema.Struct({ n: Schema.Int }), message: Msg, events: Events })
const init = () => ({ n: 0 })

// 1. Outside work in a step: a host call is an Effect, and `update` returns a Model or a step.
// @ts-expect-error
Def.logic({ init, update: { go: () => Effect.map(Worktree, () => ({ n: 1 })) } })
// 2. The same, by awaiting it.
// @ts-expect-error
Def.logic({ init, update: { go: async ($) => $.evolve({ n: 1 }) } })
// 3. Running the Effect itself, in place of a Command.
// @ts-expect-error
Def.logic({ init, update: { go: ($) => $.run(Effect.void) } })
// 4. A message with no handler.
// @ts-expect-error
Def.logic({ init, update: {} })
// 5. A field that is not in the Model.
// @ts-expect-error
Def.logic({ init, update: { go: ($) => $.evolve({ m: 1 }) } })
// 6. An event that is not one of the program's.
// @ts-expect-error
Def.logic({ init, update: { go: ($) => $.emit({ _tag: "nope" }) } })
// 7. Changing the Model in place.
// @ts-expect-error
Def.logic({ init, update: { go: ($) => { $.model.n = 1; return $.model } } })

export const processes = Effect.gen(function*() {
  const notes = yield* Process.make(Notes, { id: "n" })
  const watch = yield* Process.make(Watch, { id: "w", props: { folder: ".", everyMillis: 1 } })
  const brief = yield* Process.make(Brief, { id: "b" })
  // 8. The props of a program that has some.
  // @ts-expect-error
  yield* Process.make(Watch, { id: "w" })
  // 9. A wrong payload.
  // @ts-expect-error
  yield* notes.send(Message.save({ txt: "x" }))
  // 10. A message that only the program's own Command may send.
  // @ts-expect-error
  yield* watch.send({ _tag: "looked", why: "scan", changes: [] })
  // 11. A wire whose message cannot take the event.
  // @ts-expect-error
  yield* Process.connect(notes, brief, { found: "changed" })
  // 12. A wire for an event that the sender does not say.
  // @ts-expect-error
  yield* Process.connect(notes, brief, { fond: "heard" })
  // 13. Reading gives plain data. There is nothing to write with, and writing on it is refused.
  // @ts-expect-error
  ;(yield* notes.model).notes.push({ id: 1, text: "x", archived: false })
  yield* Process.connect(notes, brief, { found: "heard" })
  yield* Process.connect(watch, brief, { changed: "changed" })
})
// 14. A host capability nobody gave: `Look` is left in the requirements.
// @ts-expect-error
export const missing: Effect.Effect<unknown, unknown, import("../kalfa/Journal.ts").Journal | import("effect").Scope.Scope> = processes
export const given = Effect.provide(processes, Look.layer)
void [Plain, Step]
