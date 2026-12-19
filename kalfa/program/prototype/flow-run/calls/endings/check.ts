import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { compile } from "../../compile.ts";
import type { Declarations } from "../../data.ts";
import { F } from "../../declare.ts";
import { landArgs } from "../../landing/programs.ts";
import { project, registry, source } from "../fixtures.ts";
import { compileEndings, projectOutput } from "./compile.ts";

const readFile = (file: string) => readFileSync(new URL(file + ".fab", import.meta.url), "utf8");
const reader = readFile("read_ticket");
const landing = readFile("land");
const services = { ...project, github: {} };
const ticketArgs = { ticket: "7" };
const read = (text: string, contracts = services) =>
  compileEndings("read_ticket", text, registry, ticketArgs, contracts);
const child = read(reader);
assert.deepEqual(child.diagnostics, []);
assert.deepEqual(Object.keys(child.visible.events), ["found", "missing"]);
assert.deepEqual(child.visible.finals, child.visible.events);
assert.deepEqual(Object.keys(child.visible.events.found!), ["brief"]);
assert.deepEqual(Object.keys(child.visible.events.missing!), ["why"]);
assert.deepEqual(Object.keys(child.visible.inputs), []);
assert.deepEqual(child.visible.needs, ["tracker"]);

const programRegistry: Declarations = { ...registry, read_ticket: child.visible };
const land = (text: string, programs = programRegistry) =>
  compileEndings("land", text, programs, landArgs, services);
const nested = land(landing);
const inline = land(
  landing
    .replace("from . use read_ticket\n", "")
    .replace("read_ticket --ticket $ticket as lookup", "@tracker read --ticket $ticket as lookup"),
);
assert.deepEqual(nested.diagnostics, []);
assert.deepEqual(inline.diagnostics, []);
assert.deepEqual(nested.visible, inline.visible);
assert.deepEqual(nested.data.edges, inline.data.edges);
assert.equal(nested.data.edges.length, 16);
assert.deepEqual(nested.questions, inline.questions);
assert.equal(nested.questions.length, 1);
assert.deepEqual(nested.visible.needs, ["tracker", "github"]);
assert.deepEqual(nested.visible.finals, nested.visible.events);
assert.deepEqual(Object.keys(nested.visible.events), [
  "landed",
  "missing",
  "failed",
  "canceled",
  "replaced",
  "withdrawn",
]);
assert.deepEqual(
  Object.fromEntries(
    Object.entries(nested.visible.events).map(([name, fields]) => [
      name,
      Object.fromEntries(Object.entries(fields).map(([field, type]) => [field, type.kind])),
    ]),
  ),
  {
    landed: { head: "commit" },
    missing: { why: "text" },
    failed: { why: "text" },
    canceled: { account: "text" },
    replaced: { head: "commit" },
    withdrawn: { account: "text" },
  },
);
// Only the two former Tracker arrows have a different source in the extracted
// form. Both forms reuse the old whole-file compiler for all 16 arrows.
assert.equal(nested.data.steps.length, 6);
assert.equal(inline.data.calls.length, 1);
const old = compile("land", source("land-inline"), registry, landArgs, project);
assert.deepEqual(old.diagnostics, []);
assert.deepEqual(nested.visible.args, old.visible.args);
assert.deepEqual(nested.visible.inputs, old.visible.inputs);
assert.deepEqual(nested.questions, old.questions);
for (const [index, previous] of old.data.edges.entries()) {
  const current = nested.data.edges[index]!;
  assert.equal(current.from, previous.from);
  assert.equal(current.event, previous.event);
  assert.deepEqual(current.cap?.max, previous.cap?.max);
  assert.deepEqual(current.cap?.per, previous.cap?.per);
  if (previous.target._tag !== "end") assert.deepEqual(current.target, previous.target);
  const previousFallback = previous.cap?.exhausted;
  if (previousFallback && previousFallback._tag !== "end")
    assert.deepEqual(current.cap?.exhausted, previousFallback);
}
console.log(
  "Inline and extracted land have the same six output schemas, 16 arrows, question and required project names.",
);

const output = (from: string, event: string, exhausted = false) => {
  const edge = nested.data.edges.find((one) => one.from === from && one.event === event);
  assert.ok(edge);
  const target = exhausted ? edge.cap?.exhausted : edge.target;
  assert.ok(target?._tag === "emit");
  return target;
};
for (const [from, event, capped, name, key] of [
  ["lookup", "missing", false, "missing", "why"],
  ["builder", "stuck", true, "failed", "why"],
  ["publisher", "failed", false, "failed", "why"],
  ["ci", "failed", true, "failed", "why"],
  ["ci", "canceled", false, "canceled", "account"],
  ["reviewer", "stuck", false, "failed", "why"],
  ["merger", "landed", false, "landed", "head"],
  ["merger", "failed", true, "failed", "why"],
  ["merger", "replaced", true, "replaced", "head"],
  ["merger", "withdrawn", false, "withdrawn", "account"],
] as const) {
  const target = output(from, event, capped);
  assert.deepEqual(projectOutput(target, { [key]: "value", extra: "discarded" }), {
    event: name,
    final: true,
    payload: { [key]: "value" },
  });
  assert.throws(() => projectOutput(target, { extra: "discarded" }), /missing output/);
}
console.log(
  "All ten final routes, including four cap fallbacks, project only their declared fields.",
);

function refuses(result: ReturnType<typeof compileEndings>, code: string, text?: string) {
  assert.ok(
    result.diagnostics.some(
      (issue) => issue.code === code && (!text || issue.message.includes(text)),
    ),
    JSON.stringify(result.diagnostics),
  );
}
refuses(land(landing.replace("then -> failed!", "then -> faild!")), "undeclared-output", "faild");
refuses(
  land(landing.replace("@lookup: missing   -> missing!", "@lookup: missing   -> @builder.write")),
  "edge-does-not-fit",
  "brief",
);
refuses(land(landing.replace(/^@lookup: missing.*$/mu, "")), "event-without-line", "missing");
refuses(
  land(landing.replace(/failed\s+\{ why \}/u, "failed { account }")),
  "unknown-field",
  "account",
);
refuses(land(landing.replace("then -> replaced!", "then -> failed!")), "unknown-field", "why");
refuses(read(reader.replace("found!", "foundd!")), "undeclared-output", "foundd");
refuses(read(reader.replace(/^@request: missing.*$/mu, "")), "reply-without-line", "missing");
refuses(read(reader.replace("found   { brief }", "found   { brif }")), "unknown-field", "brif");
assert.throws(
  () => read(reader.replace("found   { brief }", "found   { brief, }")),
  /invalid fields/,
);
assert.throws(() => read(reader.replace("missing { why }", "found { why }")), /duplicate output/);
assert.throws(
  () => read(reader.replace("found   { brief }", "found   { brief },")),
  /invalid output case/,
);

const wrongType = {
  ...programRegistry,
  push: {
    ...programRegistry.push!,
    events: { ...programRegistry.push!.events, failed: { why: F.count } },
  },
};
refuses(land(landing, wrongType), "output-does-not-fit", "failed.why");
const wrongCapType = {
  ...programRegistry,
  ci: {
    ...programRegistry.ci!,
    events: { ...programRegistry.ci!.events, failed: { why: F.count } },
  },
};
refuses(land(landing, wrongCapType), "output-does-not-fit", "failed.why");
console.log(
  "Missing routes, misspelled names and fields, incompatible branch types, and missing payloads are refused.",
);

const ordinary = read(reader.replace("found!", "found"));
refuses(ordinary, "mixed-output", "found");
refuses(ordinary, "missing-final", "found");
const mixed = read(reader.replace("@request: missing -> missing!", "@request: missing -> found"));
refuses(mixed, "mixed-output", "found");

const progressService = {
  ...services,
  tracker: {
    read: {
      ...project.tracker!.read!,
      replies: { ...project.tracker!.read!.replies, progress: { why: F.text } },
    },
  },
};
const withProgress = read(
  reader + "\n@request: progress -> progress { why: why }",
  progressService,
);
assert.deepEqual(withProgress.diagnostics, []);
assert.deepEqual(withProgress.visible.finals, child.visible.finals);
assert.deepEqual(Object.keys(withProgress.visible.events), ["found", "missing", "progress"]);
assert.equal(withProgress.visible.events.progress?.why, F.text);
const first = child.data.edges[0]?.target;
const progress = withProgress.data.edges[2]?.target;
assert.ok(first?._tag === "emit" && progress?._tag === "emit");
assert.equal(first.final, true);
assert.equal(progress.final, false);
assert.deepEqual(projectOutput(progress, { why: "why", extra: "ignored" }), {
  event: "progress",
  final: false,
  payload: { why: "why" },
});
const withBareProgress = read(reader + "\n@request: progress -> progress", progressService);
assert.deepEqual(withBareProgress.diagnostics, []);
assert.deepEqual(Object.keys(withBareProgress.visible.events.progress!), []);
assert.deepEqual(withBareProgress.visible.finals, child.visible.finals);
const bare = withBareProgress.data.edges[2]?.target;
assert.ok(bare?._tag === "emit");
assert.equal(bare.final, false);

const namedDone = read(
  reader
    .replace("outputs found   { brief }", "outputs done   { }")
    .replace("missing { why }", "stopped { }")
    .replace("found!", "done!")
    .replace("missing!", "stopped!"),
);
assert.deepEqual(namedDone.diagnostics, []);
assert.deepEqual(Object.keys(namedDone.visible.events), ["done", "stopped"]);
for (const edge of namedDone.data.edges) {
  assert.ok(edge.target._tag === "emit");
  assert.equal(edge.target.final, true);
  assert.deepEqual(projectOutput(edge.target, { extra: "discarded" }).payload, {});
}
const explicitFields = {
  ...services,
  tracker: {
    read: {
      ...project.tracker!.read!,
      replies: {
        ...project.tracker!.read!.replies,
        found: { ...project.tracker!.read!.replies.found!, why: F.text },
      },
    },
  },
};
const two = read(reader.replace("found   { brief }", "found   { brief, why }"), explicitFields);
assert.deepEqual(two.diagnostics, []);
assert.deepEqual(Object.keys(two.visible.events.found!), ["brief", "why"]);
const withBoth = two.data.edges[0]?.target;
assert.ok(withBoth?._tag === "emit");
assert.deepEqual(projectOutput(withBoth, { brief: "brief", why: "why", extra: 1 }).payload, {
  brief: "brief",
  why: "why",
});
console.log(
  "Bare emits cannot satisfy a promised ending. Empty/multiple fields work and done/stopped are ordinary names.",
);

// The provider can describe the single read as a program. Its final answers
// are independent of which lines a caller happens to write.
const readOutputs = {
  found: { brief: { kind: "ticket-snapshot" } },
  missing: { why: F.text },
};
function readWithChild(text: string, outputs: Declarations[string]["events"] = readOutputs) {
  const request = {
    folder: "/ops",
    name: "read_once",
    needs: ["tracker"],
    args: { ticket: F.ticket },
    inputs: {},
    events: outputs,
    finals: outputs,
  };
  const source = "from /ops use read_once\n" + text.replace("@tracker read --", "read_once --");
  return compileEndings("read_ticket", source, { read_once: request }, ticketArgs, { tracker: {} });
}
const local = readWithChild(reader);
assert.deepEqual(local.diagnostics, []);
assert.deepEqual(local.data.calls, []);
assert.deepEqual(local.data.edges, child.data.edges);
assert.deepEqual(local.visible, child.visible);
const caller = compileEndings(
  "land",
  landing,
  { ...registry, read_ticket: local.visible },
  landArgs,
  { tracker: {}, github: {} },
);
assert.deepEqual(caller.diagnostics, []);
assert.deepEqual(caller.data.edges, nested.data.edges);
assert.deepEqual(caller.visible, nested.visible);
assert.deepEqual(caller.questions, nested.questions);

const incomplete = reader
  .replace(/^\s*missing\s*\{ why \}\s*$/mu, "")
  .replace(/^@request: missing.*$/mu, "");
refuses(readWithChild(incomplete), "event-without-line", "missing");
refuses(
  readWithChild(reader, { ...readOutputs, unavailable: { why: F.text } }),
  "event-without-line",
  "unavailable",
);
refuses(readWithChild(reader + "\ninputs claim request.found"), "unknown-input", "found");
// Two bad ways of guessing. Trusting just the caller hides a real omission.
// Listening to everything from Tracker forces an unrelated closed route.
assert.deepEqual(readWithChild(incomplete, { found: readOutputs.found }).diagnostics, []);
refuses(
  readWithChild(reader, { ...readOutputs, closed: { ticket: F.ticket } }),
  "event-without-line",
  "closed",
);

const interrupted =
  reader.replace("missing { why }", "missing { why }\n        interrupted { reason }") +
  "\n@request: ended -> interrupted!\n";
const directExit = read(interrupted);
const localExit = readWithChild(interrupted);
assert.deepEqual(directExit.diagnostics, []);
assert.deepEqual(localExit.diagnostics, []);
assert.deepEqual(directExit.visible, localExit.visible);
assert.deepEqual(directExit.data.edges, localExit.data.edges);
assert.equal(directExit.visible.finals.interrupted?.reason?.kind, "exit-reason");
for (const compileReader of [(text: string) => read(text), (text: string) => readWithChild(text)]) {
  refuses(compileReader(interrupted.replace("{ reason }", "{ why }")), "unknown-field", "why");
  refuses(
    compileReader(interrupted.replace("@request: ended", "@ghost: ended")),
    "unknown-step",
    "ghost",
  );
  refuses(
    compileReader(interrupted.replace("@request: ended", "@request: endd")),
    "unknown-event",
    "endd",
  );
}
console.log(
  "Ordinary read outputs preserved all 16 landing arrows. Both forms can report a permanent exit.",
);
