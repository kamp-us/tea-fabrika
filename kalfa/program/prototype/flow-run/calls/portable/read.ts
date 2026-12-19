// Throwaway. Reads descriptions without importing a program or its implementation.
import { isDeepStrictEqual } from "node:util";

import { Schema } from "effect";

import type { Fields } from "../../declare.ts";

const field = Schema.Struct({ kind: Schema.NonEmptyString, schema: Schema.Json });
const fields = Schema.Record(Schema.String, field);
const input = Schema.Struct({
  fields,
  replies: Schema.optionalKey(Schema.NonEmptyArray(Schema.NonEmptyString)),
});
const description = Schema.Struct({
  name: Schema.NonEmptyString,
  args: fields,
  inputs: Schema.Record(Schema.String, input),
  events: Schema.Record(Schema.String, fields),
  outputs: fields,
});
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(description), {
  onExcessProperty: "error",
});

// The receiving side of this small experiment knows six wire types. Check the
// meaning AND the shape before using the old fixture names. No schema subtyping.
const text = { type: "string" };
const integer = {
  type: "integer",
  minimum: Number.MIN_SAFE_INTEGER,
  maximum: Number.MAX_SAFE_INTEGER,
};
const known = new Map<string, { kind: string; schema: object }>([
  ["git.commit", { kind: "commit", schema: text }],
  ["git.branch", { kind: "branch", schema: text }],
  ["text", { kind: "text", schema: text }],
  ["ticket", { kind: "ticket", schema: integer }],
  ["agent", { kind: "agent", schema: text }],
  [
    "ticket-snapshot",
    {
      kind: "ticket-snapshot",
      schema: {
        type: "object",
        properties: { ticket: integer, revision: integer, title: text },
        required: ["ticket", "revision", "title"],
        additionalProperties: true,
      },
    },
  ],
]);
function readFields(group: typeof fields.Type): Fields {
  return Object.fromEntries(
    Object.entries(group).map(([name, f]) => {
      const type = known.get(f.kind);
      if (!type || !isDeepStrictEqual(f.schema, type.schema))
        throw Error("unrecognized type or schema for " + name + ": " + f.kind);
      return [name, { kind: type.kind }];
    }),
  );
}
export function read(json: string) {
  const p = decode(json);
  const events = Object.fromEntries(
    Object.entries(p.events).map(([name, group]) => [name, readFields(group)]),
  );
  const inputs = Object.fromEntries(
    Object.entries(p.inputs).map(([name, v]) => [name, readFields(v.fields)]),
  );
  const answers = new Map<string, Readonly<Record<string, Fields>>>();
  for (const [name, v] of Object.entries(p.inputs)) {
    if (!v.replies) continue;
    if (new Set(v.replies).size !== v.replies.length) throw Error("repeated reply of " + name);
    const cases = v.replies.map((reply) => {
      if (!Object.hasOwn(events, reply)) throw Error("unknown reply of " + name + ": " + reply);
      return [reply, events[reply]!] as const;
    });
    answers.set(name, Object.fromEntries(cases));
  }
  return {
    declaration: {
      name: p.name,
      args: readFields(p.args),
      inputs,
      events,
      outputs: readFields(p.outputs),
    },
    call: (name: string) => {
      const replies = answers.get(name);
      if (!replies) throw Error(p.name + "." + name + " has no reply promise");
      return { fields: inputs[name]!, replies };
    },
  };
}
