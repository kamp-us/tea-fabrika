import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { F } from "../../declare.ts";
import { compileEndings, projectOutput } from "../endings/compile.ts";

// Local fixtures for the proposed /bin/deploy contract. They never call a host.
const why = F.text;
const blockers = { kind: "blockers" };
const deploy = {
  name: "deploy",
  folder: "/bin",
  args: { candidate: F.text },
  inputs: { decide: { choice: { kind: "planDecision" } }, wait: { blockers } },
  events: {
    conflict: { why, blockers },
    planned: { why, plan: { kind: "plan" } },
    stopped: { why },
    submitted: { request: { kind: "request" } },
  },
};
const extended = {
  ...deploy,
  inputs: { ...deploy.inputs, drain: { choice: { kind: "drainDecision" } } },
};
const read = (name) => readFileSync(new URL(name + ".fab", import.meta.url), "utf8");
const check = (text, program) =>
  compileEndings("policy", text, { deploy: program }, { candidate: "releaseB" }, {});
const refuse = check(read("refuse"), deploy);
const wait = check(read("wait"), deploy);
const unsupported = check(read("rollout"), deploy);
const rollout = check(read("rollout"), extended);
for (const [name, policy] of Object.entries({ refuse, wait, rollout })) {
  assert.deepEqual(policy.diagnostics, []);
  assert.equal(policy.data.edges.length, 4);
  assert.deepEqual(Object.keys(policy.visible.finals).sort(), ["blocked", "submitted"]);
  const edge = (event) => policy.data.edges.find((e) => e.event === event);
  assert.deepEqual(projectOutput(edge("submitted").target, { request: "req7" }), {
    event: "submitted",
    final: true,
    payload: { request: "req7" },
  });
  const causes = [edge("stopped").target, edge("planned").cap.exhausted];
  const conflict = edge("conflict");
  causes.push(conflict.cap ? conflict.cap.exhausted : conflict.target);
  for (const target of causes) {
    assert.deepEqual(projectOutput(target, { why: "reason", extra: "extra" }), {
      event: "blocked",
      final: true,
      payload: { why: "reason" },
    });
  }
  assert.equal(edge("planned").cap.max, 1);
  if (conflict.cap) assert.equal(conflict.cap.max, 1);
  assert.deepEqual(
    policy.questions.map((q) => [q.target.input, q.routes.map((r) => r.name)]),
    name === "rollout"
      ? [
          ["drain", ["drain"]],
          ["decide", ["decide"]],
        ]
      : [["decide", ["decide"]]],
  );
  console.log(name + ".fab: 4 checked edges, all output fields and question routes fit");
}
assert.equal(wait.data.edges[0].target.input, "wait");
assert.equal(wait.data.edges[0].target.take.blockers, "blockers");
assert(
  unsupported.diagnostics.some((d) => d.code === "unknown-input" && d.message.includes("drain")),
);
console.log("rollout without drain in the deployment contract: rejected as unknown-input");
for (const which of ["drain", "decide"]) {
  const result = check(
    read("rollout").replace(
      /inputs drain  change.drain\n       decide change.decide/,
      which === "drain" ? "inputs decide change.decide" : "inputs drain change.drain",
    ),
    extended,
  );
  assert(result.diagnostics.some((d) => d.code === "question-without-answer"));
  console.log("missing public " + which + " route: rejected as question-without-answer");
}
const noReason = check(read("rollout"), {
  ...extended,
  events: { ...extended.events, conflict: { blockers } },
});
assert(noReason.diagnostics.length > 0);
console.log("conflict without why: rejected (" + noReason.diagnostics[0].code + ")");
console.log("Static checks only. No listener, Ledger or release handler ran.");
