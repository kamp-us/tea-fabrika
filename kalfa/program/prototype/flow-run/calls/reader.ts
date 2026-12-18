import assert from "node:assert/strict";

import { compile } from "../compile.ts";
import type { Declaration } from "../declare.ts";
import { landArgs } from "../landing/programs.ts";
import { parse } from "../parse.ts";
import { project, registry, source } from "./fixtures.ts";
import { forward } from "./route.ts";

const original = source("land-inline");
const named = compile("land", original, registry, landArgs, project);
const callSource = original
  .replace("@tracker read --ticket $ticket as lookup", "read_once --ticket $ticket as lookup")
  .replace("use @tracker", "from . use read_once");
const contract = project.tracker!.read!;
const fixture: Declaration = {
  name: "read_once",
  folder: ".",
  needs: ["tracker"],
  args: contract.fields,
  inputs: {},
  events: contract.replies,
};
const caller = (declaration: Declaration, text = callSource) =>
  compile("land", text, { ...registry, read_once: declaration }, landArgs, project);
const reader = source("read_ticket");
const read = (text: string) => compile("read_once", text, registry, { ticket: "7" }, project);

assert.deepEqual(named.diagnostics, []);
const fixtureCaller = caller(fixture);
assert.deepEqual(fixtureCaller.diagnostics, []);
assert.deepEqual(fixtureCaller.visible, named.visible);
assert.deepEqual(fixtureCaller.questions, named.questions);
assert.deepEqual(fixtureCaller.data.edges, named.data.edges);
console.log(
  "The fixture declaring only found and missing preserves the original 16 parent arrows.",
);

const child = read(reader);
assert.deepEqual(child.diagnostics, []);
assert.deepEqual(Object.keys(child.visible.events), ["done", "stopped"]);
assert.equal(child.visible.events.done?.brief, contract.replies.found!.brief);
assert.deepEqual(Object.keys(child.visible.inputs), []);
const unchanged = caller(child.visible);
assert.deepEqual(unchanged.diagnostics.map((diagnostic) => diagnostic.code).sort(), [
  "event-without-line",
  "event-without-line",
  "unknown-event",
  "unknown-event",
]);
console.log(
  "The real read_ticket.fab declaration rejects the same parent.",
  unchanged.diagnostics.map((diagnostic) => diagnostic.message),
);

const rewired = callSource
  .replace("@lookup: found", "@lookup: done")
  .replace("@lookup: missing", "@lookup: stopped");
const fixed = caller(child.visible, rewired);
assert.deepEqual(fixed.diagnostics, []);
assert.deepEqual(fixed.visible, named.visible);
assert.deepEqual(fixed.questions, named.questions);
assert.equal(fixed.data.edges.length, 16);
assert.deepEqual(fixed.data.edges.slice(2), named.data.edges.slice(2));
const brief = { ticket: 7, revision: 2, title: "Help text", criteria: ["Keep --help"] };
assert.deepEqual(forward(fixed, "lookup", { outcome: "done", brief }), {
  to: "builder",
  input: "write",
  payload: { brief },
});
assert.equal(forward(fixed, "lookup", { outcome: "stopped", why: "missing" }).ending, "stopped");
console.log(
  "Rewiring the two parent arrows to done and stopped restores the original public interface and routing.",
);

const bare = reader
  .replace("outputs brief\n", "")
  .replace("done!", "found { brief: brief }")
  .replace("stopped!", "missing { why: why }");
const emitting = read(bare);
assert.deepEqual(emitting.diagnostics, []);
assert.deepEqual(Object.keys(emitting.visible.events), ["done", "stopped", "found", "missing"]);
assert.deepEqual(Object.keys(emitting.visible.events.done!), []);
assert.equal(emitting.visible.events.found?.brief, contract.replies.found!.brief);
assert.equal(emitting.visible.events.missing?.why, contract.replies.missing!.why);
const [foundEdge, missingEdge] = emitting.data.edges;
assert.equal(emitting.data.edges.length, 2);
assert.ok(foundEdge?.target._tag === "emit" && missingEdge?.target._tag === "emit");
assert.equal(foundEdge.target.event, "found");
assert.equal(missingEdge.target.event, "missing");
assert.deepEqual(Object.entries(foundEdge.target.take), [["brief", "brief"]]);
assert.deepEqual(Object.entries(missingEdge.target.take), [["why", "why"]]);
assert.deepEqual(caller(emitting.visible).diagnostics, [
  { code: "event-without-line", level: "error", message: "@lookup: done has no line" },
  { code: "event-without-line", level: "error", message: "@lookup: stopped has no line" },
]);
const bang = bare.replace("found { brief: brief }", "found!");
assert.throws(() => parse(bang), /got found!/);
assert.equal(read(bang).diagnostics[0]?.code, "parse-error");
console.log(
  "Bare emits are nonterminal. The parent still owes lines for done and stopped, and found! is rejected.",
);
