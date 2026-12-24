/** Small facts about upstream that the runner and the libraries lean on. */
import { it } from "@effect/vitest"
import { Effect, JsonPatch, Schema, Stream } from "effect"
import { Command, Component, Renderer, UiSchema, View } from "effect/ui"
import { expect } from "vitest"

const Note = Schema.Struct({ id: Schema.Int, text: Schema.String })
const V1 = Schema.Struct({ notes: Schema.Array(Note) })
const strict = (schema: any, value: unknown) => {
  try { return JSON.stringify(Schema.decodeUnknownSync(Schema.toCodecJson(schema) as any, { onExcessProperty: "error" })(value)) }
  catch (e) { return String((e as Error).message) }
}
it("a strict decode names a key that the code does not know, at any depth", () => {
  class NoteClass extends Schema.Class<NoteClass>("NoteClass")({ id: Schema.Int, text: Schema.String }) {}
  expect([
    strict(V1, { notes: [{ id: 1, text: "a", color: "red" }] }),
    strict(Schema.Struct({ items: Schema.Array(Note) }), { notes: [] }),
    strict(Schema.Struct({ notes: Schema.Array(NoteClass) }), { notes: [{ id: 1, text: "a", color: "red" }] }),
    strict(Schema.Struct({ notes: Schema.Union([Schema.Array(Note), Schema.Record(Schema.String, Note)]) }), { notes: [{ id: 1, text: "a", color: "red" }] })
  ]).toMatchInlineSnapshot(`
    [
      "Expected no excess property
      at ["notes"][0]["color"]",
      "Expected no excess property
      at ["notes"]",
      "Expected no excess property
      at ["notes"][0]["color"]",
      "Expected no excess property
      at ["notes"][0]["color"]",
    ]
  `)
})
it("JsonPatch leaves its input alone, and a patch for a path that is gone throws", () => {
  const before = { notes: [{ id: 1 }, { id: 2 }] }
  const patch = JsonPatch.get(before, { notes: [{ id: 1 }, { id: 3 }, { id: 4 }] })
  const after = JsonPatch.apply(patch, before) as any
  expect([patch, before, after, after.notes[0] === before.notes[0]]).toMatchInlineSnapshot(`
    [
      [
        {
          "op": "replace",
          "path": "/notes/1/id",
          "value": 3,
        },
        {
          "op": "add",
          "path": "/notes/2",
          "value": {
            "id": 4,
          },
        },
      ],
      {
        "notes": [
          {
            "id": 1,
          },
          {
            "id": 2,
          },
        ],
      },
      {
        "notes": [
          {
            "id": 1,
          },
          {
            "id": 3,
          },
          {
            "id": 4,
          },
        ],
      },
      true,
    ]
  `)
  expect(() => JsonPatch.apply(patch, { items: [] })).toThrow()
})
const Message = UiSchema.TaggedEnum({ go: {}, quiet: {}, got: { n: Schema.Int }, die: {} })
const Loud = Command.make("Loud", { args: { n: Schema.Int } }, ({ n }) => Effect.succeed(Message.got({ n })))
const Quiet = Command.make("Quiet", {}, () => Effect.as(Effect.void, Component.noop))
const Dies = Command.make("Dies", {}, () => Effect.die("no"))
const host: Renderer.Host<object> = {
  createElement: () => ({}), createText: () => ({}), setText: () => {}, setAttr: () => {}, setProp: () => {}, setEvents: () => {},
  insertBefore: () => {}, remove: () => {}, parentOf: () => undefined, nextOf: () => undefined,
  elements: "any", controlled: new Set(), runsMounts: false
}
it.effect("a mapper sees every result, a silent one too, and can divert it; a defect calls the root's fallback", () =>
  Effect.gen(function*() {
    const seen: Array<string> = []
    const divert = (c: Command.Command<any, any>) =>
      Command.map(c as Command.Issued<unknown, never, never, "Effect">, (result: unknown) => { seen.push(Component.isNoop(result) ? "noop" : JSON.stringify(result)); return Component.noop })
    const Root = Component.define({ name: "Root", model: Schema.Null, message: Message }).logic({
      init: () => null,
      update: {
        go: ($) => $.run(divert(Loud.make({ n: 1 }))), quiet: ($) => $.run(divert(Quiet.make())),
        got: ($) => $.model, die: ($) => $.run(divert(Dies.make()))
      }
    })
    const root = yield* Renderer.mount(Root, {}, {}, { fallback: (f) => { seen.push("fallback " + f._tag); return View.text("") } })
    root.send(Message.go()); root.send(Message.quiet()); root.send(Message.die())
    expect(seen).toMatchInlineSnapshot(`
      [
        "{"n":1,"_tag":"got"}",
        "noop",
        "fallback Failure",
      ]
    `)
    expect(root.model()).toBe(undefined)
  }).pipe(Effect.scoped, Effect.provide(Renderer.layer(host))))
