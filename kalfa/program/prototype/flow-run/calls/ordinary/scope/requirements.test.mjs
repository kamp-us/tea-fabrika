// Which part of a script can be forgotten when its implementation is hidden?
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { check } from "../../../data.ts";
import { F } from "../../../declare.ts";
import { parse, resolve } from "../../../parse.ts";
import { compileEndings } from "../../endings/compile.ts";

const folder = "/packs/fabrika";
const request = { kind: "change-request" };
const ready = { request };
const observed = { request, head: F.commit };
const failed = { request, why: F.text };
const begin = { name: "begin_watch", folder, args: ready, inputs: {}, events: { ready } };
const record = {
  name: "record_change",
  folder,
  args: ready,
  inputs: { observe: observed, fail: failed },
  events: {},
};
const roles = { begin_watch: begin, record_change: record };
const listener = {
  name: "listener",
  folder,
  args: {},
  inputs: { watch: ready },
  events: { observed, failed },
};
const reviews = { ...listener, inputs: { watch_reviews: ready } };
const both = { ...listener, inputs: { ...listener.inputs, ...reviews.inputs } };
const args = { request: "41" };
const read = (file) => readFileSync(new URL(file, import.meta.url), "utf8");

// Bind a concrete provider in the existing owned-step fixture. Only the
// operation inside the script varies. No new syntax is parsed.
function version(operation, implementation, extra = {}) {
  const text = read("observe.fab").replace("@changes.watch ", "@changes." + operation + " ");
  const registry = { ...roles, ...extra, listener: implementation };
  const compiled = compileEndings("observe", text, registry, args, {});
  assert.deepEqual(compiled.diagnostics, []);
  // Keep the checked uses, including mappings as written, independently
  // of the initial provider. Use the existing parser and checker again
  // with the actual provider. This example retains the graph for clarity.
  const { visible } = compiled;
  return {
    visible,
    requirements: [
      { key: "changes", path: "observe", script: parse(text), roles: { ...roles, ...extra } },
    ],
  };
}

const serialize = (x) => JSON.parse(JSON.stringify(x));
const namesOnly = ({ visible, requirements }) =>
  serialize({ ...visible, needs: [...new Set(requirements.map((need) => need.key))] });
const wrap = (name, children) => ({
  requirements: children.flatMap(({ requirements }) => {
    if (!Array.isArray(requirements)) throw Error("unknown requirements");
    return requirements.map((need) => ({ ...need, path: name + "/" + need.path }));
  }),
});

// A stand-in for checking a supplied actor. No subtyping algorithm or
// provider-specific check for watch, watch_reviews or the request field.
function errors({ requirements }, bindings) {
  if (!Array.isArray(requirements)) throw Error("unknown requirements");
  return requirements.flatMap(({ key, path, script, roles }) => {
    const actor = bindings[key];
    if (!actor) return [path + ": missing " + key];
    const programs = { ...roles, listener: { ...actor, args: {} } };
    const data = resolve(script, args, programs);
    const findings = check(data, programs, { file: true }).map((d) => path + ": " + d.code);
    // Both readers need repeated observations. This is an explicit fixture
    // assumption. The existing arrow checks cannot infer it on their own.
    if (Object.keys(actor.finals ?? {}).length) findings.push(path + ": needs a continuing actor");
    return findings;
  });
}

const a = version("watch", listener);
const b = version("watch_reviews", reviews);
const bound = { changes: listener };

test("two valid scripts can have identical declarations and names but require different inputs", () => {
  assert.deepEqual(namesOnly(a), namesOnly(b));
  assert.deepEqual(errors(a, bound), []);
  assert.deepEqual(errors(b, bound), ["observe: unknown-input"]);
  assert.deepEqual(errors(b, { changes: reviews }), []);
});

test("retaining only the operation name also loses the type of a field", () => {
  const branch = { ...observed, head: { kind: "branch" } };
  const other = version(
    "watch",
    { ...listener, events: { observed: branch, failed } },
    {
      record_change: { ...record, inputs: { observe: branch, fail: failed } },
    },
  );
  assert.deepEqual(namesOnly(a), namesOnly(other));
  assert.deepEqual(errors(serialize(other), bound), ["observe: edge-does-not-fit"]);
});

test("all users of one name must fit the same actor, in either order, across a JSON round trip", () => {
  const pushes = wrap("pushes", [a]);
  const reviewsOnly = wrap("reviews", [b]);
  for (const pair of [
    [pushes, reviewsOnly],
    [reviewsOnly, pushes],
  ]) {
    const tree = serialize(wrap("land", [wrap("build", pair)]));
    assert.deepEqual(errors(tree, { changes: both }), []);
    assert.deepEqual(errors(tree, bound), ["land/build/reviews/observe: unknown-input"]);
    assert.deepEqual(errors(tree, { changes: reviews }), [
      "land/build/pushes/observe: unknown-input",
    ]);
  }
});

test("an absent requirement list differs from an explicit empty list", () => {
  assert.throws(() => wrap("land", [a.visible]), /unknown requirements/);
  assert.deepEqual(errors(wrap("standalone", [{ requirements: [] }]), {}), []);
});

test("a shape check alone misses the loss of a continuing source", () => {
  const once = { ...listener, finals: { observed } };
  assert.deepEqual(version("watch", once).visible, a.visible);
  assert.deepEqual(errors(a, { changes: once }), ["observe: needs a continuing actor"]);
});

// Test just one explicit binding, before the parent combines its children.
function supply(child, key, actor) {
  const matched = child.requirements.filter((use) => use.key === key);
  assert.ok(matched.length, "unused binding");
  const failures = errors({ requirements: matched }, { [key]: actor });
  if (failures.length) throw Error(failures.join(", "));
  return { requirements: child.requirements.filter((use) => use.key !== key) };
}

test("one override cannot hide a sibling requirement or fall back after a failed check", () => {
  const trial = supply(wrap("trial", [a]), "changes", listener);
  assert.deepEqual(errors(trial, {}), []);
  const parent = wrap("root", [trial, wrap("normal", [b])]);
  assert.deepEqual(errors(parent, {}), ["root/normal/observe: missing changes"]);
  assert.deepEqual(errors(parent, { changes: reviews }), []);
  assert.throws(() => supply(wrap("trial", [a, b]), "changes", listener), /unknown-input/);
});
