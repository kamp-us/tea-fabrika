/** Undo. Each test named BREAKS passes while the failure is there. */
import { it } from "@effect/vitest"
import { Deferred, Effect, Schema, SchemaTransformation } from "effect"
import { Command, Component, UiSchema } from "effect/ui"
import { expect } from "vitest"
import { type Journal, Process } from "../../../candidates/component/kalfa/index.ts"
import { extend } from "../../../candidates/component/kalfa/Library.ts"
import * as Sequence from "../../../candidates/component/lib/Sequence.ts"
import * as Undo from "../../../candidates/component/lib/Undo.ts"
import { Message, Plain } from "../../../candidates/component/programs/Notes.ts"
import { entries, host, life, looks, settle } from "../kit.ts"
import { Watch } from "../../../candidates/component/programs/Watch.ts"

const Msg = UiSchema.TaggedEnum({ save: { text: Schema.String }, archive: { text: Schema.String } })
const Note = Schema.Struct({ text: Schema.String, archived: Schema.Boolean })

it.effect("BREAKS U4: an upgrade by the README's own recipe adds a field and puts the newest first. Undo of an old archive brings back another note", () => Effect.gen(function*() {
  const store: Journal.MemoryStore = new Map()
  const archiveNote = <N extends typeof Note.Type>(notes: ReadonlyArray<N>, text: string) => notes.map((note) => note.text === text ? { ...note, archived: true } : note)
  const V1 = Undo.of(Component.define({ name: "N", model: Schema.Struct({ notes: Schema.Array(Note) }), message: Msg }).logic({
    init: () => ({ notes: [] }),
    update: {
      save: ($, { text }) => $.evolve({ notes: (all) => [...all, { text, archived: false }] }),
      archive: ($, { text }) => $.evolve({ notes: (all) => archiveNote(all, text) })
    }
  }))
  yield* life(store, Effect.gen(function*() {
    const process = yield* Process.make(V1, { id: "n" })
    for (const text of ["a", "b", "c"]) yield* process.send(Msg.save({ text }))
    yield* process.send(Msg.archive({ text: "c" }))
    yield* process.send(Msg.archive({ text: "a" }))
  }))
  // "Change a shape: a union of the new schema and the old one with a transform."
  const Pinned = Schema.Struct({ ...Note.fields, pinned: Schema.Boolean })
  const New = Schema.Array(Pinned)
  const Notes2 = Schema.Union([New, Schema.Array(Note).pipe(Schema.decodeTo(New, SchemaTransformation.transform({
    decode: (old: ReadonlyArray<typeof Note.Type>): ReadonlyArray<typeof Pinned.Type> => old.map((note) => ({ ...note, pinned: false })).reverse(),
    encode: (now: ReadonlyArray<typeof Pinned.Type>): ReadonlyArray<typeof Note.Type> => [...now].reverse()
  }) as never))]) as unknown as Schema.Codec<ReadonlyArray<typeof Pinned.Type>, any>
  const V2 = Undo.of(Component.define({ name: "N", model: Schema.Struct({ notes: Notes2 }), message: Msg }).logic({
    init: () => ({ notes: [] }),
    update: {
      save: ($, { text }) => $.evolve({ notes: (all) => [{ text, archived: false, pinned: false }, ...all] }),
      archive: ($, { text }) => $.evolve({ notes: (all) => archiveNote(all, text) })
    }
  }))
  yield* life(store, Effect.gen(function*() {
    const process = yield* Process.make(V2, { id: "n" })
    // "a" was archived last. The answer says it was taken back.
    expect(yield* process.send(Undo.Message.undo())).toEqual([Undo.Events.undone({ what: "archive" })])
    expect((yield* process.model).notes.map((n) => [n.text, n.archived])).toEqual([["c", false], ["b", false], ["a", true]])
  }))
}))

it.effect("BREAKS U2: undo of an answer. The Model says 'asking' again, and nobody is asking", () => Effect.gen(function*() {
  const M = UiSchema.TaggedEnum({ submit: {}, approved: {} })
  let asked = 0
  const Review = Command.make("Review", {}, () => Effect.sync(() => { asked++; return M.approved() }))
  const Page = Undo.of(Component.define({ name: "Page", model: Schema.Struct({ state: Schema.Literals(["draft", "asking", "approved"]) }), message: M }).logic({
    init: () => ({ state: "draft" as const }),
    update: {
      submit: ($) => $.evolve({ state: "asking" as const }).run(Review.make()),
      approved: ($) => $.evolve({ state: "approved" as const })
    }
  }))
  const store: Journal.MemoryStore = new Map()
  yield* life(store, Effect.gen(function*() {
    const page = yield* Process.make(Page, { id: "p" })
    yield* page.ask(M.submit())
    expect((yield* page.model).state).toBe("approved")
    // The person did one thing. One undo should take that one thing back.
    expect(yield* page.send(Undo.Message.undo())).toEqual([Undo.Events.undone({ what: "approved" })])
    yield* settle
    expect((yield* page.model).state).toBe("asking")
    expect(yield* page.waiting).toEqual([])
    expect(asked).toBe(1)
  }))
  yield* life(store, Effect.gen(function*() {
    const page = yield* Process.make(Page, { id: "p" })
    yield* settle
    expect([(yield* page.model).state, asked]).toEqual(["asking", 1])
  }))
}))

it.effect("BREAKS U2b: undo while the answer is on its way. The answer lands on a Model that never asked", () => Effect.gen(function*() {
  const M = UiSchema.TaggedEnum({ submit: {}, approved: {} })
  const gate = yield* Deferred.make<void>()
  const Review = Command.make("Review", {}, () => Effect.as(Deferred.await(gate), M.approved()))
  const Page = Undo.of(Component.define({ name: "Page", model: Schema.Struct({ state: Schema.Literals(["draft", "asking", "approved"]) }), message: M }).logic({
    init: () => ({ state: "draft" as const }),
    update: { submit: ($) => $.evolve({ state: "asking" as const }).run(Review.make()), approved: ($) => $.evolve({ state: "approved" as const }) }
  }))
  yield* life(new Map(), Effect.gen(function*() {
    const page = yield* Process.make(Page, { id: "p" })
    yield* page.send(M.submit())
    yield* page.send(Undo.Message.undo())
    expect((yield* page.model).state).toBe("draft")
    yield* Deferred.succeed(gate, undefined)
    yield* page.idle
    expect((yield* page.model).state).toBe("approved")
    // And the redo of the person's own step is gone: the answer counts as a new change.
    expect((yield* page.model).undo.future).toEqual([])
  }))
}))

it.effect("BREAKS U2c: Undo on Watch. Undo takes back what Watch told, and it tells the same change again", () => Effect.gen(function*() {
  const store: Journal.MemoryStore = new Map()
  const scripted = host([{ path: "a", change: "1" }])
  yield* life(store, Effect.gen(function*() {
    const watch = yield* Process.make(Undo.of(Watch as never) as unknown as typeof Watch, { id: "w", props: { folder: ".", everyMillis: 86_400_000 } })
    yield* settle
    yield* watch.idle
    yield* watch.send(Undo.Message.undo() as never)
    yield* watch.ask({ _tag: "poll" })
    expect(entries(store, "w").flatMap((e) => (e.events ?? []) as any).filter((e: any) => e._tag === "changed").length).toBe(2)
  }).pipe(Effect.provide(looks(scripted))) as Effect.Effect<void>)
}))

it.effect("BREAKS U1: the README's rename (`encodeKeys` on the Model) and its own Undo do not go together", () => Effect.gen(function*() {
  const model = Schema.Struct({ ids: Sequence.Sequence, items: Schema.Array(Schema.String) }).pipe(Schema.encodeKeys({ items: "notes" }))
  const Renamed = Component.define({ name: "Notes", model, message: Msg }).logic({ init: () => ({ ids: Sequence.start, items: [] }), update: ($) => $.model })
  expect(() => Undo.of(Renamed)).toThrow('needs a Schema.Struct as its Model')
}))

it.effect("BREAKS U3: swap a tracked library and Undo on saved data. The first undo is refused, for ever, and every undo behind it", () => Effect.gen(function*() {
  const Tags = <P extends typeof Plain>(self: P) => extend(self as typeof Plain, {
    model: { last: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed(""))) }, init: { last: "" },
    update: (message, { inner }) => { const after = inner(message); return { ...after, model: { ...after.model, last: message._tag } } }
  })
  const store: Journal.MemoryStore = new Map()
  yield* life(store, Effect.gen(function*() {
    const notes = yield* Process.make(Undo.of(Tags(Plain)), { id: "n" })
    yield* notes.send(Message.save({ text: "one" }))
    yield* notes.send(Message.find({ text: "" }))
  }))
  yield* life(store, Effect.gen(function*() {
    const notes = yield* Process.make(Tags(Undo.of(Plain) as never), { id: "n" })
    for (let n = 0; n < 3; n++) expect((yield* Effect.flip(notes.send(Undo.Message.undo() as never)))._tag).toBe("Refused")
    expect((yield* notes.model).notes.length).toBe(1)
  }))
}))
