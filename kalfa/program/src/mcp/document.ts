import { JsonPointer, Predicate, Schema } from "effect";

// ToolJson checks the root. Filters can add keywords anywhere, so validate the seven
// vocabularies and compatibility keywords of https://json-schema.org/draft/2020-12/schema.
const root = "https://program.invalid/";
const reference = Schema.String.check(
  Schema.isPattern(/^(?:[A-Za-z0-9._~:/?#[\]@!$&'()*+,;=-]|%[\da-fA-F]{2})*$/u),
  Schema.makeFilter((value) => URL.canParse(value, root) && !/#.*#/u.test(value)),
);
const uri = reference.check(Schema.makeFilter((value) => URL.canParse(value)));
const anchor = Schema.String.check(Schema.isPattern(/^[A-Za-z_][-A-Za-z0-9._]*$/u));
const regex = Schema.String.check(
  Schema.makeFilter((value) => {
    try {
      new RegExp(value, "u");
      return true;
    } catch {
      return false;
    }
  }),
);
const simple = Schema.Literals([
  "string",
  "number",
  "integer",
  "boolean",
  "object",
  "array",
  "null",
]);
const count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const names = Schema.UniqueArray(Schema.String);
const optional = (schema: Schema.Schema<unknown>, ...keys: ReadonlyArray<string>) =>
  Object.fromEntries(keys.map((key) => [key, Schema.optionalKey(schema)]));

const keywords = Schema.is(
  Schema.Struct({
    $id: Schema.optionalKey(reference.check(Schema.isPattern(/^[^#]*#?$/u))),
    $schema: Schema.optionalKey(uri),
    $vocabulary: Schema.optionalKey(
      Schema.Record(Schema.String, Schema.Boolean).check(
        Schema.makeFilter((map) => Object.keys(map).every(Schema.is(uri))),
      ),
    ),
    ...optional(reference, "$ref", "$dynamicRef", "$recursiveRef"),
    ...optional(anchor, "$anchor", "$dynamicAnchor", "$recursiveAnchor"),
    ...optional(
      Schema.String,
      "$comment",
      "title",
      "description",
      "format",
      "contentEncoding",
      "contentMediaType",
    ),
    ...optional(Schema.Boolean, "deprecated", "readOnly", "writeOnly", "uniqueItems"),
    ...optional(Schema.Array(Schema.Json), "enum", "examples"),
    type: Schema.optionalKey(
      Schema.Union([simple, Schema.NonEmptyArray(simple).check(Schema.isUnique())]),
    ),
    ...optional(Schema.Finite, "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum"),
    multipleOf: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThan(0))),
    ...optional(
      count,
      "minLength",
      "maxLength",
      "minItems",
      "maxItems",
      "minContains",
      "maxContains",
      "minProperties",
      "maxProperties",
    ),
    pattern: Schema.optionalKey(regex),
    required: Schema.optionalKey(names),
    dependentRequired: Schema.optionalKey(Schema.Record(Schema.String, names)),
  }),
);

const singles = [
  "items",
  "contains",
  "additionalProperties",
  "propertyNames",
  "if",
  "then",
  "else",
  "not",
  "unevaluatedItems",
  "unevaluatedProperties",
  "contentSchema",
];
const lists = ["prefixItems", "allOf", "anyOf", "oneOf"];
const maps = [
  "$defs",
  "properties",
  "patternProperties",
  "dependentSchemas",
  "definitions",
  "dependencies",
];
const isRegex = Schema.is(regex);
const isNames = Schema.is(names);
const json = Schema.is(Schema.Json);

interface Resource {
  readonly base: string;
  readonly depth: number;
}

/** Index only actual schema positions. Resolve references after indexing, without following cycles or fetching remote documents. */
export const validDocument = (raw: unknown): boolean => {
  if (!json(raw)) return false;
  const locations = new Set<string>();
  const references: Array<URL> = [];

  const visit = (
    node: unknown,
    path: ReadonlyArray<string>,
    owner: Resource,
    parents: ReadonlyArray<Resource>,
  ): boolean => {
    for (const resource of [owner, ...parents]) {
      locations.add(resource.base + JsonPointer.formatUriFragment(path.slice(resource.depth)));
    }
    if (typeof node === "boolean") return true;
    if (!Predicate.isReadonlyObject(node) || !keywords(node)) return false;
    if (typeof node.$id === "string") {
      if (!URL.canParse(node.$id, owner.base)) return false;
      const base = new URL(node.$id, owner.base).href.replace(/#$/u, "");
      parents = [owner, ...parents];
      owner = { base, depth: path.length };
      locations.add(base + "#");
    }
    for (const value of [node.$anchor, node.$dynamicAnchor]) {
      if (typeof value === "string") locations.add(owner.base + "#" + value);
    }
    for (const value of [node.$ref, node.$dynamicRef]) {
      if (typeof value !== "string") continue;
      if (!URL.canParse(value, owner.base)) return false;
      references.push(new URL(value, owner.base));
    }
    const child = (value: unknown, ...suffix: ReadonlyArray<string>) =>
      visit(value, [...path, ...suffix], owner, parents);
    for (const key of singles) {
      if (Object.hasOwn(node, key) && !child(node[key], key)) return false;
    }
    for (const key of lists) {
      const list = node[key];
      if (list === undefined) continue;
      if (
        !Array.isArray(list) ||
        !list.length ||
        !list.every((value, i) => child(value, key, String(i)))
      )
        return false;
    }
    for (const key of maps) {
      const map = node[key];
      if (map === undefined) continue;
      if (!Predicate.isReadonlyObject(map)) return false;
      for (const [name, value] of Object.entries(map)) {
        if (key === "patternProperties" && !isRegex(name)) return false;
        if (key === "dependencies" && isNames(value)) continue;
        if (!child(value, key, name)) return false;
      }
    }
    return true;
  };
  if (!visit(raw, [], { base: root, depth: 0 }, [])) return false;
  return references.every((url) => {
    const base = url.href.split("#", 1)[0] ?? "";
    const path = JsonPointer.parseUriFragment(url.hash);
    if (path) return locations.has(base + JsonPointer.formatUriFragment(path));
    const name = decodeURIComponent(url.hash.slice(1));
    return Schema.is(anchor)(name) && locations.has(base + "#" + name);
  });
};
