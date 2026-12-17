/**
 * The editor's JSON Schema for a settings file, written by Effect from the file's own schema (`Files.schema`), so validation and editor hints share one tree.
 *
 * **Details**
 *
 * A key no declaration names is refused, and a default is only an annotation. A leaf JSON Schema cannot hold exactly stops generation rather than shipping a looser schema.
 * A check's form is written only when Effect wrote it beside its own check, or `rule` made it from the form the start runs. Any other form is a claim nobody checked, and is refused.
 *
 * **Gotchas**
 *
 * An override of one of Effect's own checks, such as `Schema.isMaxLength(9, { toJsonSchema })`, keeps Effect's id, so the writer cannot tell it from Effect's own form. Do not write one.
 */
import { Ajv2020 } from "ajv/dist/2020.js";
import { Predicate, Schema, type SchemaAST } from "effect";
import type * as EffectJsonSchema from "effect/JsonSchema";
import * as Rec from "effect/Record";

const DIALECT = "https://json-schema.org/draft/2020-12/schema";

/** The JSON Schema type a representation node is written as, which each check of the node is asked for its form by. */
const written: Readonly<Record<string, string>> = {
  String: "string",
  Number: "number",
  Arrays: "array",
  Objects: "object",
};

/**
 * The JSON Schema type of the node a rule sits on, as the writer reads a node's checks.
 *
 * @category models
 */
export type Type = "string" | "number" | "array" | "object";

/**
 * A rule's annotations: it names what it wants, so a refusal can say it, and its form is its own, so no other form can be given.
 *
 * @category models
 */
export type RuleAnnotations = Schema.Annotations.Filter & {
  readonly expected: string;
  // A filter's annotations take any key, so leaving these two out is not enough: they are typed as never given.
  readonly toJsonSchema?: never;
  readonly representation?: never;
};

// One validator for every rule. `strictTypes` is off: a form is a fragment of a node whose type the writer already
// holds, such as `properties` under `not`, which `strictTypes` refuses. Every other strict check stays on.
const ajv = new Ajv2020({ strict: true, strictTypes: false });

/** The writers `rule` made: the only hand forms the writer trusts. */
const made = new WeakSet<object>();

/** The keys that point at a place in a document. Written into a file's schema, a form's pointer would name a place the file does not hold. */
const POINTERS = ["$ref", "$dynamicRef", "$id", "$anchor", "$defs"];

/** Whether a form, at any depth, holds a key that points at a place in a document. */
const points = (form: unknown): boolean =>
  Predicate.isObjectOrArray(form) &&
  ((!Array.isArray(form) && POINTERS.some((key) => Object.hasOwn(form, key))) ||
    (Array.isArray(form) ? form : Rec.values(form)).some(points));

/**
 * A check written as JSON Schema: the start runs `form` with ajv, and the editor's JSON Schema holds `form`, so the two take exactly the same values.
 *
 * **Details**
 *
 * Use it for a rule none of Effect's checks says, such as "at least one job counts". `type` is the JSON type of the node it sits on. The form is
 * compiled when the rule is made, so a form ajv refuses throws at import.
 *
 * **Gotchas**
 *
 * On a node of another type the writer refuses it, since the form would be read against another type. On a node that holds an encoding
 * it is refused too, since the rule reads the decoded value and the editor the file's text. A form that holds `$ref`, `$dynamicRef`, `$id`,
 * `$anchor` or `$defs` throws when the rule is made.
 *
 * @category constructors
 */
export const rule = <T>(
  type: Type,
  form: EffectJsonSchema.JsonSchema,
  annotations: RuleAnnotations,
): SchemaAST.Filter<T> => {
  if (points(form)) {
    throw new Error(
      `A rule's form cannot hold ${POINTERS.join(", ")}: write the form out in full.`,
    );
  }

  const validate = ajv.compile({ type, ...form });
  const write = (at: { readonly type?: string | undefined }) =>
    at.type === type ? form : ([form, true] as const);

  made.add(write);

  return Schema.makeFilter((input: T) => validate(input), { ...annotations, toJsonSchema: write });
};

/**
 * Whether a check's form can be written: Effect wrote it beside its own check, or `rule` made it, and asked by the node's type it is exact. A group
 * of checks is written by its members, so a form of its own would be a claim too.
 */
const trusted = (node: Readonly<Record<string, unknown>>, type: string | undefined): boolean => {
  const write = Predicate.isObject(node.annotations) ? node.annotations.toJsonSchema : undefined;

  if (node._tag === "FilterGroup") {
    return write === undefined;
  }

  const id = Predicate.isObject(node.representation) ? node.representation.id : undefined;
  const own =
    (Predicate.isFunction(write) && made.has(write)) ||
    (Predicate.isString(id) && id.startsWith("effect/schema/"));

  return Predicate.isFunction(write) && own && !Array.isArray(write({ type, schemas: [] }));
};

/** Whether a representation holds a node Effect writes as a looser JSON Schema than it decodes. `type` is the type of the node whose checks are read, as Effect asks each check. */
const loose = (node: unknown, seen: Set<unknown>, type?: string): boolean => {
  if (!Predicate.isObjectOrArray(node) || seen.has(node)) {
    return false;
  }

  seen.add(node);

  // An opaque declaration becomes `{}`; a check with no exact JSON Schema is left out or widened.
  if (!Array.isArray(node) && node._tag === "Declaration") {
    return true;
  }

  if (
    !Array.isArray(node) &&
    (node._tag === "Filter" || node._tag === "FilterGroup") &&
    !trusted(node, type)
  ) {
    return true;
  }

  // A node's checks are read by the node's own type; a check group reads its checks by the type it was read by.
  const inner = Array.isArray(node)
    ? type
    : Object.hasOwn(written, String(node._tag))
      ? written[String(node._tag)]
      : node._tag === "FilterGroup"
        ? type
        : undefined;

  return (Array.isArray(node) ? node : Rec.values(node)).some((value) => loose(value, seen, inner));
};

/** Whether a check is a rule's, or a group holding one. */
const ruled = (check: unknown): boolean =>
  Predicate.isObject(check) &&
  ((Predicate.isObject(check.annotations) &&
    Predicate.isFunction(check.annotations.toJsonSchema) &&
    made.has(check.annotations.toJsonSchema)) ||
    (Array.isArray(check.checks) && check.checks.some(ruled)));

/** The parts of an AST node a search reads: its fields, and for a `Schema.suspend` node the node its thunk answers. */
const parts = (node: unknown): ReadonlyArray<unknown> => {
  if (Array.isArray(node) || !Predicate.isObject(node)) {
    return Array.isArray(node) ? node : [];
  }

  return node._tag === "Suspend" && Predicate.isFunction(node.thunk)
    ? [...Rec.values(node), node.thunk()]
    : Rec.values(node);
};

/** Whether a node, or any node inside it, is decoded from another form, so a check on it reads a value other than the file's. */
const encodes = (node: unknown, seen: Set<unknown>): boolean => {
  if (!Predicate.isObjectOrArray(node) || seen.has(node)) {
    return false;
  }

  seen.add(node);

  return (
    (!Array.isArray(node) && node.encoding !== undefined) ||
    parts(node).some((value) => encodes(value, seen))
  );
};

/**
 * Whether a schema's JSON codec holds a rule on a node that holds an encoding. The rule's check reads the decoded value, and the editor reads
 * the encoded one, so the two could differ. Read from the AST, since the representation keeps only the encoded side.
 */
const misread = (ast: unknown, seen: Set<unknown>): boolean => {
  if (!Predicate.isObjectOrArray(ast) || seen.has(ast)) {
    return false;
  }

  seen.add(ast);

  if (
    !Array.isArray(ast) &&
    Array.isArray(ast.checks) &&
    ast.checks.some(ruled) &&
    encodes(ast, new Set())
  ) {
    return true;
  }

  return parts(ast).some((value) => misread(value, seen));
};

/**
 * Writes the JSON Schema document for a settings file's schema.
 *
 * **Details**
 *
 * The result is a draft 2020-12 document with its definitions under `$defs`, and excess properties are refused.
 *
 * **Gotchas**
 *
 * Throws an `Error` when any part of the schema would be written looser than it decodes: an opaque declaration, a check with no exact JSON Schema form, a check whose form is a hand claim rather than Effect's own or a `rule`'s, or a rule on a node that holds an encoding.
 *
 * @category constructors
 */
export const make = (schema: Schema.Top) => {
  const json = Schema.toCodecJson(schema);

  if (loose(Schema.toRepresentation(json), new Set()) || misread(json.ast, new Set())) {
    throw new Error(
      "A setting's schema cannot be written as JSON Schema without loosening it. Write a rule Effect has no check for with JsonSchema.rule.",
    );
  }

  const document = Schema.toJsonSchemaDocument(schema, { onExcessProperty: "error" });

  return { $schema: DIALECT, ...document.schema, $defs: document.definitions };
};

/** The repo formatter's line width, from `@kalfa/quality`'s oxfmt settings. */
const WIDTH = 100;

/**
 * One JSON value as the repo's formatter prints it: every object over several lines, and an array
 * of plain values on one line when it fits the width, so the committed text needs no reformatting.
 */
const printed = (value: unknown, indent: string, taken: number): string => {
  if (!Predicate.isObjectOrArray(value)) {
    return JSON.stringify(value);
  }

  const inner = `${indent}  `;

  if (Array.isArray(value)) {
    if (value.length === 0) {
      return "[]";
    }

    const flat = value.every((item) => !Predicate.isObjectOrArray(item));
    const line = `[${value.map((item) => JSON.stringify(item)).join(", ")}]`;

    if (flat && indent.length + taken + line.length <= WIDTH) {
      return line;
    }

    const items = value.map(
      (item, n) => `${inner}${printed(item, inner, n < value.length - 1 ? 1 : 0)}`,
    );

    return `[\n${items.join(",\n")}\n${indent}]`;
  }

  const entries = Rec.toEntries(value);

  if (entries.length === 0) {
    return "{}";
  }

  const fields = entries.map(([key, item], n) => {
    const name = `${JSON.stringify(key)}: `;

    return `${inner}${name}${printed(item, inner, name.length + (n < entries.length - 1 ? 1 : 0))}`;
  });

  return `{\n${fields.join(",\n")}\n${indent}}`;
};

/**
 * Returns a document as the text that is committed: two-space JSON as the repo's formatter prints
 * it, and one trailing newline.
 *
 * **Details**
 *
 * An object always takes several lines. An array of plain values takes one line when it fits in
 * 100 columns, and one line per item when it does not, so `pnpm format` leaves the file as it is.
 *
 * @category combinators
 */
export const format = (document: ReturnType<typeof make>) => `${printed(document, "", 0)}\n`;
