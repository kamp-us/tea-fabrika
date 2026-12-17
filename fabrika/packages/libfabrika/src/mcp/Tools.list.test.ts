// P25 slice 1, fabrika/: which tools a program's declaration lists, under which names, and which fail the list.
import { Machine } from "@demlik/tea/effect";
import { expect, it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { Program } from "../runtime/Program.ts";
import * as Programs from "../runtime/Program.ts";
import {
  closed,
  closedLeaf,
  declaration,
  type Declaration,
  Declarations,
  embed,
  Forms,
  inputSchema,
  jsonTrip,
  Key,
  makeForm,
  nest,
  openLeaf,
  options,
  type Part,
  type Port,
  richDeclaration,
  schemaDeclaration,
  schemaForms,
  Supported,
  toolFor,
  validator,
} from "./Tools.test-support.ts";
import * as Tools from "./Tools.ts";

it.prop(
  "T1: ps first, then visible ports in program and declaration order, with their own schemas and read hints",
  { declarations: Declarations },
  ({ declarations }) => {
    const declared = declarations.map((ports, i) => declaration(`pack/p${i}`, ports));
    const result = Tools.list(declared.map((p) => p.program));
    expect(Result.isSuccess(result)).toBe(true);

    if (Result.isFailure(result)) {
      return;
    }

    const expected = declared.flatMap(({ entries }, i) =>
      entries
        .filter((e) => e.port.read || !e.port.hidden)
        .map((e) => ({ ...e, program: declared[i]!.program, name: `p${i}_${e.key}` })),
    );

    expect(result.success.map((t) => t.name)).toEqual(["ps", ...expected.map((e) => e.name)]);
    expect(result.success[0]?.annotations?.readOnlyHint).toBe(true);
    expect(result.success[0]?.inputSchema).toEqual({ type: "object", additionalProperties: false });

    for (const [i, entry] of expected.entries()) {
      const tool = result.success[i + 1]!;
      expect(tool.description).toBe(entry.port.description);
      expect(tool.inputSchema).toEqual(inputSchema(entry.schema));
      expect(tool.annotations?.readOnlyHint === true).toBe(entry.port.read);
      const port = Programs.port(entry.program, entry.key);
      expect(Option.isSome(port)).toBe(true);
    }
  },
  options(300),
);

// vector: review 1's plain structs must still match Effect's own closed schema.
it("vector: T1 plain text, union and shared schemas", () => {
  for (const shape of ["text", "union", "shared"] as const) {
    const { program, entries } = declaration("pack/plain", [
      { read: false, hidden: false, shape, description: shape },
    ]);
    const result = Tools.list([program]);
    expect(Result.isSuccess(result)).toBe(true);

    if (Result.isSuccess(result)) {
      expect(result.success[1]?.inputSchema).toEqual(inputSchema(entries[0]!.schema));
    }
  }
});

it.prop(
  "P1: listing is total, supported forms list and outside forms fail by name",
  { description: Forms.Declaration },
  ({ description }) => {
    expect.hasAssertions();
    const form = makeForm(description);
    const result = Tools.list([form.program]);

    if (Result.isFailure(result)) {
      expect(result.failure).toBeInstanceOf(Tools.ToolsError);
      expect(form.visible.map((key) => `drawn_${key}`)).toContain(result.failure.tool);
      expect([
        "name_clash",
        "name_too_long",
        "no_port_schema",
        "not_tagged",
        "unsupported_schema",
      ]).toContain(result.failure.reason);
    }

    if (description.outside === undefined || form.visible.length === 0) {
      expect(Result.isSuccess(result)).toBe(true);

      if (Result.isSuccess(result)) {
        expect(result.success.map((t) => t.name)).toEqual([
          "ps",
          ...form.visible.map((key) => `drawn_${key}`),
        ]);
      }
    } else {
      expect(Result.isFailure(result)).toBe(true);

      if (Result.isFailure(result)) {
        expect(result.failure.reason).toBe(
          description.outside === "min_properties" || description.outside === "index_signature"
            ? "unsupported_schema"
            : "not_tagged",
        );
      }
    }
  },
  options(300),
);

const references = (value: unknown): ReadonlyArray<string> => {
  if (Array.isArray(value)) {
    return value.flatMap(references);
  }

  if (!Predicate.isObject(value)) {
    return [];
  }

  return [
    ...(Predicate.hasProperty(value, "$ref") && Predicate.isString(value.$ref) ? [value.$ref] : []),
    ...Object.values(value).flatMap(references),
  ];
};

it.prop(
  "P5: a tool exposes only its port and every definition is reached",
  { description: Supported },
  ({ description }) => {
    const form = makeForm(description);
    const result = Tools.list([form.program]);
    expect(Result.isSuccess(result)).toBe(true);

    if (Result.isFailure(result)) {
      return;
    }

    for (const key of form.visible) {
      const tool = result.success.find((t) => t.name === `drawn_${key}`)!;
      const json = JSON.stringify(tool.inputSchema);

      for (const member of form.members.filter((m) => !m.tags.includes(key as typeof Key.Type))) {
        for (const field of member.fields) {
          expect(json).not.toContain(field);
        }
      }

      expect(json).not.toContain("internal_timer");
      expect(json).not.toContain('"timer"');

      for (const other of form.keys.filter((other) => other !== key)) {
        expect(json).not.toContain(`"${other}"`);
      }

      const root = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Unknown))(
        tool.inputSchema,
      );
      const { $defs, ...body } = root;

      const defs =
        $defs === undefined
          ? {}
          : Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Unknown))($defs);

      const reached = new Set<string>();
      const pending = [...references(body)];

      while (pending.length > 0) {
        const ref = pending.pop()!;
        expect(ref.startsWith("#/$defs/")).toBe(true);
        const name = ref.slice("#/$defs/".length).replaceAll("~1", "/").replaceAll("~0", "~");
        expect(Object.hasOwn(defs, name)).toBe(true);

        if (!reached.has(name)) {
          reached.add(name);
          pending.push(...references(defs[name]));
        }
      }

      expect([...reached].sort()).toEqual(Object.keys(defs).sort());
    }
  },
  options(300),
);

// vector: the probes reported in reviews 1 to 3 keep their public behavior.
it("vector: V1 ordered bounds, alternatives in both orders, default and shared definitions", () => {
  for (const reverse of [false, true]) {
    const { program, schemas } = richDeclaration("fallback", reverse);
    const result = Tools.list([program]);
    expect(Result.isSuccess(result)).toBe(true);

    if (Result.isFailure(result)) {
      continue;
    }

    for (const [key, values] of Object.entries({
      bounds: [
        { low: 1, high: 2 },
        { low: 2, high: 1 },
      ],
      choose: [
        { side: "left", n: 1 },
        { side: "left", n: -1 },
        { side: "right", text: "ok" },
      ],
      defaulted: [{}, { note: null }, { note: "ok" }],
      read: [{}, { note: null }, { note: "ok" }],
      shared: [{ first: { label: "one" }, second: { label: "two" } }],
    })) {
      const validate = validator(result.success.find((t) => t.name === `rich_${key}`)!.inputSchema);

      for (const value of values) {
        const decoded = Schema.decodeUnknownResult(
          Schema.toCodecJson(schemas[key as keyof typeof schemas]),
          closed,
        )(value);

        const call = Tools.read([program], `rich_${key}`, { value });

        if (Result.isFailure(decoded)) {
          expect(call).toEqual({ _tag: "refused", reason: "bad_input" });
        } else {
          expect(validate({ value })).toBe(true);

          if (key === "read" || key === "shared") {
            expect(call).toEqual({
              _tag: "query",
              program: program.name,
              name: key,
              query: decoded.success,
            });
          } else {
            expect(call._tag).toBe("write");

            if (Tools.Call.isAnyOf(["write"])(call)) {
              expect(
                Schema.decodeUnknownSync(Schema.toCodecJson(program.msg), closed)(jsonTrip(call.m)),
              ).toEqual({
                ...decoded.success,
                _tag: key,
              });
            }
          }
        }
      }
    }
  }
});

for (const form of schemaForms) {
  // vector: reviews 2 and 3 found these five schema forms, including both union orders.
  it(`vector: V1 ${form}`, () => {
    for (const reverse of [false, true]) {
      const { program, schemas } = schemaDeclaration(form, reverse, "wire_value");
      const result = Tools.list([program]);
      expect(Result.isSuccess(result)).toBe(true);

      if (Result.isFailure(result)) {
        continue;
      }

      for (const [key, schema] of Object.entries(schemas)) {
        const validate = validator(
          result.success.find((t) => t.name === `forms_${key}`)!.inputSchema,
        );

        for (const value of [
          { side: "left", [form === "encoded keys" ? "wire_value" : "n"]: 7 },
          { side: "right", [form === "encoded keys" ? "wire_value" : "text"]: "ok" },
          { side: "other", n: 7 },
          { side: "left", n: "wrong" },
        ]) {
          const decoded = Schema.decodeUnknownResult(Schema.toCodecJson(schema), closed)(value);
          const call = Tools.read([program], `forms_${key}`, { value });
          expect(call).toEqual(
            Result.isFailure(decoded)
              ? { _tag: "refused", reason: "bad_input" }
              : { _tag: "write", program: program.name, m: { ...value, _tag: key } },
          );

          if (Result.isSuccess(decoded)) {
            expect(validate({ value })).toBe(true);
          }
        }
      }
    }
  });
}

// vector: review 4's suspended codec must leave the encoded fields in the letter.
it("vector: V1 suspended wire_name codec", () => {
  const msg = Schema.suspend(() =>
    Schema.TaggedStruct("check", { name: Schema.String }).pipe(
      Schema.encodeKeys({ name: "wire_name" }),
    ),
  );

  const machine = Machine.make({
    model: Schema.Null,
    msg,
    cmds: [],
    init: () => [null, []],
    update: { check: (m) => [m, []] },
  });

  const program = Program.make({
    name: "pack/probe",
    machine,
    state: { v: 1, upgrades: [] },
    view: () => null,
    refuse: () => null,
    inputs: { check: "Check" },
    outputs: {},
    writes: {},
    wake: () => null,
  });

  const value = { wire_name: "ok" };
  const listed = Tools.list([program]);
  expect(Result.isSuccess(listed)).toBe(true);

  if (Result.isSuccess(listed)) {
    expect(validator(listed.success[1]!.inputSchema)({ value })).toBe(true);
  }

  expect(Tools.read([program], "probe_check", { value })).toEqual({
    _tag: "write",
    program: program.name,
    m: { _tag: "check", ...value },
  });
  expect(Tools.read([program], "probe_check", { value: { name: "ok" } })).toEqual({
    _tag: "refused",
    reason: "bad_input",
  });
  expect(Tools.read([program], "probe_check", { value: { ...value, _tag: "check" } })).toEqual({
    _tag: "refused",
    reason: "bad_input",
  });
  const call = Tools.read([program], "probe_check", { value });

  if (Tools.Call.isAnyOf(["write"])(call)) {
    expect(Schema.decodeUnknownSync(Schema.toCodecJson(msg), closed)(jsonTrip(call.m))).toEqual({
      _tag: "check",
      name: "ok",
    });
  }
});

for (const outside of ["tag_renamed", "tag_renamed_beside_plain", "min_properties"] as const) {
  // vector: reviews 2 and 4 found these unsupported wire forms. Each must fail the whole listing.
  it(`vector: V1 ${outside} has its named reason`, () => {
    const base: Declaration = {
      members: [{ tags: ["a"], fields: ["text"], wrap: "plain" }],
      personOnly: [],
      nest: [],
      whole: "plain",
    };

    failure(
      Tools.list([makeForm({ ...base, outside }).program]),
      outside === "min_properties" ? "unsupported_schema" : "not_tagged",
      "drawn_a",
    );
  });
}

const Name = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(256),
  Schema.isPattern(/^[a-zA-Z0-9_-]+$/),
);

const publicWrite: Port = { read: false, hidden: false, shape: "text", description: "Write" };

const failure = (result: ReturnType<typeof Tools.list>, reason: string, tool: string) => {
  expect(Result.isFailure(result)).toBe(true);

  if (Result.isFailure(result)) {
    expect(result.failure).toBeInstanceOf(Tools.ToolsError);
    expect(result.failure).toMatchObject({ _tag: "ToolsError", reason, tool });
  }
};

it.prop(
  "T3: full harness names fit; clashes, long names and missing Msg members fail the whole list and name the tool",
  { names: Arbitrary.array(Arbitrary.schema(Name), { minLength: 1, maxLength: 5 }) },
  ({ names }) => {
    for (const name of names) {
      const { program } = declaration(`pack/${name}`, [publicWrite]);
      const tool = `${name}_w0`;
      const result = Tools.list([program]);

      if (`mcp__fabrika__${tool}`.length > 64) {
        failure(result, "name_too_long", tool);
      } else {
        expect(Result.isSuccess(result)).toBe(true);

        if (Result.isSuccess(result)) {
          expect(result.success.map((t) => t.name)).toEqual(["ps", tool]);

          for (const t of result.success) {
            expect(`mcp__fabrika__${t.name}`).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
          }
        }

        failure(Tools.list([program, { ...program, name: `other/${name}` }]), "name_clash", tool);
      }

      const missing = { ...program, name: "pack/short", inputs: { absent: program.inputs.w0! } };
      failure(Tools.list([missing]), "no_port_schema", "short_absent");
      expect(Programs.port(program, "unknown")).toEqual(Option.none());
    }

    // Guaranteed boundary neighbors even when generated names all happen to be short.
    for (const length of [47, 48, 256]) {
      const name = "a".repeat(length);
      const result = Tools.list([declaration(`pack/${name}`, [publicWrite]).program]);

      if (length === 47) {
        expect(Result.isSuccess(result)).toBe(true);
      } else {
        failure(result, "name_too_long", `${name}_w0`);
      }
    }

    const a = declaration("pack/a_b", [publicWrite], ["c"]).program;
    const b = declaration("pack/a", [publicWrite], ["b_c"]).program;
    failure(Tools.list([a, b]), "name_clash", "a_b_c");
  },
  options(200),
);

// Amendment A-Closed: a port lists only if no place inside its input schema, at any depth, takes any JSON.
it.prop(
  "W4: a visible port that takes any JSON at any depth, or holds a value with no JSON form, fails the list by name, and no call is read",
  { sample: Forms.Odd },
  ({ sample: { description, odd, stranger } }) => {
    const schema = nest(openLeaf(odd.leaf), odd.wrappers, Schema.String);
    const form = makeForm({ ...description, odd: { schema, port: odd.port } });
    const result = Tools.list([form.program]);

    if (odd.port === "person_only") {
      expect(Result.isSuccess(result), "the same field on a person-only port lists").toBe(true);

      if (Result.isSuccess(result)) {
        expect(result.success.map((t) => t.name)).toEqual([
          "ps",
          ...form.visible.map((key) => `drawn_${key}`),
        ]);
        expect(form.visible).not.toContain("odd");
      }

      return;
    }

    failure(result, "unsupported_schema", "drawn_odd");

    for (const name of ["ps", ...form.keys.map((key) => `drawn_${key}`), stranger]) {
      for (const args of [{}, { value: {} }, { value: { held: {} } }]) {
        expect(Tools.read([form.program], name, args)).toEqual({
          _tag: "refused",
          reason: "unknown_tool",
        });
      }
    }
  },
  options(200),
);

// The other half, so refusing every port cannot pass: closed parts list, and stay closed where they nest.
it.prop(
  "W4: a port made only of closed parts lists, and its schema and its call refuse a wrong type at the nested place",
  { sample: Forms.Closed },
  ({ sample: { description, held } }) => {
    const [leaf, right, wrong] = closedLeaf(held.leaf);

    const form = makeForm({
      ...description,
      odd: { schema: nest(leaf, held.wrappers), port: held.read ? "read" : "write" },
    });

    const [good, bad] = held.wrappers.reduce<readonly [unknown, unknown]>(
      ([good, bad], wrapper) => [embed(wrapper, good, good), embed(wrapper, bad, good)],
      [right, wrong],
    );

    const validate = validator(toolFor(form, "odd").inputSchema);
    const value = (nested: unknown) => (held.read ? nested : { held: nested });
    expect(validate({ value: value(good) }), "the listed schema takes a good value").toBe(true);
    expect(validate({ value: value(bad) }), "the listed schema refuses the wrong type").toBe(false);
    expect(Tools.read([form.program], "drawn_odd", { value: value(good) })._tag).toBe(
      held.read ? "query" : "write",
    );
    expect(Tools.read([form.program], "drawn_odd", { value: value(bad) })).toEqual({
      _tag: "refused",
      reason: "bad_input",
    });
  },
  options(200),
);

const plain: Declaration = {
  members: [{ tags: ["a"], fields: ["text"], wrap: "plain" }],
  personOnly: [],
  nest: [],
  whole: "plain",
};

for (const leaf of ["map", "set", "declared", "unknown", "json"] as const) {
  // pinned: W4's first five fields, each directly on a port. Review 6 found the law drew nothing deeper;
  // they stay by name so the widened law keeps the cases it started with.
  it(`pinned: W4 a ${leaf} field directly on a port fails the list by name, and lists when person-only`, () => {
    const schema = openLeaf(leaf);

    for (const port of ["write", "read"] as const) {
      failure(
        Tools.list([makeForm({ ...plain, odd: { schema, port } }).program]),
        "unsupported_schema",
        "drawn_odd",
      );
    }

    const hidden = Tools.list([
      makeForm({ ...plain, odd: { schema, port: "person_only" } }).program,
    ]);
    expect(Result.isSuccess(hidden) && hidden.success.map((t) => t.name)).toEqual([
      "ps",
      "drawn_a",
    ]);
  });
}

const review6: ReadonlyArray<readonly [name: string, schema: Part]> = [
  ["Array(Unknown)", Schema.Array(Schema.Unknown)],
  ["Array(Json)", Schema.Array(Schema.Json)],
  ["Record(String, Json)", Schema.Record(Schema.String, Schema.Json)],
  ["Record(String, Unknown)", Schema.Record(Schema.String, Schema.Unknown)],
  ["ObjectKeyword", Schema.ObjectKeyword],
  ["ReadonlySet(Unknown)", Schema.ReadonlySet(Schema.Unknown)],
  [
    "Array(Unknown) with a minimum length",
    Schema.Array(Schema.Unknown).check(Schema.isMinLength(1)),
  ],
  [
    "TupleWithRest(Tuple([String]), [Unknown])",
    Schema.TupleWithRest(Schema.Tuple([Schema.String]), [Schema.Unknown]),
  ],
  ["Struct({ g: Array(Unknown) })", Schema.Struct({ g: Schema.Array(Schema.Unknown) })],
  [
    "StructWithRest(Struct({ a }), [Record(String, Unknown)])",
    Schema.StructWithRest(Schema.Struct({ a: Schema.String }), [
      Schema.Record(Schema.String, Schema.Unknown),
    ]),
  ],
];

for (const [name, schema] of review6) {
  // pinned: review 6's holes. Each listed as a tool and took any JSON one level down.
  it(`pinned: W4 review 6's ${name} field fails the list by name`, () => {
    for (const port of ["write", "read"] as const) {
      failure(
        Tools.list([makeForm({ ...plain, odd: { schema, port } }).program]),
        "unsupported_schema",
        "drawn_odd",
      );
    }
  });
}

const empties: ReadonlyArray<readonly [name: string, schema: Part]> = [
  ["a Schema.Never field", Schema.Never],
  ["a nested Schema.Struct with no fields", Schema.Struct({})],
  ["a Schema.Struct with no fields one level down", Schema.Struct({ g: Schema.Struct({}) })],
];

for (const [name, schema] of empties) {
  // vector: Amendment A-Closed names both: a field that can never hold a value, and a nested struct with
  // no fields, are refused like an open one. Neither can be drawn as an open leaf, so each is fixed.
  it(`vector: W4 ${name} fails the list by name`, () => {
    for (const port of ["write", "read"] as const) {
      failure(
        Tools.list([makeForm({ ...plain, odd: { schema, port } }).program]),
        "unsupported_schema",
        "drawn_odd",
      );
    }
  });
}

// Ticket 2815, L1: `list` builds each program's tools once per program value, since `read` lists on
// every call. The memo is keyed by the value: a changed copy lists its own schemas, and a port that
// fails fails again, so no call reaches it. Plants: rebuild on each call; key by `program.name`;
// memo only the good ports and skip the rest on a hit.
it.prop(
  "L1: the same program value lists the same tools again, a changed copy lists its own schemas, and a failing port fails every list",
  { declarations: Declarations, description: Arbitrary.schema(Supported) },
  ({ declarations, description }) => {
    const declared = declarations.map((ports, i) => declaration(`pack/p${i}`, ports));
    const programs = declared.map((p) => p.program);
    const first = Tools.list(programs);
    const again = Tools.list(programs);
    expect(Result.isSuccess(first) && Result.isSuccess(again)).toBe(true);

    if (Result.isSuccess(first) && Result.isSuccess(again)) {
      expect(again.success.map((t) => t.name)).toEqual(first.success.map((t) => t.name));

      for (const [i, tool] of again.success.entries()) {
        expect(tool, `${tool.name} is the tool listed before`).toBe(first.success[i]);
      }
    }

    for (const { program, entries } of declared) {
      const writes = entries.filter((e) => !e.port.read);

      const msg = Schema.Union([
        ...writes.map((e) => Schema.TaggedStruct(e.key, { other: Schema.Int })),
        Schema.TaggedStruct("timer", { at: Schema.Int }),
      ]);

      const changed = Tools.list([{ ...program, msg }]);
      expect(Result.isSuccess(changed)).toBe(true);

      if (Result.isSuccess(changed)) {
        for (const e of writes.filter((e) => !e.port.hidden)) {
          const tool = changed.success.find((t) => t.name.endsWith(`_${e.key}`));
          expect(tool?.inputSchema, `${e.key} lists the copy's own field`).toEqual(
            inputSchema(Schema.Struct({ other: Schema.Int })),
          );
        }
      }
    }

    const odd = makeForm({ ...description, odd: { schema: openLeaf("map"), port: "write" } });

    for (const _ of [1, 2]) {
      failure(Tools.list([odd.program]), "unsupported_schema", "drawn_odd");
    }

    for (const name of ["ps", ...odd.keys.map((key) => `drawn_${key}`)]) {
      expect(Tools.read([odd.program], name, { value: {} })).toEqual({
        _tag: "refused",
        reason: "unknown_tool",
      });
    }
  },
  options(100),
);

// Fix round 1: which failure `list` reports first. A port's name checks come before its own tool's
// failure, and an earlier port's failure before a later port's. Plant: check the tool's failure first.
it.prop(
  "L1 order: a port that fails both its name check and its tool reports the name check, and the first failing port is reported",
  { description: Arbitrary.schema(Supported) },
  ({ description }) => {
    // Every member port is person-only, so `odd` is the one visible port.
    const only = { ...description, personOnly: ["a", "b", "c", "d"] as const };
    const open = makeForm({ ...only, odd: { schema: openLeaf("map"), port: "write" } }).program;
    const good = makeForm({
      ...only,
      odd: { schema: closedLeaf("string")[0], port: "write" },
    }).program;
    const long = `${"x".repeat(60)}_odd`;
    failure(Tools.list([open]), "unsupported_schema", "drawn_odd");
    failure(Tools.list([{ ...open, name: `pack/${"x".repeat(60)}` }]), "name_too_long", long);
    failure(Tools.list([good, { ...open, name: "other/drawn" }]), "name_clash", "drawn_odd");
    failure(Tools.list([{ ...good, name: `pack/${"x".repeat(60)}` }, open]), "name_too_long", long);
    failure(
      Tools.list([open, { ...good, name: `pack/${"x".repeat(60)}` }]),
      "unsupported_schema",
      "drawn_odd",
    );
  },
  options(100),
);
