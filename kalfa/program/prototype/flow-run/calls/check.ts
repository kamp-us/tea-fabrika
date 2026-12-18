import assert from "node:assert/strict";

import { compile, type Compiled } from "../compile.ts";
import { F } from "../declare.ts";
import { landArgs } from "../landing/programs.ts";
import { project, registry, source } from "./fixtures.ts";
import { complete, forward, Root } from "./route.ts";

const reader = source("read_ticket");
const main = source("land");
const args = { ticket: "7" };
const read = (script: string) => compile("read_ticket", script, registry, args, project);
const child = read(reader);
const app = { ...registry, read_ticket: child.visible };
const land = (script: string) => compile("land", script, app, landArgs, project);
const parent = land(main);
const inspect = compile("inspect", source("inspect"), app, args, project);
for (const run of [
  child,
  parent,
  inspect,
  compile("original", source("original"), registry, landArgs),
]) {
  assert.deepEqual(run.diagnostics, []);
}
assert.equal(child.data.steps.length, 0);
assert.deepEqual(child.data.calls, [
  { name: "lookup", process: "tracker", input: "read", args: { ticket: "7" } },
]);
assert.deepEqual(Object.keys(child.visible.inputs), []);
assert.equal(child.visible.events.done?.brief?.kind, "ticket-snapshot");
assert.deepEqual(Object.keys(parent.visible.inputs), ["fix"]);
assert.equal(parent.visible.events.done?.head?.kind, "commit");
assert.equal(inspect.visible.events.done?.report?.kind, "text");
assert.deepEqual(parent.visible.needs, ["tracker"]);
assert.deepEqual(inspect.visible.needs, ["tracker"]);
assert.equal(parent.questions[0]?.routes[0]?.name, "fix");

// Project declarations are enough to compile. Only a start needs a process.
const root = new Root();
assert.throws(() => root.start(parent), /no start line/);
root.configure("tracker");
const binding = root.start(parent);
assert.equal(root.start(inspect).get("tracker"), binding.get("tracker"));
assert.equal(root.starts.length, 1);

// Only the promised brief can leave the reader. An extra provider field
// cannot escape, and an absent brief cannot be filled in at delivery.
const brief = { ticket: 7, revision: 2, title: "Help text", criteria: ["Keep --help"] };
const outcome = complete(child, "lookup", "found", { brief, providerCursor: "next" });
assert.deepEqual(outcome, { outcome: "done", brief });
assert.deepEqual(forward(parent, "request", outcome), {
  to: "builder",
  input: "write",
  payload: { brief },
});
assert.deepEqual(forward(inspect, "request", outcome), {
  to: "inspector",
  input: "check",
  payload: { brief },
});
assert.throws(() => complete(child, "lookup", "found", {}), /missing output brief/);
assert.throws(() => forward(parent, "request", { outcome: "done" }), /caller needs brief/);
console.log("OK: only the promised brief leaves the reader, and both callers need it");

let rejected = 0;
function rejects(label: string, result: Compiled, reason: string) {
  assert.ok(
    result.diagnostics.some((d) => d.code === reason),
    label + " " + JSON.stringify(result.diagnostics),
  );
  console.log("Rejected", label, reason);
  rejected++;
}
rejects("missing project dependency", read(reader.replace("use @tracker", "")), "unknown-request");
rejects("unconfigured project", compile("land", main, app, landArgs, {}), "missing-name");
rejects("unknown operation", read(reader.replace(" read --", " reed --")), "unknown-request");
rejects(
  "unknown field",
  read(
    "from /packs/fabrika use build\n" + reader.replace("args --ticket", "args --ticket build.id"),
  ),
  "unknown-arg-type",
);
rejects(
  "wrong field type",
  compile(
    "reader",
    "from /packs/fabrika use write\n" + reader.replace("args --ticket", "args --ticket write.by"),
    registry,
    args,
    project,
  ),
  "arg-does-not-fit",
);
rejects("missing flag", read(reader.replace(" --ticket $ticket", "")), "missing-arg");
rejects(
  "unknown flag",
  read(reader.replace(" --ticket $ticket", " --num $ticket")),
  "unknown-flag",
);
rejects("alias shadows process", read(reader.replace("as lookup", "as tracker")), "name-taken");
rejects(
  "name of a second call",
  read(reader + "\n@tracker read --ticket $ticket as lookup"),
  "name-taken",
);
rejects(
  "external broadcast",
  read(reader.replace("@lookup: found", "@tracker: found")),
  "unknown-step",
);
rejects(
  "unhandled missing",
  read(reader.replace(/^@lookup: missing.*$/m, "")),
  "reply-without-line",
);
rejects("missing marked successful", read(reader.replace("stopped!", "done!")), "missing-output");
rejects(
  "missing promised brief",
  read(reader.replace("outputs brief", "outputs brief cost")),
  "missing-output",
);
rejects("exposed reply", read(reader + "\ninputs report lookup.found"), "unknown-step");
rejects(
  "exposed answer across script",
  land(main + "\ninputs report request.found"),
  "unknown-input",
);
rejects(
  "handler answering a call",
  read(reader.replace("-> done!", "-> @lookup.found")),
  "unknown-step",
);
rejects(
  "missing stopped route",
  land(main.replace(/^@request: stopped.*$/m, "")),
  "event-without-line",
);
rejects(
  "stop launches builder",
  land(main.replace("@request: stopped  -> stopped!", "@request: stopped  -> @builder.write")),
  "edge-does-not-fit",
);
rejects(
  "ticket used as commit",
  land(
    main.replace(
      "@request: done     -> @builder.write",
      "@request: done     -> @ci.check { head: brief }",
    ),
  ),
  "edge-does-not-fit",
);
rejects(
  "unanswerable review",
  land(main.replace("inputs fix builder.fix", "")),
  "question-without-answer",
);
const noOutput = read(reader.replace("outputs brief", ""));
assert.deepEqual(noOutput.diagnostics, []);
rejects(
  "caller needs omitted output",
  compile("land", main, { ...registry, read_ticket: noOutput.visible }, landArgs, project),
  "edge-does-not-fit",
);
const extra = read(reader.replace("outputs brief", "outputs brief extra"));
rejects(
  "invalid child",
  compile("land", main, { ...registry, read_ticket: extra.visible }, landArgs, project),
  "invalid-child",
);

// A different service, input and reply vocabulary, with no compiler changes.
const elsewhere = compile(
  "another",
  `use @catalog
args --id
outputs title
@catalog fetch --id $id as result
@result: loaded -> done!
@result: unavailable -> stopped!`,
  {},
  { id: "7" },
  {
    catalog: {
      fetch: {
        fields: { id: F.count },
        replies: { loaded: { title: F.text }, unavailable: { why: F.text } },
      },
    },
  },
);
assert.deepEqual(elsewhere.diagnostics, []);
assert.equal(elsewhere.visible.events.done?.title?.kind, "text");
// Inlining the call is also possible. Only the success and failure names change.
const direct = compile("land", source("land-inline"), registry, landArgs, project);
assert.deepEqual(direct.diagnostics, []);
assert.deepEqual(direct.visible, parent.visible);
const original = compile("original", source("original"), registry, landArgs);
assert.deepEqual(direct.visible.args, original.visible.args);
assert.equal(child.visible.args.ticket, F.ticket);
const inferredParent = land(main.replace("read_ticket.ticket", ""));
assert.deepEqual(inferredParent.diagnostics, []);
assert.deepEqual(inferredParent.visible, parent.visible);
const explicit = read(
  "from /packs/fabrika use build\n" + reader.replace("args --ticket", "args --ticket build.ticket"),
);
assert.deepEqual(explicit.diagnostics, []);
assert.deepEqual(explicit.visible, child.visible);
const defaulted = compile(
  "read_ticket",
  reader.replace("args --ticket", "args --ticket = 7"),
  registry,
  {},
  project,
);
assert.deepEqual(defaulted.diagnostics, []);
assert.deepEqual(defaulted.visible.optional, ["ticket"]);
assert.deepEqual(defaulted.data.calls, child.data.calls);
rejects("unused inferred flag", read(reader.replace("$ticket", "7")), "unused-inferred-arg");
rejects("not declared", read(reader.replace("$ticket", "$other")), "unknown-arg-reference");
rejects(
  "unknown destination",
  read(reader.replace(" --ticket $ticket", " --other $ticket")),
  "invalid-arg-use",
);
for (const declaration of [
  "@tracker.read.ticket",
  "build",
  "build.ticket.extra",
  "= --other",
  "build.ticket--other",
]) {
  rejects(
    "malformed annotation " + declaration,
    read(reader.replace("args --ticket", "args --ticket " + declaration)),
    "parse-error",
  );
}
rejects(
  "duplicate inferred declaration",
  read(reader.replace("args --ticket", "args --ticket --ticket")),
  "arg-taken",
);

const refined = { kind: "issue", parent: F.ticket, schema: { minimum: 1 } };
const anotherRefined = { ...refined, schema: { minimum: 2 } };
function twoConsumers(first: typeof refined, second: typeof refined, swap = false) {
  const firstLine = "@one fetch --id $ticket as first";
  const secondLine = "@two fetch --id $ticket as second";
  return compile(
    "both",
    `use @one
use @two
args --ticket
${swap ? secondLine + "\n" + firstLine : firstLine + "\n" + secondLine}
@first: ready -> done!
@second: ready -> done!`,
    {},
    args,
    {
      one: { fetch: { fields: { id: first }, replies: { ready: {} } } },
      two: { fetch: { fields: { id: second }, replies: { ready: {} } } },
    },
  );
}
for (const swap of [false, true]) {
  const shared = twoConsumers(refined, refined, swap);
  assert.deepEqual(shared.diagnostics, []);
  assert.equal(shared.visible.args.ticket, refined);
  const conflict = twoConsumers(refined, anotherRefined, swap);
  rejects("different refinements", conflict, "arg-inference-conflict");
  const diagnostic = conflict.diagnostics.find((d) => d.code === "arg-inference-conflict")!;
  assert.match(diagnostic.message, /first --id/u);
  assert.match(diagnostic.message, /second --id/u);
  assert.equal(conflict.visible.args.ticket, undefined);
  rejects(
    "distinct like-shaped schema",
    twoConsumers(refined, { ...refined }, swap),
    "arg-inference-conflict",
  );
}

assert.equal(direct.data.calls.length, 1);
assert.ok(!direct.data.steps.some((child) => child.program === "read_ticket"));
console.log(
  "OK: inline and extracted land have the same arguments, inputs, events, outputs, questions and required names",
);

// Use sites decide the type, even with a different name. A later contract
// change can change a script's public argument. Recheck the whole caller.
const renamed = compile(
  "renamed",
  reader.replace("args --ticket", "args --issue").replace("$ticket", "$issue"),
  registry,
  { issue: "7" },
  project,
);
assert.deepEqual(renamed.diagnostics, []);
assert.equal(renamed.visible.args.issue, F.ticket);
assert.deepEqual(renamed.data.calls, child.data.calls);
const allInferred = land(
  main.replace(" read_ticket.ticket", "").replace(" write.by", "").replace(" review.by", ""),
);
assert.deepEqual(allInferred.diagnostics, []);
assert.deepEqual(allInferred.visible, parent.visible);

const changed = { tracker: { read: { ...project.tracker!.read!, fields: { ticket: F.agent } } } };
const rechecked = compile("read_ticket", reader, registry, args, changed);
assert.equal(rechecked.visible.args.ticket, F.agent);
rejects(
  "new read_ticket argument conflicts with push",
  compile(
    "land",
    main.replace(" read_ticket.ticket", ""),
    { ...registry, read_ticket: rechecked.visible },
    landArgs,
    changed,
  ),
  "arg-inference-conflict",
);
rejects(
  "explicit read_ticket argument conflicts with push",
  compile("land", main, { ...registry, read_ticket: rechecked.visible }, landArgs, changed),
  "arg-does-not-fit",
);
const explicitConflict = compile(
  "read_ticket",
  "from /packs/fabrika use build\n" + reader.replace("args --ticket", "args --ticket build.ticket"),
  { ...registry, build: { ...registry.build!, args: { ticket: refined } } },
  args,
  { tracker: { read: { ...project.tracker!.read!, fields: { ticket: anotherRefined } } } },
);
rejects("explicit type cannot mask incompatible constraints", explicitConflict, "arg-does-not-fit");
console.log(
  "OK: original land, read_ticket, two callers, renamed argument, independent catalog call and",
  rejected,
  "rejection tests",
);
