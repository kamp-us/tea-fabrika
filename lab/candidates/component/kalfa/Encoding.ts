/**
 * A schema as JSON, for state that is saved after every step. Models are immutable and share what did not change, so an
 * object is encoded once and its JSON is kept by reference. Upstream's `JsonPatch.get` then skips what is identical.
 */
import { Schema, SchemaAST } from "effect"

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
      const nested = plain((field as Schema.Top).ast) && (field as Schema.Top).ast.context === undefined
        ? encoder(field as Schema.Top)
        : undefined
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
