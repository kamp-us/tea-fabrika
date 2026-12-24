/** Counterexamples the independent checkers found in other prototypes, ported. The name in brackets is the checker's. */
import { it } from "@effect/vitest"
import { Deferred, Effect, Fiber, Schema } from "effect"
import { Command, Component, UiSchema } from "effect/ui"
import { expect } from "vitest"
import { Journal as Journal_, type Journal, Process } from "../kalfa/index.ts"
import * as RateLimit from "../lib/RateLimit.ts"
import * as Undo from "../lib/Undo.ts"
import { Brief } from "../programs/Brief.ts"
import { Message, Notes, Plain } from "../programs/Notes.ts"
import { entries, faults, journal, life, said } from "./kit.ts"

const save = (text: string) => Message.save({ text })
const settle = Effect.gen(function*() { for (let n = 0; n < 200; n++) yield* Effect.yieldNow })
const heard = (store: Journal.MemoryStore, id: string) => entries(store, id).filter((entry) => entry.from !== undefined)

it.effect("[ideal C-a, C-b] the append landed and the store's answer was lost: the event still arrives, once", () => Effect.gen(function*() {
  const store: Journal.MemoryStore = new Map()
  const faulty = faults()
  yield* life(store, Effect.gen(function*() {
    const notes = yield* Process.make(Notes, { id: "n" })
    yield* notes.send(save("one"))
    faulty.lie = true
    expect(yield* Effect.flip(notes.send(Message.find({ text: "" }), { id: "f" }))).toMatchObject({ _tag: "Closed", reason: "unavailable" })
    // The copy has stopped: it cannot know what the store holds.
    expect(yield* Effect.flip(notes.send(save("two")))).toMatchObject({ _tag: "Closed" })
  }), faulty)
  yield* life(store, Effect.gen(function*() {
    const notes = yield* Process.make(Notes, { id: "n" })
    const brief = yield* Process.make(Brief, { id: "b" })
    yield* Process.connect(notes, brief, { found: "heard" })
    yield* notes.send(Message.find({ text: "" }), { id: "f" })
    yield* settle
    expect(heard(store, "b").length).toBe(1)
    expect((yield* brief.model).notes.length).toBe(1)
  }))
}))

it.effect("[ideal C-d, C-e] two wires between the same two processes keep their own places", () => Effect.gen(function*() {
  const store: Journal.MemoryStore = new Map()
  const Msg = UiSchema.TaggedEnum({ sawSaved: {}, sawFound: {} })
  const Count = Component.define({ name: "Count", model: Schema.Struct({ saved: Schema.Int, found: Schema.Int }), message: Msg }).logic({
    init: () => ({ saved: 0, found: 0 }),
    update: { sawSaved: ($) => $.evolve({ saved: (n) => n + 1 }), sawFound: ($) => $.evolve({ found: (n) => n + 1 }) }
  })
  const run = (events: number, both: boolean) => life(store, Effect.gen(function*() {
    const notes = yield* Process.make(Notes, { id: "n" })
    const count = yield* Process.make(Count, { id: "c" })
    if (both) yield* Process.connect(notes, count, { found: "sawFound" })
    yield* Process.connect(notes, count, { saved: "sawSaved" })
    for (let n = 0; n < events; n++) { yield* notes.send(Message.find({ text: "" })); yield* notes.send(save(`x`)) }
    yield* settle
    return yield* count.model
  }))
  expect(yield* run(3, false)).toEqual({ saved: 3, found: 0 })
  // The second wire is new and hears the past. The first does not hear it again.
  expect(yield* run(2, true)).toEqual({ saved: 5, found: 5 })
  expect(yield* run(0, true)).toEqual({ saved: 5, found: 5 })
}))

it.effect("[ideal C-f] the sender's data was wiped: its new events are heard", () => Effect.gen(function*() {
  const store: Journal.MemoryStore = new Map()
  const run = (clock: number) => life(store, Effect.gen(function*() {
    const notes = yield* Process.make(Notes, { id: "n" })
    const brief = yield* Process.make(Brief, { id: "b" })
    yield* Process.connect(notes, brief, { found: "heard" })
    for (let n = 0; n < clock; n++) yield* notes.send(Message.find({ text: "" }))
    yield* settle
  }))
  yield* run(5)
  store.delete("n")
  yield* Effect.sleep(5).pipe((sleep) => Effect.forkChild(sleep))
  const { TestClock } = yield* Effect.promise(() => import("effect/testing"))
  yield* TestClock.adjust(5)
  yield* run(1)
  expect(heard(store, "b").length).toBe(6)
}))

it.effect("[ideal C-g] a bad build of the receiver: each message is put aside with its reason, and can be taken again", () => Effect.gen(function*() {
  const store: Journal.MemoryStore = new Map()
  const Bad = Component.define({ name: "Brief", model: Brief.model, message: Brief.message, events: Brief.definition.events })
    .logic({ init: () => ({ notes: [], told: {} }), update: () => { throw new Error("bad build") } })
  const run = <C extends typeof Brief>(brief: C, more: (process: Process.Process<C>) => Effect.Effect<unknown, unknown>) => life(store, Effect.gen(function*() {
    const notes = yield* Process.make(Notes, { id: "n" })
    const receiver = yield* Process.make(brief as typeof Brief, { id: "b" })
    yield* Process.connect(notes, receiver, { found: "heard" })
    if ((yield* notes.model).notes.length === 0) { yield* notes.send(save("one")); yield* notes.send(Message.find({ text: "" })) }
    yield* settle
    yield* more(receiver as never)
  }))
  yield* run(Bad as never, () => Effect.void)
  yield* run(Brief, (brief) => Effect.gen(function*() {
    const [aside] = yield* brief.refusals
    expect(aside!.refused).toBe("bad build")
    expect((yield* brief.model).notes).toEqual([])
    yield* brief.retry(aside!.seq)
    expect((yield* brief.model).notes.length).toBe(1)
  }))
}))

it.effect("[ideal C-k, tx 4] two live copies: the second to write stops, loses nothing, and says why", () => Effect.gen(function*() {
  const store: Journal.MemoryStore = new Map()
  yield* life(store, Effect.gen(function*() {
    const one = yield* Process.make(Notes, { id: "n" })
    const two = yield* Process.make(Notes, { id: "n" })
    yield* one.send(save("from one"))
    expect(yield* Effect.flip(two.send(save("from two")))).toMatchObject({ _tag: "Closed", reason: "taken" })
    expect(yield* Effect.flip(two.closed)).toMatchObject({ reason: "taken" })
    yield* one.send(save("again"))
    expect((yield* one.model).notes.map((note) => note.text)).toEqual(["from one", "again"])
  }))
}))

it.effect("[ideal C-l] an event's old name waits in the sender's journal: put aside and seen, or heard by a route", () => Effect.gen(function*() {
  const Old = Component.define({ name: "Bell", model: Schema.Null, message: UiSchema.TaggedEnum({ ring: {} }), events: UiSchema.TaggedEnum({ rang: { n: Schema.Int } }) })
    .logic({ init: () => null, update: { ring: ($) => $.emit({ _tag: "rang", n: 1 }) } })
  const New = Component.define({ name: "Bell", model: Schema.Null, message: UiSchema.TaggedEnum({ ring: {} }), events: UiSchema.TaggedEnum({ sounded: { n: Schema.Int } }) })
    .logic({ init: () => null, update: { ring: ($) => $.emit({ _tag: "sounded", n: 2 }) } })
  const Ear = Component.define({ name: "Ear", model: Schema.Array(Schema.Int), message: UiSchema.TaggedEnum({ hear: { n: Schema.Int } }) })
    .logic({ init: () => [], update: { hear: ($, { n }) => [...$.model, n] } })
  for (const routes of [{ sounded: "hear" }, { sounded: "hear", rang: "hear" }] as const) {
    const store: Journal.MemoryStore = new Map()
    yield* life(store, Effect.flatMap(Process.make(Old, { id: "bell" }), (bell) => bell.send({ _tag: "ring" })))
    yield* life(store, Effect.gen(function*() {
      const bell = yield* Process.make(New, { id: "bell" })
      const ear = yield* Process.make(Ear, { id: "ear" })
      yield* Process.connect(bell, ear, routes)
      yield* bell.send({ _tag: "ring" })
      yield* settle
      expect(yield* ear.model).toEqual("rang" in routes ? [1, 2] : [2])
      expect((yield* ear.refusals).map((each) => each.refused)).toEqual("rang" in routes ? [] : [expect.stringContaining('said "rang" in step 2, and "Bell" has no such event any more')])
    }))
  }
}))

it.effect("[ideal I-l, eventlog F3] a Model changed in place: the step is refused, and memory does not part from the disk", () => Effect.gen(function*() {
  const Bad = Component.define({ name: "Bad", model: Schema.Struct({ list: Schema.mutable(Schema.Array(Schema.Int)) }), message: UiSchema.TaggedEnum({ push: {} }) })
    .logic({ init: () => ({ list: [] }), update: { push: ($) => { $.model.list.push(1); return $.model } } })
  const store: Journal.MemoryStore = new Map()
  yield* life(store, Effect.gen(function*() {
    const bad = yield* Process.make(Bad, { id: "bad" })
    expect(yield* Effect.flip(bad.send({ _tag: "push" }))).toMatchObject({ _tag: "Refused", message: expect.stringContaining("not extensible") })
    expect(yield* bad.model).toEqual({ list: [] })
  }))
}))

it.effect("[ideal U-a, U-b] Undo under a rate limit: undo takes back the note, never the limit's count", () => Effect.gen(function*() {
  const Both = Undo.of(RateLimit.of(Plain, "find", { max: 2, per: "1 minute" }))
  const store: Journal.MemoryStore = new Map()
  yield* life(store, Effect.gen(function*() {
    const notes = yield* Process.make(Both, { id: "n" })
    yield* notes.send(save("one"))
    yield* notes.send(Message.find({ text: "" }))
    expect(yield* notes.send(Undo.Message.undo())).toEqual([Undo.Events.undone({ what: "save" })])
    yield* notes.send(Message.find({ text: "" }))
    expect((yield* notes.send(Message.find({ text: "" })))[0]).toMatchObject({ _tag: "limited", what: "find" })
  }))
}))

it.effect("[ideal 5] an idle process does not grow", () => Effect.gen(function*() {
  const store: Journal.MemoryStore = new Map()
  const Idle = Component.define({ name: "Idle", model: Schema.Null, message: UiSchema.TaggedEnum({ look: {} }) }).logic({ init: () => null, update: { look: ($) => $.model } })
  yield* life(store, Effect.gen(function*() {
    const idle = yield* Process.make(Idle, { id: "i" })
    for (let n = 0; n < 1000; n++) yield* idle.send({ _tag: "look" })
    expect(entries(store, "i").length).toBe(1)
  }))
}))

it.effect("[ideal I-f] another program started by mistake on this process's data", () => Effect.gen(function*() {
  const store: Journal.MemoryStore = new Map()
  yield* life(store, Process.make(Notes, { id: "n" }))
  expect(yield* Effect.flip(life(store, Process.make(Brief, { id: "n" })))).toMatchObject({ _tag: "Unreadable", message: expect.stringContaining('was saved by the program "Notes"') })
}))

it.effect("[sql, split steps] a late answer to an old question: nothing stops it. The author must put the question's version in the args", () => Effect.gen(function*() {
  const Msg = UiSchema.TaggedEnum({ write: { text: Schema.String }, submit: {}, approved: { version: Schema.Int } })
  const Review = Command.make("Review", { args: { version: Schema.Int } }, ({ version }) => Effect.as(Effect.sleep(10), Msg.approved({ version })))
  const page = (careful: boolean) => Component.define({
    name: "Page", model: Schema.Struct({ text: Schema.String, version: Schema.Int, published: Schema.NullOr(Schema.String) }), message: Msg
  }).logic({
    init: () => ({ text: "", version: 0, published: null }),
    update: {
      write: ($, { text }) => $.evolve({ text, version: (n) => n + 1 }),
      submit: ($) => $.run(Review.make({ version: $.model.version })),
      approved: ($, { version }) => careful && version !== $.model.version ? $.model : $.evolve({ published: $.model.text })
    }
  })
  const { TestClock } = yield* Effect.promise(() => import("effect/testing"))
  for (const careful of [false, true])
    yield* life(new Map(), Effect.gen(function*() {
      const process = yield* Process.make(page(careful), { id: "p" })
      yield* process.send(Msg.write({ text: "good" }))
      yield* process.send(Msg.submit())
      yield* process.send(Msg.write({ text: "never approved" }))
      yield* TestClock.adjust(10)
      yield* process.idle
      expect((yield* process.model).published).toBe(careful ? null : "never approved")
    }))
}))

it.effect("a kill at every storage call, on both sides of it: whole or absent, and a resend lands once", () => Effect.gen(function*() {
  for (const when of ["before", "after"] as const)
    for (let call = 1; call <= 4; call++) {
      const store: Journal.MemoryStore = new Map()
      yield* life(store, Effect.flatMap(Process.make(Notes, { id: "n" }), (notes) => notes.send(save("first"), { id: "m1" })))
      const dying = faults()
      dying.killAt = { call, when }
      const send = Effect.flatMap(Process.make(Notes, { id: "n" }), (notes) => notes.send(save("second"), { id: "m2" }))
      const dead = Effect.gen(function*() { while (!dying.dead) yield* Effect.yieldNow })
      yield* life(store, Effect.raceFirst(Effect.exit(send), dead), dying)
      expect(dying.log).toEqual(["open", "find", "append"].slice(0, call))
      const before = said(store, "n").length
      expect(before).toBe(entries(store, "n").filter((entry) => entry.patch !== undefined).length - 1)
      yield* life(store, Effect.gen(function*() {
        const notes = yield* Process.make(Notes, { id: "n" })
        yield* notes.send(save("second"), { id: "m2" })
        expect((yield* notes.model).notes.map((note) => [note.id, note.text])).toEqual([[1, "first"], [2, "second"]])
      }))
      expect(said(store, "n").length).toBe(2)
    }
}))

it.effect("an answer that was already on its way when its Command was cut is dropped", () => Effect.gen(function*() {
  const Msg = UiSchema.TaggedEnum({ go: {}, stop: {}, got: {} })
  const Quick = Command.make("Quick", {}, () => Effect.succeed(Msg.got()))
  const Program = Component.define({ name: "Late", model: Schema.Int, message: Msg }).logic({
    init: () => 0, update: { go: ($) => $.run(Quick.make()), stop: ($) => $.run(Command.interrupt(Quick)), got: ($) => $.model + 1 }
  })
  const real = journal(new Map())
  const gate = yield* Deferred.make<void>()
  let appends = 0
  const slow = Journal_.Journal.of({ ...real, append: (id, rows, snapshot) => Effect.andThen(++appends === 2 ? Deferred.await(gate) : Effect.void, real.append(id, rows, snapshot)) })
  yield* Effect.gen(function*() {
    const process = yield* Process.make(Program, { id: "p" })
    const go = yield* Effect.forkChild(process.send(Msg.go()))
    while (appends < 2) yield* Effect.yieldNow
    // `stop` waits in line while the step of `go` is being saved. The answer lines up behind it.
    const stop = yield* Effect.forkChild(process.send(Msg.stop()))
    for (let n = 0; n < 5; n++) yield* Effect.yieldNow
    yield* Deferred.succeed(gate, undefined)
    yield* Fiber.join(go)
    yield* Fiber.join(stop)
    yield* settle
    expect(yield* process.model).toBe(0)
    expect(yield* process.waiting).toEqual([])
  }).pipe(Effect.scoped, Effect.provideService(Journal_.Journal, slow))
}))
