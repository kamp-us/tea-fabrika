/**
 * What the laws of `JsonSchema.rule` and the writer's trust test share (ticket 2989): the draws, the rules of each JSON
 * Schema type and the values on both sides of their lines, the hand claims and the places they sit, Effect's own exact
 * checks, and the editor read with ajv.
 *
 * Every draw is an Effect Schema, so each has its own Arbitrary. A law builds one case for each class it lists from the
 * drawn seeds, and `Reach.done` fails when a class was not reached, so a class never depends on chance.
 */
import { Ajv2020 } from "ajv/dist/2020.js";
import { ConfigProvider, Effect, Layer, Schema, SchemaAST } from "effect";

import { Setting, SettingGroup } from "./index.ts";
import * as JsonSchema from "./JsonSchema.ts";
import * as MemoryFiles from "./MemoryFiles.test-support.ts";
import { Reach } from "./SettingGroup.edit.test-support.ts";
import { startAccepts } from "./SettingGroup.text.test-support.ts";

export { Reach, startAccepts };

type Leaf = string | number | boolean;

/** What a law's setting holds: plain data two levels deep, as `Setting.make` takes it. */
type Plain =
  | Leaf
  | ReadonlyArray<Leaf | Readonly<Record<string, Leaf>>>
  | Readonly<Record<string, Leaf | ReadonlyArray<Leaf> | Readonly<Record<string, Leaf>>>>;

/** A schema of plain data, any of whose checks a law reads. */
type PlainCodec = Schema.Codec<Plain, unknown>;

// ---------------------------------------------------------------------------------------------
// Draws
// ---------------------------------------------------------------------------------------------

// Each name starts with a letter no word config keeps for itself starts with (config, watch, version, person, home).
const App = Schema.String.check(Schema.isPattern(/^q[a-z]{3,6}$/u));

const Table = Schema.String.check(Schema.isPattern(/^t[a-z]{2,5}$/u));

const Key = Schema.String.check(Schema.isPattern(/^k[a-z]{2,5}$/u));

const JobName = Schema.String.check(Schema.isPattern(/^j[a-z0-9]{0,4}$/u));

const Ascii = Schema.String.check(Schema.isPattern(/^[a-z]{1,6}$/u));

const Pick = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 999 }));

const Whole = Schema.Int.check(Schema.isBetween({ minimum: -1000, maximum: 1000 }));

export const RuleDraw = Schema.Struct({
  app: App,
  table: Table,
  key: Key,
  other: Key,
  word: Ascii,
  words: Schema.Array(Ascii).check(Schema.isMinLength(2), Schema.isMaxLength(4)),
  jobs: Schema.Array(JobName).check(Schema.isMinLength(1), Schema.isMaxLength(4)),
  wholes: Schema.Array(Whole).check(Schema.isMinLength(2), Schema.isMaxLength(4)),
  picks: Schema.Array(Pick).check(Schema.isMinLength(6), Schema.isMaxLength(8)),
}).check(
  Schema.makeFilter(
    (draw) =>
      draw.key !== draw.other &&
      new Set(draw.jobs).size === draw.jobs.length &&
      !draw.words.includes(draw.word),
  ),
);

export type RuleDraw = typeof RuleDraw.Type;

const pick = (draw: RuleDraw, n: number): number => draw.picks[n % draw.picks.length] ?? n;

/** The length bound a text rule draws: 1 to 6. */
const bound = (draw: RuleDraw) => (pick(draw, 0) % 6) + 1;

// Characters outside the Basic Multilingual Plane: one code point, two UTF-16 units each.
const ASTRAL = ["😀", "𝄞", "🐳", "𐍈", "🀄", "𠀋"];

/** A text of `n` code points built from astral characters, so its JavaScript length is `2n`. */
const astral = (draw: RuleDraw, n: number) =>
  Array.from(
    { length: n },
    (_, at) => ASTRAL[(pick(draw, at + 1) + at) % ASTRAL.length] ?? "😀",
  ).join("");

/** A text of `n` ASCII letters. */
const ascii = (draw: RuleDraw, n: number) => draw.word.repeat(n).slice(0, n).padEnd(n, "a");

// ---------------------------------------------------------------------------------------------
// (a) rules, one class per type, and (b) values on both sides of each
// ---------------------------------------------------------------------------------------------

export type RuleClass = "object" | "array" | "string" | "number";

export const RULE_CLASSES: ReadonlyArray<RuleClass> = ["object", "array", "string", "number"];

/** One value a rule's setting is read with, and whether its class says the start takes it. */
interface Value {
  readonly label: string;
  readonly value: Plain;
  readonly accepted: boolean;
  /** Whether the value has the node's JSON type, so only the rule can refuse it. */
  readonly typed: boolean;
}

/** One rule of (a): its class, the schema of its setting, what it says it wants, and the values of (b) around its line. */
interface Rule {
  readonly id: RuleClass;
  readonly schema: PlainCodec;
  readonly expected: string;
  readonly values: ReadonlyArray<Value>;
}

const JobEntry = Schema.Struct({ counts: Schema.Boolean });

const table = (names: ReadonlyArray<string>, counts: (at: number) => boolean) =>
  Object.fromEntries(names.map((name, at) => [name, { counts: counts(at) }]));

/** The rules of (a) for a draw, each with the values of (b) on both sides of its line. */
export const rules = (draw: RuleDraw): ReadonlyArray<Rule> => {
  const n = bound(draw);
  const one = pick(draw, 1) % draw.jobs.length;
  const other = draw.words[0] ?? "zz";

  return [
    {
      id: "object",
      schema: Schema.Record(Schema.String, JobEntry).check(
        JsonSchema.rule<Readonly<Record<string, typeof JobEntry.Type>>>(
          "object",
          { not: { additionalProperties: { properties: { counts: { const: false } } } } },
          { expected: "at least one job that counts" },
        ),
      ),
      expected: "at least one job that counts",
      values: [
        { label: "no job", value: {}, accepted: false, typed: true },
        {
          label: "none counts",
          value: table(draw.jobs, () => false),
          accepted: false,
          typed: true,
        },
        {
          label: "one counts",
          value: table(draw.jobs, (at) => at === one),
          accepted: true,
          typed: true,
        },
        { label: "all count", value: table(draw.jobs, () => true), accepted: true, typed: true },
        { label: "the wrong type", value: [draw.word], accepted: false, typed: false },
      ],
    },
    {
      id: "array",
      schema: Schema.Array(Schema.String).check(
        JsonSchema.rule<ReadonlyArray<string>>(
          "array",
          { contains: { const: draw.word } },
          { expected: `a list holding ${draw.word}` },
        ),
      ),
      expected: `a list holding ${draw.word}`,
      values: [
        { label: "empty", value: [], accepted: false, typed: true },
        { label: "without the word", value: draw.words, accepted: false, typed: true },
        { label: "the word alone", value: [draw.word], accepted: true, typed: true },
        { label: "the word after another", value: [other, draw.word], accepted: true, typed: true },
        { label: "the wrong type", value: draw.word, accepted: false, typed: false },
      ],
    },
    {
      id: "string",
      schema: Schema.String.check(
        JsonSchema.rule<string>(
          "string",
          { maxLength: n },
          { expected: `at most ${n} characters` },
        ),
      ),
      expected: `at most ${n} characters`,
      values: [
        { label: "n astral code points", value: astral(draw, n), accepted: true, typed: true },
        {
          label: "n + 1 astral code points",
          value: astral(draw, n + 1),
          accepted: false,
          typed: true,
        },
        { label: "n ASCII letters", value: ascii(draw, n), accepted: true, typed: true },
        { label: "n + 1 ASCII letters", value: ascii(draw, n + 1), accepted: false, typed: true },
        { label: "the wrong type", value: n, accepted: false, typed: false },
      ],
    },
    {
      id: "number",
      schema: Schema.Finite.check(
        JsonSchema.rule<number>("number", { multipleOf: 0.5 }, { expected: "a half" }),
      ),
      expected: "a half",
      values: [
        { label: "zero", value: 0, accepted: true, typed: true },
        ...draw.wholes.flatMap((whole) => [
          { label: `the half ${whole / 2}`, value: whole / 2, accepted: true, typed: true },
          {
            label: `the non-half ${whole / 2 + 0.25}`,
            value: whole / 2 + 0.25,
            accepted: false,
            typed: true,
          },
        ]),
        {
          label: "a negative non-half",
          value: -Math.abs(draw.wholes[0] ?? 1) - 0.75,
          accepted: false,
          typed: true,
        },
        { label: "the wrong type", value: `${n}`, accepted: false, typed: false },
      ],
    },
  ];
};

// ---------------------------------------------------------------------------------------------
// (c) hand claims and (d) the places they sit
// ---------------------------------------------------------------------------------------------

export type ClaimClass =
  | "lie"
  | "string"
  | "number"
  | "array"
  | "record"
  | "group-form"
  | "group-member"
  | "own-id"
  | "rule-over-encoded-field"
  | "rule-on-encoded-node"
  | "rule-on-json-encoded-number"
  | "rule-over-suspended-encoded-field"
  | "suspended-rule-on-encoded-node";

export const CLAIM_CLASSES: ReadonlyArray<ClaimClass> = [
  "lie",
  "string",
  "number",
  "array",
  "record",
  "group-form",
  "group-member",
  "own-id",
  "rule-over-encoded-field",
  "rule-on-encoded-node",
  "rule-on-json-encoded-number",
  "rule-over-suspended-encoded-field",
  "suspended-rule-on-encoded-node",
];

const Job = Schema.Struct({ name: Schema.String, counts: Schema.Boolean });

/** The hand claims of (c): each a check with a form nobody checked against it. */
export const claims = (): ReadonlyArray<{
  readonly id: ClaimClass;
  readonly schema: PlainCodec;
}> => [
  {
    // The ticket's lie: "each name once" claimed as `uniqueItems`, which compares whole items.
    id: "lie",
    schema: Schema.Array(Job).check(
      Schema.makeFilter(
        (jobs: ReadonlyArray<typeof Job.Type>) =>
          new Set(jobs.map((job) => job.name)).size === jobs.length,
        { expected: "each job name once", toJsonSchema: () => ({ uniqueItems: true }) },
      ),
    ),
  },
  {
    id: "string",
    schema: Schema.String.check(
      Schema.makeFilter((text: string) => text.length > 1, {
        toJsonSchema: () => ({ minLength: 2 }),
      }),
    ),
  },
  {
    id: "number",
    schema: Schema.Finite.check(
      Schema.makeFilter((value: number) => value > 0, {
        toJsonSchema: () => ({ exclusiveMinimum: 0 }),
      }),
    ),
  },
  {
    id: "array",
    schema: Schema.Array(Schema.String).check(
      Schema.makeFilter((items: ReadonlyArray<string>) => items.length > 0, {
        toJsonSchema: () => ({ minItems: 1 }),
      }),
    ),
  },
  {
    id: "record",
    schema: Schema.Record(Schema.String, Schema.String).check(
      Schema.makeFilter(
        (record: Readonly<Record<string, string>>) => Object.keys(record).length > 0,
        {
          toJsonSchema: () => ({ minProperties: 1 }),
        },
      ),
    ),
  },
  {
    // Effect's own checks, under a form of the group's own that says them again by hand.
    id: "group-form",
    schema: Schema.Array(Schema.String).check(
      Schema.makeFilterGroup([Schema.isMinLength(1), Schema.isMaxLength(3)], {
        toJsonSchema: () => ({ minItems: 1, maxItems: 3 }),
      }),
    ),
  },
  {
    // A group with no form of its own, one of whose members is a hand claim.
    id: "group-member",
    schema: Schema.String.check(
      Schema.makeFilterGroup([
        Schema.isMinLength(1),
        Schema.makeFilter((text: string) => text !== "x", {
          toJsonSchema: () => ({ not: { const: "x" } }),
        }),
      ]),
    ),
  },
  {
    // A hand claim that gives itself an id of its own, which is not Effect's.
    id: "own-id",
    schema: Schema.Array(Job).check(
      Schema.makeFilter(
        (jobs: ReadonlyArray<typeof Job.Type>) =>
          new Set(jobs.map((job) => job.name)).size === jobs.length,
        {
          representation: { id: "mine", payload: null },
          toJsonSchema: () => ({ uniqueItems: true }),
        },
      ),
    ),
  },
  {
    // A rule on a struct one of whose fields is decoded from text: the rule reads the number, the editor the text.
    id: "rule-over-encoded-field",
    schema: Schema.Struct({ n: Schema.FiniteFromString }).check(
      JsonSchema.rule<{ readonly n: number }>(
        "object",
        { properties: { n: { type: "string" } } },
        { expected: "n is text" },
      ),
    ),
  },
  {
    // A rule on a node that is itself decoded from text.
    id: "rule-on-encoded-node",
    schema: Schema.FiniteFromString.check(
      JsonSchema.rule<number>("number", { minimum: 0 }, { expected: "not below zero" }),
    ),
  },
  {
    // A rule on a number, which a file holds as text when it is not finite.
    id: "rule-on-json-encoded-number",
    // @effect-diagnostics-next-line schemaNumber:off -- a number that may not be finite is the case: a file holds it as text
    schema: Schema.Number.check(
      JsonSchema.rule<number>("number", { multipleOf: 0.5 }, { expected: "a half" }),
    ),
  },
  {
    // A rule on a struct whose field is decoded from text behind `Schema.suspend`.
    id: "rule-over-suspended-encoded-field",
    schema: Schema.Struct({ n: Schema.suspend(() => Schema.FiniteFromString) }).check(
      JsonSchema.rule<{ readonly n: number }>(
        "object",
        { properties: { n: { type: "string" } } },
        { expected: "n is text" },
      ),
    ),
  },
  {
    // A rule on a node decoded from text, reached only behind `Schema.suspend`.
    id: "suspended-rule-on-encoded-node",
    schema: Schema.Struct({
      n: Schema.suspend(() =>
        Schema.FiniteFromString.check(
          JsonSchema.rule<number>("number", { minimum: 0 }, { expected: "not below zero" }),
        ),
      ),
    }),
  },
];

/** A tree of names: a recursive schema, through `Schema.suspend`, with no encoding anywhere. */
type Tree = { readonly name: string; readonly kids: ReadonlyArray<Tree> };

const TreeSchema: Schema.Codec<Tree> = Schema.Struct({
  name: Schema.String,
  kids: Schema.Array(Schema.suspend((): Schema.Codec<Tree> => TreeSchema)),
});

/** A rule on each node of a recursive tree with no encoding: written, since nothing in it is decoded from another form. */
export const ruledTree = (draw: RuleDraw): Schema.Codec<Tree> =>
  Schema.Struct({
    name: Schema.String,
    kids: Schema.Array(Schema.suspend((): Schema.Codec<Tree> => TreeSchema)),
  }).check(
    JsonSchema.rule<Tree>(
      "object",
      { properties: { name: { minLength: 1 } } },
      { expected: `a named ${draw.word}` },
    ),
  );

// ---------------------------------------------------------------------------------------------
// (g) forms that point at a place in a document
// ---------------------------------------------------------------------------------------------

export type PointerClass = "$ref" | "$dynamicRef" | "$id" | "$anchor" | "$defs";

export const POINTER_CLASSES: ReadonlyArray<PointerClass> = [
  "$ref",
  "$dynamicRef",
  "$id",
  "$anchor",
  "$defs",
];

/** Each key of (g) in a text rule's form, at its top (`nested` false) or under `not`. */
export const pointing = (
  draw: RuleDraw,
  nested: boolean,
): ReadonlyArray<{
  readonly id: PointerClass;
  readonly form: Readonly<Record<string, unknown>>;
}> => {
  const at = (form: Readonly<Record<string, unknown>>) =>
    nested ? { not: { maxLength: 0, ...form } } : form;
  const anchor = `a${draw.word}`;

  return [
    { id: "$ref", form: at({ $defs: { s: { maxLength: 2 } }, $ref: "#/$defs/s" }) },
    { id: "$dynamicRef", form: at({ $dynamicRef: `#${anchor}` }) },
    { id: "$id", form: at({ $id: `https://example.com/${draw.word}/${pick(draw, 2)}` }) },
    { id: "$anchor", form: at({ $anchor: anchor }) },
    { id: "$defs", form: at({ $defs: { [draw.word]: { maxLength: 2 } } }) },
  ];
};

export type PlaceClass = "top" | "field" | "items" | "values" | "live" | "beside";

export const PLACE_CLASSES: ReadonlyArray<PlaceClass> = [
  "top",
  "field",
  "items",
  "values",
  "live",
  "beside",
];

/** The settings that hold `schema` at a place of (d), both files may set each. */
export const placed = (
  draw: RuleDraw,
  place: PlaceClass,
  schema: PlainCodec,
): ReadonlyArray<Setting.Any> => {
  const name = `${draw.table}.${draw.key}`;
  const described = Setting.withDescription("A setting a law places a check in.");

  switch (place) {
    case "top":
      return [Setting.make(name, schema).pipe(described)];
    case "field":
      return [Setting.make(name, Schema.Struct({ inner: schema })).pipe(described)];
    case "items":
      return [Setting.make(name, Schema.Array(schema)).pipe(described)];
    case "values":
      return [Setting.make(name, Schema.Record(Schema.String, schema)).pipe(described)];
    case "live":
      return [Setting.live(Setting.make(name, schema).pipe(described))];
    case "beside":
      return [
        Setting.make(
          `${draw.table}.${draw.other}`,
          Schema.Finite.check(Schema.isGreaterThan(0)),
        ).pipe(Setting.withDescription("A setting with an exact form.")),
        Setting.make(name, schema).pipe(described),
      ];
  }
};

// ---------------------------------------------------------------------------------------------
// (e) Effect's own exact checks
// ---------------------------------------------------------------------------------------------

type Node = "string" | "array" | "record" | "number";

/** Values of each node's type around the lines of (e)'s checks, with one of another JSON type. */
export const pool = (draw: RuleDraw, node: Node): ReadonlyArray<Plain> => {
  const n = bound(draw);

  switch (node) {
    case "string":
      return [
        "",
        ...[1, n, n + 1, 7].flatMap((length) => [astral(draw, length), ascii(draw, length)]),
        draw.word.toUpperCase(),
        n,
      ];
    case "array":
      return [
        [],
        [1],
        [1, 1],
        [1, 2, 3],
        [3, 2, 1, 0],
        draw.wholes,
        [...draw.wholes, ...draw.wholes],
        "list",
      ];
    case "record":
      return [
        {},
        { a: 1 },
        { a: 1, b: 2 },
        Object.fromEntries(draw.words.map((word, at) => [word, at])),
        [1],
      ];
    case "number":
      return [
        0,
        ...draw.wholes.flatMap((whole) => [whole, whole / 2, whole / 2 + 0.25, -whole]),
        2 ** 31 - 1,
        2 ** 31,
        -(2 ** 31),
        -(2 ** 31) - 1,
        "1",
      ];
  }
};

export type EffectCheckClass =
  | "minLength"
  | "maxCodePoints"
  | "betweenCodePoints"
  | "pattern"
  | "unique"
  | "minItems"
  | "maxItems"
  | "minProperties"
  | "greaterThan"
  | "multipleOf"
  | "int32"
  | "group";

export const EFFECT_CHECK_CLASSES: ReadonlyArray<EffectCheckClass> = [
  "minLength",
  "maxCodePoints",
  "betweenCodePoints",
  "pattern",
  "unique",
  "minItems",
  "maxItems",
  "minProperties",
  "greaterThan",
  "multipleOf",
  "int32",
  "group",
];

/** Each of (e)'s checks on its node, alone (`grouped` false) or as the one member of a group with no form of its own. */
export const effectChecks = (
  draw: RuleDraw,
  grouped: boolean,
): ReadonlyArray<{
  readonly id: EffectCheckClass;
  readonly node: Node;
  readonly schema: PlainCodec;
}> => {
  const n = bound(draw);
  const own = <T>(check: SchemaAST.Check<T>): SchemaAST.Check<T> =>
    grouped ? Schema.makeFilterGroup([check]) : check;
  const Ints = Schema.Array(Schema.Int);

  return [
    { id: "minLength", node: "string", schema: Schema.String.check(own(Schema.isMinLength(1))) },
    {
      id: "maxCodePoints",
      node: "string",
      schema: Schema.String.check(own(Schema.isMaxCodePoints(n))),
    },
    {
      id: "betweenCodePoints",
      node: "string",
      schema: Schema.String.check(own(Schema.isBetweenCodePoints(1, n))),
    },
    {
      id: "pattern",
      node: "string",
      schema: Schema.String.check(own(Schema.isPattern(/^[a-z]*$/u))),
    },
    { id: "unique", node: "array", schema: Ints.check(own(Schema.isUnique())) },
    { id: "minItems", node: "array", schema: Ints.check(own(Schema.isMinLength(1))) },
    { id: "maxItems", node: "array", schema: Ints.check(own(Schema.isMaxLength(3))) },
    {
      id: "minProperties",
      node: "record",
      schema: Schema.Record(Schema.String, Schema.Int).check(own(Schema.isMinProperties(1))),
    },
    {
      id: "greaterThan",
      node: "number",
      schema: Schema.Finite.check(own(Schema.isGreaterThan(0))),
    },
    {
      id: "multipleOf",
      node: "number",
      schema: Schema.Finite.check(own(Schema.isMultipleOf(0.5))),
    },
    { id: "int32", node: "number", schema: Schema.Finite.check(own(Schema.isInt32())) },
    {
      id: "group",
      node: "array",
      schema: Ints.check(
        own(Schema.makeFilterGroup([Schema.isMinLength(1), Schema.isMaxLength(3)])),
      ),
    },
  ];
};

// ---------------------------------------------------------------------------------------------
// (f) rules on a node of another type
// ---------------------------------------------------------------------------------------------

export type MisplacedClass =
  | "string-on-number"
  | "string-on-array"
  | "string-on-record"
  | "object-on-string";

export const MISPLACED_CLASSES: ReadonlyArray<MisplacedClass> = [
  "string-on-number",
  "string-on-array",
  "string-on-record",
  "object-on-string",
];

/** The rules of (f), each on a node whose JSON type is not the rule's own. */
export const misplaced = (
  draw: RuleDraw,
): ReadonlyArray<{ readonly id: MisplacedClass; readonly schema: PlainCodec }> => {
  const text = JsonSchema.rule<unknown>(
    "string",
    { maxLength: bound(draw) },
    { expected: "a short text" },
  );
  const object = JsonSchema.rule<unknown>(
    "object",
    { minProperties: 1 },
    { expected: "a table with a key" },
  );

  return [
    { id: "string-on-number", schema: Schema.Finite.check(text) },
    { id: "string-on-array", schema: Schema.Array(Schema.String).check(text) },
    { id: "string-on-record", schema: Schema.Record(Schema.String, Schema.String).check(text) },
    { id: "object-on-string", schema: Schema.String.check(object) },
  ];
};

// ---------------------------------------------------------------------------------------------
// Reading both sides
// ---------------------------------------------------------------------------------------------

export const FILES = ["repo", "user"] as const;

/** A group of one setting at `table.key` that both files may set. */
export const groupOf = (draw: RuleDraw, schema: PlainCodec) =>
  SettingGroup.make(draw.app, ...placed(draw, "top", schema));

/** A file's document that sets the one setting to `value`. */
export const documentOf = (draw: RuleDraw, value: Plain) => ({
  [draw.table]: { [draw.key]: value },
});

const readJson = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

/** The editor: ajv's 2020-12 validator compiled from a written schema text. */
export const editorFor = (text: string): ((value: unknown) => boolean) => {
  const validate = new Ajv2020({ strict: false }).compile(readJson(text));

  return (value) => validate(value);
};

/** A value as TOML writes it: text and numbers as JSON does, a list as JSON does, a table inline. */
const tomlValue = (value: unknown): string =>
  Array.isArray(value)
    ? `[${value.map(tomlValue).join(", ")}]`
    : typeof value === "object" && value !== null
      ? `{ ${Object.entries(value)
          .map(([key, item]) => `${key} = ${tomlValue(item)}`)
          .join(", ")} }`
      : Number.isInteger(value)
        ? `${String(value)}.0`
        : JSON.stringify(value);

/** A start of the group on a repo file that sets the one setting to `value`, as its exit. */
export const startedWith = (
  draw: RuleDraw,
  group: SettingGroup.SettingGroup<string, ReadonlyArray<Setting.Any>>,
  value: Plain,
) =>
  Effect.exit(
    Effect.scoped(
      Layer.build(
        SettingGroup.layer(group, { version: "1.2.3", repo: "/work", flags: {} }).pipe(
          Layer.provide(
            MemoryFiles.layer({
              files: {
                [`/work/.${draw.app}/${draw.app}.toml`]: `[${draw.table}]\n${draw.key} = ${tomlValue(value)}\n`,
              },
            }),
          ),
        ),
      ),
    ),
  ).pipe(
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: { HOME: "/people/one" } }))),
  );
