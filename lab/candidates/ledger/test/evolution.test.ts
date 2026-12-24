/** T7: saved data and changed code. Each test names what today's product does with the same change. */
import { Array, Cause, Effect, Exit, Layer, Schema, SchemaTransformation } from "effect"
import { describe, expect, it } from "vitest"

import { Program, State } from "../kalfa/index.ts"
import * as Undo from "../lib/Undo.ts"
import { folder, one, rows, said } from "./support.ts"

const failure = (exit: Exit.Exit<unknown, any>) => (Exit.isFailure(exit) ? Cause.squash(exit.cause) as any : undefined)
const V1 = { id: Schema.Int, text: Schema.String }
const Cards = Program.make("cards", { inputs: { save: { text: Schema.String }, all: {} }, events: { all: { cards: Schema.Json } } })
/** One program with another way to keep its cards. */
const code = <A>(state: State.State<A>, list: (value: A) => ReadonlyArray<any>, add: (value: A, card: { id: number; text: string }) => A) =>
  Cards.toLayer({
    save: ({ text }) => State.update(state, (value) => add(value, { id: list(value).length + 1, text })),
    all: () => Effect.flatMap(State.get(state), (value) => Cards.emit("all", { cards: list(value) as any }))
  })
const listOf = <S extends Schema.Codec<any, any>>(card: S, options = {}) =>
  State.make("cards", { schema: Schema.Array(card), defaultValue: () => [], ...options })
const push = (all: ReadonlyArray<any>, card: any) => [...all, card]
const v1 = code(listOf(Schema.Struct(V1)), (all) => all, push)
const pushRed = (all: ReadonlyArray<any>, card: any) => [...all, { ...card, color: "red" }]
const Defaulted = Schema.Struct({ ...V1, color: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("none"))) })
const v2 = code(listOf(Defaulted), (all) => all, pushRed)

const seeded = async () => {
  const dir = folder()
  const p = await one(dir, Cards, v1)
  await p.tell("save", { text: "one" })
  await p.tell("save", { text: "two" })
  await p.kill()
  return dir
}
const all = async (p: { tell: (tag: string) => Promise<ReadonlyArray<any>> }) => (await p.tell("all"))[0].cards

describe("evolution", () => {
  it("(a) a field with a default holds. Today: holds", async () => {
    const dir = await seeded()
    const p = await one(dir, Cards, v2)
    await p.tell("save", { text: "three" })
    expect((await all(p)).map((card: any) => card.color)).toEqual(["none", "none", "red"])
  })

  it("(a) a required field is loud at the first read, and can be taken back with no input lost. Today: the same", async () => {
    const dir = await seeded()
    const strict = code(listOf(Schema.Struct({ ...V1, color: Schema.String })), (all) => all, pushRed)
    const bad = await one(dir, Cards, strict)
    expect(failure(await bad.exit("all", {}, "asked"))).toMatchObject({ _tag: "Stopped", cause: { message: expect.stringMatching(/does not fit its schema/) } })
    await bad.kill()
    expect(await (await one(dir, Cards, v1)).tell("all", {}, "asked")).toMatchObject([{ cards: [{ id: 1 }, { id: 2 }] }])
  })

  it("(b) a renamed state that says its old name holds, undo across the change of name too. Today: reads empty, in silence", async () => {
    const dir = await seeded()
    const renamed = State.make("all-cards", { schema: Schema.Array(Schema.Struct(V1)), defaultValue: () => [], renamedFrom: ["cards"] })
    const p = await one(dir, Cards, code(renamed, (all) => all, push))
    await p.tell("save", { text: "three" })
    expect((await all(p)).map((card: any) => card.id)).toEqual([1, 2, 3])

    const Kept = Program.make("kept", { inputs: { add: { n: Schema.Int } } }).pipe(Undo.undoable)
    const numbers = State.make("numbers", { schema: Schema.Array(Schema.Int), defaultValue: () => [] })
    const now = State.make("sums", { schema: Schema.Array(Schema.Int), defaultValue: () => [], renamedFrom: ["numbers"] })
    const kept = (state: State.State<ReadonlyArray<number>>) =>
      Kept.toLayer({ add: ({ n }) => State.update(state, Array.append(n)) }).pipe(Layer.provide(Undo.layer()))
    const old = await one(dir, Kept, kept(numbers), { id: "k" })
    for (const n of [1, 2]) await old.tell("add", { n })
    await old.kill()
    const k = await one(dir, Kept, kept(now), { id: "k" })
    const then = async (input: string) => (await k.tell(input), await k.run(k.p.query(State.get(now))))
    await k.tell("add", { n: 3 })
    expect([await then("undo"), await then("undo"), await then("redo"), await then("redo")]).toEqual([[1, 2], [1], [1, 2], [1, 2, 3]])
  })

  it("(b) BREAKS, as today: a renamed state that says nothing reads empty, in silence", async () => {
    const dir = await seeded()
    const p = await one(dir, Cards, code(State.make("all-cards", { schema: Schema.Array(Schema.Struct(V1)), defaultValue: () => [] }), (all) => all, push))
    expect(await all(p)).toEqual([])
  })

  it("(c) a list becomes a map with a codec that reads both. Today: holds", async () => {
    const dir = await seeded()
    const ById = Schema.Record(Schema.String, Schema.Struct(V1))
    const Both = Schema.Union([Schema.Array(Schema.Struct(V1)), ById]).pipe(
      Schema.decodeTo(ById, SchemaTransformation.transform({
        decode: (held): typeof ById.Encoded =>
          globalThis.Array.isArray(held) ? Object.fromEntries(held.map((card) => [String(card.id), card])) : (held as typeof ById.Encoded),
        encode: (map) => map
      }))
    )
    const p = await one(dir, Cards, code(State.make("cards", { schema: Both, defaultValue: () => ({}) }), (map) => Object.values(map), (map, card) => ({ ...map, [card.id]: card })))
    await p.tell("save", { text: "three" })
    expect((await all(p)).map((card: any) => card.id)).toEqual([1, 2, 3])
  })

  it("(d) a removed state is written in no later step. Today: it is written again in every one", async () => {
    const dir = await seeded()
    const other = State.make("count", { schema: Schema.Int, defaultValue: () => 0 })
    const p = await one(dir, Cards, Cards.toLayer({ save: () => State.update(other, (n) => n + 1), all: () => Effect.void }))
    await p.tell("save", { text: "" })
    expect(rows(dir, "steps/p").at(-1)!.body.changes).toEqual([{ state: "count", patch: { set: 1 } }])
  })

  it("(e) old code refuses a field it does not know, and the field is kept. Today: dropped at the next write, in silence", async () => {
    const dir = await seeded()
    const next = await one(dir, Cards, v2)
    await next.tell("save", { text: "three" })
    await next.kill()
    const back = await one(dir, Cards, v1)
    expect(failure(await back.exit("save", { text: "four" }))).toMatchObject({ _tag: "Stopped" })
    await back.kill()
    const again = await one(dir, Cards, v2)
    expect((await all(again)).map((card: any) => card.color)).toEqual(["none", "none", "red", "red"]) // "four" waited in the inbox
  })

  it("an event that got another shape: old ones die where they are read, and new steps go on", async () => {
    const dir = folder()
    const events = (shape: Schema.Struct.Fields) => Program.make("e", { inputs: { go: { n: Schema.Int } }, events: { did: shape } })
    const Old = events({ n: Schema.Int })
    const New = events({ many: Schema.Array(Schema.Int) })
    const a = await one(dir, Old, Old.toLayer({ go: ({ n }) => Old.emit("did", { n }) }))
    await a.tell("go", { n: 1 })
    await a.kill()
    const b = await one(dir, New, New.toLayer({ go: ({ n }) => New.emit("did", { many: [n] }) }))
    expect(await b.tell("go", { n: 2 })).toEqual([{ _tag: "did", many: [2] }])
    expect(said(dir)).toEqual([{ did: { n: 1 } }, { did: { many: [2] } }])
  })
})
