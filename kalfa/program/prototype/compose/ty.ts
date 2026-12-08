// PROTOTYPE, throwaway, never merged. The types a route check reads: a small part of JSON Schema, read the same way
// whatever language wrote the program. An Effect program's schemas reach here through `Schema.toJsonSchemaDocument`,
// so a TypeScript program and a Python program are checked by one reader. A schema outside this part is `opaque`:
// the checker says it cannot read it, and never guesses.
//
// The part, and what each JSON Schema keyword becomes:
//   type string, enum, pattern, format          -> string (values, pattern, meaning)
//   type number | integer, minimum, maximum      -> number (integer, min, max, meaning)
//   type boolean, type null                      -> boolean, null
//   type array + items                           -> array
//   type object + properties/required            -> object; additionalProperties false -> closed
//   type object + additionalProperties: schema   -> map
//   anyOf of objects, each with a one-value _tag -> union (tagged by _tag)
//   oneOf + discriminator (OpenAPI, pydantic)    -> union (tagged by the discriminator's field)
//   any other anyOf                              -> or (one of several types; `T | null` is one)
//   const                                        -> a one-value enum
//   $ref "#/$defs/Name"                          -> the named type (name kept: a nominal check reads it)
//   allOf of parts that only annotate            -> merged into the one schema
// `format` is the meaning: JSON Schema's own (date-time, uri, email) or a dotted name (git.commit, money.usd).

export interface Field {
  readonly ty: Ty;
  readonly optional: boolean;
}

interface Named {
  /** The `$defs` name the type was reached through: a nominal check compares these. */
  readonly name?: string;
}

export type Ty = Named &
  (
    | { readonly k: "string"; readonly meaning?: string; readonly values?: ReadonlyArray<string>; readonly pattern?: string }
    | {
        readonly k: "number";
        readonly integer: boolean;
        readonly meaning?: string;
        readonly min?: number;
        readonly max?: number;
      }
    | { readonly k: "boolean" }
    | { readonly k: "null" }
    | { readonly k: "array"; readonly items: Ty }
    | { readonly k: "map"; readonly values: Ty }
    | { readonly k: "object"; readonly fields: Readonly<Record<string, Field>>; readonly closed: boolean }
    | { readonly k: "union"; readonly tag: string; readonly cases: Readonly<Record<string, Ty>> }
    | { readonly k: "or"; readonly of: ReadonlyArray<Ty> }
    | { readonly k: "opaque"; readonly why: string }
  );

export type JsonSchema = { readonly [key: string]: unknown };

/** A JSON Schema with its `$defs`, as a program publishes it. */
export interface Document {
  readonly schema: JsonSchema;
  readonly defs: Readonly<Record<string, JsonSchema>>;
}

// Keywords that only annotate: they say nothing about which values fit.
const ANNOTATIONS = new Set(["title", "description", "examples", "default", "$comment", "readOnly", "writeOnly", "deprecated"]);

const SAFE_INTEGER = 9007199254740991;

/** Reads one JSON Schema into the part above. */
export const read = (doc: Document): Ty => readAt(doc.schema, doc.defs, new Set());

const readAt = (s: JsonSchema, defs: Document["defs"], seen: ReadonlySet<string>): Ty => {
  if (typeof s.$ref === "string") {
    const name = decodeURIComponent(s.$ref.replace(/^#\/\$defs\//, "")).replace(/~1/g, "/").replace(/~0/g, "~");
    const target = defs[name];
    if (target === undefined) return { k: "opaque", why: `a $ref to ${s.$ref}, which this document does not define` };
    if (seen.has(name)) return { k: "opaque", why: `a type that contains itself (${name})` };
    return { ...readAt(target, defs, new Set([...seen, name])), name };
  }
  if (Array.isArray(s.allOf)) {
    // Effect puts an annotation on a checked schema inside `allOf: [{ format }]`: merge parts that only annotate.
    const { allOf, ...base } = s;
    let merged: Record<string, unknown> = { ...base };
    for (const part of allOf as Array<JsonSchema>) {
      const keys = Object.keys(part).filter((k) => !ANNOTATIONS.has(k));
      if (keys.every((k) => k === "format" || k === "minimum" || k === "maximum" || k === "pattern")) merged = { ...merged, ...part };
      else return { k: "opaque", why: "an `allOf` that does more than annotate" };
    }
    return readAt(merged, defs, seen);
  }
  if (Array.isArray(s.oneOf) && s.discriminator && typeof (s.discriminator as JsonSchema).propertyName === "string") {
    return tagged((s.oneOf as Array<JsonSchema>).map((m) => readAt(m, defs, seen)), (s.discriminator as JsonSchema).propertyName as string);
  }
  for (const word of ["not", "if", "then", "else", "oneOf", "patternProperties", "dependentSchemas"]) {
    if (word in s) return { k: "opaque", why: `the keyword \`${word}\`` };
  }
  if ("const" in s) {
    const { const: one, ...rest } = s;
    return readAt({ ...rest, enum: [one], type: s.type ?? typeof one }, defs, seen);
  }
  if (Array.isArray(s.anyOf)) {
    const members = (s.anyOf as Array<JsonSchema>).map((m) => readAt(m, defs, seen));
    const union = tagged(members, "_tag");
    return union.k === "union" ? union : { k: "or", of: members };
  }
  const meaning = typeof s.format === "string" ? { meaning: s.format } : {};
  switch (s.type) {
    case "string": {
      const values = Array.isArray(s.enum) ? { values: s.enum as Array<string> } : {};
      const pattern = typeof s.pattern === "string" ? { pattern: s.pattern } : {};
      return { k: "string", ...meaning, ...values, ...pattern };
    }
    case "number":
    case "integer": {
      const min = typeof s.minimum === "number" && Math.abs(s.minimum) !== SAFE_INTEGER ? { min: s.minimum } : {};
      const max = typeof s.maximum === "number" && Math.abs(s.maximum) !== SAFE_INTEGER ? { max: s.maximum } : {};
      return { k: "number", integer: s.type === "integer", ...meaning, ...min, ...max };
    }
    case "boolean":
      return { k: "boolean" };
    case "null":
      return { k: "null" };
    case "array":
      return s.items && typeof s.items === "object"
        ? { k: "array", items: readAt(s.items as JsonSchema, defs, seen) }
        : { k: "opaque", why: "an array with no `items`" };
    case "object": {
      const props = (s.properties ?? {}) as Record<string, JsonSchema>;
      const required = new Set((s.required ?? []) as Array<string>);
      const extra = s.additionalProperties;
      if (Object.keys(props).length === 0 && extra !== undefined && typeof extra === "object") {
        return { k: "map", values: readAt(extra as JsonSchema, defs, seen) };
      }
      const fields: Record<string, Field> = {};
      for (const [key, sub] of Object.entries(props)) fields[key] = { ty: readAt(sub, defs, seen), optional: !required.has(key) };
      return { k: "object", fields, closed: extra === false };
    }
    default:
      return { k: "opaque", why: s.type === undefined ? "a schema with no `type`" : `the type \`${String(s.type)}\`` };
  }
};

/** Members that are all objects with a one-value `tag` field make a tagged union; anything else is not one. */
const tagged = (members: ReadonlyArray<Ty>, tag: string): Ty => {
  const cases: Record<string, Ty> = {};
  for (const m of members) {
    const name = tagOf(m, tag);
    if (m.k !== "object" || name === undefined) return { k: "opaque", why: `members not all tagged by \`${tag}\`` };
    const { [tag]: _, ...fields } = m.fields;
    cases[name] = { ...m, fields };
  }
  return { k: "union", tag, cases };
};

/** The tag of an object whose `tag` field takes exactly one string. */
export const tagOf = (ty: Ty, tag = "_tag"): string | undefined => {
  if (ty.k !== "object") return undefined;
  const t = ty.fields[tag]?.ty;
  return t?.k === "string" && t.values?.length === 1 ? t.values[0] : undefined;
};

/** An object's fields without `_tag`: what a route compares. */
export const payload = (ty: Ty): Ty => {
  if (ty.k !== "object" || !("_tag" in ty.fields)) return ty;
  const { _tag, ...fields } = ty.fields;
  return { ...ty, fields };
};

/** A type as a person reads it, short: `{ head: string git.commit, notes: string[] }`. */
export const show = (ty: Ty, depth = 0): string => {
  const m = (meaning?: string) => (meaning ? ` ${meaning}` : "");
  switch (ty.k) {
    case "string":
      return ty.values ? ty.values.map((v) => JSON.stringify(v)).join(" | ") : `string${m(ty.meaning)}${ty.pattern ? ` /${ty.pattern}/` : ""}`;
    case "number":
      return `${ty.integer ? "integer" : "number"}${m(ty.meaning)}${ty.min !== undefined || ty.max !== undefined ? ` ${ty.min ?? ""}..${ty.max ?? ""}` : ""}`;
    case "boolean":
    case "null":
      return ty.k;
    case "array":
      return `${ty.items.k === "object" || ty.items.k === "union" ? `(${show(ty.items, depth + 1)})` : show(ty.items, depth + 1)}[]`;
    case "map":
      return `{ [key]: ${show(ty.values, depth + 1)} }`;
    case "object": {
      const fs = Object.entries(ty.fields).map(([k, f]) => `${k}${f.optional ? "?" : ""}: ${show(f.ty, depth + 1)}`);
      return fs.length === 0 ? "{}" : `{ ${fs.join(", ")}${ty.closed ? " (no other fields)" : ""} }`;
    }
    case "union":
      return Object.keys(ty.cases).join(" | ");
    case "or":
      return ty.of.map((t) => show(t, depth + 1)).join(" | ");
    case "opaque":
      return `(unreadable: ${ty.why})`;
  }
};

/** Every place a type cannot be read, with its path. */
export const unreadable = (ty: Ty, path = ""): Array<{ path: string; why: string }> => {
  switch (ty.k) {
    case "opaque":
      return [{ path, why: ty.why }];
    case "array":
      return unreadable(ty.items, `${path}[]`);
    case "map":
      return unreadable(ty.values, `${path}{}`);
    case "or":
      return ty.of.flatMap((t) => unreadable(t, path));
    case "object":
      return Object.entries(ty.fields).flatMap(([k, f]) => unreadable(f.ty, path ? `${path}.${k}` : k));
    case "union":
      return Object.entries(ty.cases).flatMap(([k, c]) => unreadable(c, path ? `${path}(${k})` : k));
    default:
      return [];
  }
};

/** A type back to JSON Schema: how a script, which has no Effect schemas, publishes its declaration. */
export const write = (ty: Ty): JsonSchema => {
  const format = (m?: string) => (m ? { format: m } : {});
  switch (ty.k) {
    case "string":
      return { type: "string", ...format(ty.meaning), ...(ty.values ? { enum: ty.values } : {}), ...(ty.pattern ? { pattern: ty.pattern } : {}) };
    case "number":
      return {
        type: ty.integer ? "integer" : "number",
        ...format(ty.meaning),
        ...(ty.min !== undefined ? { minimum: ty.min } : {}),
        ...(ty.max !== undefined ? { maximum: ty.max } : {}),
      };
    case "boolean":
    case "null":
      return { type: ty.k };
    case "array":
      return { type: "array", items: write(ty.items) };
    case "map":
      return { type: "object", additionalProperties: write(ty.values) };
    case "object":
      return {
        type: "object",
        properties: Object.fromEntries(Object.entries(ty.fields).map(([k, f]) => [k, write(f.ty)])),
        required: Object.entries(ty.fields).flatMap(([k, f]) => (f.optional ? [] : [k])),
        ...(ty.closed ? { additionalProperties: false } : {}),
      };
    case "union": {
      const members = Object.entries(ty.cases).map(([k, c]) => {
        const obj = write(c) as { properties?: Record<string, JsonSchema>; required?: Array<string> };
        return { ...obj, properties: { [ty.tag]: { type: "string", enum: [k] }, ...obj.properties }, required: [ty.tag, ...(obj.required ?? [])] };
      });
      return ty.tag === "_tag" ? { anyOf: members } : { oneOf: members, discriminator: { propertyName: ty.tag } };
    }
    case "or":
      return { anyOf: ty.of.map(write) };
    case "opaque":
      return { $comment: `unreadable: ${ty.why}` };
  }
};
