// P25 slice 1, fabrika/: the real program declarations decide which tools exist. The shared harness of the
// Tools law files: drawn declarations, the drawn forms and their wire values, and one JSON Schema validator.
import { Machine } from "@demlik/tea/effect";
import { expect } from "@effect/vitest";
import { Ajv2020 } from "ajv/dist/2020.js";
import * as Arbitrary from "effect/Arbitrary";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { Input, Program } from "../runtime/Program.ts";
import * as Tools from "./Tools.ts";

export const options = (runs: number, part = 0) => ({
  arbitrary: { seed: 119120 + part, runs, size: 4096 },
});

// T2, P3 and P4 run as PARTS laws of a third of their 300 runs each, so no one law is the whole cost: 300 runs took 13.6 to 16.6 s of CI's 60 s limit for each. The parts together run the full count.
export const PARTS = [1, 2, 3] as const;

export const text = Schema.String.check(Schema.isMaxLength(80));

export const closed = { onExcessProperty: "error" } as const;

export const inputSchema = (schema: Schema.Top) => {
  const document = Schema.toJsonSchemaDocument(Schema.Struct({ value: schema }), closed);

  return Object.keys(document.definitions).length === 0
    ? document.schema
    : { ...document.schema, $defs: document.definitions };
};

export const Port = Schema.Struct({
  read: Schema.Boolean,
  hidden: Schema.Boolean,
  shape: Schema.Literals(["text", "union", "shared"]),
  description: text,
});

export type Port = typeof Port.Type;

export const Declarations = Arbitrary.array(
  Arbitrary.array(Arbitrary.schema(Port), { maxLength: 16 }),
  {
    maxLength: 4,
  },
);

const fields = (
  shape: Port["shape"],
): Readonly<Record<string, Schema.Top & Schema.Codec<unknown, unknown>>> => {
  const shared = Schema.Struct({ label: text, count: Schema.Int });

  return shape === "text"
    ? { name: Schema.String, note: Schema.optionalKey(Schema.String) }
    : shape === "union"
      ? { value: Schema.Union([Schema.String, Schema.Struct({ n: Schema.Int })]) }
      : { first: shared, second: shared };
};

export const declaration = (
  name: string,
  ports: ReadonlyArray<Port>,
  keys?: ReadonlyArray<string>,
) => {
  let write = 0;

  const entries = ports.map((p, i) => {
    const key = keys?.[i] ?? (p.read ? `r${i}` : `w${write++}`);
    const schema = p.read && p.shape === "text" ? Schema.Null : Schema.Struct(fields(p.shape));

    const input = p.read
      ? Input.cases.read.make({ schema, description: p.description, answer: () => null })
      : p.hidden
        ? { description: p.description, personOnly: true as const }
        : p.description;

    return { key, schema, input, port: p };
  });

  const writes = entries.filter((e) => !e.port.read);
  // An internal message must never appear in a tool's value schema.

  const msg = Schema.Union([
    ...writes.map((e) => Schema.TaggedStruct(e.key, fields(e.port.shape))),
    Schema.TaggedStruct("timer", { at: Schema.Int }),
  ]);

  const machine = Machine.make({
    model: Schema.Null,
    // Ports drawn at run time: the Msg tags are data, so tea's literal-tag rule (demlik #936) cannot
    // hold, and `update` is built from the same keys, so no cell name can be misspelled.
    // @ts-expect-error every msg tag must be a literal, and a drawn port's key is not one
    msg,
    cmds: [],
    init: () => [null, []],
    update: Object.fromEntries([
      ...writes.map((e) => [e.key, (m: null) => [m, []]]),
      ["timer", (m: null) => [m, []]],
    ]),
  });

  const program = Program.make({
    name,
    machine,
    state: { v: 1, upgrades: [] },
    view: () => null,
    refuse: () => null,
    inputs: Object.fromEntries(entries.map((e) => [e.key, e.input])),
    outputs: {},
    writes: {},
    wake: () => null,
  });

  return { program, entries };
};

export const valueFor = (shape: Port["shape"], s: string, n: number) =>
  shape === "text"
    ? { name: s, note: s }
    : shape === "union"
      ? { value: { n } }
      : { first: { label: s, count: n }, second: { label: s, count: n } };

export const richDeclaration = (fallback: string, reverse: boolean) => {
  const bounds = { low: Schema.Int, high: Schema.Int };

  const ordered = Schema.makeFilter(
    (value: { readonly low: number; readonly high: number }) => value.low <= value.high,
  );

  const left = { side: Schema.Literal("left"), n: Schema.Int };
  const right = { side: Schema.Literal("right"), text: Schema.String };
  const defaulted = {
    note: Schema.String.pipe(Schema.withDecodingDefault(Effect.succeed(fallback))),
  };
  const alternatives = [Schema.TaggedStruct("choose", left), Schema.TaggedStruct("choose", right)];
  const shared = Schema.Struct({ label: Schema.String }).annotate({ identifier: "ToolShared" });
  const sharedPair = Schema.Struct({ first: shared, second: shared });

  const msg = Schema.Union([
    Schema.TaggedStruct("bounds", bounds).check(ordered),
    ...(reverse ? alternatives.toReversed() : alternatives),
    Schema.TaggedStruct("defaulted", defaulted),
  ]).check(
    Schema.makeFilter(
      (value) => !Predicate.isTagged(value, "choose") || value.side !== "left" || value.n >= 0,
    ),
  );

  const machine = Machine.make({
    model: Schema.Null,
    msg,
    cmds: [],
    init: () => [null, []],
    update: { bounds: (m) => [m, []], choose: (m) => [m, []], defaulted: (m) => [m, []] },
  });

  const program = Program.make({
    name: "pack/rich",
    machine,
    state: { v: 1, upgrades: [] },
    view: () => null,
    refuse: () => null,
    inputs: {
      bounds: "Ordered bounds",
      choose: "Either alternative",
      defaulted: "Decode JSON",
      read: Input.cases.read.make({
        schema: Schema.Struct(defaulted),
        description: "Read JSON",
        answer: () => null,
      }),
      shared: Input.cases.read.make({
        schema: sharedPair,
        description: "Shared parts",
        answer: () => null,
      }),
    },
    outputs: {},
    writes: {},
    wake: () => null,
  });

  return {
    program,
    schemas: {
      bounds: Schema.Struct(bounds).check(ordered),
      choose: Schema.Union(
        reverse
          ? [Schema.Struct(right), Schema.Struct(left)]
          : [Schema.Struct(left), Schema.Struct(right)],
      ).check(Schema.makeFilter((value) => value.side !== "left" || value.n >= 0)),
      defaulted: Schema.Struct(defaulted),
      read: Schema.Struct(defaulted),
      shared: sharedPair,
    },
  };
};

export const schemaForms = [
  "suspended message",
  "suspended member",
  "suspended alternatives",
  "multiple tags",
  "encoded keys",
] as const;

type SchemaForm = (typeof schemaForms)[number];

export const schemaDeclaration = (form: SchemaForm, reverse: boolean, encodedKey: string) => {
  const left = Schema.Struct({ side: Schema.Literal("left"), n: Schema.Int });
  const right = Schema.Struct({ side: Schema.Literal("right"), text: Schema.String });
  const leftMessage = Schema.TaggedStruct("choose", left.fields);
  const rightMessage = Schema.TaggedStruct("choose", right.fields);
  const timer = Schema.TaggedStruct("timer", { at: Schema.Int });
  const alternatives = Schema.Union(
    reverse ? [rightMessage, leftMessage] : [leftMessage, rightMessage],
  );
  const plain = Schema.Union([alternatives, timer]);
  const encodedLeft = left.pipe(Schema.encodeKeys({ n: encodedKey }));
  const encodedRight = right.pipe(Schema.encodeKeys({ text: encodedKey }));

  const msg =
    form === "suspended message"
      ? Schema.suspend(() => plain)
      : form === "suspended member"
        ? Schema.Union(
            reverse
              ? [rightMessage, Schema.suspend(() => leftMessage), timer]
              : [Schema.suspend(() => leftMessage), rightMessage, timer],
          )
        : form === "suspended alternatives"
          ? Schema.Union([Schema.suspend(() => alternatives), timer])
          : form === "multiple tags"
            ? Schema.Union([
                Schema.Struct({ _tag: Schema.Literals(["choose", "other"]), ...left.fields }),
                rightMessage,
                timer,
              ])
            : Schema.Union([
                leftMessage.pipe(Schema.encodeKeys({ n: encodedKey })),
                rightMessage.pipe(Schema.encodeKeys({ text: encodedKey })),
                timer,
              ]);

  const machine = Machine.make({
    model: Schema.Null,
    msg,
    cmds: [],
    init: () => [null, []],
    update: { choose: (m) => [m, []], other: (m) => [m, []], timer: (m) => [m, []] },
  });

  const choose =
    form === "encoded keys"
      ? Schema.Union([encodedLeft, encodedRight])
      : Schema.Union(reverse && form !== "multiple tags" ? [right, left] : [left, right]);

  const inputs =
    form === "multiple tags" ? { choose: "Choose", other: "Other" } : { choose: "Choose" };

  const program = Program.make({
    name: "pack/forms",
    machine,
    state: { v: 1, upgrades: [] },
    view: () => null,
    refuse: () => null,
    inputs,
    outputs: {},
    writes: {},
    wake: () => null,
  });

  const schemas: Readonly<Record<string, Schema.Codec<object, unknown>>> =
    form === "multiple tags" ? { choose, other: left } : { choose };

  return { program, schemas };
};

const Field = Schema.Literals([
  "text",
  "int",
  "optionalKey",
  "optionalNull",
  "default",
  "fromString",
  "array",
  "union",
  "shared",
  "recursive",
]);

const Wrap = Schema.Literals(["plain", "suspend", "encodeKeys", "suspend_encodeKeys", "filter"]);

export const Key = Schema.Literals(["a", "b", "c", "d"]);

const Member = Schema.Struct({
  tags: Schema.NonEmptyArray(Key).check(Schema.isMaxLength(2)),
  fields: Schema.Array(Field).check(Schema.isMaxLength(4)),
  wrap: Wrap,
});

const OutsideForm = Schema.Literals([
  "tag_renamed",
  "tag_renamed_beside_plain",
  "not_an_object",
  "min_properties",
  "index_signature",
]);

export const Supported = Schema.Struct({
  members: Schema.NonEmptyArray(Member).check(Schema.isMaxLength(6)),
  personOnly: Schema.Array(Key).check(Schema.isMaxLength(4)),
  nest: Schema.Array(Schema.Boolean).check(Schema.isMaxLength(6)),
  whole: Schema.Literals(["plain", "suspend", "filter"]),
});

export const Declaration = Schema.Struct({
  ...Supported.fields,
  outside: Schema.optionalKey(OutsideForm),
});

export type Declaration = typeof Declaration.Type;

type MessageFields = Readonly<Record<string, Schema.Top & Schema.Codec<unknown, unknown>>>;

const taggedMessage = (tag: string, fields: MessageFields = {}) => Schema.TaggedStruct(tag, fields);

type Message = ReturnType<typeof taggedMessage>["Type"];

type Tree = { readonly label: string; readonly children: ReadonlyArray<Tree> };

const fieldSchema = (field: typeof Field.Type, name: string) => {
  const shared = Schema.Struct({ label: Schema.String }).annotate({ identifier: `${name}_shared` });

  const tree: Schema.Codec<Tree> = Schema.suspend(() =>
    Schema.Struct({
      label: Schema.String,
      children: Schema.Array(tree).check(Schema.isMaxLength(2)),
    }),
  ).annotate({ identifier: `${name}_tree` });

  switch (field) {
    case "text":
      return Schema.String;
    case "int":
      return Schema.Int;
    case "optionalKey":
      return Schema.optionalKey(Schema.String);
    case "optionalNull":
      return Schema.optional(Schema.NullOr(Schema.String));
    case "default":
      return Schema.String.pipe(Schema.withDecodingDefault(Effect.succeed("default")));
    case "fromString":
      return Schema.FiniteFromString;
    case "array":
      return Schema.Array(Schema.String).check(Schema.isMaxLength(3));
    case "union":
      return Schema.Union([Schema.String, Schema.Int]);
    case "shared":
      return Schema.Struct({ left: shared, right: shared });
    case "recursive":
      return tree;
  }
};

// A-Wire's odd member, widened by Amendment A-Closed: one more port, `odd`, that holds an open leaf at
// a drawn depth inside closed wrappers. An open leaf has no JSON form, or is free JSON: it lists as a
// schema that takes any JSON there, and an agent is handed a closed one (0210).
export type Part = Schema.Top & Schema.Codec<unknown, unknown>;

const OpenLeaf = Schema.Literals(["map", "set", "declared", "unknown", "json", "any", "object"]);

const Wrapper = Schema.Literals([
  "field",
  "optional",
  "array",
  "array_min",
  "record",
  "tuple",
  "tuple_rest",
  "struct_rest",
  "set",
  "union",
  "nullable",
  "suspend",
]);

const Wrappers = Schema.Array(Wrapper).check(Schema.isMaxLength(4));

const OddPort = Schema.Literals(["write", "read", "person_only"]);

const Odd = Schema.Struct({ leaf: OpenLeaf, wrappers: Wrappers, port: OddPort });

const ClosedLeaf = Schema.Literals(["string", "finite", "int", "boolean", "literal", "literals"]);

const Held = Schema.Struct({ leaf: ClosedLeaf, wrappers: Wrappers, read: Schema.Boolean });

export const openLeaf = (leaf: typeof OpenLeaf.Type): Part => {
  switch (leaf) {
    case "map":
      return Schema.instanceOf(Map);
    case "set":
      return Schema.instanceOf(Set);
    case "declared":
      return Schema.declare((u): u is () => unknown => Predicate.isFunction(u), {
        expected: "a function",
      });
    case "unknown":
      return Schema.Unknown;
    case "json":
      return Schema.Json;
    case "any":
      return Schema.Any;
    case "object":
      return Schema.ObjectKeyword;
  }
};

/** A closed leaf: its schema, a value it takes, and a value of the wrong type that is never null. */
export const closedLeaf = (
  leaf: typeof ClosedLeaf.Type,
): readonly [schema: Part, right: unknown, wrong: unknown] => {
  switch (leaf) {
    case "string":
      return [Schema.String, "s", 7];
    case "finite":
      return [Schema.Finite, 1.5, "s"];
    case "int":
      return [Schema.Int, 3, 1.5];
    case "boolean":
      return [Schema.Boolean, true, "true"];
    case "literal":
      return [Schema.Literal("on"), "on", "off"];
    case "literals":
      return [Schema.Literals(["left", "right"]), "left", "middle"];
  }
};

/** `inner` one level down. `beside` is the struct-with-rest's own field, and `at` names a recursive part. */
const wrap = (wrapper: typeof Wrapper.Type, inner: Part, beside: Part, at: string): Part => {
  switch (wrapper) {
    case "field":
      return Schema.Struct({ g: inner });
    case "optional":
      return Schema.Struct({ g: Schema.optionalKey(inner) });
    case "array":
      return Schema.Array(inner);
    case "array_min":
      return Schema.Array(inner).check(Schema.isMinLength(1));
    case "record":
      return Schema.Record(Schema.String, inner);
    case "tuple":
      return Schema.Tuple([Schema.String, inner]);
    case "tuple_rest":
      return Schema.TupleWithRest(Schema.Tuple([Schema.String]), [inner]);
    case "struct_rest":
      return Schema.StructWithRest(Schema.Struct({ a: beside }), [
        Schema.Record(Schema.String, inner),
      ]);
    case "set":
      return Schema.ReadonlySet(inner);
    case "union":
      return Schema.Union([
        Schema.TaggedStruct("none", {}),
        Schema.TaggedStruct("some", { held: inner }),
      ]);
    case "nullable":
      return Schema.NullOr(inner);
    case "suspend": {
      const tree: Part = Schema.suspend((): Part =>
        Schema.Struct({ held: inner, children: Schema.Array(tree) }),
      ).annotate({ identifier: at });

      return tree;
    }
  }
};

/** The JSON value that holds `value` at the wrapper's nested place, with `good` in its other places. */
export const embed = (wrapper: typeof Wrapper.Type, value: unknown, good: unknown): unknown => {
  switch (wrapper) {
    case "field":
    case "optional":
      return { g: value };
    case "array":
    case "array_min":
      return [good, value];
    case "record":
      return { k: value };
    case "tuple":
      return ["s", value];
    case "tuple_rest":
      return ["s", good, value];
    case "struct_rest":
      return { a: good, k: value };
    case "set":
      return [value];
    case "union":
      return { _tag: "some", held: value };
    case "nullable":
      return value;
    case "suspend":
      return { held: good, children: [{ held: value, children: [] }] };
  }
};

/** `leaf` inside `wrappers`, the first one innermost. A struct-with-rest's own field is `beside`, or what it wraps. */
export const nest = (leaf: Part, wrappers: ReadonlyArray<typeof Wrapper.Type>, beside?: Part) =>
  wrappers.reduce(
    (inner, wrapper, depth) => wrap(wrapper, inner, beside ?? inner, `odd_tree_${depth}`),
    leaf,
  );

type OddPart = { readonly schema: Part; readonly port: typeof OddPort.Type };

export const makeForm = (form: Declaration & { readonly odd?: OddPart }) => {
  const members = form.members.map((member, i) => {
    const fields = Object.fromEntries(
      member.fields.map((field, n) => {
        const name = `f${i}_${n}`;

        return [name, fieldSchema(field, name)];
      }),
    );

    const plain = Schema.Struct({ _tag: Schema.Literals(member.tags), ...fields });
    const first = Object.keys(fields)[0];
    const encoded =
      first === undefined ? plain : plain.pipe(Schema.encodeKeys({ [first]: `wire_${first}` }));

    const schema =
      member.wrap === "suspend"
        ? Schema.suspend(() => plain)
        : member.wrap === "encodeKeys"
          ? encoded
          : member.wrap === "suspend_encodeKeys"
            ? Schema.suspend(() => encoded)
            : member.wrap === "filter"
              ? plain.check(
                  Schema.makeFilter(
                    (value) => !Object.values<unknown>(value).some((v) => v === "blocked"),
                  ),
                )
              : plain;

    return { tags: member.tags, fields: Object.keys(fields), schema };
  });

  let parts: Array<Schema.Codec<unknown, unknown>> = members.map((member) => member.schema);
  const outside = form.outside;

  if (outside === "tag_renamed" || outside === "tag_renamed_beside_plain") {
    const renamed = taggedMessage("a", { renamed: Schema.String }).pipe(
      Schema.encodeKeys({ _tag: "kind" }),
    );
    parts = outside === "tag_renamed" ? [renamed] : [...parts, renamed];
  } else if (outside === "not_an_object") {
    parts.push(Schema.String);
  } else if (outside === "min_properties") {
    parts.push(
      taggedMessage("a", { limited: Schema.optionalKey(Schema.String) }).check(
        Schema.isMinProperties(2),
      ),
    );
  } else if (outside === "index_signature") {
    parts.push(
      Schema.StructWithRest(taggedMessage("a"), [Schema.Record(Schema.String, Schema.Json)]),
    );
  }

  const odd = form.odd;

  if (odd !== undefined && odd.port !== "read") {
    parts.push(taggedMessage("odd", { held: odd.schema }));
  }

  parts.push(taggedMessage("timer", { internal_timer: Schema.Int }));

  for (const nested of form.nest) {
    if (nested && parts.length > 1) {
      parts = [Schema.Union(parts.slice(0, 2)), ...parts.slice(2)];
    }
  }

  const plain = Schema.Union(parts);

  const schema =
    form.whole === "suspend"
      ? Schema.suspend(() => plain)
      : form.whole === "filter"
        ? plain.check(
            Schema.makeFilter(
              (m) => !Predicate.isObject(m) || !Object.values(m).some((v) => v === "blocked_whole"),
            ),
          )
        : plain;
  // The negative forms deliberately contain wire values outside tea's Msg type.

  const msg = schema as Schema.Codec<Message, unknown>;
  const hidden: ReadonlyArray<string> = [
    ...form.personOnly,
    ...(odd?.port === "person_only" ? ["odd"] : []),
  ];

  const writes = [
    ...new Set([...form.members.flatMap((m) => m.tags), ...(outside === undefined ? [] : ["a"])]),
    ...(odd === undefined || odd.port === "read" ? [] : ["odd"]),
  ];

  const asked = odd?.port === "read" ? { odd: odd.schema } : {};
  const keys = [...writes, ...Object.keys(asked)];

  const machine = Machine.make({
    model: Schema.Null,
    // Ports drawn at run time: the Msg tags are data, so tea's literal-tag rule (demlik #936) cannot
    // hold, and `update` is built from the same keys, so no cell name can be misspelled.
    // @ts-expect-error every msg tag must be a literal, and a drawn port's key is not one
    msg,
    cmds: [],
    init: () => [null, []],
    update: Object.fromEntries([...writes, "timer"].map((key) => [key, (m: null) => [m, []]])),
  });

  const program = Program.make({
    name: "pack/drawn",
    machine,
    state: { v: 1, upgrades: [] },
    view: () => null,
    refuse: () => null,
    inputs: {
      ...Object.fromEntries(
        writes.map((key) => [
          key,
          hidden.includes(key) ? { description: key, personOnly: true as const } : key,
        ]),
      ),
      ...Object.fromEntries(
        Object.entries(asked).map(([key, schema]) => [
          key,
          Input.cases.read.make({ schema, description: key, answer: () => null }),
        ]),
      ),
    },
    outputs: {},
    writes: {},
    wake: () => null,
  });

  return {
    program,
    msg,
    members,
    keys,
    visible: keys.filter((key) => !hidden.includes(key)),
    exact: form.whole !== "filter" && form.members.every((m) => m.wrap !== "filter"),
  };
};

export type Form = ReturnType<typeof makeForm>;

export const jsonTrip = (value: unknown): unknown =>
  Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown))(JSON.stringify(value));

export const withoutTag = (value: unknown) => {
  expect(Predicate.isObject(value)).toBe(true);

  if (!Predicate.isObject(value)) {
    throw new Error("The Msg must encode as an object");
  }

  const { _tag: _, ...fields } = value;

  return fields;
};

export const encoded = (form: Form, msg: Message) =>
  jsonTrip(Schema.encodeUnknownSync(form.msg)(msg));

export const expectedMessage = (form: Form, wire: unknown) =>
  Schema.decodeUnknownResult(Schema.toCodecJson(form.msg), closed)(wire);

const visibleForm = Arbitrary.schema(Supported).pipe(
  Arbitrary.filter((description) => makeForm(description).visible.length > 0),
);

const sent = (description: typeof Supported.Type) => {
  const form = makeForm(description);

  return Arbitrary.schema(form.msg).pipe(
    Arbitrary.filter((msg) => form.visible.includes(msg._tag)),
    Arbitrary.map((msg) => ({ description, msg, value: withoutTag(encoded(form, msg)) })),
  );
};

export const Forms = {
  Declaration: Arbitrary.schema(Declaration),
  // A supported declaration and the odd port to add to it, with a name no tool has.
  Odd: Arbitrary.all({
    description: Arbitrary.schema(Supported),
    odd: Arbitrary.schema(Odd),
    stranger: Arbitrary.schema(Schema.String),
  }),
  // A supported declaration and one more port made only of closed parts.
  Closed: Arbitrary.all({ description: Arbitrary.schema(Supported), held: Arbitrary.schema(Held) }),
  Sent: visibleForm.pipe(Arbitrary.flatMap(sent)),
  Outside: visibleForm.pipe(
    Arbitrary.flatMap((description) =>
      sent(description).pipe(
        Arbitrary.flatMap((sample) => {
          const form = makeForm(description);

          const other =
            form.visible.length === 1
              ? Arbitrary.Constant(sample)
              : sent(description).pipe(
                  Arbitrary.filter((next) => next.msg._tag !== sample.msg._tag),
                );

          return Arbitrary.all({
            other,
            json: Arbitrary.schema(Schema.Json),
            mode: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 }))),
          }).pipe(
            Arbitrary.map(({ other, json, mode }) => {
              const key = sample.msg._tag;
              const { [Object.keys(sample.value)[0] ?? "absent"]: _, ...dropped } = sample.value;

              const values: ReadonlyArray<unknown> = [
                json,
                dropped,
                { ...sample.value, _tag: key },
                { ...sample.value, unexpected: json },
                other.value,
                sample.value,
              ];

              return { description, key, value: values[mode] };
            }),
          );
        }),
      ),
    ),
  ),
};

/** One Ajv for the file: a new one compiles the 2020-12 meta-schema again on each call. */
const ajv = new Ajv2020({ strict: false, validateFormats: false });

export const validator = (schema: (typeof Tools.Tool.Type)["inputSchema"]) =>
  ajv.compile(Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Unknown))(schema));

export const toolFor = (form: Form, key: string) => {
  const result = Tools.list([form.program]);
  expect(Result.isSuccess(result)).toBe(true);

  if (Result.isFailure(result)) {
    throw new Error(`Listing failed: ${result.failure.reason}`);
  }

  const tool = result.success.find((tool) => tool.name === `drawn_${key}`);
  expect(tool).toBeDefined();

  return tool!;
};
