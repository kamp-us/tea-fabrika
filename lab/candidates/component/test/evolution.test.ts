/** T7, and the reasons decision 1825 gives against one Model. */
import { it } from "@effect/vitest"
import { Effect, Schema, SchemaTransformation } from "effect"
import { Command, Component, UiSchema } from "effect/ui"
import { expect } from "vitest"
import { type Journal, Process } from "../kalfa/index.ts"
import * as Sequence from "../lib/Sequence.ts"
import * as Undo from "../lib/Undo.ts"
import { Message, Plain } from "../programs/Notes.ts"
import { life } from "./kit.ts"

const NoteV1 = Schema.Struct({ id: Schema.Int, text: Schema.String, archived: Schema.Boolean })
const Save = UiSchema.TaggedEnum({ save: { text: Schema.String } })
/** Notes with another Model. `write` is what `save` does to it. */
const notes = <M extends Schema.Codec<any, any>>(model: M, init: M["Type"], write: (model: any, text: string) => any) =>
  Component.define({ name: "Notes", model, message: Save }).logic({ init: () => init, update: ($, { text }) => $.set(write($.model, text)) })
const V1 = notes(Schema.Struct({ ids: Sequence.Sequence, notes: Schema.Array(NoteV1) }), { ids: Sequence.start, notes: [] }, (model, text) => {
  const [id, ids] = Sequence.take(model.ids)
  return { ids, notes: [...model.notes, { id, text, archived: false }] }
})
const stored: Effect.Effect<Journal.MemoryStore, unknown> = Effect.gen(function*() {
  const store: Journal.MemoryStore = new Map()
  yield* life(store, Effect.flatMap(Process.make(V1, { id: "n" }), (process) => process.send(Save.save({ text: "one" }))))
  return store
}) as Effect.Effect<Journal.MemoryStore, unknown>
const open = <C extends Process.Program>(store: Journal.MemoryStore, program: C, text?: string) =>
  life(store, Effect.gen(function*() {
    const process: Process.Process<any> = yield* Process.make(program as any, { id: "n" } as any) as any
    if (text !== undefined) yield* process.send(Save.save({ text }))
    return yield* process.model
  }) as Effect.Effect<any, Process.Unreadable | Process.Refused | Process.Closed>) as Effect.Effect<any, Process.Unreadable | Process.Refused | Process.Closed>

const Colored = Schema.Struct({ ...NoteV1.fields, color: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("none"))) })
const V2 = notes(Schema.Struct({ ids: Sequence.Sequence, notes: Schema.Array(Colored) }), { ids: Sequence.start, notes: [] }, (model, text) => ({ ...model, notes: [...model.notes, { id: 99, text, archived: false, color: "red" }] }))

it.effect("(a) a field with a decoding default. Without one the process does not open, and says which key", () => Effect.gen(function*() {
  const store: Journal.MemoryStore = yield* stored
  expect((yield* open(store, V2)).notes).toEqual([{ id: 1, text: "one", archived: false, color: "none" }])
  const NoDefault = notes(Schema.Struct({ ids: Sequence.Sequence, notes: Schema.Array(Schema.Struct({ ...NoteV1.fields, color: Schema.String })) }), { ids: Sequence.start, notes: [] }, (m) => m)
  const error = yield* Effect.flip(open(store, NoDefault))
  expect(error._tag).toBe("Unreadable")
  expect(error.message).toContain('["notes"][0]["color"]')
}))

it.effect("(b) a renamed field: forgotten, it is refused and nothing is lost. `encodeKeys` keeps the saved name", () => Effect.gen(function*() {
  const store: Journal.MemoryStore = yield* stored
  const fields = { ids: Sequence.Sequence, items: Schema.Array(NoteV1) }
  const add = (model: any, text: string) => ({ ...model, items: [...model.items, { id: 2, text, archived: false }] })
  const Forgot = notes(Schema.Struct(fields), { ids: Sequence.start, items: [] }, add)
  expect((yield* Effect.flip(open(store, Forgot))).message).toContain('Expected no excess property\n  at ["notes"]')
  const Renamed = notes(Schema.Struct(fields).pipe(Schema.encodeKeys({ items: "notes" })), { ids: Sequence.start, items: [] }, add)
  expect((yield* open(store, Renamed, "two")).items.map((note: any) => note.text)).toEqual(["one", "two"])
  // The old code still reads it: the saved name did not move.
  expect((yield* open(store, V1)).notes.length).toBe(2)
}))

it.effect("(c) a list becomes a map by id: a union with a transform. The first step writes the new shape", () => Effect.gen(function*() {
  const store: Journal.MemoryStore = yield* stored
  const Map_ = Schema.Record(Schema.String, NoteV1)
  const FromList = Schema.Array(NoteV1).pipe(Schema.decodeTo(Schema.toType(Map_), SchemaTransformation.transform({
    decode: (list) => Object.fromEntries(list.map((note) => [String(note.id), note])),
    encode: (map) => Object.values(map)
  })))
  const V3 = notes(Schema.Struct({ ids: Sequence.Sequence, notes: Schema.Union([Map_, FromList]) }), { ids: Sequence.start, notes: {} }, (model, text) => ({ ...model, notes: { ...model.notes, 2: { id: 2, text, archived: false } } }))
  expect(Object.keys((yield* open(store, V3, "two")).notes)).toEqual(["1", "2"])
  expect(Object.keys((yield* open(store, V3)).notes)).toEqual(["1", "2"])
  expect((yield* Effect.flip(open(store, V1)))._tag).toBe("Unreadable")
}))

it.effect("(d) a field is taken away: the author must say so, or the process does not open", () => Effect.gen(function*() {
  const store: Journal.MemoryStore = yield* stored
  yield* open(store, V2, "two")
  const Forgot = notes(Schema.Struct({ ids: Sequence.Sequence, notes: Schema.Array(NoteV1) }), { ids: Sequence.start, notes: [] }, (m) => m)
  expect((yield* Effect.flip(open(store, Forgot))).message).toContain('["notes"][0]["color"]')
  const Gone = notes(Schema.Struct({ ids: Sequence.Sequence, notes: Schema.Array(Schema.Struct({ ...NoteV1.fields, color: Schema.optionalKey(Schema.Unknown) })) }), { ids: Sequence.start, notes: [] }, (m) => m)
  expect((yield* open(store, Gone)).notes.length).toBe(2)
}))

it.effect("(e) old code meets newer data: refused at the start with the key's place. No author raised a number", () => Effect.gen(function*() {
  const store: Journal.MemoryStore = yield* stored
  yield* open(store, V2, "two")
  const before = JSON.stringify([...store])
  const error = yield* Effect.flip(open(store, V1, "three"))
  expect(error.message).toBe('the saved Model of "n" does not fit "Notes" as it is now: Expected no excess property\n  at ["notes"][0]["color"]')
  expect(JSON.stringify([...store])).toBe(before)
}))

it.effect("(f) a library is added to a live program: its field has a default, so the old data opens", () => Effect.gen(function*() {
  const store: Journal.MemoryStore = new Map()
  yield* life(store, Effect.flatMap(Process.make(Plain, { id: "n" }), (process) => process.send(Message.save({ text: "one" }))))
  yield* life(store, Effect.gen(function*() {
    const process = yield* Process.make(Undo.of(Plain), { id: "n" })
    expect((yield* process.model).notes.length).toBe(1)
    expect(yield* process.send(Undo.Message.undo())).toEqual([Undo.Events.nothingToUndo()])
    yield* process.send(Message.save({ text: "two" }))
    yield* process.send(Undo.Message.undo())
    expect((yield* process.model).notes.length).toBe(1)
  }))
  // And taking it out again is refused until the author says so: Undo's history is saved data.
  expect((yield* Effect.flip(life(store, Process.make(Plain, { id: "n" })))).message).toContain('["undo"]')
}))

it.effect("BREAKS: a change of meaning with no change of shape is not seen", () => Effect.gen(function*() {
  const Cents = notes(Schema.Struct({ ids: Sequence.Sequence, notes: Schema.Array(NoteV1) }), { ids: Sequence.start, notes: [] }, (m) => m)
  expect((yield* open(yield* stored, Cents)).notes.length).toBe(1)
}))

it.effect("undo of a step saved in an older shape: patches name places, and a place can move", () => Effect.gen(function*() {
  const Old = Undo.of(V1 as never) as any
  const store: Journal.MemoryStore = new Map()
  yield* life(store, Effect.gen(function*() {
    const process: any = yield* Process.make(Old, { id: "n" } as any) as any
    yield* process.send(Save.save({ text: "one" }))
    yield* process.send(Save.save({ text: "two" }))
  }) as Effect.Effect<void>)
  const Items = notes(Schema.Struct({ ids: Sequence.Sequence, notes: Schema.Array(Colored) }), { ids: Sequence.start, notes: [] }, (m) => m)
  yield* life(store, Effect.gen(function*() {
    const process: any = yield* Process.make(Undo.of(Items as never) as any, { id: "n" } as any) as any
    // The step added item 1. Taking item 1 away is still right after a field was added.
    yield* process.send(Undo.Message.undo())
    expect((yield* process.model).notes.map((note: any) => note.text)).toEqual(["one"])
  }) as Effect.Effect<void>)
}))

it.effect("a Command that waits across an upgrade: made again by the new code, or put aside and said", () => Effect.gen(function*() {
  const Msg = UiSchema.TaggedEnum({ go: {}, got: { by: Schema.String } })
  const command = (args: string, by: string, hang: boolean) => Command.make("Ask", { args: { q: Schema.String } }, () => hang ? Effect.never : Effect.succeed(Msg.got({ by }))).make({ q: args })
  const program = (args: string, by: string, hang: boolean) => Component.define({ name: "P", model: Schema.Array(Schema.String), message: Msg })
    .logic({ init: () => [], update: { go: ($) => $.run(command(args, by, hang)), got: ($, { by }) => [...$.model, by] } })
  for (const [args, model, refused] of [["same", ["new code"], 0], ["other", [], 1]] as const) {
    const store: Journal.MemoryStore = new Map()
    yield* life(store, Effect.flatMap(Process.make(program("same", "old code", true), { id: "p" }), (process) => process.send(Msg.go())))
    yield* life(store, Effect.gen(function*() {
      const process = yield* Process.make(program(args, "new code", false), { id: "p" })
      yield* process.idle
      expect(yield* process.model).toEqual(model)
      expect((yield* process.refusals).length).toBe(refused)
    }) as Effect.Effect<void, unknown>)
  }
}))

it.effect("[atom T6] an old message comes again after its event was renamed: refused with the reason, and the process goes on", () => Effect.gen(function*() {
  const Msg = UiSchema.TaggedEnum({ go: {} })
  const program = <const Tag extends string>(tag: Tag) => {
    const Said = UiSchema.TaggedEnum({ [tag]: {} } as { readonly old: {} })
    return Component.define({ name: "P", model: Schema.Int, message: Msg, events: Said as unknown as Schema.Codec<{ readonly _tag: Tag }, any> })
      .logic({ init: () => 0, update: { go: ($: any) => $.set($.model + 1).emit({ _tag: tag }) } as any })
  }
  const store: Journal.MemoryStore = new Map()
  const open = (tag: string) => Process.make(program(tag) as any, { id: "p" } as any) as Effect.Effect<Process.Process<any>, any, any>
  yield* life(store, Effect.flatMap(open("old"), (process) => process.send(Msg.go() as never, { id: "m" }))) as Effect.Effect<any, any>
  yield* life(store, Effect.gen(function*() {
    const process = yield* open("new")
    const error: any = yield* Effect.flip(process.send(Msg.go() as never, { id: "m" }))
    expect(error).toMatchObject({ _tag: "Refused", message: expect.stringContaining("step 2 took this message and is saved") })
    expect(yield* process.send(Msg.go() as never, { id: "m2" })).toEqual([{ _tag: "new" }])
    expect(yield* process.model).toBe(2)
  })) as Effect.Effect<any, any>
}))
