// Small exhaustive experiment, one run, two independent steps, two potential
// approvers. A transition represents a single decision on the team computer.
// An approval event is already authenticated, but may be stale or replayed.
import assert from "node:assert/strict";

function begin() {
  return {
    replacementCount: 0,
    steps: [0, 1].map(() => ({ turn: 0, status: "unknown" })),
    stopped: false,
    allowed: true,
  };
}
function decide(state, event, policy) {
  const { who, step, turn, kind } = event;
  const current = state.steps[step];
  if (state.stopped) return state;
  if (kind === "stop") return { ...state, stopped: true };
  if (kind === "revoke") return { ...state, allowed: false };
  if (current.turn !== turn || current.status !== "unknown") return state;
  const next = structuredClone(state);
  if (kind === "approve") {
    if (!policy.approvers.includes(who) || !state.allowed || state.replacementCount >= policy.limit)
      return state;
    next.replacementCount++;
    // This single decision records both the new ask and the authority to start it.
    // Collapse the next start and a possible further loss into a new unknown.
    next.steps[step].turn++;
  } else {
    if (who !== "expected-agent") return state;
    next.steps[step].status = kind;
  }
  return next;
}

function explore(policy) {
  const events = [{ kind: "stop" }, { kind: "revoke" }];
  for (const step of [0, 1])
    for (let turn = 0; turn <= policy.limit; turn++) {
      for (const who of ["Ada", "Noor", "agent"]) events.push({ kind: "approve", who, step, turn });
      for (const who of ["expected-agent", "wrong-agent"])
        for (const kind of ["done", "stuck"]) events.push({ kind, who, step, turn });
    }
  const list = [begin()],
    visited = new Set(list.map((s) => JSON.stringify(s)));
  let checks = 0,
    replacementEdges = 0;
  for (const s of list) {
    for (const event of events) {
      const t = decide(s, event, policy);
      checks++;
      assert(t.replacementCount <= policy.limit);
      assert.equal(t.steps[0].turn + t.steps[1].turn, t.replacementCount);
      if (s.stopped) assert.equal(s, t);
      for (const index of [0, 1]) {
        const old = s.steps[index],
          fresh = t.steps[index];
        if (index !== event.step || event.turn !== old.turn || old.status !== "unknown")
          assert.deepEqual(fresh, old);
        if (old.turn !== fresh.turn) {
          replacementEdges++;
          assert.equal(event.kind, "approve");
          assert(s.allowed && policy.approvers.includes(event.who));
          assert.equal(fresh.turn, old.turn + 1);
          assert.equal(t.replacementCount, s.replacementCount + 1);
        }
        if (old.status !== fresh.status) assert.equal(event.who, "expected-agent");
      }
      // A lost reply after the decision cannot spend another slot.
      assert.deepEqual(decide(t, event, policy), t);
      const key = JSON.stringify(t);
      if (!visited.has(key)) {
        visited.add(key);
        list.push(t);
      }
    }
  }
  assert.equal(Math.max(...list.map((s) => s.replacementCount)), policy.limit);
  console.log(
    "PASS",
    policy.limit,
    policy.approvers.join("/"),
    list.length,
    "states,",
    checks,
    "event checks,",
    replacementEdges,
    "approval transitions",
  );
  return checks;
}
let n = 0;
for (const limit of [0, 1, 2, 3])
  for (const approvers of [["Ada"], ["Noor"], ["Ada", "Noor"]]) n += explore({ limit, approvers });
console.log(
  n,
  "total event checks. Includes unreachable-in-land overlaps for shared allowance stress.",
);
