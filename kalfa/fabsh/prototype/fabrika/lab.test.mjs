import assert from "node:assert/strict";
import { test } from "node:test";

import { createProject, execute, landArgs, stop } from "./lab.mjs";

const calls = (db, role) => Object.values(db.turns).filter((t) => t.role === role);
const path = (result) => result.trace.map((step) => step.source);
const count = (object) => Object.keys(object).length;
const plan = { name: "/packs/fabrika/plan", args: { ticket: 7, by: "@scribe" } };
const once = { name: "/etc/try_once", args: { ticket: 7, builder: "@forge" } };
const done = { event: "done", data: { commit: "m1" } };
const restart = (db) => JSON.parse(JSON.stringify(db));

test("a second land returns the same merged commit without a new plan, check, review or queue", () => {
  const db = createProject();
  db.ticket.assignee = "noor";
  const first = execute(db, "a");
  assert.deepEqual(first.ending, done);
  assert.equal(first.spent, 190);
  assert.equal(db.ticket.assignee, "noor");
  const again = execute(db, "b");
  assert.deepEqual(again.ending, done);
  assert.deepEqual(path(again).slice(-2), ["change.merged", "merger.landed"]);
  assert.equal(again.spent, 190);
  assert.equal(db.change.commit, "c1");
  assert.equal(db.change.mergedAs, "m1");
  assert.equal(new Set(Object.values(db.turns).map((t) => t.session)).size, 3);
  for (const table of ["plans", "pushes", "builds", "reviews", "merges"])
    assert.equal(count(db[table]), 1);
  assert.equal(db.claim, null);
});

test("plan only, build once, then land the same open work and deliberately check the merge", () => {
  const db = createProject();
  assert.equal(execute(db, "noPlan", once).ending.event, "stopped");
  assert.equal(count(db.turns), 0);
  const prepared = execute(db, "prepare", plan);
  assert.equal(prepared.ending.event, "ready");
  assert.equal(prepared.spent, 40);
  assert.equal(db.change, null);
  db.ticket.revision++;
  assert.equal(execute(db, "try", once).ending.event, "checked");
  const land = execute(db, "after", { name: "/etc/check_after_land" });
  assert.deepEqual(land.ending, done);
  assert.equal(land.spent, 190);
  assert.ok(path(land).includes("change.open"));
  assert.ok(!path(land).includes("planner.ready"));
  assert.deepEqual(
    Object.values(db.builds).map((b) => b.work.commit),
    ["c1", "m1"],
  );
  assert.equal(calls(db, "builder").length, 1);
});

test("same failed check, two scripts choose different next steps", () => {
  const db = createProject();
  execute(db, "plan", plan);
  const first = execute(db, "one", { ...once, ci: ["failed"] });
  assert.equal(first.ending.event, "stopped");
  assert.equal(count(db.reviews), 0);
  const next = execute(db, "another");
  assert.deepEqual(next.ending, done);
  assert.ok(path(next).includes("change.open"));
  assert.ok(path(next).includes("ci.failed"));
  const turns = calls(db, "builder");
  assert.equal(turns[1].input, "fix");
  assert.equal(turns[1].work.parent, "c1");
  assert.notEqual(turns[0].session, turns[1].session);
  assert.deepEqual(
    Object.values(db.builds).map((b) => b.work.commit),
    ["c1", "c2"],
  );
});

test("unavailable evidence never turns into absence or permission to plan", () => {
  const db = createProject();
  const missing = execute(db, "missing", { args: { ...landArgs, ticket: 99 } });
  assert.equal(missing.ending.event, "stopped");
  assert.deepEqual(path(missing), ["lookup.missing", "job.blocked"]);
  db.unavailable = true;
  const unavailable = execute(db, "held");
  assert.equal(unavailable.status, "held");
  assert.doesNotMatch(path(unavailable).join(","), /change.absent/);
  db.access.read = false;
  assert.match(execute(db, "held").reason, /No access/);
  assert.equal(count(db.turns), 0);
});

test("restart keeps the plan for discussion but never builds a reopened criterion from the old plan", () => {
  const db = createProject();
  execute(db, "a", { crashAt: "paid:planner" });
  db.ticket.revision++;
  const changed = restart(db);
  changed.ticket.opening++;
  const held = execute(changed, "a");
  assert.match(held.reason, /work changed/);
  assert.equal(held.spent, 40);
  assert.equal(count(changed.pushes), 0);
  const continued = execute(db, "a");
  assert.deepEqual(continued.ending, done);
  assert.equal(calls(db, "planner").length, 1);
});

test("new owner recovers proved work but waits if the paid result is still unknown", () => {
  for (const label of [
    "plan-published",
    "writer",
    "builder-published",
    "ci",
    "review",
    "queued",
    "merged",
  ]) {
    const db = createProject();
    assert.equal(execute(db, "first", { crashAt: label }).status, "interrupted");
    stop(db, "first");
    const second = execute(db, "second");
    assert.deepEqual(second.ending, done, label + " " + second.reason);
    assert.equal(second.spent, 190);
    assert.equal(count(db.builds), 1);
    assert.equal(count(db.pushes), 1);
    assert.equal(count(db.merges), 1);
  }
  for (const label of ["paid:planner", "paid:builder", "paid:reviewer"]) {
    const db = createProject();
    const first = execute(db, "first", { crashAt: label });
    stop(db, "first");
    const next = execute(db, "second");
    assert.match(next.reason, /Recover the earlier work/);
    assert.equal(next.spent, first.spent);
    stop(db, "first");
    assert.equal(db.claim.runId, "second");
  }
});

test("a question keeps the slot and binds the answer to exactly one occurrence", () => {
  const db = createProject();
  const pending = execute(db, "t7", { askPlan: true });
  assert.equal(pending.question.input, "answer");
  assert.equal(execute(db, "rival", plan).ending.event, "stopped");
  assert.equal(db.claim.runId, "t7");
  const answer = { ...pending.question, data: { choice: "/support" } };
  const wrong = execute(db, "t7", { answer: { ...answer, id: "other/1" } });
  assert.match(wrong.reason, /matching open question/);
  db.access.answer = false;
  assert.equal(execute(db, "t7", { answer }).spent, 40);
  db.access.answer = true;
  assert.deepEqual(execute(db, "t7", { answer }).ending, done);
  assert.match(db.ticket.plan.parts.at(-1), /support/);
  assert.deepEqual(execute(db, "t7", { answer }).ending, done);
  assert.equal(
    execute(db, "t7", { answer: { ...answer, data: { choice: "wrong" } } }).status,
    "held",
  );
  assert.equal(calls(db, "planner").length, 1);
});

test("same role reuses its own session for fixes, a question does not refill the cap", () => {
  const db = createProject();
  const waiting = execute(db, "a", {
    name: "/etc/check_after_land",
    reviews: ["changes", "changes", "changes", "changes"],
  });
  assert.equal(waiting.question.input, "repair");
  const answer = { ...waiting.question, data: { notes: "Fix the keyboard shortcut" } };
  const repeated = execute(db, "a", { answer });
  assert.equal(repeated.question.input, "repair");
  assert.notEqual(repeated.question.id, waiting.question.id);
  assert.deepEqual(execute(db, "a", { answer }).question, repeated.question);
  assert.equal(calls(db, "builder").length, 4);
  assert.equal(new Set(calls(db, "builder").map((turn) => turn.session)).size, 1);
  assert.equal(count(db.merges), 0);
  assert.deepEqual(
    execute(db, "a", { answer: { ...answer, id: repeated.question.id } }).ending,
    done,
  );
});

test("three automatic CI fixes refill only on review changes", () => {
  const db = createProject();
  db.budgetCents = 2000;
  const failures = ["failed", "failed", "failed"];
  const result = execute(db, "ci", {
    ci: [...failures, "passed", ...failures, "failed"],
    reviews: ["changes"],
  });
  assert.equal(result.ending.event, "stopped");
  assert.equal(calls(db, "builder").length, 8);
  assert.equal(calls(db, "reviewer").length, 1);
  assert.equal(count(db.builds), 8);
  assert.equal(count(db.merges), 0);
});

test("a saved new push must match this job and turn, even if the event has the right fields", () => {
  const db = createProject();
  const result = execute(db, "sameBot", { wrongJob: true });
  assert.match(result.reason, /authorized writer request/);
  assert.equal(result.spent, 160);
  assert.equal(count(db.builds), 0);
  stop(db, "sameBot");
  assert.equal(execute(db, "other").status, "held");
  assert.equal(count(db.builds), 0);
});

test("permission, setting source, listener identity, and budget survive a stop in the middle", () => {
  const db = createProject();
  db.reviewMaxAge = "30sec";
  assert.match(execute(db, "tooQuick").reason, /Listener/);
  assert.equal(count(db.turns), 0);
  db.roles.config = null;
  assert.match(
    execute(db, "override", { args: { ...landArgs, reviewMaxAge: "5min" } }).reason,
    /Missing role/,
  );
  db.roles.config = "settings-1";
  db.budgetCents = 40;
  const turn = execute(db, "override", { args: { ...landArgs, reviewMaxAge: "5min" } });
  assert.equal(db.jobs.override.settingSource, "argument");
  assert.deepEqual(db.jobs.override.settings, {});
  assert.match(turn.reason, /Budget/);
  assert.equal(turn.spent, 40);
  db.budgetCents = 1000;
  db.access.spend = false;
  assert.match(execute(db, "override").reason, /permission/);
  db.access.spend = true;
  db.roles.changes = "listener-2";
  assert.match(execute(db, "override").reason, /role/);
  db.roles.changes = "listener-1";
  assert.deepEqual(execute(db, "override").ending, done);
});

test("active run retains accepted default while a fresh request sees a changed limit", () => {
  const db = createProject();
  execute(db, "first", { crashAt: "reserved" });
  db.reviewMaxAge = "30sec";
  assert.deepEqual(execute(db, "first").ending, done);
  assert.equal(db.jobs.first.settings["@config.reviewMaxAge"], "5 minutes");
  assert.match(execute(db, "second").reason, /Listener/);
});

test("refuse fresh spending or delivery for new work under a saved id", () => {
  const db = createProject();
  execute(db, "id", { crashAt: "queued" });
  assert.match(execute(db, "id", { args: { ...landArgs, ticket: 8 } }).reason, /Different request/);
  db.access.deliver = false;
  assert.match(execute(db, "id").reason, /denied/);
  db.access.deliver = true;
  db.ticket.plan.parts.reverse();
  assert.match(execute(db, "id").reason, /Unverified plan/);
  assert.equal(db.change.status, "queued");
});

test("a canceled check or withdrawn change never lands", () => {
  for (const hooks of [{ ci: ["canceled"] }, { withdrawn: true }]) {
    const db = createProject();
    assert.equal(execute(db, "t7", hooks).ending.event, "stopped");
    assert.notEqual(db.change.status, "merged");
  }
});

test("the same builder under a second name cannot review its original work", () => {
  const db = createProject();
  execute(db, "first", { crashAt: "ci" });
  stop(db, "first");
  db.agents["@alias"] = db.agents["@forge"];
  db.agents["@other"] = "a4";
  const result = execute(db, "second", {
    args: { ...landArgs, builder: "@other", reviewer: "@alias" },
  });
  assert.match(result.reason, /own work/);
  assert.equal(calls(db, "reviewer").length, 0);
  assert.equal(count(db.merges), 0);
});

test("replacement reviewer cannot inherit an approval under the same name", () => {
  const db = createProject();
  execute(db, "first", { crashAt: "review" });
  stop(db, "first");
  db.agents["@scout"] = "replacement";
  const result = execute(db, "second");
  assert.deepEqual(result.ending, done);
  assert.equal(result.spent, 220);
  assert.deepEqual(
    calls(db, "reviewer").map((t) => t.agentId),
    ["a3", "replacement"],
  );
});

test("changing the review rules after admission cannot turn an old payment into approval", () => {
  const db = createProject();
  execute(db, "a", { crashAt: "paid:reviewer" });
  db.reviewPolicy = 2;
  const result = execute(db, "a");
  assert.match(result.reason, /Paid request changed/);
  assert.equal(count(db.merges), 0);
  assert.equal(calls(db, "reviewer").length, 1);
});

test("a push and a bill without a matching turn end leave the next job waiting", () => {
  const db = createProject();
  execute(db, "a", { crashAt: "writer" });
  stop(db, "a");
  delete db.turnEnds[db.change.turnId];
  const result = execute(db, "b", { ci: ["failed", "passed"] });
  assert.match(result.reason, /Recover the earlier work/);
  assert.equal(result.spent, 160);
  assert.equal(count(db.builds), 0);
});

test("a lost answer reply resumes the same question exactly once", () => {
  const db = createProject();
  const { question } = execute(db, "a", { askPlan: true });
  const answer = { ...question, data: { choice: "/support" } };
  assert.equal(execute(db, "a", { answer, crashAt: "answer" }).status, "interrupted");
  const restored = restart(db);
  assert.deepEqual(execute(restored, "a", { answer }).ending, done);
  assert.equal(restored.jobs.a.messages.length, 1);
  assert.equal(count(restored.turns), 3);
});

test("both callers require a verified edit, and each script chooses its own retry rule", () => {
  for (const [options, attempts] of [
    [once, 1],
    [{}, 2],
  ]) {
    const db = createProject();
    execute(db, "prepare", plan);
    const result = execute(db, "build", { ...options, verifyFailed: true });
    assert.equal(result.ending.event, "stopped");
    assert.equal(path(result).filter((source) => source === "verifier.failed").length, attempts);
    assert.equal(calls(db, "builder").length, attempts);
    assert.equal(count(db.pending), 0);
    assert.equal(count(db.pushes), 0);
    assert.equal(count(db.builds), 0);
  }
});

test("two equal CI failures create different fixes, and each push proves its complete origin", () => {
  const db = createProject();
  const result = execute(db, "job", { ci: ["failed", "failed", "passed"] });
  assert.deepEqual(result.ending, done);
  const fixes = calls(db, "builder").filter((t) => t.input === "fix");
  assert.equal(fixes.length, 2);
  assert.deepEqual(fixes[0].work.data, fixes[1].work.data);
  assert.notEqual(fixes[0].id, fixes[1].id);
  assert.equal(count(db.pushes), 3);
  for (const push of Object.values(db.pushes)) {
    const proof = db.verified[push.checked];
    assert.equal(push.call.via.receipt, proof.call.id);
    assert.equal(proof.call.via.receipt, push.turnId);
    assert.deepEqual(db.turns[push.turnId], db.turnEnds[push.turnId]);
    const forwarded = Object.values(db.receipts).filter(
      (r) =>
        r.call.name === "/packs/fabrika/ci" &&
        r.call.input === "check" &&
        r.call.via.receipt === push.receiptId,
    );
    assert.equal(forwarded.length, 1);
    assert.equal(forwarded[0].call.data.commit, push.commit);
  }
});

test("a different job cannot use a missing verification record", () => {
  const db = createProject();
  execute(db, "first", { crashAt: "ci" });
  stop(db, "first");
  delete db.verified[db.change.checked];
  assert.equal(execute(db, "second").status, "held");
  assert.equal(count(db.merges), 0);
  assert.equal(calls(db, "reviewer").length, 0);
});
