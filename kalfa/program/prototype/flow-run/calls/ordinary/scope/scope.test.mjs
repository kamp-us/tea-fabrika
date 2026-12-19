import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { check } from "../../../data.ts";
import { F } from "../../../declare.ts";
import { parse, resolve } from "../../../parse.ts";
import { compileEndings } from "../../endings/compile.ts";
import { bind, source } from "../binding/bind.mjs";
import { connect, startActor } from "../binding/simulation.mjs";

const read = (file) => readFileSync(new URL(file + ".fab", import.meta.url), "utf8");
const folder = "/packs/fabrika";
const args = { request: "41" };
const request = { kind: "change-request" };
const begin = {
  name: "begin_watch",
  folder,
  args: { request },
  inputs: {},
  events: { ready: { request } },
};
const listener = {
  name: "listener",
  folder,
  args: {},
  inputs: { watch: { request } },
  events: { observed: { request, head: F.commit }, failed: { request, why: F.text } },
};
const history = {
  name: "history",
  folder,
  args: { request },
  inputs: { observe: { request, head: F.commit }, fail: { request, why: F.text } },
  events: {},
};
const child = compileEndings("record_change", read("record_change"), { history }, args, {});
assert.deepEqual(child.diagnostics, []);
const programs = { begin_watch: begin, record_change: { ...child.visible, folder }, listener };
const flow = read("observe");
const trial = (implementation, text = flow) =>
  compileEndings("observe", text, { ...programs, listener: implementation }, args, {});
const codes = (trial) => trial.diagnostics.map((d) => d.code);
const plain = flow.replace(" { request: request }", "");

test("two ordinary parents supply the same child through its inputs", () => {
  const rehearsal = flow.replaceAll("listener", "local_listener");
  const local = {
    ...structuredClone(listener),
    name: "local_listener",
    inputs: { ...listener.inputs, reset: {} },
  };
  const a = trial(listener);
  const b = compileEndings("rehearse", rehearsal, { ...programs, local_listener: local }, args, {});
  assert.deepEqual(a.diagnostics, []);
  assert.deepEqual(b.diagnostics, []);
  assert.deepEqual(a.data.edges, b.data.edges);
  assert.deepEqual(a.visible.needs, []);
  assert.deepEqual(b.visible.needs, []);
  assert.deepEqual(child.visible.needs, []);
  assert.deepEqual(Object.keys(child.visible.args), ["request"]);
  assert.deepEqual(structuredClone(child.visible.inputs), history.inputs);
});

test("three nested scripts can forward observations without passing the actor", () => {
  const project = { changes: {} };
  for (const use of ["", "use @changes\n"]) {
    let current = { ...history, needs: [] };
    for (const name of ["inner", "middle", "record_change"]) {
      const text =
        (name === "inner" ? use : "") + read("record_change").replaceAll("history", current.name);
      const result = compileEndings(name, text, { [current.name]: current }, args, project);
      assert.deepEqual(result.diagnostics, []);
      assert.deepEqual(structuredClone(result.visible.inputs), history.inputs);
      assert.deepEqual(Object.keys(result.visible.args), ["request"]);
      assert.deepEqual(result.visible.needs, use ? ["changes"] : []);
      current = { ...result.visible, folder };
    }
    const result = compileEndings(
      "observe",
      flow,
      { ...programs, record_change: current },
      args,
      {},
    );
    assert.deepEqual(codes(result), use ? ["missing-name"] : []);
  }
});

test("a declared local step does not supply a nested project name", () => {
  const nested = compileEndings(
    "record_change",
    "use @changes\n" + read("record_change"),
    { history },
    args,
    { changes: {} },
  );
  assert.deepEqual(nested.diagnostics, []);
  const registry = { ...programs, record_change: { ...nested.visible, folder } };
  const missing = compileEndings("observe", flow, registry, args, {});
  assert.ok(codes(missing).includes("missing-name"));
  const project = compileEndings("observe", flow, registry, args, { changes: {} });
  assert.deepEqual(project.diagnostics, []);
  assert.deepEqual(project.visible.needs, ["changes"]);
});

test("the project name alone cannot serve as an arrow endpoint in this compiler", () => {
  const text = flow.replace(", listener", "").replace("listener as changes", "use @changes");
  const result = compileEndings("observe", text, programs, args, { changes: {} });
  assert.ok(codes(result).includes("unknown-step"));
});

test("an explicit mapping rejects an empty watch that passes the short arrow", () => {
  const broken = { ...listener, inputs: { watch: {} } };
  const unchecked = trial(broken, plain);
  assert.deepEqual(unchecked.diagnostics, []);
  assert.deepEqual(unchecked.data.edges[0].target.take, {});
  assert.deepEqual(codes(trial(broken)), ["unknown-field"]);
  assert.deepEqual(trial(listener).data.edges[0].target.take, { request: "request" });
});

test("ordinary arrows reject a clock, missing request, wrong head and an unhandled new event", () => {
  const replace = (observed) => ({ ...listener, events: { ...listener.events, observed } });
  const clock = { ...listener, inputs: {}, events: { tick: {} } };
  assert.ok(codes(trial(clock)).includes("unknown-input"));
  assert.deepEqual(codes(trial(replace({ head: F.commit }))), ["edge-does-not-fit"]);
  assert.deepEqual(codes(trial(replace({ request, head: { kind: "branch" } }))), [
    "edge-does-not-fit",
  ]);
  assert.deepEqual(codes(trial({ ...listener, events: { ...listener.events, extra: {} } })), [
    "event-without-line",
  ]);
});

test("a final observation still passes the arrows, even though there can be no second observation", () => {
  const once = { ...listener, finals: { observed: listener.events.observed } };
  assert.deepEqual(trial(once).diagnostics, []);
});

test("sending back into the same opaque requester would create an uncapped path", () => {
  const both = { ...begin, inputs: history.inputs };
  const text = flow
    .replace("record_change --request $request as record", "")
    .replaceAll("@record.", "@start.");
  const result = compileEndings("observe", text, { ...programs, begin_watch: both }, args, {});
  assert.ok(codes(result).includes("loop-without-cap"));
});

test("two existing providers can each be called issues inside the same Tracker script", () => {
  // Counterfactual scopes for the test only. Real Tracker uses one project provider.
  const project = [
    "from /packs/fabrika use github_issues, linear_issues, tracker",
    "summon github_issues --repo sample/project as repo_a",
    "summon linear_issues --team tools as repo_b",
  ].join("\n");
  const a = bind(project + "\nsummon tracker --provider @repo_a as first");
  const b = bind(project + "\nsummon tracker --provider @repo_b as second");
  assert.equal(a.role, "issues");
  assert.equal(b.role, "issues");
  assert.equal(a.binding.kind, "attach");
  assert.equal(b.binding.kind, "attach");
  assert.notEqual(a.binding.id, b.binding.id);
  assert.deepEqual(a.graph.edges, b.graph.edges);
  const live = startActor(a.binding.id, a.actor.program);
  const rehearsal = startActor(b.binding.id, b.actor.program);
  const left = connect(a, "first", live);
  const right = connect(b, "second", rehearsal);
  left.submit({ id: "a", ticket: 7, kind: "assign", member: "Ada" });
  right.submit({ id: "b", ticket: 7, kind: "assign", member: "Noor" });
  assert.equal(left.receive(rehearsal.events[0]), "wrong source");
  assert.equal(right.receive(live.events[0]), "wrong source");
  assert.deepEqual(left.drain(), ["confirm"]);
  assert.deepEqual(right.drain(), ["confirm"]);
  assert.throws(() => connect(b, "first", rehearsal, left.save()), /old binding/);
  left.stop();
  assert.ok(live.alive && rehearsal.alive);
  right.submit({ id: "c", ticket: 7, kind: "close" });
  assert.deepEqual(right.drain(), ["confirm"]);
});

test("the same explicit map works on Tracker's actor argument without its special apply check", () => {
  const { graph, actor } = bind(source("start-github"));
  const role = graph.steps.find((s) => s.name === "issues");
  const updates = graph.steps.find((s) => s.name === "updates");
  const pending = {
    name: updates.program,
    args: {},
    inputs: {},
    events: { pending: actor.declaration.inputs.apply },
  };
  const broken = { ...actor.declaration, args: {}, inputs: { apply: {} } };
  const registry = { [role.program]: broken, [updates.program]: pending };
  function run(line) {
    const script = parse(line);
    const data = resolve({ ...script, steps: [updates, role] }, {}, registry);
    return check(data, registry, { file: false }).map((d) => d.code);
  }
  const edge = "@updates: pending -> @issues.apply";
  assert.deepEqual(run(edge), []);
  assert.deepEqual(run(edge + " { update: update }"), ["unknown-field"]);
});
