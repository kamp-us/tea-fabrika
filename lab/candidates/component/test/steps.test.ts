/** T1, T3 to T6, T8, T9, T11, T12. Each runs with upstream's runtime and with the owned runner. */
import { it } from "@effect/vitest"
import { Deferred, Effect, Fiber, Schema } from "effect"
import { TestClock } from "effect/testing"
import { Command, Component, UiSchema } from "effect/ui"
import { describe, expect } from "vitest"
import { type Journal, Process } from "../kalfa/index.ts"
import * as Sequence from "../lib/Sequence.ts"
import * as Undo from "../lib/Undo.ts"
import { Events, Message, Notes } from "../programs/Notes.ts"
import * as W from "../programs/Watch.ts"
import { host, life, looks, outsides, said } from "./kit.ts"

const texts = (model: { readonly notes: ReadonlyArray<{ readonly text: string }> }) => model.notes.map((note) => note.text)
const folder = { folder: "repo", everyMillis: 60_000 }

describe.each(outsides)("%s", (_, outside) => {
  const open = (store: Journal.MemoryStore) => ({ store, notes: Process.make(Notes, { id: "n", outside }) })

  it.effect("T1 a step that changes two states, says an event and then throws leaves nothing", () => Effect.gen(function*() {
    const Msg = UiSchema.TaggedEnum({ both: { fail: Schema.Boolean } })
    const Said = UiSchema.TaggedEnum({ done: {} })
    const Two = Component.define({ name: "Two", model: Schema.Struct({ a: Schema.Int, b: Schema.Int }), message: Msg, events: Said }).logic({
      init: () => ({ a: 0, b: 0 }),
      update: { both: ($, { fail }) => {
        const step = $.evolve({ a: 1 }).evolve({ b: 1 }).emit(Said.done())
        if (fail) throw new Error("no")
        return step
      } }
    })
    const store: Journal.MemoryStore = new Map()
    yield* life(store, Effect.gen(function*() {
      const two = yield* Process.make(Two, { id: "two", outside })
      expect(yield* Effect.flip(two.send(Msg.both({ fail: true })))).toMatchObject({ _tag: "Refused", message: "no" })
      expect(yield* two.model).toEqual({ a: 0, b: 0 })
      expect(said(store, "two")).toEqual([])
      // The process goes on.
      expect(yield* two.send(Msg.both({ fail: false }))).toEqual([{ _tag: "done" }])
    }))
  }))

  it.effect("T3 there is no place inside a step to interrupt. An interrupted sender leaves a whole step or none", () => Effect.gen(function*() {
    const { notes, store } = open(new Map())
    yield* life(store, Effect.gen(function*() {
      const process = yield* notes
      for (let turns = 0; turns < 12; turns++) {
        const sender = yield* Effect.forkChild(process.send(Message.save({ text: `t${turns}` })))
        for (let n = 0; n < turns; n++) yield* Effect.yieldNow
        yield* Fiber.interrupt(sender)
      }
      yield* process.send(Message.find({ text: "" }))
      const model = yield* process.model
      expect(said(store, "n").filter((event) => event._tag === "saved").map((event) => event.note.text)).toEqual(texts(model))
      expect(model.ids.next).toBe(model.notes.length + 1)
    }))
  }))

  it.effect("T4 100 saves at once, two processes, and a message from a Subscription in between", () => Effect.gen(function*() {
    const store: Journal.MemoryStore = new Map()
    yield* life(store, Effect.gen(function*() {
      const a = yield* Process.make(Notes, { id: "a", outside })
      const b = yield* Process.make(Notes, { id: "b", outside })
      yield* Effect.forEach(Array.from({ length: 100 }, (_, n) => n), (n) => a.send(Message.save({ text: `n${n}` })), { concurrency: "unbounded" })
      yield* b.send(Message.save({ text: "alone" }))
      expect(new Set((yield* a.model).notes.map((note) => note.id)).size).toBe(100)
      expect(texts(yield* b.model)).toEqual(["alone"])
    }))
  }))

  it.effect("T5 Watch dies while the host looks: the Command is made again from the saved step, and asks again", () => Effect.gen(function*() {
    const store: Journal.MemoryStore = new Map()
    const world = host([{ path: "a.ts", change: "1" }])
    const watch = Process.make(W.Watch, { id: "w", props: folder, outside })
    world.during = Effect.never
    yield* life(store, Effect.gen(function*() {
      yield* watch
      while (world.asked === 0) yield* Effect.yieldNow
    })).pipe(Effect.provide(looks(world)))
    world.during = Effect.void
    yield* life(store, Effect.gen(function*() {
      const again = yield* watch
      yield* again.idle
      expect(yield* again.waiting).toEqual([])
    })).pipe(Effect.provide(looks(world)))
    expect(world.asked).toBe(2)
    expect(said(store, "w")).toEqual([{ _tag: "changed", path: "a.ts", change: "1" }])
  }))

  it.effect("the replay law: once its answer is saved, a Command is never run again", () => Effect.gen(function*() {
    const store: Journal.MemoryStore = new Map()
    const world = host([{ path: "a.ts", change: "1" }])
    const watch = Process.make(W.Watch, { id: "w", props: folder, outside })
    for (let n = 0; n < 5; n++)
      yield* life(store, Effect.flatMap(watch, (process) => Effect.andThen(Effect.sleep(0), Effect.andThen(TestClock.adjust(1), process.idle)))).pipe(Effect.provide(looks(world)))
    expect(world.asked).toBe(1)
    expect(said(store, "w").length).toBe(1)
  }))

  it.effect("T6 one id is one step, also after a restart, and it gives the same events. One id for two messages is refused", () => Effect.gen(function*() {
    const { notes, store } = open(new Map())
    const first = yield* life(store, Effect.flatMap(notes, (process) => process.send(Message.save({ text: "one" }), { id: "m1" })))
    yield* life(store, Effect.gen(function*() {
      const process = yield* notes
      expect(yield* process.send(Message.save({ text: "one" }), { id: "m1" })).toEqual(first)
      expect(texts(yield* process.model)).toEqual(["one"])
      expect(yield* Effect.flip(process.send(Message.save({ text: "two" }), { id: "m1" }))).toMatchObject({ _tag: "Refused" })
    }))
  }))

  it.effect("T8 two sequences are two fields, and a state per key is a record. Neither has a place or an order", () => Effect.gen(function*() {
    const Msg = UiSchema.TaggedEnum({ note: {}, link: {}, count: { path: Schema.String } })
    const define = (reordered: boolean) => {
      const a = { notes: Sequence.Sequence, links: Sequence.Sequence }
      const b = { seen: Schema.Record(Schema.String, Schema.Int) }
      return Component.define({ name: "Keys", model: Schema.Struct(reordered ? { ...b, links: a.links, notes: a.notes } : { ...a, ...b }), message: Msg }).logic({
        init: () => ({ notes: Sequence.start, links: Sequence.start, seen: {} }),
        update: {
          note: ($) => $.evolve({ notes: (ids) => Sequence.take(ids)[1] }),
          link: ($) => $.evolve({ links: (ids) => Sequence.take(ids)[1] }),
          count: ($, { path }) => $.evolve({ seen: (seen) => ({ ...seen, [path]: (seen[path] ?? 0) + 1 }) })
        }
      })
    }
    const store: Journal.MemoryStore = new Map()
    yield* life(store, Effect.gen(function*() {
      const keys = yield* Process.make(define(false), { id: "k", outside })
      yield* keys.send(Msg.note())
      yield* keys.send(Msg.note())
      yield* keys.send(Msg.link())
      for (const path of ["a", "b", "a"]) yield* keys.send(Msg.count({ path }))
    }))
    yield* life(store, Effect.gen(function*() {
      const keys = yield* Process.make(define(true), { id: "k", outside })
      expect(yield* keys.model).toEqual({ notes: { next: 3 }, links: { next: 2 }, seen: { a: 2, b: 1 } })
    }))
  }))

  it.effect("T9 undo takes back every state of a step but the sequence, redo puts it back, both across a restart", () => Effect.gen(function*() {
    const { notes, store } = open(new Map())
    const step = <A, E>(f: (process: Process.Process<typeof Notes>) => Effect.Effect<A, E>) => life(store, Effect.flatMap(notes, f))
    yield* step((process) => process.send(Message.save({ text: "one" })))
    yield* step((process) => process.send(Message.save({ text: "two" })))
    yield* step((process) => process.send(Message.find({ text: "" }))) // changes nothing, so it is no step to undo
    expect(yield* step((process) => process.send(Undo.Message.undo()))).toEqual([Undo.Events.undone({ what: "save" })])
    yield* step((process) => process.send(Undo.Message.undo()))
    expect(yield* step((process) => process.send(Undo.Message.undo()))).toEqual([Undo.Events.nothingToUndo()])
    yield* step((process) => process.send(Undo.Message.redo()))
    yield* step((process) => Effect.gen(function*() {
      expect(texts(yield* process.model)).toEqual(["one"])
      const [saved] = yield* process.send(Message.save({ text: "three" }))
      // An id is never given twice, and the new step drops what could be redone.
      expect(saved).toEqual(Events.saved({ note: { id: 3, text: "three", archived: false } }))
      expect(yield* process.send(Undo.Message.redo())).toEqual([Undo.Events.nothingToRedo()])
    }))
    // What an undone step said stays said.
    expect(said(store, "n").filter((event) => event._tag === "saved").length).toBe(3)
  }))

  it.effect("T11 while the host takes a minute, the process takes other messages", () => Effect.gen(function*() {
    const store: Journal.MemoryStore = new Map()
    const world = host([{ path: "a.ts", change: "1" }])
    const gate = yield* Deferred.make<void>()
    world.during = Deferred.await(gate)
    yield* life(store, Effect.gen(function*() {
      const watch = yield* Process.make(W.Watch, { id: "w", props: folder, outside })
      const asked = yield* Effect.forkChild(watch.ask(W.Message.scan()))
      expect(yield* watch.send(W.Message.scan())).toEqual([])
      yield* Deferred.succeed(gate, undefined)
      // `send` gives the events of its own step. `ask` waits for the answers that follow from it.
      expect(yield* Fiber.join(asked)).toEqual([W.Events.scanned({ changes: world.changes })])
    })).pipe(Effect.provide(looks(world)))
  }))

  it.effect("T12 every minute, across restarts: no look too many and none lost", () => Effect.gen(function*() {
    const store: Journal.MemoryStore = new Map()
    const world = host([{ path: "a.ts", change: "1" }])
    const run = (millis: number) => life(store, Effect.gen(function*() {
      const watch = yield* Process.make(W.Watch, { id: "w", props: folder, outside })
      for (let n = 0; n < 40; n++) yield* Effect.yieldNow
      yield* TestClock.adjust(millis)
      for (let n = 0; n < 40; n++) yield* Effect.yieldNow
      yield* watch.idle
    })).pipe(Effect.provide(looks(world)))
    yield* run(0)
    expect(world.asked).toBe(1)
    yield* run(20_000)
    yield* run(20_000)
    expect(world.asked).toBe(1)
    world.changes = [{ path: "a.ts", change: "2" }]
    yield* run(20_000)
    expect(world.asked).toBe(2)
    expect(said(store, "w").map((event) => event.change)).toEqual(["1", "2"])
    // Asleep for ten minutes: one look on waking, not ten.
    yield* TestClock.adjust(600_000)
    yield* run(0)
    expect(world.asked).toBe(3)
  }))

  it.effect("a Command that dies is one message put aside, with the reason. The process and its timer go on", () => Effect.gen(function*() {
    const store: Journal.MemoryStore = new Map()
    const world = host([{ path: "a.ts", change: "1" }])
    world.during = Effect.die("the host broke")
    yield* life(store, Effect.gen(function*() {
      const watch = yield* Process.make(W.Watch, { id: "w", props: folder, outside })
      yield* watch.ask(W.Message.scan())
      expect((yield* watch.refusals).at(-1)!.refused).toContain("the host broke")
      world.during = Effect.void
      yield* TestClock.adjust(60_000)
      for (let n = 0; n < 40; n++) yield* Effect.yieldNow
      yield* watch.idle
      expect(said(store, "w")).toEqual([{ _tag: "changed", path: "a.ts", change: "1" }])
    })).pipe(Effect.provide(looks(world)))
  }))

  it.effect("modes: `switch` cuts the earlier run and `interrupt` ends one, also in what is saved", () => Effect.gen(function*() {
    const Msg = UiSchema.TaggedEnum({ go: { n: Schema.Int }, stop: {}, got: { n: Schema.Int } })
    const gate = yield* Deferred.make<void>()
    const Slow = Command.make("Slow", { args: { n: Schema.Int }, mode: "switch" }, ({ n }) => Effect.as(Deferred.await(gate), Msg.got({ n })))
    const Program = Component.define({ name: "Modes", model: Schema.Array(Schema.Int), message: Msg }).logic({
      init: () => [],
      update: { go: ($, { n }) => $.run(Slow.make({ n })), stop: ($) => $.run(Command.interrupt(Slow)), got: ($, { n }) => [...$.model, n] }
    })
    const store: Journal.MemoryStore = new Map()
    yield* life(store, Effect.gen(function*() {
      const process = yield* Process.make(Program, { id: "p", outside })
      yield* process.send(Msg.go({ n: 1 }))
      yield* process.send(Msg.go({ n: 2 }))
      expect((yield* process.waiting).length).toBe(1)
      yield* process.send(Msg.stop())
      expect(yield* process.waiting).toEqual([])
      yield* process.send(Msg.go({ n: 3 }))
    }))
    yield* Deferred.succeed(gate, undefined)
    yield* life(store, Effect.gen(function*() {
      const process = yield* Process.make(Program, { id: "p", outside })
      yield* process.idle
      expect(yield* process.model).toEqual([3])
    }))
  }))
})
