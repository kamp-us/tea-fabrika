/** Can upstream's own runtime be the loop of a durable process, with a renderer that draws nothing? */
import { it } from "@effect/vitest"
import { Effect, Fiber, Layer, Schema, Stream } from "effect"
import { Command, Component, MessageLog, Renderer, Subscription, UiSchema } from "effect/ui"
import { expect } from "vitest"

interface Node { parent: Node | undefined }
const host: Renderer.Host<Node> = {
  createElement: () => ({ parent: undefined }),
  createText: () => ({ parent: undefined }),
  setText: () => {}, setAttr: () => {}, setProp: () => {}, setEvents: () => {},
  insertBefore: (parent, node) => { node.parent = parent },
  remove: (node) => { node.parent = undefined },
  parentOf: (node) => node.parent,
  nextOf: () => undefined,
  elements: "any", controlled: new Set(), runsMounts: false
}
const Message = UiSchema.TaggedEnum({ add: {}, ask: {}, answered: { n: Schema.Int }, boom: {}, tick: {} })
const Events = UiSchema.TaggedEnum({ added: { count: Schema.Int } })
const trace: Array<string> = []
class Ask extends Command.Service<Ask>()("probe/Ask", { args: {}, success: Message }) {}
const Counter = Component.define({
  name: "Counter", model: Schema.Struct({ count: Schema.Int }), message: Message, events: Events
}).logic({
  init: ($) => $.set({ count: 0 }),
  update: {
    add: ($) => $.evolve({ count: (n) => n + 1 }).emit(Events.added({ count: $.model.count + 1 })),
    ask: ($) => $.evolve({ count: (n) => n + 1 }).run(Ask.make()),
    answered: ($, { n }) => $.evolve({ count: (c) => c + n }),
    boom: () => { throw new Error("boom") },
    tick: ($) => $.evolve({ count: (n) => n + 1 })
  }
})
const AskLive = Ask.toLayer(() => Effect.sync(() => { trace.push("command starts"); return Message.answered({ n: 10 }) }))
const run = (record: (e: MessageLog.Entry) => void) =>
  Layer.mergeAll(Renderer.layer(host), Layer.succeed(MessageLog.MessageLog, { enabled: true, record }), AskLive)

it.effect("the log is called before the Command starts and before the event leaves", () =>
  Effect.gen(function*() {
    trace.length = 0
    const root = yield* Renderer.mount(Counter, {}, { parent: undefined }, { onEmit: () => { trace.push("event") } })
    root.send(Message.add())
    root.send(Message.ask())
    expect(root.model()).toEqual({ count: 12 })
    expect(trace).toMatchInlineSnapshot(`
      [
        "SessionStarted",
        "Mounted",
        "Update:add",
        "event",
        "Update:ask",
        "CommandStarted",
        "command starts",
        "Update:answered",
        "CommandEnded",
      ]
    `)
  }).pipe(Effect.scoped, Effect.provide(run((e) => { trace.push(e._tag + (e._tag === "Update" ? ":" + (e.message as any)._tag : "")) }))))

it.effect("a log that throws stops the step", () =>
  Effect.gen(function*() {
    trace.length = 0
    const root = yield* Renderer.mount(Counter, {}, { parent: undefined }, { onEmit: () => { trace.push("event") } })
    expect(() => root.send(Message.ask())).toThrow("disk")
    trace.push(JSON.stringify(root.model()))
    root.send(Message.add())
    trace.push(JSON.stringify(root.model()))
    expect(trace).toMatchInlineSnapshot(`
      [
        "{"count":0}",
        "event",
        "{"count":1}",
      ]
    `)
  }).pipe(Effect.scoped, Effect.provide(run((e) => { if (e._tag === "Update" && (e.message as any)._tag === "ask") throw new Error("disk") }))))

it.effect("an update that throws", () =>
  Effect.gen(function*() {
    trace.length = 0
    const root = yield* Renderer.mount(Counter, {}, { parent: undefined })
    root.send(Message.add())
    root.send(Message.boom())
    root.send(Message.add())
    trace.push(String(root.model()))
    expect(trace).toMatchInlineSnapshot(`
      [
        "SessionStarted",
        "Mounted",
        "Update",
        "Failed",
        "Unmounted",
        "undefined",
      ]
    `)
  }).pipe(Effect.scoped, Effect.provide(run((e) => { trace.push(e._tag) }))))

it.effect("hydrate starts from a saved Model by path; one that does not decode is dropped in silence", () =>
  Effect.gen(function*() {
    trace.length = 0
    const good = yield* Renderer.hydrate(Counter, { props: {}, container: { parent: undefined }, state: { "/Counter": { count: 41 } } })
    good.send(Message.add())
    const bad = yield* Renderer.hydrate(Counter, { props: {}, container: { parent: undefined }, state: { "/Counter": { count: "x" } } })
    trace.push(JSON.stringify([good.path, good.model(), bad.model()]))
    expect(trace).toMatchInlineSnapshot(`
      [
        "SessionStarted",
        "Mounted:true",
        "Update",
        "SessionStarted",
        "Mounted:false",
        "["/Counter",{"count":42},{"count":0}]",
      ]
    `)
  }).pipe(Effect.scoped, Effect.provide(run((e) => { trace.push(e._tag + ((e as any).adopted === undefined ? "" : ":" + (e as any).adopted)) }))))
