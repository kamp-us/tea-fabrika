// Throwaway #3764. When can land still send? When does its listener requirement end?
// Run from the checkout root after pnpm install --frozen-lockfile:
// node kalfa/program/prototype/flow-run/calls/deployment/lifetime.mjs
//
// Each decision sees current project state and time in one assumed transaction.
// The examples order contenders both ways. A restart copies saved data in memory.
// No real Ledger, timer, permission service, launcher, delivery or installer runs.
import assert from "node:assert/strict";

import { Duration } from "effect";

import { landArgs } from "../../landing/programs.ts";
import { compileEndings, projectOutput } from "../endings/compile.ts";
import { project as services, registry } from "../fixtures.ts";
import { duration, project } from "./deadline.ts";
import { check, deploy, read } from "./fixture.ts";

// 1. A standalone land owns the ticket. A passed launch at 0, then disappeared.
// The builder already finished. The first attempted watch is a minute later.
// Two minutes is land's example wait, independent of watch age and deployment.
const wait = Duration.toMillis(duration("2min"));
const first = 60_000;
const until = first + wait;
const listener = (id, min) => ({ id, min, repo: "tea-fabrika", watch: true });
const fits = (live, run) => live?.watch && live.repo === run.work.repo && live.min <= run.age;
const job = (id, ticket, pr, age) => ({
  id,
  ticket,
  version: 1,
  name: "project/@sandbox",
  age,
  access: true,
  paused: false,
  work: { repo: "tea-fabrika", pr, head: "h" + pr },
});
const noor = job("land-7", 7, 42, 30);
const ada = job("land-8", 8, 41, 300);
const saved = {
  jobs: [noor, ada],
  slots: { 7: { id: noor.id, version: 1 }, 8: { id: ada.id, version: 1 } },
  heads: { 42: "h42", 41: "h41" },
  names: { "project/@sandbox": listener("A", 10), "project/@github": listener("G", 10) },
  sends: [],
};

function releaseTicket(p, run) {
  const slot = p.slots[run.ticket];
  if (slot?.id === run.id && slot.version === run.version) delete p.slots[run.ticket];
}

// Only the first use is in scope. A wake addresses the original run. Check
// its saved deadline at commit even if the timer is still in the inbox.
function decide(p, id, now, event = "use") {
  const run = p.jobs.find((j) => j.id === id);
  if (run.end || run.send) return run.end ?? "already committed";
  if (event === "stop" || (run.until !== undefined && now >= run.until)) {
    run.end = event === "stop" ? "stopped" : "listener wait expired";
    releaseTicket(p, run);
    return run.end;
  }
  if (event === "timer") return "early";
  const live = p.names[run.name];
  const { pr, head } = run.work;
  if (run.paused || !run.access || p.heads[pr] !== head) return "held";
  if (!fits(live, run)) {
    run.until ??= now + wait;
    return "waiting";
  }
  run.send = { id: id + "/watch", to: live.id, age: run.age, work: run.work };
  p.sends.push(run.send);
  return "committed";
}

for (const run of saved.jobs) assert.ok(fits(saved.names[run.name], run));
const blocked = structuredClone(saved);
blocked.names[noor.name] = listener("B", 60);
assert.equal(decide(blocked, ada.id, first), "committed");
assert.equal(decide(blocked, noor.id, first), "waiting");
assert.equal(blocked.jobs[0].until, until);
const recovered = structuredClone(blocked);
recovered.names[noor.name] = listener("C", 90);
assert.equal(decide(recovered, noor.id, until - 2), "waiting");
assert.equal(recovered.jobs[0].until, until);
assert.deepEqual(
  recovered.sends.map((s) => s.to),
  ["B"],
);
console.log("Ada sent to B. Noor still waits after restart and C.", recovered.jobs[0]);

for (const change of [{ paused: true }, { access: false }]) {
  const p = structuredClone(recovered);
  p.names[noor.name] = listener("D", 10);
  Object.assign(p.jobs[0], change);
  assert.equal(decide(p, noor.id, until - 1), "held");
}
for (const wrong of [{ repo: "other" }, { watch: false }]) {
  const p = structuredClone(recovered);
  p.names[noor.name] = { ...listener("D", 10), ...wrong };
  assert.equal(decide(p, noor.id, until - 1), "waiting");
}

// Two first-use attempts race a replacement. A lost receipt and the old
// timeout cannot redirect a committed request or end an active watch.
for (const replacementFirst of [true, false]) {
  let p = structuredClone(recovered);
  p.names[noor.name] = listener("D", 10);
  p.heads[42] = "other";
  assert.equal(decide(p, noor.id, until - 1), "held");
  p.heads[42] = noor.work.head;
  if (replacementFirst) p.names[noor.name] = listener("E", 10);
  assert.equal(decide(p, noor.id, until - 1), "committed");
  p = structuredClone(p);
  p.names[noor.name] = listener("E", 10);
  assert.equal(decide(p, noor.id, until - 1), "already committed");
  assert.equal(decide(p, noor.id, until + 1, "timer"), "already committed");
  assert.deepEqual(
    p.sends.map((s) => s.to),
    ["B", replacementFirst ? "E" : "D"],
  );
  assert.equal(p.slots[7].id, noor.id);
  console.log("One saved request survives both replays.", p.sends[1]);
}

for (const [event, now] of [
  ["stop", until - 1],
  ["timer", until],
  ["use", until],
  ["use", until + 90_000],
]) {
  const p = structuredClone(recovered);
  p.names[noor.name] = listener("D", 10);
  const reason = event === "stop" ? "stopped" : "listener wait expired";
  assert.equal(decide(p, noor.id, now, event), reason);
  assert.equal(p.slots[7], undefined);
  // Fresh pickup is assumed to have passed its launch checks. Try the
  // original release, then match just the holder or just the version.
  p.slots[7] = { id: "fresh", version: 2 };
  releaseTicket(p, noor);
  releaseTicket(p, { ...noor, id: "fresh" });
  releaseTicket(p, { ...noor, version: 2 });
  for (const late of ["timer", "use"])
    assert.equal(decide(p, noor.id, until + 100_000, late), reason);
  assert.deepEqual(p.slots[7], { id: "fresh", version: 2 });
  assert.deepEqual(p.jobs[0].work, noor.work);
  assert.equal(p.sends.length, 1);
  console.log({ event, now, reason, retained: p.jobs[0].work, holder: p.slots[7] });
}

// 2. release owns the job. Follow the existing land script's possible edges.
const reader = compileEndings(
  "read_ticket",
  read("../endings/read_ticket"),
  registry,
  { ticket: "7" },
  services,
);
const land = compileEndings(
  "land",
  read("../endings/land"),
  { ...registry, read_ticket: reader.visible },
  landArgs,
  { ...services, github: {} },
);
assert.deepEqual(reader.diagnostics, []);
assert.deepEqual(land.diagnostics, []);
const route = (from, event) =>
  land.data.edges.find((e) => e.from === from && e.event === event).target;
assert.equal(route("reviewer", "approved").to, "merger");
assert.equal(route("merger", "replaced").to, "ci");
assert.equal(route("merger", "failed").input, "fix");
const answer = projectOutput(route("merger", "landed"), { head: "h7" });
assert.equal(answer.final, true);

// Reuse the deployment example's accepted uses, with one key per use. Here
// "original" is release/land#1/review. IDs are unique across attempts.
// Check the candidate's 60sec floor and a separately owned step version.
// A refusal is final. A clear check still needs separate deployment authority.
const mini = project();
const parent = { waiting: "publish", pin: "build@a31f", ticket: 7 };
const shared = saved.names[noor.name];
const blockers = () => [...mini.jobs].filter(([, age]) => age < 60).map(([id]) => id);
const policy = check(read("refuse"), deploy);
assert.deepEqual(policy.diagnostics, []);
const conflict = policy.data.edges.find((e) => e.event === "conflict").target;
const refusals = new Map();
function checkCandidate(attempt, removes) {
  const needs = blockers();
  if (removes === parent.pin) needs.push(removes);
  if (!refusals.has(attempt) && needs.length) {
    refusals.set(attempt, projectOutput(conflict, { why: needs.join(", ") }));
  }
  return refusals.get(attempt)?.event ?? "clear";
}
assert.equal(mini.start("release/publish", 300, 0), "accepted");
assert.equal(checkCandidate("one"), "blocked");

// A saved landing answer lets release ask about publishing. A child may
// still need cleanup. Outstanding retries and fixes must be settled or
// canceled. No new work is authorized by the saved answer.
const child = {
  use: "original",
  answer,
  ended: false,
  worktree: "kept",
  watches: new Set(["head", "review"]),
  open: new Set(["fix", "retry", "delivery"]),
};
function releaseUse(current) {
  if (!current.ended || current.open.size || current.watches.size) return false;
  return mini.jobs.delete(current.use);
}
assert.equal(releaseUse(child), false);
const done = structuredClone(child);
done.ended = true;
done.watches.clear();
done.open.clear();
for (const last of ["end", ...child.open, ...child.watches]) {
  const pending = structuredClone(done);
  if (last === "end") pending.ended = false;
  else if (child.open.has(last)) pending.open.add(last);
  else pending.watches.add(last);
  assert.equal(releaseUse(pending), false);
  assert.deepEqual(blockers(), ["original"]);
  console.log("Still blocks 60sec.", last);
}
assert.equal(mini.start("sibling/review", 30, 1), "accepted");
assert.equal(releaseUse(done), true);
assert.deepEqual(blockers(), ["sibling/review"]);
assert.equal(checkCandidate("two"), "blocked");
const sibling = { use: "sibling/review", ended: true, open: new Set(), watches: new Set() };
assert.equal(releaseUse(sibling), true);
assert.equal(checkCandidate("one"), "blocked");
assert.equal(checkCandidate("two"), "blocked");
assert.equal(checkCandidate("three"), "clear");
assert.equal(checkCandidate("changes-build", "build@a31f"), "blocked");
assert.equal(refusals.get("changes-build").payload.why, parent.pin);
assert.equal(mini.jobs.get("release/publish"), 300);
console.log("60sec now fits. Removing the pinned builder still fails.", {
  parent,
  shared,
  worktree: done.worktree,
});
assert.equal(mini.start("land#2/review", 30, 2), "accepted");
assert.equal(checkCandidate("three"), "blocked");
assert.equal(mini.start("release/other", 30, 3), "accepted");
assert.equal(releaseUse(done), false);
assert.deepEqual(blockers(), ["land#2/review", "release/other"]);
console.log("Before either first watch, a stale cleanup leaves these blockers.", blockers());
