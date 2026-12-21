import { Effect, Predicate, Schema, SchemaAST } from "effect";
import { McpSchema } from "effect/ai";

import { validDocument } from "./document.ts";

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

/** Effect may omit unconstrained array items and record values. Check each definition
 * once, including those reached through recursive references. */
const open = (schema: unknown): boolean => {
  if (!Predicate.isReadonlyObject(schema)) return schema === true;
  const children: Array<unknown> = [];
  for (const choices of [schema.anyOf, schema.oneOf, schema.prefixItems]) {
    if (choices === undefined) continue;
    if (Array.isArray(choices)) children.push(...choices);
  }
  if (schema.type === "object") {
    for (const map of [schema.properties, schema.patternProperties]) {
      if (Predicate.isReadonlyObject(map)) children.push(...Object.values(map));
    }
    if (schema.additionalProperties !== undefined) children.push(schema.additionalProperties);
    // StructWithRest can put the index signature in a separate object constraint.
    else if (
      !Array.isArray(schema.allOf) ||
      !schema.allOf.some(
        (part) => Predicate.isReadonlyObject(part) && part.type === "object" && !open(part),
      )
    )
      return true;
  } else if (schema.type === "array") {
    if (schema.items !== undefined) children.push(schema.items);
    else if (
      typeof schema.maxItems !== "number" ||
      schema.maxItems > (Array.isArray(schema.prefixItems) ? schema.prefixItems.length : 0)
    )
      return true;
  } else if (
    schema.type === undefined &&
    schema.$ref === undefined &&
    schema.$dynamicRef === undefined &&
    schema.anyOf === undefined &&
    schema.oneOf === undefined &&
    schema.const === undefined &&
    schema.enum === undefined
  ) {
    return true;
  }
  return children.some(open);
};

export const parameters = Effect.fnUntraced(function* (
  tag: string,
  body?: Schema.Codec<unknown, unknown>,
) {
  const failure = (reason: NotListable["reason"]) => new NotListable({ tag, reason });
  const { raw, decode, valid } = yield* Effect.try({
    try: () => {
      const args = body === undefined ? empty : Schema.Struct({ data: exactObjects(body) });
      const document = Schema.toJsonSchemaDocument(args, strict);
      const parse = Schema.decodeUnknownEffect(Schema.toCodecJson(args), strict);
      const decode = (input: unknown) => Effect.map(parse(input), (value) => value.data);
      const raw = { ...document.schema, $defs: document.definitions };
      return { raw, decode, valid: validDocument(raw) };
    },
    catch: () => failure("no_json_schema"),
  });
  if (!valid) return yield* failure("no_json_schema");
  if (open(raw) || Object.values(raw.$defs).some(open)) return yield* failure("open_schema");
  const json = yield* Schema.decodeUnknownEffect(McpSchema.ToolJson)(raw).pipe(
    Effect.mapError(() => failure("no_json_schema")),
  );
  return { json, decode };
});
