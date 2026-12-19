// Throwaway. Publish before starting any handler or machine.
import assert from "node:assert/strict";

import { Schema } from "effect";

import { landArgs } from "../../landing/programs.ts";
import { Build as Promised, Ticket } from "../replies/Build.ts";
import * as Previous from "../replies/program.ts";
import { pack } from "../replies/stages.ts";
import { Build } from "./Build.ts";

const Brief = Schema.Struct({
  ticket: Schema.Int,
  revision: Schema.Int,
  title: Schema.String,
});
const Snapshot = Brief.pipe(Schema.brand("ticket-snapshot"));
const Tracker = Previous.make("tracker", {
  args: {},
  inputs: { read: Schema.Struct({ ticket: Ticket }).pipe(Previous.replies("found", "missing")) },
  events: {
    found: Schema.Struct({ brief: Snapshot }),
    missing: Schema.Struct({ why: Schema.String }),
    closed: Schema.Struct({ ticket: Ticket }),
  },
  outputs: {},
});

type Fields = Readonly<Record<string, Schema.Top>>;
type Cases = Readonly<Record<string, Schema.Top & { readonly fields: Fields }>>;
// Check the original here. Once exported, an extra local constraint may be gone.
// Only the three bases used in this experiment can be given public type names.
function kindOf(s: Schema.Top): string | undefined {
  if (s === Schema.String) return "text";
  if (!("identifier" in s) || typeof s.identifier !== "string") return;
  if (!("schema" in s)) return;
  const base = [Schema.String, Schema.Int, Brief].find((candidate) => s.schema === candidate);
  if (!base) return;
  if (
    s.ast.checks !== base.ast.checks ||
    s.ast.encoding !== base.ast.encoding ||
    s.ast.context !== base.ast.context
  )
    return;
  return s.identifier;
}
function fields(group: Fields) {
  return Object.fromEntries(
    Object.entries(group).map(([name, s]) => {
      const kind = kindOf(s);
      if (!kind) throw Error("unsupported field " + name);
      const { schema, definitions } = Schema.toJsonSchemaDocument(s);
      if (Object.keys(definitions).length) throw Error("fixture requires inline data");
      return [name, { kind, schema }];
    }),
  );
}

function payload(s: Schema.Top & { readonly fields: Fields }) {
  if (s.ast.checks?.length) throw Error("unsupported check across fields");
  return fields(s.fields);
}

function publish(p: { name: string; args: Fields; inputs: Cases; events: Cases; outputs: Fields }) {
  return {
    name: p.name,
    args: fields(p.args),
    inputs: Object.fromEntries(
      Object.entries(p.inputs).map(([name, input]) => {
        const replies = Previous.replyNames(input);
        return [name, { fields: payload(input), ...(replies.length ? { replies } : {}) }];
      }),
    ),
    events: Object.fromEntries(
      Object.entries(p.events).map(([name, event]) => [name, payload(event)]),
    ),
    outputs: fields(p.outputs),
  };
}
// These rules can disappear in the default JSON export. Reject them at the source.
const commit = Build.events.pushed.fields.head;
const hex = Schema.isPattern(/^[0-9a-f]{40}$/);
const stricter = Schema.String.check(hex).pipe(Schema.brand("git.commit"));
assert.deepEqual(Schema.toJsonSchemaDocument(stricter), Schema.toJsonSchemaDocument(commit));
for (const head of [stricter, commit.check(hex), commit.pipe(Schema.brand("git.branch"))]) {
  assert.throws(() => fields({ head }), /unsupported field head/);
}
const silentRule = Build.inputs.fix.check(Schema.makeFilter(({ notes }) => notes.length > 0));
assert.throws(() => payload(silentRule), /unsupported check across fields/);

// Pass the rest of the fixture catalog over the same JSON boundary.
console.log(
  JSON.stringify(
    {
      build: publish(Build),
      withPromise: publish(Promised),
      tracker: publish(Tracker),
      registry: Object.fromEntries(Object.entries(pack).filter(([name]) => name !== "build")),
      landArgs,
    },
    null,
    2,
  ),
);
