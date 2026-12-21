import { Effect, JsonPointer, Predicate, Schema, SchemaAST } from "effect";
import { McpSchema } from "effect/ai";

/** A declaration that cannot be presented as a tool. Only its public name and reason leave the builder. */
export class NotListable extends Schema.TaggedError<NotListable>()("NotListable", {
  tag: Schema.String,
  reason: Schema.Literals([
    "no_json_schema",
    "open_schema",
    "no_description",
    "bad_name",
    "name_clash",
  ]),
}) {}

const empty = Schema.Record(Schema.String, Schema.Never);
const strict = { onExcessProperty: "error" } as const;

// Empty Struct accepts every non-null value. Give it the same exact {} as a read, including
// in collections. Keep the original annotations, checks, transformations and optional keys.
const exactObjects = (body: Schema.Codec<unknown, unknown>) => {
  const seen = new Map<SchemaAST.AST, SchemaAST.AST>();
  const visit = (ast: SchemaAST.AST): SchemaAST.AST => {
    const known = seen.get(ast);
    if (known) return known;
    const options = [ast.annotations, ast.checks, ast.encoding, ast.context] as const;
    let result = ast;
    if (SchemaAST.isObjects(ast)) {
      const fields = ast.propertySignatures.map(
        ({ name, type }) => new SchemaAST.PropertySignature(name, visit(type)),
      );
      const rest = ast.indexSignatures.map(
        ({ parameter, type }) => new SchemaAST.IndexSignature(parameter, visit(type)),
      );
      result = new SchemaAST.Objects(
        fields,
        fields.length || rest.length ? rest : empty.ast.indexSignatures,
        ...options,
        ast.encodingChecks,
      );
    } else if (SchemaAST.isArrays(ast)) {
      result = new SchemaAST.Arrays(
        ast.isMutable,
        ast.elements.map(visit),
        ast.rest.map(visit),
        ...options,
        ast.encodingChecks,
      );
    } else if (SchemaAST.isUnion(ast)) {
      result = new SchemaAST.Union(
        ast.types.map(visit),
        ast.options,
        ...options,
        ast.encodingChecks,
      );
    } else if (SchemaAST.isSuspend(ast)) {
      result = new SchemaAST.Suspend(() => visit(ast.thunk()), ...options);
    }
    seen.set(ast, result);
    return result;
  };
  return Schema.make<Schema.Codec<unknown, unknown>>(visit(body.ast));
};

// ToolJson checks the root. Effect permits author-supplied JSON Schema in filters, so check
// the draft 2020-12 keyword values at every level, including constraints inside allOf.
const count = Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)));
const bound = Schema.optionalKey(Schema.Finite);
const names = Schema.Array(Schema.String).check(Schema.isUnique());
const nested: Schema.Schema<unknown> = Schema.suspend(() => node);
const single = Schema.optionalKey(nested);
const choices = Schema.optionalKey(Schema.NonEmptyArray(nested));
const group = Schema.optionalKey(Schema.Record(Schema.String, nested));
const node = Schema.Union([
  Schema.Boolean,
  Schema.Struct({
    type: Schema.optionalKey(
      Schema.Literals(["string", "number", "integer", "boolean", "object", "array", "null"]),
    ),
    $ref: Schema.optionalKey(Schema.String),
    $defs: group,
    properties: group,
    patternProperties: group,
    dependentSchemas: group,
    additionalProperties: single,
    propertyNames: single,
    items: single,
    contains: single,
    unevaluatedItems: single,
    unevaluatedProperties: single,
    contentSchema: single,
    allOf: choices,
    oneOf: choices,
    anyOf: choices,
    prefixItems: choices,
    not: single,
    if: single,
    then: single,
    else: single,
    minimum: bound,
    maximum: bound,
    exclusiveMinimum: bound,
    exclusiveMaximum: bound,
    multipleOf: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThan(0))),
    minLength: count,
    maxLength: count,
    minItems: count,
    maxItems: count,
    minProperties: count,
    maxProperties: count,
    minContains: count,
    maxContains: count,
    pattern: Schema.optionalKey(Schema.String),
    format: Schema.optionalKey(Schema.String),
    uniqueItems: Schema.optionalKey(Schema.Boolean),
    required: Schema.optionalKey(names),
    dependentRequired: Schema.optionalKey(Schema.Record(Schema.String, names)),
    enum: Schema.optionalKey(Schema.NonEmptyArray(Schema.Json)),
  }),
]);
const validKeywords = Schema.is(node);

/** Walk schema positions only. A reference points into the definitions we visit once, even for recursive types. */
const check = (
  schema: unknown,
  definitions: object,
): "open_schema" | "no_json_schema" | undefined => {
  if (schema === false) return;
  if (schema === true) return "open_schema";
  if (!Predicate.isReadonlyObject(schema)) return "no_json_schema";
  const children: Array<unknown> = [];
  let closedRest = false;
  // A check in allOf can narrow a typed value without repeating the enclosing type.
  if (schema.allOf !== undefined) {
    if (!Array.isArray(schema.allOf)) return "no_json_schema";
    for (const part of schema.allOf) {
      const reason = check(part, definitions);
      if (reason === "no_json_schema") return reason;
      // StructWithRest can put its index signature in a separate object constraint.
      if (!reason && Predicate.isReadonlyObject(part) && part.type === "object") closedRest = true;
    }
  }
  if (schema.$ref !== undefined) {
    const path =
      typeof schema.$ref === "string" ? JsonPointer.parseUriFragment(schema.$ref) : undefined;
    if (
      path?.length !== 2 ||
      path[0] !== "$defs" ||
      path[1] === undefined ||
      !Object.hasOwn(definitions, path[1])
    )
      return "no_json_schema";
  }
  for (const choices of [schema.anyOf, schema.oneOf, schema.prefixItems]) {
    if (choices === undefined) continue;
    if (!Array.isArray(choices) || choices.length === 0) return "no_json_schema";
    children.push(...choices);
  }
  if (schema.type === "object") {
    for (const map of [schema.properties, schema.patternProperties]) {
      if (map === undefined) continue;
      if (!Predicate.isReadonlyObject(map)) return "no_json_schema";
      children.push(...Object.values(map));
    }
    if (schema.additionalProperties !== undefined) children.push(schema.additionalProperties);
    else if (!closedRest) return "open_schema";
  } else if (schema.type === "array") {
    if (schema.items !== undefined) children.push(schema.items);
    else if (
      typeof schema.maxItems !== "number" ||
      schema.maxItems > (Array.isArray(schema.prefixItems) ? schema.prefixItems.length : 0)
    )
      return "open_schema";
  } else if (
    schema.type === undefined &&
    schema.$ref === undefined &&
    schema.anyOf === undefined &&
    schema.oneOf === undefined &&
    schema.const === undefined &&
    schema.enum === undefined
  ) {
    return "open_schema";
  }
  for (const child of children) {
    const failure = check(child, definitions);
    if (failure) return failure;
  }
  return;
};

export const parameters = Effect.fnUntraced(function* (
  tag: string,
  body?: Schema.Codec<unknown, unknown>,
) {
  const failure = (reason: NotListable["reason"]) => new NotListable({ tag, reason });
  const { document, decode } = yield* Effect.try({
    try: () => {
      const args = body === undefined ? empty : Schema.Struct({ data: exactObjects(body) });
      const document = Schema.toJsonSchemaDocument(args, strict);
      const parse = Schema.decodeUnknownEffect(Schema.toCodecJson(args), strict);
      const decode = (input: unknown) => Effect.map(parse(input), (value) => value.data);
      return { document, decode };
    },
    catch: () => failure("no_json_schema"),
  });
  const raw = { ...document.schema, $defs: document.definitions };
  if (!validKeywords(raw)) return yield* failure("no_json_schema");
  for (const schema of [document.schema, ...Object.values(document.definitions)]) {
    const reason = check(schema, document.definitions);
    if (reason) return yield* failure(reason);
  }
  const json = yield* Schema.decodeUnknownEffect(McpSchema.ToolJson)(raw).pipe(
    Effect.mapError(() => failure("no_json_schema")),
  );
  return { json, decode };
});
