// Compare two public declarations, then try counterexamples against the same callers.
import { Assert, type AssertStrict } from "node:assert";
import { readFileSync } from "node:fs";

import { Schema } from "effect";

import type { Declaration, Field, Fields } from "../../declare.ts";
import { F } from "../../declare.ts";
import { landArgs } from "../../landing/programs.ts";
import { compileEndings } from "../endings/compile.ts";
import { Agent, Build, Commit, Ticket, createBuildHandlers } from "./Build.ts";
import { rejectedExamples } from "./negative.ts";
import { pathsFrom, type Script } from "./paths.ts";
import { replyNames } from "./program.ts";
import { pack, services, stages, type Stages } from "./stages.ts";
import { pushed, scriptedTurn } from "./turn.ts";

// The compiler uses null-prototype dictionaries. Compare all keys and values.
const assert: AssertStrict = new Assert({ strict: true, skipPrototype: true });
const read = (name: string) => readFileSync(new URL(name + ".fab", import.meta.url), "utf8");
rejectedExamples();
const example = read("build");
const compile = (text: string, children: Stages = stages) =>
  compileEndings("build", text, { ...pack, ...children }, { ticket: "7", by: "@forge" }, services);
const nested = compile(example);
assert.deepEqual(nested.diagnostics, []);

// Bridge the actual TypeScript declaration to the four field kinds in this experiment.
// Refuse unfamiliar schemas rather than assume every string is a commit.
const kinds = new Map<Schema.Top, Field>([
  [Ticket, F.ticket],
  [Agent, F.agent],
  [Commit, F.commit],
  [Schema.String, F.text],
]);
function fields(group: Readonly<Record<string, Schema.Top>>): Fields {
  return Object.fromEntries(
    Object.entries(group).map(([name, schema]) => {
      const field = kinds.get(schema);
      if (!field) throw Error("unmapped schema for " + name);
      return [name, field];
    }),
  );
}
function structs(
  group: Readonly<Record<string, { readonly fields: Readonly<Record<string, Schema.Top>> }>>,
) {
  return Object.fromEntries(
    Object.entries(group).map(([name, schema]) => [name, fields(schema.fields)]),
  );
}
const native = {
  name: Build.name,
  args: fields(Build.args),
  inputs: structs(Build.inputs),
  events: structs(Build.events),
  finals: structs(Build.outputs),
};
const declared = [...replyNames(Build.inputs.fix)].sort();
assert.deepEqual(declared, ["pushed", "stuck"]);

function compare(script: Script, children: Stages = stages) {
  const { name, args, inputs, events, finals, optional } = script.visible;
  assert.deepEqual(script.diagnostics, []);
  assert.deepEqual(optional, []);
  assert.deepEqual(script.questions, []);
  assert.deepEqual(finals, native.finals, "final answers differ");
  assert.deepEqual({ name, args, inputs, events, finals }, native);
  const paths = pathsFrom(script, "fix", children);
  assert.deepEqual([...new Set(paths.map((p) => p.event))].sort(), declared, "reply sets differ");
  return paths;
}
const paths = compare(nested);
// Reordering the same arrows leaves the relation unchanged.
const [setup, routes] = example.trimEnd().split("\n\n@lookup:");
const reversed = ("@lookup:" + routes).split("\n").reverse().join("\n");
assert.deepEqual(compare(compile(setup + "\n\n" + reversed)), paths);
for (const path of paths) console.log("fix  " + path.hops.join(" / ") + "  =>  " + path.event);
console.log("Same args, fix fields, reply set, ordinary events, no endings.");
assert.deepEqual(nested.visible.needs, ["tracker", "github"]);
assert.equal(nested.data.calls.length, 1);
assert.equal(nested.data.steps.length, 4);

// Install either implementation in the same pack. Project name requirements
// for a TypeScript program are still open. Both callers already import both names.
function caller(file: string, build: Declaration) {
  return compileEndings(
    file,
    read(file),
    {
      ...pack,
      build: { ...build, folder: "/packs/fabrika" },
    },
    file === "land" ? landArgs : { ticket: "7", builder: "@forge" },
    services,
  );
}
for (const file of ["land", "try_once"]) {
  const fromTypeScript = caller(file, native);
  const fromScript = caller(file, nested.visible);
  assert.deepEqual(fromTypeScript.diagnostics, []);
  assert.deepEqual(fromScript.diagnostics, []);
  assert.deepEqual(fromScript.data, fromTypeScript.data);
  assert.deepEqual(fromScript.visible, fromTypeScript.visible);
  assert.deepEqual(fromScript.questions, fromTypeScript.questions);
  console.log(
    file,
    "unchanged arrows",
    fromScript.data.edges.length,
    "questions",
    fromScript.questions.length,
  );
}

// Under the old event-only check, the next builders look compatible.
const ends = compile(
  example
    .replace("inputs fix researcher.fix", "inputs fix researcher.fix\noutputs pushed { head }")
    .replace("pushed { head: head }", "pushed!"),
);
assert.deepEqual(ends.diagnostics, []);
assert.deepEqual(ends.visible.events, nested.visible.events);
assert.deepEqual(caller("land", ends.visible).diagnostics, []);
assert.throws(() => compare(ends), /final answers differ/);
console.log("Rejected replacement that ends on its first push.");
const mutations: Stages[string]["answers"][] = [
  { study: ["ready", "stuck"] },
  { study: ["ready", "stuck"], fix: ["stuck"] },
];
for (const answers of mutations) {
  const changed: Stages = { ...stages, research: { ...stages.research, answers } };
  const other = compile(example, changed);
  assert.deepEqual(other.diagnostics, []);
  assert.deepEqual(other.visible, nested.visible);
  assert.throws(
    () => compare(other, changed),
    Object.hasOwn(answers, "fix") ? /reply sets differ/ : /no reply promise/,
  );
}
console.log("Same public events. No fix promise or only stuck fails the exact comparison.");
const alternate = example + "\n@publisher: pushed -> stuck { why: head }\n";
const duplicate = compile(example + "\n@publisher: pushed -> pushed { head: head }\n");
assert.deepEqual(duplicate.diagnostics, []);
assert.throws(() => compare(duplicate), /need one uncapped route/);
console.log("Two matching arrows might answer one fix twice. No proof.");

for (const [source, code] of [
  [alternate, "event-does-not-fit"],
  [example.replace("stuck { why: why }", "stuck { reason: why }"), "event-does-not-fit"],
  [
    example.replace(
      "@writer: ready     -> @verifier.check",
      "@writer: ready     -> @publisher.push",
    ),
    "edge-does-not-fit",
  ],
  [example.replace("@verifier: failed  -> stuck { why: why }", ""), "event-without-line"],
  [example.replace("pushed { head: head }", "pushed!"), "undeclared-output"],
  [example.replace("pushed { head: head }", "pushed { head: why }"), "unknown-field"],
  [example.replace("use @tracker", ""), "unknown-request"],
] as const) {
  const bad = compile(source);
  assert.equal(
    bad.diagnostics.some((d) => d.code === code),
    true,
    code + " " + JSON.stringify(bad.diagnostics),
  );
  console.log("Rejected", code);
}

const args = {
  ticket: Schema.decodeUnknownSync(Ticket)(7),
  by: Schema.decodeUnknownSync(Agent)("@forge"),
};
const fix = { notes: "Fix the failing test" };
for (const last of [pushed("c3"), { _tag: "stuck", why: "No test credentials" } as const]) {
  const sequence = [pushed("c1"), pushed("c2"), last];
  const run = createBuildHandlers(args, scriptedTurn(...sequence));
  const actual = [run.started(), run.fix(fix), run.fix(fix)];
  assert.deepEqual(actual, sequence);
  console.log("Local handlers", JSON.stringify(actual));
}

// These counterexamples MUST type-check. No claim of progress or truth follows from the fields.
const old = pushed("c1");
const stale = createBuildHandlers(args, () => old);
assert.deepEqual([stale.started(), stale.fix(fix), stale.fix(fix)], [old, old, old]);
const broken = createBuildHandlers(args, () => {
  throw Error("turn failed before answering");
});
assert.throws(() => broken.fix(fix), /before answering/);
console.log("Type-correct counterexamples: a reused head and a turn that throws before replying.");
