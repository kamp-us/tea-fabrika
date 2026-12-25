/** Drawn Models and drawn changes: the shared encoder against upstream's own codec, and `diff` against a plain apply. */
import { JsonPatch, Schema } from "effect"
import { expect, it } from "vitest"
import { diff, encoder, type Json } from "../../../candidates/component/kalfa/Encoding.ts"
import { random } from "../../../conformance/model.ts"

const draw = (next: () => number, depth: number): Json => {
  const n = next()
  if (depth === 0 || n < 0.35) return [1, 2, "a", "b", null, true, 0, ""][Math.floor(next() * 8)]!
  if (n < 0.7) return Array.from({ length: Math.floor(next() * 6) }, () => draw(next, depth - 1))
  return Object.fromEntries(Array.from({ length: Math.floor(next() * 4) }, () => [["a", "b", "c/d", "e~f", "0"][Math.floor(next() * 5)]!, draw(next, depth - 1)]))
}
/** A change that shares what it does not touch, moves items about and puts some in twice. */
const change = (next: () => number, json: Json): Json => {
  if (typeof json !== "object" || json === null || next() < 0.1) return draw(next, 2)
  if (Array.isArray(json)) {
    const list = [...json as ReadonlyArray<Json>]
    for (let n = 0; n < 1 + next() * 3; n++) {
      const at = Math.floor(next() * (list.length + 1)), what = next()
      if (what < 0.25) list.splice(at, 1)
      else if (what < 0.5) list.splice(at, 0, draw(next, 1))
      else if (what < 0.7 && list.length > 0) list.splice(at, 0, list[Math.floor(next() * list.length)]!)
      else if (what < 0.85) list.sort(() => next() - 0.5)
      else if (at < list.length) list[at] = change(next, list[at]!)
    }
    return list
  }
  const out: Record<string, Json> = { ...json as Record<string, Json> }
  for (const key of Object.keys(out)) if (next() < 0.4) out[key] = change(next, out[key]!)
  if (next() < 0.3) delete out[Object.keys(out)[0]!]
  return out
}
it("holds: 200,000 drawn pairs. The patch, sent through text, turns the old value into the new one, both ways", () => {
  const next = random(11)
  for (let n = 0; n < 200_000; n++) {
    const from = draw(next, 3), to = change(next, from)
    for (const [a, b] of [[from, to], [to, from]] as const) {
      const got = JsonPatch.apply(JSON.parse(JSON.stringify(diff(a, b))), a)
      if (JSON.stringify(sorted(got)) !== JSON.stringify(sorted(b))) throw new Error(`case ${n}: ${JSON.stringify([a, b, diff(a, b), got])}`)
    }
  }
}, 60_000)
const sorted = (json: Json): Json => Array.isArray(json) ? json.map(sorted) : typeof json === "object" && json !== null
  ? Object.fromEntries(Object.entries(json).sort(([a], [b]) => a < b ? -1 : 1).map(([k, v]) => [k, sorted(v as Json)])) : json

it("holds: odd values keep their meaning over a save", () => {
  const schema = Schema.Struct({ n: Schema.Number, d: Schema.Date, big: Schema.BigInt, o: Schema.OptionFromNullOr(Schema.Int), r: Schema.Record(Schema.String, Schema.Int), u: Schema.UndefinedOr(Schema.String), m: Schema.ReadonlyMap(Schema.String, Schema.Int) })
  const codec = Schema.toCodecJson(schema) as unknown as Schema.Codec<any, Json>
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, -0, 1e21]) {
    const model = { n: value, d: new Date(5), big: 12345678901234567890n, o: Schema.decodeUnknownSync(Schema.OptionFromNullOr(Schema.Int))(3), r: { "a/b": 1, "0": 2 }, u: undefined, m: new Map([["k", 1]]) }
    expect(encoder(schema)(model)).toEqual(Schema.encodeUnknownSync(codec)(model))
  }
})
