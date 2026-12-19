import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import type { Declarations } from "../../data.ts";
import { landArgs } from "../../landing/programs.ts";
import { compileEndings } from "../endings/compile.ts";
import { buildSteps, folder, leaves, why } from "./programs.ts";

const services = { github: {} };
const source = (name: string) => readFileSync(new URL(name + ".fab", import.meta.url), "utf8");
const ticketArgs = { ticket: "7" };
type Args = Readonly<Record<string, string>>;
function compile(name: string, programs: Declarations, args: Args, text = source(name)) {
  return compileEndings(name, text, programs, args, services);
}

function check(name: string, programs: Declarations, args: Args, edges: number) {
  const result = compile(name, programs, args);
  assert.deepEqual(result.diagnostics, []);
  assert.equal(result.data.edges.length, edges);
  assert.equal(result.data.calls.length, 0);
  console.log(name, edges, "edges, no named calls");
  return result;
}

const read = check("read_ticket", leaves, ticketArgs, 3);
assert.deepEqual(Object.keys(read.visible.finals), ["found", "missing"]);
assert.equal(read.visible.finals.found?.brief?.kind, "ticket-snapshot");
assert.equal(read.visible.finals.missing?.why?.kind, "text");
assert.deepEqual(read.visible.needs, []);
const pack: Declarations = { ...leaves, read_ticket: { ...read.visible, folder } };
const direct = check("land", pack, landArgs, 16);
assert.equal(direct.questions.length, 1);
assert.deepEqual(
  Object.fromEntries(
    Object.entries(direct.visible.finals).map(([name, fields]) => [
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
const tracker = check("tracker", pack, {}, 3);
assert.deepEqual(tracker.visible.needs, []);

const build = check("build", { ...pack, ...buildSteps }, { ...ticketArgs, by: "@forge" }, 10);
assert.deepEqual(Object.keys(build.visible.finals), []);
assert.deepEqual(Object.keys(build.visible.events).sort(), ["pushed", "stuck"]);
assert.equal(build.visible.events.pushed?.head?.kind, "commit");
assert.equal(build.visible.events.stuck?.why?.kind, "text");
assert.equal(build.visible.inputs.fix?.notes?.kind, "text");
const nested = { ...pack, build: { ...build.visible, folder } };
const land = check("land_with_builder", nested, landArgs, 12);
assert.equal(land.questions.length, 1);
check("try_once", nested, { ...ticketArgs, builder: "@forge" }, 5);

const missing = compile(
  "read_ticket",
  leaves,
  ticketArgs,
  source("read_ticket").replace(/^@history: missing.*$/mu, ""),
);
assert.ok(
  missing.diagnostics.some((d) => d.code === "event-without-line" && d.message.includes("missing")),
);
console.log("Missing history route rejected.");

const issues = leaves.sync_issue!;
const unmarked = compile(
  "tracker",
  {
    ...pack,
    sync_issue: { ...issues, events: { ...issues.events, failed: why } },
  },
  {},
);
assert.ok(
  unmarked.diagnostics.some(
    (d) => d.code === "edge-does-not-fit" && d.message.includes("record_failure needs update"),
  ),
);
console.log("Failure without the pending update rejected.");
