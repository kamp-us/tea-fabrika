import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { F } from "../../declare.ts";
import { landArgs } from "../../landing/programs.ts";
import { compileEndings } from "../endings/compile.ts";
import { bind, github, source } from "./binding/bind.mjs";
import { buildSteps, folder, leaves, why } from "./programs.ts";

// Read the real approved guide, not a second copy of its examples.
const guide = readFileSync(0, "utf8");
assert.match(guide, /\*\*Approved 2026-12-19\.\*\*/u);
const blocks = [...guide.matchAll(/^```text\n([\s\S]*?)^```$/gmu)].map((match) => match[1]);
function block(prefix) {
  const matches = blocks.filter((text) => text.startsWith(prefix));
  assert.equal(matches.length, 1, prefix);
  return matches[0];
}

const services = { github: {} };
const checked = (name, text, declarations, args = {}) => {
  const result = compileEndings(name, text, declarations, args, services);
  assert.deepEqual(result.diagnostics, [], name);
  assert.equal(result.data.calls.length, 0, name);
  return result;
};
const rejects = (name, text, declarations, args, code) => {
  const result = compileEndings(name, text, declarations, args, services);
  assert.ok(
    result.diagnostics.some((d) => d.code === code),
    JSON.stringify(result.diagnostics),
  );
};

const ticket = { ticket: "7" };
const reader = checked("read_ticket", source("../read_ticket"), leaves, ticket);
const pack = { ...leaves, read_ticket: { ...reader.visible, folder } };
const readText = block("from /packs/fabrika use read_ticket\n");
const read = checked("read_caller", readText, pack, ticket);
assert.deepEqual(read.visible.finals, reader.visible.finals);
assert.equal(read.visible.finals.found.brief.kind, "ticket-snapshot");
assert.equal(read.visible.finals.missing.why.kind, "text");
assert.deepEqual(read.visible.needs, []);
assert.equal(read.data.edges.length, 2);
rejects(
  "read_caller",
  readText.replace(/^@lookup: missing.*$/mu, ""),
  pack,
  ticket,
  "event-without-line",
);

const builder = checked(
  "build",
  source("../build"),
  { ...pack, ...buildSteps },
  { ...ticket, by: "@forge" },
);
const buildPack = { ...pack, build: { ...builder.visible, folder } };
const landText = block("// land.fab:");
const landing = checked("land", landText, buildPack, landArgs);
assert.equal(landing.data.edges.length, 12);
assert.equal(landing.visible.finals.done.head.kind, "commit");
assert.deepEqual({ ...landing.visible.finals.stopped }, {});
assert.equal(landing.questions.length, 1);

const callerText = block("// check_after_land.fab");
const callerPack = { ...buildPack, land: landing.visible };
const caller = checked("check_after_land", callerText, callerPack);
assert.equal(caller.data.edges.length, 5);
assert.equal(caller.visible.inputs.fix.notes.kind, "text");
assert.deepEqual(Object.keys(caller.visible.finals.done), []);
assert.deepEqual(Object.keys(caller.visible.finals.stopped), []);
assert.equal(caller.questions[0].routes[0].name, "fix");
assert.equal(caller.questions[0].routes[0].hops.length, 2);
const repair = checked(
  "check_after_land",
  callerText.replace("inputs fix ", "inputs repair "),
  callerPack,
);
assert.equal(repair.questions[0].routes[0].name, "repair");

const headless = checked(
  "land",
  landText.replace("done    { head }", "done    {}"),
  buildPack,
  landArgs,
);
rejects(
  "check_after_land",
  callerText,
  { ...callerPack, land: headless.visible },
  {},
  "edge-does-not-fit",
);
rejects(
  "land",
  landText.replace(/(@merger: withdrawn\s+-> )stopped!/u, "$1done!"),
  buildPack,
  landArgs,
  "unknown-field",
);
rejects(
  "check_after_land",
  callerText.replace(/^inputs fix.*$/mu, ""),
  callerPack,
  {},
  "question-without-answer",
);
rejects(
  "check_after_land",
  callerText.replace("inputs fix ", "inputs stop "),
  callerPack,
  {},
  "reserved-input",
);

const providerBlocks = blocks.filter((text) =>
  text.startsWith("from /packs/fabrika use github_issues, tracker, listener\n"),
);
assert.equal(providerBlocks.length, 2);
const listener = { name: "listener", folder, args: { repo: F.text }, inputs: {}, events: {} };
const providerRegistry = { github_issues: github, tracker: { name: "tracker", folder }, listener };
const [owned, shared] = providerBlocks.map((text) => bind(text, { registry: providerRegistry }));
assert.equal(owned.binding.kind, "start");
assert.equal(owned.binding.program, "github_issues");
assert.equal(shared.binding.kind, "attach");
assert.equal(shared.binding.id, shared.project.get("board").id);
assert.equal(shared.actor.program, "github_issues");
assert.deepEqual(owned.graph, shared.graph);
for (const plan of [owned, shared]) {
  assert.equal(plan.project.get("github").program, "listener");
  assert.equal(plan.graph.edges.length, 4);
  assert.equal(plan.graph.calls.length, 0);
}
assert.throws(
  () =>
    bind(providerBlocks[1].replace("--provider @board", "--provider @github"), {
      registry: providerRegistry,
    }),
  /unknown-input/u,
);

// Literal example from issue 3511, comment 7864097813. These are named checker
// types only. No conflict store or actual human answer is supplied.
const conflictText = source("../resolve_conflict");
const conflictPack = {
  resolve_conflict: {
    name: "resolve_conflict",
    folder,
    args: { conflict: { kind: "conflict-id" } },
    inputs: { pick: { side: { kind: "conflict-side" } } },
    events: {
      conflict: {},
      saved: { revision: { kind: "ticket-revision" } },
      stale: why,
      rejected: why,
    },
  },
};
const conflictArgs = { conflict: "conflict-7" };
const conflict = checked("conflict", conflictText, conflictPack, conflictArgs);
assert.equal(conflict.data.edges.length, 4);
assert.equal(conflict.visible.inputs.pick.side.kind, "conflict-side");
assert.equal(conflict.visible.finals.saved.revision.kind, "ticket-revision");
assert.equal(conflict.visible.finals.stale.why.kind, "text");
assert.equal(conflict.questions[0].routes[0].name, "pick");
rejects(
  "conflict",
  conflictText.replace(/^inputs pick.*$/mu, ""),
  conflictPack,
  conflictArgs,
  "question-without-answer",
);
rejects(
  "conflict",
  conflictText.replace(/^@choice: stale.*$/mu, ""),
  conflictPack,
  conflictArgs,
  "event-without-line",
);
console.log(
  "Approved guide: read, land, caller, and both provider forms passed. Conflict example passed.",
);
console.log(
  "Refused missing answers and stale routes, lost or reserved fix, missing or incompatible head, and listener as provider.",
);
