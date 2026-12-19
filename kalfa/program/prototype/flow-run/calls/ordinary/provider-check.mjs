import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { F } from "../../declare.ts";
import { landArgs } from "../../landing/programs.ts";
import { parse } from "../../parse.ts";
import { compileEndings } from "../endings/compile.ts";
import { buildSteps, folder, leaves, why } from "./programs.ts";

const file = (name) => readFileSync(new URL(name + ".fab", import.meta.url), "utf8");
const compile = (source, registry, args = {}, services = {}) =>
  compileEndings("trial", source, registry, args, services);
function passed(result) {
  assert.deepEqual(result.diagnostics, []);
  assert.equal(result.data.calls.length, 0);
  return result;
}
function rejects(result, code) {
  assert.ok(
    result.diagnostics.some((x) => x.code === code),
    JSON.stringify(result.diagnostics),
  );
}

// A process reference is a value. The declaration for the step is still sync_issue.
const base = file("tracker");
const acceptingProcess = {
  ...leaves,
  sync_issue: { ...leaves.sync_issue, args: { provider: { kind: "process" } } },
};
const withProcess = base
  .replace("pending_updates as updates", "args --provider\n\npending_updates as updates")
  .replace("sync_issue as issues", "sync_issue --provider $provider as issues");
const services = { github: {}, clock: {} };
for (const provider of ["@github", "@clock"]) {
  const r = passed(compile(withProcess, acceptingProcess, { provider }, services));
  assert.equal(r.data.steps.find((s) => s.name === "issues").program, "sync_issue");
  console.log("A process field accepts", provider, "but still starts sync_issue.");
}
const fromService = base
  .replace("pending_updates, sync_issue, sync_log", "pending_updates, sync_log\nuse @github")
  .replace("sync_issue as issues\n", "")
  .replaceAll("@issues", "@github");
rejects(compile(fromService, leaves, {}, services), "unknown-step");
console.log("A declared project service alone is not a local step in this prototype.");

// The following case asks for a step, selected once before the ordinary checker runs.
const proposed = file("tracker-with-provider");
rejects(
  compile(proposed, leaves, { provider: "github_issues --repo sample/project" }),
  "unknown-program",
);
console.log("The unmodified prototype cannot start $provider as a step.");
const fixture = (name, args, events = leaves.sync_issue.events) => ({
  ...leaves.sync_issue,
  name,
  args,
  events,
});
const providers = {
  github_issues: fixture("github_issues", { repo: F.text }),
  linear_issues: fixture("linear_issues", { team: F.text }),
  broken: fixture("broken", { repo: F.text }, { ...leaves.sync_issue.events, failed: why }),
  clock: { name: "clock", folder, args: {}, inputs: {}, events: { tick: {} } },
};
const pack = { ...leaves, ...providers };

// Stand-in for checking the quoted step in the scope of the start file. No
// arbitrary command, line break, live actor name or second step is a value here.
// Only the static, single-token flags used in these fixtures are covered.
function bind(line) {
  assert.match(line, /^\w+(?: --\w+ [\w./-]+)*$/u);
  const { program, args } = parse(line + " as issues").steps[0];
  assert.ok(Object.hasOwn(providers, program));
  const flags = Object.entries(args)
    .map(([flag, value]) => " --" + flag + " " + value)
    .join("");
  const expanded = proposed
    .replace("args --provider", "from /packs/fabrika use " + program)
    .replace("$provider as issues", program + flags + " as issues");
  return compile(expanded, pack);
}

const github = passed(bind("github_issues --repo sample/project"));
const linear = passed(bind("linear_issues --team tools"));
const fixed = passed(compile(file("github_tracker"), pack, { repo: "sample/project" }));
assert.deepEqual(fixed.data.edges, github.data.edges);
assert.deepEqual(
  fixed.data.steps.map((s) => s.program),
  github.data.steps.map((s) => s.program),
);
console.log(
  "Concrete github_tracker and the proposed provider argument have identical steps and arrows.",
);
assert.deepEqual(github.data.edges, linear.data.edges);
assert.equal(github.data.edges.length, 3);
assert.equal(github.data.steps[1].program, "github_issues");
assert.equal(linear.data.steps[1].program, "linear_issues");
rejects(bind("clock"), "unknown-input");
rejects(bind("broken --repo sample/project"), "edge-does-not-fit");
assert.ok(bind("github_issues --team tools").diagnostics.some((x) => x.level === "error"));
assert.throws(() => bind("@github"));
assert.throws(() => bind("clock\ngithub_issues --repo sample/project"));
console.log(
  "Two concrete provider steps use the same three arrows. Clock, bad fields and wrong flags are rejected.",
);

// A type-correct route can still send a fix after a ticket read failed.
const ticket = { ticket: "7" };
const reader = passed(compile(file("read_ticket"), leaves, ticket));
const projectPack = { ...leaves, read_ticket: { ...reader.visible, folder } };
const build = passed(
  compile(file("build"), { ...projectPack, ...buildSteps }, { ...ticket, by: "@forge" }, services),
);
const landing = passed(
  compile(
    file("land_with_builder"),
    { ...projectPack, build: { ...build.visible, folder } },
    landArgs,
    services,
  ),
);
const direct = passed(compile(file("land"), projectPack, landArgs, services));
const route = (result, from, event) =>
  result.data.edges.find((e) => e.from === from && e.event === event).target;
const missing = route(build, "lookup", "missing");
assert.equal(missing.event, "stuck");
const retry = route(landing, "builder", missing.event);
assert.equal(retry.input, "fix");
assert.equal(build.data.inputs.find((i) => i.name === retry.input).to, "researcher");
const stop = route(direct, "lookup", "missing");
assert.equal(stop.event, "missing");
assert.equal(stop.final, true);
console.log(
  "Nested example routes missing to stuck to fix. Direct landing ends with missing before sending work.",
);
