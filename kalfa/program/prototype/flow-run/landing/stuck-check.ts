// PROTOTYPE: static checker cases for asking when the builder gets stuck.
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";

import { compile, type Compiled } from "../compile.ts";
import { programs, landArgs } from "./programs.ts";

const read = (name: string) => readFileSync(new URL(name + ".fab", import.meta.url), "utf8");
const land = (source: string) => compile("land", source, programs, landArgs);
const original = read("land");
const direct = read("ask_builder");
const line = "@builder: stuck -> ? -> @builder.fix";
const originalLine =
  "@builder: stuck     -> @builder.fix { notes: why } max 1\n                       then -> stopped!";
const stuck = (result: Compiled) =>
  result.data.edges.find((edge) => edge.from === "builder" && edge.event === "stuck")!;
const review = (result: Compiled) =>
  result.data.edges.find((edge) => edge.from === "reviewer" && edge.event === "changes")!;
let accepted = 0;
let refused = 0;

function accept(label: string, result: Compiled, routes: ReadonlyArray<string>) {
  assert.deepEqual(result.diagnostics, [], label);
  assert.equal(result.visible.invalid, false, label);
  assert.deepEqual(
    result.questions.flatMap((q) =>
      q.routes.map((r) => [r.name, ...r.hops.map((hop) => hop.to + "." + hop.input)].join(" -> ")),
    ),
    routes,
    label,
  );
  accepted++;
  console.log(
    "ACCEPT",
    label,
    JSON.stringify(
      result.questions.map((q) => ({
        id: q.id,
        target: q.target,
        routes: q.routes.map((r) => r.name),
      })),
    ),
  );
  return result;
}

function refuse(label: string, result: Compiled, code: string, pattern: RegExp) {
  assert(
    result.diagnostics.some((d) => d.code === code && pattern.test(d.message)),
    label + ": " + JSON.stringify(result.diagnostics),
  );
  assert.equal(result.visible.invalid, true, label);
  refused++;
  console.log("REFUSE", label, result.diagnostics.map((d) => `${d.code}: ${d.message}`).join("; "));
}

const route = "fix -> builder.fix";
const guide = accept("guide unchanged", land(original), [route]);
assert.deepEqual(stuck(guide).target, {
  _tag: "send",
  to: "builder",
  input: "fix",
  take: { notes: "why" },
});
assert.deepEqual(stuck(guide).cap, {
  max: 1,
  per: null,
  exhausted: { _tag: "end", ending: "stopped" },
});
for (const [name, max] of [
  ["ask_builder", null],
  ["ask_builder_once", 1],
  ["ask_builder_twice", 2],
] as const) {
  const source = read(name);
  assert.equal(
    source,
    original.replace(originalLine, line + (max === null ? "" : ` max ${max} then -> stopped!`)),
  );
  const result = accept(name, land(source), [route, route]);
  assert.deepEqual(stuck(result).target, { _tag: "hole", to: "builder", input: "fix" });
  assert.deepEqual(
    stuck(result).cap,
    max === null ? null : { max, per: null, exhausted: { _tag: "end", ending: "stopped" } },
  );
  assert.deepEqual(
    result.questions.map((q) => q.id),
    [stuck(result).id, review(result).id + ":then"],
  );
  for (const q of result.questions) {
    assert.deepEqual(q.target, { to: "builder", input: "fix" });
    assert.deepEqual(q.fields, { notes: { kind: "text" } });
    assert.deepEqual(q.routes[0]!.hops[0]!.take, { notes: "notes" });
  }
  assert.deepEqual(
    result.data.edges.filter((edge) => edge.id !== stuck(result).id),
    guide.data.edges.filter((edge) => edge.id !== stuck(guide).id),
  );
  assert.deepEqual(result.visible.events.done, guide.visible.events.done);
  console.log("EDGE", JSON.stringify(stuck(result)));
}
assert.deepEqual(programs.build!.events.stuck, { why: { kind: "text" } });
refuse(
  "uncapped automatic self-send",
  land(direct.replace(line, "@builder: stuck -> @builder.fix { notes: why }")),
  "loop-without-cap",
  /builder/,
);
refuse(
  "uncapped auto without mapping",
  land(direct.replace(line, "@builder: stuck -> @builder.fix")),
  "edge-does-not-fit",
  /needs notes/,
);
refuse(
  "both questions missing public input",
  land(direct.replace("inputs fix builder.fix", "")),
  "question-without-answer",
  /builder.fix/,
);
const journal =
  "\nfrom /packs/desk use journal\ninputs fix log.write\njournal --ticket $ticket as log\n@log: failed -> stopped!\n";
refuse(
  "same-shaped journal is no answer to either question",
  land(direct.replace("inputs fix builder.fix", "") + journal),
  "question-without-answer",
  /builder.fix/,
);
const renamed = accept(
  "renamed shared fix and notes",
  land(
    direct.replace("inputs fix builder.fix", "inputs repair builder.fix { notes: instructions }"),
  ),
  ["repair -> builder.fix", "repair -> builder.fix"],
);
for (const q of renamed.questions) {
  assert.deepEqual(Object.keys(q.routes[0]!.fields), ["instructions"]);
}
const callerText = read("check_after_land");
const directCompiled = land(direct);
const caller = (source: string, child = directCompiled.visible) =>
  compile("caller", source, { ...programs, land: child });
const nested = accept("guide caller exposes one input for both sites", caller(callerText), [
  "fix -> t7.fix -> builder.fix",
  "fix -> t7.fix -> builder.fix",
]);
assert.deepEqual(
  nested.questions.map((q) => q.id),
  directCompiled.questions.map((q) => "t7/" + q.id),
);
const renamedNested = accept(
  "caller renames shared answer and field",
  caller(
    callerText.replace("inputs fix t7.fix", "inputs resume t7.repair { instructions: message }"),
    renamed.visible,
  ),
  ["resume -> t7.repair -> builder.fix", "resume -> t7.repair -> builder.fix"],
);
for (const q of renamedNested.questions) {
  assert.deepEqual(Object.keys(q.routes[0]!.fields), ["message"]);
  assert.deepEqual(
    q.routes[0]!.hops.map((hop) => hop.take),
    [{ instructions: "message" }, { notes: "instructions" }],
  );
}
refuse(
  "caller drops shared answer",
  caller(callerText.replace("inputs fix t7.fix", "")),
  "question-without-answer",
  /builder.fix/,
);
for (const malformed of [
  "-> ?",
  "-> ? ->",
  "-> ? -> @builder.fix -> @ci.check",
  "-> ? -> @builder.fix max 1",
  "-> @builder.fix -> max 1 then -> ?",
  "-> ? -> @builder.fix max 2 then stopped!",
]) {
  refuse(malformed, land(direct.replace(line, "@builder: stuck " + malformed)), "parse-error", /./);
}
console.log("TOTAL", accepted, "accepted,", refused, "refused, 0 unexpected");
