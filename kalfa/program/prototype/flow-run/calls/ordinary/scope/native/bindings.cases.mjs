// Node 26.13.0, from this directory: node --test bindings.cases.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { resolve, runner } from "./bindings.mjs";

const watch = { operation: "watch", fields: { request: "number" } };
const reviews = { operation: "watch_reviews", fields: { request: "number" } };
const broad = { operation: "watch", fields: { request: "number", all: "boolean" } };
const fix = { operation: "fix", fields: { notes: "string" } };
const actors = new Map([
  ["G", [watch, reviews, broad]], // GitHub
  ["S", [watch, reviews, broad]], // sandbox
  ["D", [watch, reviews, broad]], // an unrelated local step
  ["T", [fix, watch]], // t7
]);
const project = { changes: "G", audit: "G" };
const trial = { supply: { changes: "S" }, uses: { changes: watch } };
const ada = ["Ada"];
const all = { permission: true, listed: true, bound: true };
const none = { permission: false, listed: false, bound: false };
const wrongUse = { permission: true, listed: true, bound: false };
const send = (via, target, operation = "watch", fields = { request: 41 }) => ({
  via,
  target,
  operation,
  fields,
});

test("the supplied actor must support each use before opening a step", () => {
  const live = new Map(actors).set("S", [reviews]);
  assert.throws(() => resolve(live, project, trial), /changes.watch/);
  assert.throws(
    () => resolve(actors, project, { ...trial, supply: { changes: "gone" } }),
    /changes.watch/,
  );
  assert.throws(() => resolve(actors, project, {}), /missing requirements/);
  assert.equal(resolve(actors, {}, { uses: {} })[0].size, 0);
  assert.equal(resolve(actors, {}, trial)[0].get("changes").target, "S");
});

test("Ada may use both listeners. The trial supplied only the sandbox", () => {
  const host = runner(actors, () => true);
  const [plan] = resolve(actors, project, trial);
  const step = host.open(plan, ada);
  const ref = step.uses.changes;
  assert.deepEqual(host.compare(step, send(ref, "S")), all);
  for (const via of ["@github", "changes", ref]) {
    assert.deepEqual(host.compare(step, send(via, "G")), { ...none, permission: true });
  }
  assert.deepEqual(host.compare(step, send("changes", "S")), wrongUse);
  assert.deepEqual(host.compare(step, send(ref, "S", "watch_reviews")), wrongUse);
  assert.deepEqual(
    host.compare(step, send(ref, "S", "watch", { request: 41, all: true })),
    wrongUse,
  );
  assert.deepEqual(host.compare(step, send(ref, "S", "watch", { request: "41" })), none);
});

test("two uses of one actor do not pool their operations", () => {
  const host = runner(actors, () => true);
  const [plan] = resolve(actors, project, { uses: { changes: watch, audit: reviews } });
  const step = host.open(plan, ada);
  assert.deepEqual(host.compare(step, send(step.uses.audit, "G", "watch_reviews")), all);
  assert.deepEqual(host.compare(step, send(step.uses.changes, "G", "watch_reviews")), wrongUse);
  assert.deepEqual(host.compare(step, send(step.uses.audit, "G")), wrongUse);
});

test("a checked @t7 fix keeps this input's choice. Text and copied fields carry no such choice", () => {
  const host = runner(actors, () => true);
  const [plan] = resolve(actors, project, trial);
  const notes = { notes: "rename the flag" };
  const line = host.read("T", "fix", notes);
  const step = host.open(plan, ada, line);
  const forwarded = send(step.recipient, "T", "fix", { ...notes });
  assert.deepEqual(host.compare(step, forwarded), all);
  assert.deepEqual(host.compare(step, send(step.recipient, "T")), wrongUse);
  assert.deepEqual(host.compare(step, send(step.recipient, "S")), wrongUse);
  assert.deepEqual(host.compare(step, { ...forwarded, via: step.uses.changes }), wrongUse);
  assert.deepEqual(host.compare(step, { ...forwarded, fields: { notes: "other" } }), wrongUse);
  const next = host.open(plan, ada, host.read("T", "fix", notes));
  assert.deepEqual(host.compare(next, forwarded), wrongUse);
  for (const data of ["@t7 fix", structuredClone(line), line]) {
    const ordinary = host.open(plan, ada, data);
    assert.equal(ordinary.recipient, undefined);
    assert.equal(host.compare(ordinary, { ...forwarded, via: data }).bound, false);
  }
});

test("a correct reference never grants permission to a second sender", () => {
  const host = runner(actors, (sender) => sender === "Ada");
  const [plan] = resolve(actors, project, trial);
  const step = host.open(plan, ["Ada", "Scout"], host.read("T", "fix", { notes: "fix" }));
  assert.deepEqual(host.compare(step, send(step.uses.changes, "S")), none);
  assert.deepEqual(host.compare(step, send(step.recipient, "T", "fix", { notes: "fix" })), none);
});

test("limit: another legitimate reference can send the wrong work", () => {
  const host = runner(actors, () => true);
  const [plan] = resolve(actors, project, { ...trial, uses: { changes: watch, audit: watch } });
  const step = host.open(plan, ada);
  const { changes, audit } = step.uses;
  assert.deepEqual(host.compare(step, send(changes, "G")), wrongUse);
  const expected = new Map([
    [41, "S"],
    [42, "G"],
  ]); // known independently to the caller
  const audit41 = send(audit, "G");
  for (const packet of [send(changes, "S"), send(audit, "G", "watch", { request: 42 })]) {
    assert.deepEqual(host.compare(step, packet), all);
    assert.equal(packet.target, expected.get(packet.fields.request));
  }
  for (const packet of [audit41, send(changes, "S", "watch", { request: 42 })]) {
    assert.deepEqual(host.compare(step, packet), all);
    assert.notEqual(packet.target, expected.get(packet.fields.request));
  }
  // Same command, now genuinely requested as an audit of 41. Nothing in the
  // command could tell the host whether the handler meant trial or audit.
  expected.set(41, "G");
  assert.deepEqual(host.compare(step, audit41), all);
  assert.equal(audit41.target, expected.get(audit41.fields.request));

  // Hold the command fixed and change which references the runner issues.
  const [trialOnly, auditOnly] = resolve(actors, project, {
    children: [trial, { uses: { audit: watch } }],
  }).map((use) => host.open(use, ada));
  const separate = send(auditOnly.uses.audit, "G");
  assert.deepEqual(host.compare(auditOnly, separate), all);
  assert.deepEqual(host.compare(trialOnly, separate), { ...none, permission: true });
  assert.deepEqual(host.compare(trialOnly, send(trialOnly.uses.changes, "S")), all);
  // Separate calls fix the listener. They still allow the wrong request number.
  const wrongRequest = send(trialOnly.uses.changes, "S", "watch", { request: 42 });
  assert.deepEqual(host.compare(trialOnly, wrongRequest), all);
});

test("one checked caller input can also open the second route", () => {
  const host = runner(actors, () => true);
  const [plan] = resolve(actors, project, trial);
  const step = host.open(plan, ada, host.read("G", "watch", { request: 41 }));
  assert.deepEqual(host.compare(step, send(step.uses.changes, "G")), wrongUse);
  assert.deepEqual(host.compare(step, send(step.recipient, "G")), all);
  assert.deepEqual(
    host.compare(step, send(step.recipient, "G", "watch", { request: 42 })),
    wrongUse,
  );
});

test("limit: even a correctly addressed report can name the wrong commit", () => {
  const report = { operation: "observed", fields: { request: "number", head: "string" } };
  const live = new Map(actors).set("C", [report]);
  const host = runner(live, () => true);
  const [plan] = resolve(live, { consumer: "C" }, { uses: { consumer: report } });
  const step = host.open(plan, ada);
  const observed = { request: 41, head: "c11" }; // independent fixture observation
  const honest = send(step.uses.consumer, "C", "observed", { ...observed });
  const falseReport = send(step.uses.consumer, "C", "observed", { request: 41, head: "c12" });
  assert.deepEqual(host.compare(step, honest), all);
  assert.deepEqual(host.compare(step, falseReport), all);
  assert.deepEqual(honest.fields, observed);
  assert.notDeepEqual(falseReport.fields, observed);
});

// Two parent calls with two leaves each. Every call independently inherits
// or supplies S or G. An unrelated local step named changes is always present.
const choices = [undefined, "S", "G"];
const supply = (id) => (id ? { changes: id } : {});
const leaf = (id) => ({ supply: supply(id), uses: { changes: watch, audit: reviews } });
const pairs = (xs, ys) => xs.flatMap((x) => ys.map((y) => [x, y]));
const parents = [];
for (const parent of choices) {
  for (const [left, right] of pairs(choices, choices)) {
    parents.push({
      call: {
        supply: supply(parent),
        locals: { changes: "D" },
        children: [leaf(left), leaf(right)],
      },
      // Independent rule, from the leaf back up to the project.
      expected: [left ?? parent ?? "G", right ?? parent ?? "G"],
    });
  }
}

test("all six call sites, four leaves, another run and every packet in the fixture", (t) => {
  const host = runner(actors, () => true);
  const good = { request: 41 };
  const bodies = [good, { request: 41, all: true }, { request: "41" }, {}];
  const counts = { attempted: 0, permission: 0, listed: 0, bound: 0 };
  const messages = pairs(["watch", "watch_reviews"], bodies);
  for (const [a, b] of pairs(parents, parents)) {
    const plan = resolve(actors, project, { children: [a.call, b.call] });
    const steps = plan.map((use) => host.open(use, ada));
    const expected = [...a.expected, ...b.expected];
    for (const [i, step] of steps.entries()) {
      const { changes, audit } = step.uses;
      const sibling = steps[i ^ 1].uses.changes;
      const cousin = steps[i ^ 2].uses.changes;
      const other = host.open(plan[i], ada).uses.changes;
      const refs = [changes, audit, sibling, cousin, other, structuredClone(changes), "changes"];
      for (const [via, target] of pairs(refs, ["G", "S", "D"])) {
        for (const [op, body] of messages) {
          // Exactly two allowed packets per leaf, listed by hand.
          const legal =
            body === good &&
            ((via === changes && target === expected[i] && op === "watch") ||
              (via === audit && target === "G" && op === "watch_reviews"));
          const result = host.compare(step, send(via, target, op, body));
          const supported = body === good || (body === bodies[1] && op === "watch");
          assert.equal(result.permission, supported);
          assert.equal(result.listed, supported && (target === "G" || target === expected[i]));
          assert.equal(result.bound, legal);
          counts.attempted++;
          if (result.permission) counts.permission++;
          if (result.listed) counts.listed++;
          if (result.bound) counts.bound++;
        }
      }
    }
  }
  assert.equal(counts.attempted, 3 ** 6 * 4 * 7 * 3 * 2 * 4);
  assert.equal(counts.bound, 3 ** 6 * 4 * 2);
  t.diagnostic(JSON.stringify(counts));
});
