/**
 * What the public members of an upstream component give a durable runner, and what they do not.
 * `run` is the whole kernel: one message, one pure `update`, one write of the Model with the events.
 */
import { assert, describe, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Component, UiSchema } from "effect/ui"
import { Story } from "effect/ui/testing"
import { Notes, NotesEvents, NotesMessage, ScanFolder, Watch, WatchEvents, WatchMessage } from "./component-programs.ts"

/** One process of a component. Everything it saves for one message goes in one `set` of one key. */
const open = <Name extends string, Props, Model, Msg, Events, R>(
  program: Component.Members<Name, Props, Model, Msg, Events, R, never, {}>,
  key: string,
  props: Props
) => {
  const Saved = Schema.fromJsonString(
    Schema.Struct({ model: Schema.toCodecJson(program.model), handled: Schema.Array(Schema.String) })
  )
  const load = Effect.gen(function*() {
    const kv = yield* KeyValueStore.KeyValueStore
    const text = yield* kv.get(key)
    return text === undefined
      ? { model: program.init(props).model, handled: [] as ReadonlyArray<string> }
      : yield* Schema.decodeEffect(Saved)(text)
  })
  return {
    model: Effect.map(load, (saved) => saved.model),
    send: Effect.fnUntraced(function*(id: string, message: Msg) {
      const kv = yield* KeyValueStore.KeyValueStore
      const { handled, model } = yield* load
      if (handled.includes(id)) return []
      const next = program.update(model, message, props)
      yield* kv.set(key, yield* Schema.encodeEffect(Saved)({ model: next.model, handled: [...handled, id] }))
      return next.events
    })
  }
}

describe("a Kalfa program as an upstream component", () => {
  it.effect("Notes runs in upstream's own Story with no view and no runner", () =>
    Effect.gen(function*() {
      const story = yield* Story.make(Notes, {})
      const note = { id: 1, text: "Buy milk", archived: false }
      story.send(NotesMessage.save({ text: "Buy milk" })).emitted(NotesEvents.saved({ note }))
      story.send(NotesMessage.archive({ id: 7 })).emitted(NotesEvents.missing({ id: 7 }))
      assert.deepStrictEqual(story.model, { nextId: 2, notes: [note] })
    }))

  it.effect("Watch's host call is data, and its answer is a message", () =>
    Effect.gen(function*() {
      const changes = [{ path: "a.ts", change: "1" }]
      const story = yield* Story.make(Watch, { folder: "src" })
      story.send(WatchMessage.scan())
        .expectExact(ScanFolder.make({ folder: "src" }))
        .resolve(ScanFolder, WatchMessage.scannedFolder({ changes }))
      story.emitted(WatchEvents.scanned({ changes }))
      story.emitted(WatchEvents.changed(changes[0]!))
      assert.deepStrictEqual(story.model.told, { "a.ts": "1" })
    }))

  it.effect("the public members are enough to save it: a restart keeps the Model, a repeated id is one step", () =>
    Effect.gen(function*() {
      const first = open(Notes, "mine", {})
      assert.lengthOf(yield* first.send("m1", NotesMessage.save({ text: "one" })), 1)
      assert.lengthOf(yield* first.send("m1", NotesMessage.save({ text: "one" })), 0)
      const again = open(Notes, "mine", {}) // nothing in memory is shared
      yield* again.send("m2", NotesMessage.save({ text: "two" }))
      assert.deepStrictEqual((yield* again.model).notes.map((n) => [n.id, n.text]), [[1, "one"], [2, "two"]])
    }).pipe(Effect.provide(KeyValueStore.layerMemory)))

  it.effect("a step that throws leaves the saved text as it was, and its id can be sent again", () =>
    Effect.gen(function*() {
      const Message = UiSchema.TaggedEnum({ add: {}, addThenFail: {} })
      const Counter = Component.define({
        name: "Counter",
        model: Schema.Struct({ count: Schema.Int }),
        message: Message
      }).logic({
        init: () => ({ count: 0 }),
        update: {
          add: ($) => $.evolve({ count: (n) => n + 1 }),
          addThenFail: ($) => {
            $.evolve({ count: (n) => n + 1 })
            throw new Error("boom")
          }
        }
      })
      const process = open(Counter, "counter", {})
      yield* process.send("m1", Message.add())
      const kv = yield* KeyValueStore.KeyValueStore
      const before = yield* kv.get("counter")
      const exit = yield* Effect.exit(Effect.suspend(() => process.send("m2", Message.addThenFail())))
      assert.strictEqual(exit._tag, "Failure")
      assert.strictEqual(yield* kv.get("counter"), before)
      yield* process.send("m2", Message.add())
      assert.strictEqual((yield* process.model).count, 2)
    }).pipe(Effect.provide(KeyValueStore.layerMemory)))
})
