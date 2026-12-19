// Proposal only. Compare two independent ways to interpret an explicit binding
// on a child start. No fabsh grammar or runtime changes.
import assert from "node:assert/strict";
import { test } from "node:test";

const role = "changes";
const leaf = { uses: [role] };
const child = (body, bindings = []) => ({ body, bindings });
const step = (body, name) => child(body, name ? [[role, name]] : []);
const middle = (next, locals = {}) => ({ locals, children: { next } });
const has = (obj, key) => Object.hasOwn(obj, key);

// Start at the consumer. A child reports each unbound use together with
// where it occurs. A parent can discharge one at the exact call site.
function link(body, project) {
  function collect({ uses = [], locals = {}, children = {} }, path) {
    const needs = uses.map((key) => {
      if (has(locals, key)) throw Error("ambiguous local use");
      return { key, path };
    });
    for (const [label, entry] of Object.entries(children)) {
      const pending = collect(entry.body, path + "/" + label);
      const seen = new Set();
      for (const [key, name] of entry.bindings) {
        if (seen.has(key)) throw Error("duplicate binding");
        seen.add(key);
        if (!has(locals, name)) throw Error("unknown local actor");
        const matches = pending.filter((use) => use.key === key && use.id === undefined);
        if (matches.length === 0) throw Error("unused binding");
        for (const use of matches) use.id = locals[name];
      }
      needs.push(...pending);
    }
    return needs;
  }
  return collect(body, "root").map(({ path, key, id }) => {
    if (id === undefined && !has(project, key)) throw Error("missing project name");
    return { path, key, id: id ?? project[key] };
  });
}

// A separate top-down reference for valid trees. Each child sees a copy
// of its parent's environment. Its ordinary locals never enter that copy.
function reference(body, env, path = "root") {
  const result = (body.uses ?? []).map((key) => ({ path, key, id: env[key] }));
  for (const [label, entry] of Object.entries(body.children ?? {})) {
    const inner = { ...env };
    for (const [key, name] of entry.bindings) inner[key] = body.locals[name];
    result.push(...reference(entry.body, inner, path + "/" + label));
  }
  return result;
}

const project = { changes: "live" };
const branch = middle(step(middle(step(leaf))), { changes: "unrelated" });
const root = {
  locals: { sandbox: "test" },
  children: { rehearsal: step(branch, "sandbox"), normal: step(branch) },
};

test("only the selected subtree changes, even when an intermediate step has the same name", () => {
  assert.deepEqual(link(root, project), [
    { path: "root/rehearsal/next/next", key: role, id: "test" },
    { path: "root/normal/next/next", key: role, id: "live" },
  ]);
  const rehearsal = middle(step(branch, "sandbox"), root.locals);
  assert.equal(link(rehearsal, {})[0].id, "test");
  assert.throws(() => link(root, {}), /missing project/);
});

test("each binding must supply an actual use, with one source and no local ambiguity", () => {
  const wrap = (body, bindings) => middle(child(body, bindings), root.locals);
  const binding = [role, "sandbox"];
  assert.throws(() => link(wrap(leaf, [binding, binding]), project), /duplicate/);
  assert.throws(() => link(wrap(leaf, [[role, "typo"]]), project), /unknown local/);
  assert.throws(() => link(wrap(leaf, [["typo", "sandbox"]]), project), /unused/);
  assert.throws(
    () => link(wrap({ ...leaf, locals: { changes: "x" } }, [binding]), project),
    /ambiguous/,
  );
  const alreadyBound = middle(step(leaf, "sandbox"), root.locals);
  assert.throws(() => link(wrap(alreadyBound, [binding]), project), /unused/);
});

test("two independent resolutions agree on all masks of four nested calls and ordinary locals", () => {
  // A sibling at every level also consumes the role. Each override therefore
  // has a consumer, even if the next level overrides again.
  for (let bindings = 0; bindings < 16; bindings++) {
    for (let names = 0; names < 16; names++) {
      let body = leaf;
      for (let i = 0; i < 4; i++) {
        const ordinary = names & (1 << i) ? { changes: "private-" + i } : {};
        body = {
          locals: { ...ordinary, source: "actor-" + i },
          children: {
            next: step(body, bindings & (1 << i) ? "source" : undefined),
            peer: step(leaf),
          },
        };
      }
      assert.deepEqual(link(body, project), reference(body, project));
    }
  }
});

function resume(saved, actors) {
  return saved.map(({ id }) => {
    const actor = actors.get(id);
    if (!actor) return "ended";
    if (!actor.permitted) return "denied";
    if (!actor.compatible) return "incompatible";
    if (!actor.ready) return "waiting";
    return actor.pid;
  });
}

test("resume uses the original id even if the name has a healthy replacement", () => {
  const saved = JSON.parse(JSON.stringify(link(root, project)));
  const healthy = { permitted: true, compatible: true, ready: true };
  const actors = new Map([
    ["live", { ...healthy, pid: 1 }],
    ["test", { ...healthy, pid: 2 }],
    ["replacement", { ...healthy, pid: 3 }],
  ]);
  const fresh = link({ ...root, locals: { sandbox: "replacement" } }, project);
  assert.deepEqual(resume(fresh, actors), [3, 1]);
  for (const [changes, result] of [
    [{ ready: false }, "waiting"],
    [{ permitted: false }, "denied"],
    [{ compatible: false }, "incompatible"],
    [{ pid: 4 }, 4],
  ]) {
    actors.set("test", { ...healthy, ...changes });
    assert.deepEqual(resume(saved, actors), [result, 1]);
  }
  actors.delete("test");
  assert.deepEqual(resume(saved, actors), ["ended", 1]);
});
