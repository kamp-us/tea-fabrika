/**
 * The other way upstream offers to compose: a library as a component of its own, with its own Model, that the program
 * reads and sends to (`shares`, `reads`, `$.send`). It is the least wiring of all, and it does not fit a process.
 */
import { it } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"
import { Component, MessageLog, Renderer, UiSchema } from "effect/ui"
import { expect } from "vitest"

const nowhere: Renderer.Host<object> = {
  createElement: () => ({}), createText: () => ({}), setText: () => {}, setAttr: () => {}, setProp: () => {}, setEvents: () => {},
  insertBefore: () => {}, remove: () => {}, parentOf: () => undefined, nextOf: () => undefined, elements: "any", controlled: new Set(), runsMounts: false
}
const Took = UiSchema.TaggedEnum({ took: {} })
const sequence = <const Name extends string>(name: Name) => Component.define({
  name, model: Schema.Int, message: Took, shares: { value: ({ model }) => model, schema: Schema.Int, receives: ["took"] }
}).make({ init: () => 1, update: ($) => $.model + 1 })

const noteIds = sequence("note-ids")
const Msg = UiSchema.TaggedEnum({ save: {}, saveTwo: {} })
const Said = UiSchema.TaggedEnum({ saved: { id: Schema.Int } })
// Three touches: `reads`, `$.reads.ids` with `$.send`, and `provide`. The program's Model and messages hold nothing of it.
const Notes = Component.define({ name: "Notes", model: Schema.Array(Schema.Int), message: Msg, events: Said, reads: { ids: noteIds } }).logic({
  init: () => [],
  update: {
    save: ($) => $.set([...$.model, $.reads.ids]).emit(Said.saved({ id: $.reads.ids })).send(noteIds, Took.took()),
    saveTwo: ($) => $.combine(...[1, 2].map(() => ($: any) => $.set([...$.model, $.reads.ids]).send(noteIds, Took.took())))
  }
}).pipe(Component.provide([noteIds])) as Component.Component<"Notes", {}, ReadonlyArray<number>, typeof Msg.Type, typeof Said.Type>

const watched = (log: Array<string>) => Layer.merge(Renderer.layer(nowhere), Layer.succeed(MessageLog.MessageLog, {
  enabled: true, record: (entry) => { if (entry._tag === "Update") log.push(`${entry.path} ${JSON.stringify(entry.model)}`) }
}))

it.effect("one message is two Models moved in two updates: a store that saves each one can be cut in between", () => Effect.gen(function*() {
  const log: Array<string> = []
  yield* Effect.gen(function*() {
    const root = yield* Renderer.mount(Notes, {}, {})
    root.send(Msg.save())
    root.send(Msg.save())
  }).pipe(Effect.scoped, Effect.provide(watched(log)))
  expect(log).toEqual(["/Notes [1]", "/Notes/note-ids[%provider] 2", "/Notes [1,2]", "/Notes/note-ids[%provider] 3"])
}))

it.effect("BREAKS: two ids in one step are one id, since a send is applied after the update returns", () => Effect.gen(function*() {
  yield* Effect.gen(function*() {
    const root = yield* Renderer.mount(Notes, {}, {})
    root.send(Msg.saveTwo())
    expect(root.model()).toEqual([1, 1])
  }).pipe(Effect.scoped, Effect.provide(watched([])))
}))

it.effect("the saved state of both comes back by path, and a provider that was renamed starts over in silence", () => Effect.gen(function*() {
  const state = { "/Notes": [1, 2], "/Notes/note-ids[%provider]": 3 }
  const renamed = sequence("ids")
  const Renamed = Component.define({ name: "Notes", model: Schema.Array(Schema.Int), message: Msg, reads: { ids: renamed } }).logic({
    init: () => [], update: { save: ($) => $.set([...$.model, $.reads.ids]).send(renamed, Took.took()), saveTwo: ($) => $.model }
  }).pipe(Component.provide([renamed])) as typeof Notes
  yield* Effect.gen(function*() {
    const same = yield* Renderer.hydrate(Notes, { props: {}, container: {}, state })
    same.send(Msg.save())
    expect(same.model()).toEqual([1, 2, 3])
    const other = yield* Renderer.hydrate(Renamed, { props: {}, container: {}, state })
    other.send(Msg.save())
    expect(other.model()).toEqual([1, 2, 1])
  }).pipe(Effect.scoped, Effect.provide(watched([])))
}))
