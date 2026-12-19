// Throwaway. Run in a second process so no implementation or live schema can leak in.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { compileEndings } from "../endings/compile.ts";
import { read } from "./read.ts";
const load = (name: string) =>
  readFileSync(new URL("../" + name + ".fab", import.meta.url), "utf8");
const json = JSON.stringify;
const raw = JSON.parse(readFileSync(0, "utf8"));
const normal = read(json(raw.build));
const stronger = read(json(raw.withPromise));
const tracker = read(json(raw.tracker));
const services = { tracker: { read: tracker.call("read") }, github: {} };
assert.deepEqual(Object.keys(services.tracker.read.replies), ["found", "missing"]);
assert.deepEqual(Object.keys(stronger.call("fix").replies), ["pushed", "stuck"]);
assert.throws(() => normal.call("fix"), /no reply promise/);
assert.deepEqual(normal.declaration, stronger.declaration);
console.log("Named read sees found and missing. The unrelated closed event stays out.");
console.log("An ordinary fix needs no promise. A caller requiring one can tell the difference.");
const reader = load("endings/read_ticket");
const checkReader = (text: string) =>
  compileEndings("read_ticket", text, {}, { ticket: "7" }, services);
assert.deepEqual(checkReader(reader).diagnostics, []);
assert.ok(
  checkReader(
    reader.replace(/^@request:\s*missing.*$/m, "").replace(/^\s*missing\s*\{ why \} *$/m, ""),
  ).diagnostics.some((d) => d.code === "reply-without-line"),
);
const { registry, landArgs } = raw;
assert.ok(!Object.hasOwn(registry, "build"));
const nested = load("replies/build");
const runChild = (source: string) =>
  compileEndings("build", source, registry, { ticket: "7", by: "@scout" }, services);
const child = runChild(nested);
assert.deepEqual(child.diagnostics, []);
assert.equal(child.data.edges.length, 10);
const opposite = nested.replace(
  /^(@tracker read .*?)\n(research .*?)\n(implement .*?)\n(verify .*?)\n(push .*?)$/m,
  "$5\n$4\n$3\n$2\n$1",
);
assert.notEqual(opposite, nested);
const reversed = runChild(opposite);
assert.deepEqual(reversed.diagnostics, []);
assert.deepEqual(reversed.visible, child.visible);
const explicit = nested.replace("args   --ticket", "args   --ticket push.ticket");
assert.notEqual(explicit, nested);
const pinned = runChild(explicit);
assert.deepEqual(pinned.diagnostics, []);
assert.deepEqual(pinned.visible, child.visible);
console.log(
  "Nested build checked from independent JSON",
  child.data.edges.length,
  "edges. Inferred or explicit ticket, either order.",
);
const conflict = structuredClone(registry);
conflict.push.args.ticket = { kind: "agent" };
for (const source of [nested, opposite]) {
  const bad = compileEndings("build", source, conflict, { ticket: "7", by: "@scout" }, services);
  assert.ok(bad.diagnostics.some((d) => d.code === "arg-inference-conflict"));
}
const branch = structuredClone(raw.build);
branch.events.pushed.head.kind = "git.branch";
for (const file of ["land", "try_once"]) {
  const run = (build: typeof normal.declaration | typeof child.visible, catalog = registry) =>
    compileEndings(
      file,
      load("replies/" + file),
      { ...catalog, build: { ...build, folder: "/packs/fabrika" } },
      file === "land" ? landArgs : { ticket: "7", builder: "@scout" },
      services,
    );
  const actual = run(normal.declaration);
  assert.deepEqual(actual.diagnostics, []);
  assert.deepEqual(actual, run(stronger.declaration));
  // Compare values after transport. JS dictionary prototypes are local.
  assert.deepEqual(JSON.parse(json(actual)), JSON.parse(json(run(child.visible))));
  assert.equal(actual.data.edges.length, file === "land" ? 12 : 5);
  assert.equal(actual.questions.length, file === "land" ? 1 : 0);
  const rejected = run(read(json(branch)).declaration);
  assert.ok(rejected.diagnostics.some((d) => d.code === "edge-does-not-fit"));
  const wrongCI = structuredClone(registry);
  wrongCI.ci.inputs.check.head.kind = "branch";
  assert.ok(
    run(normal.declaration, wrongCI).diagnostics.some((d) => d.code === "edge-does-not-fit"),
  );
  console.log(
    file,
    actual.data.edges.length,
    "edges",
    actual.questions.length,
    actual.questions.length === 1 ? "question." : "questions.",
    "A branch for a commit was refused on either side.",
  );
}
const restricted = structuredClone(raw.build);
restricted.events.pushed.head.schema.pattern = "^[0-9a-f]{40}$";
assert.throws(() => read(json(restricted)), /unrecognized type or schema/);
const lost = structuredClone(raw.build);
delete lost.events.pushed.head.kind;
assert.throws(() => read(json(lost)));
const bad = structuredClone(raw.tracker);
bad.inputs.read.replies.push("typo");
assert.throws(() => read(json(bad)), /unknown reply/);
bad.inputs.read.replies = ["found", "found"];
assert.throws(() => read(json(bad)), /repeated reply/);
delete bad.inputs.read.replies;
assert.throws(() => read(json(bad)).call("read"), /no reply promise/);
console.log(
  "Rejected erased types, changed constraints, and unknown, repeated or missing reply promises.",
);
