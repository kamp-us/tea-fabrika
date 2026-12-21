import assert from "node:assert/strict";
import { test } from "node:test";

import { run } from "./flow.mjs";

const fields = { head: "text" };
const notes = { notes: "text" };
const declaration = (inputs = {}, events = {}, outputs = {}) => ({
  args: {},
  inputs,
  events,
  outputs,
  roles: {},
});
const declarations = {
  worker: declaration({ fix: notes }, { pushed: fields, stuck: { why: "text" } }),
  checker: declaration({ check: fields }, { passed: fields, failed: { why: "text" }, reset: {} }),
};
const step = (name, child = null, args = {}) => ({
  name,
  args,
  child,
  bindings: {},
  summon: false,
});
const target = (kind, name, map = null) => ({ kind, name, map });
const edge = (to, cap = null, line = 1) => ({ line, to, cap });
const cap = (count, otherwise, refill = null) => ({ count, otherwise, refill });
function script(
  name,
  { inputs = {}, outputs = {}, events = {}, forwards = {}, steps = {}, edges = {} },
) {
  return {
    name,
    args: {},
    inputs,
    outputs,
    events,
    roles: {},
    defaults: {},
    forwards,
    steps,
    edges,
  };
}

const inner = script("inner", {
  inputs: { fix: notes },
  events: { pushed: fields, stuck: { why: "text" } },
  forwards: { fix: "worker.fix" },
  steps: { worker: step("worker") },
  edges: {
    "worker.pushed": edge(target("event", "pushed")),
    "worker.stuck": edge(target("event", "stuck")),
  },
});

function landing(onFailure) {
  return script("caller", {
    inputs: { repair: notes },
    outputs: { done: fields, stopped: {} },
    forwards: { repair: "builder.fix" },
    steps: { builder: step("inner", inner), checker: step("checker") },
    edges: {
      "builder.pushed": edge(target("send", "checker.check")),
      "builder.stuck": edge(target("ending", "stopped")),
      "checker.passed": edge(target("ending", "done")),
      "checker.failed": edge(target("send", "builder.fix", { notes: "why" }), onFailure, 17),
      "checker.reset": edge(target("event", "reset")),
    },
    events: { reset: {} },
  });
}

const options = { declarations, runId: "example" };

function handler(failures, calls = []) {
  let fixes = 0;
  let checks = 0;
  return (message) => {
    calls.push(message);
    if (message.name === "worker") {
      if (message.input === "fix") ++fixes;
      return { event: "pushed", data: { head: `head-${fixes}` } };
    }
    if (message.input === "start") return null;
    const fail = failures[checks++];
    if (fail === "reset")
      return [{ event: "reset" }, { event: "failed", data: { why: "same notes" } }];
    if (fail) return { event: "failed", data: { why: "same notes" } };
    return { event: "passed", data: message.data };
  };
}

test("nested ordinary events and forwarded fixes keep the builder running", () => {
  const calls = [];
  const result = run(
    landing(cap(2, target("ending", "stopped"))),
    {},
    handler([true, true], calls),
    options,
  );
  assert.deepEqual(result.ending, { event: "done", data: { head: "head-2" } });
  assert.deepEqual(
    calls.filter((call) => call.input === "fix").map((call) => call.data),
    [{ notes: "same notes" }, { notes: "same notes" }],
  );
  assert.equal(new Set(calls.map((call) => call.id)).size, calls.length);
  assert.equal(calls[0].path, "builder/worker");
  assert.ok(
    result.trace.some((item) => item.script === "caller" && item.line === 17 && item.count === 2),
  );
});

test("cap stops further automatic retries, while per refills on its named event", () => {
  const stop = target("ending", "stopped");
  assert.deepEqual(run(landing(cap(1, stop)), {}, handler([true, true]), options).ending, {
    event: "stopped",
    data: {},
  });
  const result = run(landing(cap(1, stop, "checker.reset")), {}, handler([true, "reset"]), options);
  assert.deepEqual(result.ending, { event: "done", data: { head: "head-2" } });
  assert.deepEqual(result.events, [{ event: "reset", data: {} }]);
});

test("question stops spending its cap, takes the external forwarding input, and does not refill", () => {
  const graph = landing(cap(1, target("question", "builder.fix")));
  const result = run(graph, {}, handler([true, true]), options);
  assert.equal(result.waiting, "repair");
  assert.equal(result.ending, null);
  const answered = run(graph, {}, handler([true, true, true]), {
    ...options,
    messages: [{ input: "repair", data: { notes: "manual" } }],
  });
  assert.equal(answered.waiting, "repair");
  assert.equal(answered.trace.filter((entry) => entry.kind === "question").length, 2);
  assert.throws(
    () =>
      run(graph, {}, handler([true, true]), {
        ...options,
        messages: [{ input: "wrong", data: {} }],
      }),
    /question waits for repair/,
  );
});

test("unexpected payload fields and event names fail before routing", () => {
  const graph = landing(cap(0, target("ending", "stopped")));
  assert.throws(
    () => run(graph, {}, () => ({ event: "unknown" }), options),
    /undeclared input or event/,
  );
  assert.throws(
    () => run(graph, {}, () => ({ event: "pushed", data: { head: "head", extra: true } }), options),
    /unexpected extra/,
  );
});

test("nested question is answered through both forwarding declarations", () => {
  const questioner = script("questioner", {
    inputs: { fix: notes },
    outputs: { done: fields },
    forwards: { fix: "worker.fix" },
    steps: { worker: step("worker") },
    edges: {
      "worker.stuck": edge(target("question", "worker.fix")),
      "worker.pushed": edge(target("ending", "done")),
    },
  });
  const outer = script("outer", {
    inputs: { answer: notes },
    outputs: { done: fields },
    forwards: { answer: "child.fix" },
    steps: { child: step("questioner", questioner) },
    edges: { "child.done": edge(target("ending", "done")) },
  });
  const invoke = ({ input, data }) =>
    input === "start"
      ? { event: "stuck", data: { why: "need a choice" } }
      : { event: "pushed", data: { head: data.notes } };
  assert.equal(run(outer, {}, invoke, options).waiting, "answer");
  const result = run(outer, {}, invoke, {
    ...options,
    messages: [{ input: "answer", data: { notes: "chosen" } }],
  });
  assert.deepEqual(result.ending, { event: "done", data: { head: "chosen" } });
});

test("invalid arguments fail before invoking any native actor", () => {
  const graph = {
    ...script("args", { steps: { worker: step("worker", null, { ticket: "$ticket" }) } }),
    args: { ticket: "ticket", by: "agent", age: "duration" },
    defaults: { age: "@config.age" },
  };
  const typedWorker = { ...declarations.worker, args: { ticket: "ticket" } };
  const config = {
    declarations: { worker: typedWorker },
    settings: { "@config.age": "5 minutes" },
  };
  const invoke = () => assert.fail("invalid args started a worker");
  assert.throws(() => run(graph, { ticket: 0, by: "@forge" }, invoke, config), /invalid ticket/);
  assert.throws(() => run(graph, { ticket: 7, by: "forge" }, invoke, config), /invalid by/);
  assert.throws(
    () => run(graph, { ticket: 7, by: "@forge", age: "5mni" }, invoke, config),
    /invalid age/,
  );
  assert.throws(
    () => run(graph, { ticket: 7, by: "@forge", extra: 1 }, invoke, config),
    /unexpected extra/,
  );
  assert.throws(() => run(graph, { ticket: 7 }, invoke, config), /missing by/);
  const calls = [];
  run(
    graph,
    { ticket: 7, by: "@forge" },
    (call) => {
      calls.push(call);
    },
    config,
  );
  assert.deepEqual(calls[0].args, { ticket: 7 });
});

test("an interrupted native call carries the preceding trace and exact invocation", () => {
  const graph = landing(cap(2, target("ending", "stopped")));
  assert.throws(
    () =>
      run(
        graph,
        {},
        (message) => {
          if (message.input === "check") throw new Error("unknown outcome");
          return message.name === "worker" ? { event: "pushed", data: { head: "first" } } : null;
        },
        options,
      ),
    (error) =>
      error.message.includes("unknown outcome") &&
      error.pending.input === "check" &&
      error.pending.data.head === "first" &&
      error.trace.some((entry) => entry.source === "builder.pushed"),
  );
});

test("a script borrows the selected actor and receives only its own forwarded result", () => {
  const provider = declaration({ apply: fields }, { synced: fields });
  const sync = {
    ...script("sync", {
      outputs: { done: fields },
      steps: { worker: step("worker") },
      edges: {
        "worker.pushed": edge(target("send", "provider.apply")),
        "provider.synced": edge(target("ending", "done")),
      },
    }),
    roles: { provider },
  };
  const outer = script("outer", {
    outputs: { done: fields },
    steps: {
      board: step("board"),
      tracker: { ...step("sync", sync), bindings: { provider: "board" } },
    },
    edges: { "tracker.done": edge(target("ending", "done")) },
  });
  const calls = [];
  const result = run(
    outer,
    {},
    (message) => {
      calls.push(message);
      if (message.name === "worker") return { event: "pushed", data: { head: "one" } };
      if (message.input === "apply") return { event: "synced", data: message.data };
    },
    { declarations: { ...declarations, board: provider } },
  );
  assert.deepEqual(result.ending, { event: "done", data: { head: "one" } });
  assert.equal(calls.find((call) => call.input === "apply").path, "board");
});

test("two waiting results can stop a requested review before a paid handler is called", () => {
  // These two sources are already in saved order. This trial has no remote reader.
  const checks = {
    ci: declaration({}, { passed: fields }),
    docs: declaration({}, { canceled: {} }),
    reviewer: declaration({ check: fields }, { approved: fields }),
  };
  function evaluate(first, cancel) {
    const names = first === "ci" ? ["ci", "docs"] : ["docs", "ci"];
    const flow = script("checks", {
      steps: Object.fromEntries([...names, "reviewer"].map((key) => [key, step(key)])),
      outputs: { done: fields, stopped: {} },
      events: { skipped: {} },
      edges: {
        "ci.passed": edge(target("send", "reviewer.check")),
        "docs.canceled": edge(
          cancel === "notice" ? target("event", "skipped") : target("ending", "stopped"),
        ),
        "reviewer.approved": edge(target("ending", "done")),
      },
    });
    let reviews = 0;
    const result = run(
      flow,
      {},
      ({ name, input, data }) => {
        if (name === "ci") return { event: "passed", data: { head: "c12" } };
        if (name === "docs" && cancel !== "quiet") return { event: "canceled", data: {} };
        if (name === "reviewer" && input === "check") {
          reviews++;
          return { event: "approved", data };
        }
      },
      { declarations: checks },
    );
    return [result.trace.map((item) => item.source), result.ending.event, reviews];
  }
  assert.deepEqual(evaluate("docs", "stop"), [["docs.canceled"], "stopped", 0]);
  assert.deepEqual(evaluate("ci", "stop"), [["ci.passed", "docs.canceled"], "stopped", 0]);
  assert.deepEqual(evaluate("ci", "notice"), [
    ["ci.passed", "docs.canceled", "reviewer.approved"],
    "done",
    1,
  ]);
  assert.deepEqual(evaluate("ci", "quiet"), [["ci.passed", "reviewer.approved"], "done", 1]);
});
