// Throwaway alternatives, one at a time. No lookup, process or paid turn.
import assert from "node:assert/strict";

import { readFab, fail } from "./reader.mjs";

const declarations = {
  schedule: { step: "Step", note: "Text", fixed: "Duration" },
  land: { ticket: "Ticket", notes: "Text" },
  tracker: { provider: "StepOrActor" },
  github_issues: { repo: "Text" },
};

// A deliberately small checker. Spelling chooses the form. Declarations check it.
function check(call) {
  const signature = Object.hasOwn(declarations, call.program.value)
    ? declarations[call.program.value]
    : undefined;
  if (!signature) fail(call.program, "Unknown program.");
  for (const { key, value } of call.fields) {
    const type = signature[key.value.slice(2)];
    if (!type) fail(key, "Unknown field.");
    if (type === "StepOrActor" && value.kind === "word" && value.value.startsWith("@")) continue;
    if (type === "Step" || type === "StepOrActor") {
      if (value.kind !== "step") fail(value, "Expected a step.");
      check(value.child);
    } else if (value.kind === "step") fail(value, "Expected " + type + ".");
    else if (type === "Ticket" && !/^[0-9]+$/.test(value.value))
      fail(value, "Expected a ticket number.");
  }
}

for (const delimiters of ["()", "[]", "{}"]) {
  const [left, right] = delimiters;
  const wrap = (s) => left + s + right;
  function inspect(text) {
    const runs = ["prompt", "exec", "script"].map((entry) => readFab(text, entry, delimiters));
    for (const r of runs.slice(1)) assert.deepEqual(r, runs[0]);
    const {
      errors,
      nodes: [node],
    } = runs[0];
    if (errors.length) return errors[0];
    if (node.kind === "start") {
      try {
        check(node);
      } catch (e) {
        if (!e.code) throw e;
        return e;
      }
    }
    return node;
  }
  const example =
    "schedule --step " +
    wrap('land --ticket 7 --notes "ship ' + right + ' after CI" with { changes: @sandbox }') +
    " --fixed 5min as nightly";
  const outer = inspect(example);
  assert.equal(outer.alias.value, "nightly");
  const step = outer.fields[0].value;
  assert.equal(step.kind, "step");
  assert.equal(step.child.fields[1].value.value, "ship " + right + " after CI");
  assert.equal(step.child.bindings[0].value.value, "@sandbox");
  assert.equal(outer.fields[1].key.value, "--fixed");
  assert.equal(outer.bindings.length, 0);
  const nested =
    "schedule --step " +
    wrap("tracker --provider " + wrap("github_issues --repo kamp-us/tea-fabrika")) +
    " as nightly";
  assert.equal(
    inspect(nested).fields[0].value.child.fields[0].value.child.program.value,
    "github_issues",
  );
  assert.equal(inspect("tracker --provider @board").kind, "start");
  const bad = "schedule --step " + wrap('land --notes "nope 🌿" --ticket nope') + " as nightly";
  const error = inspect(bad);
  assert.equal(error.start, bad.lastIndexOf("nope"));
  assert.equal(bad.slice(error.start, error.end), "nope");
  assert.equal(inspect("schedule --note " + wrap("land")).message, "Expected Text.");
  assert.equal(inspect('schedule --step "land --ticket 7"').message, "Expected a step.");
  assert.equal(inspect('schedule --note "land --ticket 7"').kind, "start");
  assert.equal(inspect("# " + nested).kind, "post");
  for (const s of [
    "",
    "land as inner",
    "@board fix",
    "use land",
    "land --ticket 7 --ticket 8",
    "stop @board",
    "land --ticket",
  ])
    assert.ok(inspect("schedule --step " + wrap(s)).code, s);
  const nestedText = inspect("schedule --step " + wrap("land --notes " + wrap("draft")));
  assert.equal(nestedText.message, "Expected Text.");
  const draft = "schedule --step " + left + "land --ticket 7";
  assert.equal(inspect(draft).message, "Expected " + right + ".");
  assert.equal(inspect(draft).start, draft.length);
  assert.ok(inspect(draft + right + "as job").code);
  console.log(example, "\n", nested, "\n", error.message, "at", error.start, "in", bad);
  assert.equal(inspect("from /public/v(2) use land").room, "/public/v(2)");
  assert.equal(
    inspect("schedule --step " + wrap("land --ticket 7") + " as nightly").alias.value,
    "nightly",
  );
  for (const text of [
    "land --notes [draft]",
    "land --notes a[2]",
    "land --notes a(2)",
    "from /public/v(2) use land",
    "land --notes https://[::1]",
    "land --notes https://example.org/a(b)",
  ]) {
    const ok = (d) => !readFab(text, "prompt", d).errors.length;
    if (ok("") && (!ok(delimiters) || inspect(text).code))
      console.log("Previously accepted:", text);
  }
}

const direct = readFab("schedule --step (land --ticket 7) as nightly");
assert.deepEqual(direct.errors, []);
assert.equal(direct.nodes[0].fields[0].value.child.program.value, "land");
assert.equal(
  readFab("summon schedule --step (land --ticket 7 --ticket 8) as nightly").errors[0].code,
  "duplicate",
);
const tooDeep = "schedule --step (".repeat(500) + "land" + ")".repeat(500);
assert.match(readFab(tooDeep).errors[0].message, /too deeply/);
