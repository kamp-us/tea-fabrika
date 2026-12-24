/**
 * A schema as JSON, for state that is saved after every step. Models are immutable and share what did not change, so an
 * object is encoded once and its JSON is kept by reference. `diff` then skips what is identical.
 */
import { type JsonPatch, JsonPointer, Schema, SchemaAST, SchemaGetter } from "effect"

export type Json = Schema.Json
type Encode = (value: any) => Json

const cached = (encode: Encode): Encode => {
  const seen = new WeakMap<object, Json>()
  return (value) => {
    if (typeof value !== "object" || value === null) return encode(value)
    let json = seen.get(value)
    if (json === undefined) {
      seen.set(value, json = encode(value))
      // Its JSON is now taken as its own for good. Code that changes it in place fails, and does not part from the disk.
      Object.freeze(value)
    }
    return json
  }
}
const plain = (ast: SchemaAST.AST) => ast.encoding === undefined && ast.checks === undefined
const whole = (schema: Schema.Top): Encode => Schema.encodeUnknownSync(Schema.toCodecJson(schema) as any) as Encode

/** A default counts only when a key is read. Writing passes the value on, so the field is encoded as if it had none. */
const withoutDefault = (field: Schema.Top): Schema.Top => {
  const { from, to } = field as { readonly from?: Schema.Top; readonly to?: Schema.Top }
  const link = field.ast.encoding?.length === 1 ? field.ast.encoding[0]!.transformation : undefined
  return from !== undefined && to !== undefined && from.ast.encoding === undefined && link?._tag === "Transformation" && link.encode === SchemaGetter.passthrough<any>()
    ? to
    : field
}

const encoders = new WeakMap<object, Encode>()
/** The encoder of a schema. It throws when the value does not fit. */
export const encoder = (schema: Schema.Top): Encode => {
  let encode = encoders.get(schema.ast)
  if (encode === undefined) encoders.set(schema.ast, encode = cached(build(schema)))
  return encode
}
const build = (schema: Schema.Top): Encode => {
  const { ast } = schema
  if (!plain(ast)) return whole(schema)
  if (SchemaAST.isArrays(ast) && ast.elements.length === 0 && ast.rest.length === 1) {
    const item = encoder(Schema.make<Schema.Top>(ast.rest[0]!))
    return (values) => Array.isArray(values) ? values.map(item) : whole(schema)(values)
  }
  if (SchemaAST.isObjects(ast) && ast.indexSignatures.length === 0 && "fields" in schema) {
    // One struct per field, so an optional key or a default keeps its meaning.
    const fields = Object.entries((schema as Schema.Struct<Schema.Struct.Fields>).fields).map(([key, field]) => {
      const one = whole(Schema.Struct({ [key]: field as Schema.Top }))
      const present = withoutDefault(field as Schema.Top)
      const nested = plain(present.ast) && present.ast.context === undefined ? encoder(present) : undefined
      return [key, nested === undefined ? cached((v) => one({ [key]: v })) : (v: unknown) => ({ [key]: nested(v) })] as const
    })
    const names = new Set(fields.map(([key]) => key))
    return (value) => {
      if (typeof value !== "object" || value === null || Object.keys(value).some((key) => !names.has(key))) return whole(schema)(value)
      const out: Record<string, Json> = {}
      for (const [key, encode] of fields) if (Object.hasOwn(value, key)) Object.assign(out, encode(value[key]))
        else whole(schema)(value) // a missing key throws here, unless it may be missing
      return out
    }
  }
  return whole(schema)
}

/** Decodes saved JSON. A key this code does not know is an error that names it, never dropped in silence. */
export const decode = <S extends Schema.Top>(schema: S, json: unknown) =>
  Schema.decodeUnknownEffect(Schema.toCodecJson(schema) as unknown as Schema.Codec<S["Type"], Json>)(json, { onExcessProperty: "error" })
export const decodeSync = <S extends Schema.Top>(schema: S, json: unknown): S["Type"] =>
  Schema.decodeUnknownSync(Schema.toCodecJson(schema) as unknown as Schema.Codec<S["Type"], Json>)(json, { onExcessProperty: "error" })

/**
 * What changed, as upstream's JSON patch operations. Upstream's `JsonPatch.get` compares lists by place, so taking the
 * first of 10,000 items away writes all of them again. Here an item that only moved up or down is known by reference.
 */
export const diff = (from: Json, to: Json): JsonPatch.JsonPatch => {
  const out: Array<JsonPatch.JsonPatchOperation> = []
  walk(from, to, "", out)
  return out
}
const isObject = (json: Json): json is Schema.JsonObject => typeof json === "object" && json !== null && !Array.isArray(json)
const walk = (from: Json, to: Json, path: string, out: Array<JsonPatch.JsonPatchOperation>): void => {
  if (Object.is(from, to)) return
  if (Array.isArray(from) && Array.isArray(to)) return walkList(from, to, path, out)
  if (!isObject(from) || !isObject(to)) return void out.push({ op: "replace", path, value: to })
  for (const key of Object.keys(from)) if (!Object.hasOwn(to, key)) out.push({ op: "remove", path: `${path}/${JsonPointer.escapeToken(key)}` })
  for (const [key, value] of Object.entries(to)) {
    const at = `${path}/${JsonPointer.escapeToken(key)}`
    if (Object.hasOwn(from, key)) walk(from[key]!, value, at, out)
    else out.push({ op: "add", path: at, value })
  }
}
const walkList = (from: ReadonlyArray<Json>, to: ReadonlyArray<Json>, path: string, out: Array<JsonPatch.JsonPatchOperation>): void => {
  let start = 0
  while (start < from.length && start < to.length && Object.is(from[start], to[start])) start++
  if (start === from.length || start === to.length || from.length === to.length && from.slice(start + 1).every((item, n) => Object.is(item, to[start + 1 + n]))) {
    // Only the end moved, or one item changed: the usual step.
    for (let n = start; n < Math.min(from.length, to.length); n++) walk(from[n]!, to[n]!, `${path}/${n}`, out)
    for (let n = from.length - 1; n >= to.length; n--) out.push({ op: "remove", path: `${path}/${n}` })
    for (let n = from.length; n < to.length; n++) out.push({ op: "add", path: `${path}/${n}`, value: to[n]! })
    return
  }
  const places = new Map<Json, Array<number>>()
  for (let n = start; n < from.length; n++) places.set(from[n]!, [...(places.get(from[n]!) ?? []), n])
  const kept = new Set(to.slice(start))
  let old = start // the next item of `from`. `at` is its place in the list as it is after the operations so far
  let at = start
  for (let n = start; n < to.length; n++, at++) {
    const next = places.get(to[n]!)?.find((place) => place >= old)
    if (next !== undefined) for (; old < next; old++) out.push({ op: "remove", path: `${path}/${at}` })
    if (next !== undefined) old++
    else if (old < from.length && !kept.has(from[old]!)) walk(from[old++]!, to[n]!, `${path}/${at}`, out)
    else out.push({ op: "add", path: `${path}/${at}`, value: to[n]! })
  }
  for (; old < from.length; old++) out.push({ op: "remove", path: `${path}/${at}` })
}
