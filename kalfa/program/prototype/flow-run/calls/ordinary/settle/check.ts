import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import type { Declarations } from "../../../data.ts";
import { F, type Fields } from "../../../declare.ts";
import { landArgs } from "../../../landing/programs.ts";
import { compileEndings } from "../../endings/compile.ts";
import { buildSteps, folder, leaves, why } from "../programs.ts";

const source = (name: string) => readFileSync(new URL(name + ".fab", import.meta.url), "utf8");
const services = { github: {} };

// These are independent types and declarations for the checker only.
const selected = {
  ticket: F.ticket,
  criterion: { kind: "criterion-id" },
  opening: { kind: "opening-id" },
};
const plain = (cases: Readonly<Record<string, Fields>>) =>
  Object.fromEntries(Object.entries(cases).map(([name, fields]) => [name, { ...fields }]));
const evidence = { evidence: { kind: "checked-evidence" } };
const close = { close: { kind: "ticket-close" } };
const remaining = { remaining: { kind: "remaining-criteria" } };

const native: Declarations = {
  verify_landing: {
    name: "verify_landing",
    folder,
    args: selected,
    inputs: { verify: { head: F.commit } },
    events: { checked: evidence, rejected: why },
  },
  verify_screenshot: {
    name: "verify_screenshot",
    folder,
    args: { ...selected, review: { kind: "screenshot-review-id" } },
    inputs: {},
    events: { checked: evidence, rejected: why },
  },
  record_evidence: {
    name: "record_evidence",
    folder,
    args: selected,
    inputs: { record: evidence },
    events: { closed: close, remaining, rejected: why },
  },
};

const read = compileEndings(
  "read_ticket",
  source("../read_ticket"),
  leaves,
  { ticket: "7" },
  services,
);
assert.deepEqual(read.diagnostics, []);
const pack = { ...leaves, read_ticket: { ...read.visible, folder } };
const build = compileEndings(
  "build",
  source("../build"),
  { ...pack, ...buildSteps },
  { ticket: "7", by: "@forge" },
  services,
);
assert.deepEqual(build.diagnostics, []);
const land = compileEndings(
  "land",
  source("../land_with_builder"),
  { ...pack, build: { ...build.visible, folder } },
  landArgs,
  services,
);
assert.deepEqual(land.diagnostics, []);
const registry = { ...pack, ...native, land: { ...land.visible, folder } };
const selection = { ticket: "7", criterion: "criterion-3", opening: "opening-2" };
const args = { ...landArgs, ...selection };
const screenshotArgs = { ...selection, review: "review-4" };

function compileLand(text = source("settle_land")) {
  return compileEndings("settle_land", text, registry, args, services);
}

const settled = compileLand();
assert.deepEqual(settled.diagnostics, []);
assert.deepEqual(plain(settled.visible.finals), {
  stopped: {},
  closed: close,
  remaining,
  rejected: why,
});
assert.equal(settled.data.calls.length, 0);
assert.equal(settled.data.edges.length, 7);
assert.deepEqual(settled.visible.inputs.fix, land.visible.inputs.fix);
assert.ok(
  settled.data.inputs.some(
    ({ name, to, input }) => name === "fix" && to === "landing" && input === "fix",
  ),
);
const screenshot = compileEndings(
  "settle_screenshot",
  source("settle_screenshot"),
  registry,
  screenshotArgs,
  services,
);
assert.deepEqual(screenshot.diagnostics, []);
assert.deepEqual(plain(screenshot.visible.finals), {
  closed: close,
  incomplete: remaining,
  rejected: why,
});
assert.equal(screenshot.data.calls.length, 0);
assert.equal(screenshot.data.edges.length, 5);

// A commit cannot stand in for checked evidence, even with an explicit rename.
const bare = compileLand(
  source("settle_land").replace("@check.verify", "@save.record { evidence: head }"),
);
assert.ok(bare.diagnostics.some((d) => d.code === "edge-does-not-fit"));

// Even when the two failure reports share a final case, the checker requires both.
const omitted = compileLand(source("settle_land").replace(/^@save: rejected.*$/mu, ""));
assert.ok(
  omitted.diagnostics.some(
    (d) => d.code === "event-without-line" && d.message.includes("rejected"),
  ),
);

// Landing's question needs the caller to forward the fix input.
const lostFix = compileLand(source("settle_land").replace(/^inputs fix.*$/mu, ""));
assert.ok(lostFix.diagnostics.some((d) => d.code === "question-without-answer"));
assert.notDeepEqual(lostFix.visible.inputs.fix, land.visible.inputs.fix);

console.log("Both callers compiled, with 7 and 5 ordinary edges.");
console.log("Refused a bare commit, an omitted rejection and a missing fix route.");
