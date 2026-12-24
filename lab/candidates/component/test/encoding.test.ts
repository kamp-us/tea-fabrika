import { Effect, JsonPatch, Schema } from "effect"
import { expect, it } from "vitest"
import { random } from "../../../conformance/model.ts"
import { diff, encoder, type Json } from "../kalfa/Encoding.ts"

it("a diff applied gives the new value, for 20,000 drawn pairs of lists that share items", () => {
  const next = random(7)
  const pool: ReadonlyArray<Json> = [1, "a", null, { id: 1 }, { id: 1 }, { id: 2, tags: ["x"] }, [1, 2], { "a/b": 1, "~": 2 }]
  const list = () => Array.from({ length: Math.floor(next() * 7) }, () => pool[Math.floor(next() * pool.length)]!)
  for (let n = 0; n < 20_000; n++) {
    const from = { list: list(), other: pool[Math.floor(next() * pool.length)]! }
    const to = { list: list(), other: pool[Math.floor(next() * pool.length)]! }
    expect(JsonPatch.apply(diff(from, to), from)).toEqual(to)
  }
})

it("a window that slides, or an item taken from the middle, costs what changed and not the list", () => {
  const items: ReadonlyArray<Json> = Array.from({ length: 1000 }, (_, id) => ({ id }))
  expect(diff(items, [...items.slice(1), { id: 1000 }]).length).toBe(2)
  expect(diff(items, items.filter((_, n) => n !== 500)).length).toBe(1)
  // Upstream's own compares by place.
  expect(JsonPatch.get(items, items.filter((_, n) => n !== 500)).length).toBe(500)
})

it("the encoder gives what upstream's whole codec gives, and keeps what did not change by reference", () => {
  const Item = Schema.Struct({ id: Schema.Int, when: Schema.Date, tag: Schema.optionalKey(Schema.String) })
  const Model = Schema.Struct({ items: Schema.Array(Item), by: Schema.Record(Schema.String, Item), count: Schema.Number, big: Schema.BigInt,
    late: Schema.Array(Item).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))) })
  const item = (id: number) => ({ id, when: new Date(id), ...(id % 2 === 0 ? { tag: "even" } : undefined) })
  const model = { items: [item(1), item(2)], by: { a: item(3) }, count: Number.NaN, big: 5n, late: [item(5)] }
  const encode = encoder(Model)
  const json = encode(model) as any
  expect(json).toEqual(Schema.encodeSync(Schema.toCodecJson(Model))(model))
  const after = encode({ ...model, items: [...model.items, item(4)] }) as any
  expect(after.items[0]).toBe(json.items[0])
  expect(after.by).toBe(json.by)
  // A field with a default is shared too: without this, Undo wrote its whole history again at every step.
  expect(after.late).toBe(json.late)
  expect(() => encode({ ...model, items: [{ id: 1.5, when: new Date(0) }] })).toThrow()
  expect(() => encode({ items: [] })).toThrow()
})
