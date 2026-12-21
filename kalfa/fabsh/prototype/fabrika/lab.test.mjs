import assert from "node:assert/strict";
import { test } from "node:test";

import { createProject, execute, landArgs, stop } from "./lab.mjs";
import { scope } from "./work.mjs";

const calls = (db, role) => Object.values(db.turns).filter((t) => t.role === role);
const path = (result) => result.trace.map((step) => step.source);
const count = (object) => Object.keys(object).length;
const plan = { name: "/packs/fabrika/plan", args: { ticket: 7, by: "@scribe" } };
const once = { name: "/etc/try_once", args: { ticket: 7, builder: "@forge" } };
const done = { event: "done", data: { commit: "m1" } };
const restart = (db) => JSON.parse(JSON.stringify(db));

test("a direct builder holds the slot for fixes until stopped, then land continues at c1", () => {
  let db = createProject();
  assert.equal(execute(db, "draft", plan).ending.event, "ready");
  const edit = execute(db, "edit", {
    name: "/packs/fabrika/build",
    args: { ticket: 7, by: "@forge" },
  });
  assert.deepEqual(edit.events, [{ event: "pushed", data: { commit: "c1" } }]);
  assert.equal(edit.status, "idle");
  assert.equal(edit.spent, 160);
  db = restart(db);
  const busy = execute(db, "busy");
  assert.deepEqual(busy.ending, { event: "stopped", data: {} });
  assert.equal(db.claim.runId, "edit");
  assert.equal(busy.spent, 160);
  assert.equal(count(db.builds), 0);
  stop(db, "edit");
  const next = execute(restart(db), "land");
  assert.deepEqual(next.ending, done);
  assert.ok(path(next).includes("change.open"));
  assert.equal(next.spent, 190);
});

test("the landing brief carries the assignee who won during pickup, including after restart", () => {
  const db = createProject();
  const first = execute(db, "t7", {
    crashAt: "reserved",
    onSave(label) {
      if (label !== "reserved") return;
      db.ticket.assignee = "noor";
      db.ticket.revision++;
      db.ticket.assignmentVersion = 1;
    },
  });
  assert.equal(first.status, "interrupted");
  const cold = restart(db);
  assert.deepEqual(execute(cold, "t7").ending, done);
  const kept = Object.values(cold.receipts).find(({ call }) => call.input === "if_empty");
  assert.equal(kept.result.event, "kept");
  assert.equal(kept.result.data.brief.assignee, "noor");
  assert.equal(kept.result.data.brief.revision, 3);
  assert.equal(cold.ticket.assignee, "noor");
  assert.equal(calls(cold, "planner")[0].work.brief.assignee, "noor");
});

test("a fresh empty assignment after a change cannot authorize an old request", () => {
  const db = createProject();
  const result = execute(db, "t7", {
    onSave(label) {
      if (label !== "reserved") return;
      // Someone assigned and then unassigned the ticket after the saved read.
      db.ticket.revision += 2;
      db.ticket.assignmentVersion = 2;
    },
  });
  assert.deepEqual(result.ending, { event: "stopped", data: {} });
  assert.equal(result.spent, 0);
  assert.equal(db.ticket.assignee, null);
  assert.equal(db.claim, null);
});

test("the assignment receipt and first paid turn agree on the saved ticket revision", () => {
  const db = createProject();
  assert.equal(execute(db, "t7", { crashAt: "paid:planner" }).status, "interrupted");
  const cold = restart(db);
  assert.deepEqual(execute(cold, "t7").ending, done);
  const receipt = Object.values(cold.receipts).find(({ call }) => call.input === "if_empty");
  assert.equal(receipt.result.event, "assigned");
  assert.equal(receipt.result.data.brief.assignee, "ada");
  assert.equal(receipt.result.data.brief.revision, 3);
  assert.deepEqual(calls(cold, "planner")[0].work.brief, receipt.result.data.brief);
  assert.equal(cold.ticket.assignmentVersion, 1);
});

test("a second land returns the same merged commit without a new plan, check, review or queue", () => {
  const db = createProject();
  db.ticket.assignee = "noor";
  const first = execute(db, "a");
  assert.deepEqual(first.ending, done);
  assert.equal(first.spent, 190);
  assert.equal(db.ticket.assignee, "noor");
  const again = execute(db, "b");
  assert.deepEqual(again.ending, done);
  assert.deepEqual(path(again).slice(-4), [
    "change.merged",
    "start.delivering",
    "merger.landed",
    "checks.landed",
  ]);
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
  assert.deepEqual(path(missing), ["lookup.missing", "job.blocked", "start.stopped"]);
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

test("losing the answer reply and then the sender's permission cannot buy a new turn", () => {
  for (const request of [{ askPlan: true }, { reviews: ["changes", "changes", "changes"] }]) {
    const db = createProject();
    const before = execute(db, "job", request);
    const data = request.askPlan ? { choice: "/support" } : { notes: "Fix the shortcut" };
    const answer = { ...before.question, data };
    assert.equal(execute(db, "job", { answer, crashAt: "answer" }).status, "interrupted");
    const cold = restart(db);
    cold.access.answer = false;
    const refused = execute(cold, "job");
    assert.match(refused.reason, /sender no longer authorized/);
    assert.equal(refused.spent, before.spent);
    assert.deepEqual(cold.jobs.job.messages, [answer]);
    assert.equal(cold.jobs.job.question, null);
    assert.equal(count(cold.merges), 0);
    assert.equal(execute(cold, "job").spent, before.spent);
  }
});

test("a saved plan answer remains the cause of its next paid turn after a restart", () => {
  const db = createProject();
  const before = execute(db, "job", { askPlan: true });
  const answer = { ...before.question, data: { choice: "/support" } };
  const saved = execute(db, "job", { answer, crashAt: "builder-admitted" });
  assert.equal(saved.status, "interrupted");
  assert.ok(db.ticket.plan);
  const cold = restart(db);
  cold.access.answer = false;
  const held = execute(cold, "job");
  assert.match(held.reason, /sender no longer authorized/);
  assert.equal(held.spent, 40);
  assert.equal(calls(cold, "builder").length, 0);
  assert.deepEqual(cold.ticket.plan, db.ticket.plan);
});

function selectDifferentPlan(db) {
  const plan = {
    version: "corrected",
    source: "ticket/7/corrected",
    scope: scope(db.ticket),
    parts: ["Test both destinations", "Build a Help link to the approved destination"],
  };
  db.plans[plan.version] = structuredClone(plan);
  db.ticket.plan = structuredClone(plan);
  return plan;
}

test("an earlier question cannot overwrite a newer plan before or after answer acceptance", () => {
  for (const accepted of [false, true]) {
    const db = createProject();
    const before = execute(db, "job", { askPlan: true });
    const answer = { ...before.question, data: { choice: "/support" } };
    if (accepted)
      assert.equal(execute(db, "job", { answer, crashAt: "answer" }).status, "interrupted");
    const replacement = selectDifferentPlan(db);
    const cold = restart(db);
    const held = execute(cold, "job", accepted ? {} : { answer });
    assert.match(held.reason, /question changed/);
    assert.equal(held.spent, 40);
    assert.deepEqual(cold.ticket.plan, replacement);
    assert.equal(cold.jobs.job.messages.length, Number(accepted));
    assert.equal(calls(cold, "builder").length, 0);
  }
});

test("a new plan cannot settle an unknown planner turn or release its cost twice", () => {
  const db = createProject();
  assert.equal(execute(db, "job", { crashAt: "paid:planner" }).status, "interrupted");
  const replacement = selectDifferentPlan(db);
  const cold = restart(db);
  cold.unknownTurn = true;
  const held = execute(cold, "job");
  assert.match(held.reason, /Selected plan changed/);
  assert.equal(held.spent, 40);
  assert.deepEqual(cold.ticket.plan, replacement);
  assert.equal(count(cold.pending), 1);
  assert.equal(count(cold.turnEnds), 0);
  stop(cold, "job");
  assert.match(execute(cold, "next").reason, /Recover the earlier work/);
  assert.equal(calls(cold, "builder").length, 0);
});

test("the complete Help link story recovers an edit, changes owners, fixes c1 and finds m1", () => {
  let db = createProject();
  const question = execute(db, "first", { askPlan: true });
  assert.equal(question.spent, 40);
  assert.equal(count(db.pushes), 0);
  const answer = { ...question.question, data: { choice: "/support" } };
  const lost = execute(db, "first", { answer, crashAt: "writer" });
  assert.equal(lost.status, "interrupted");
  assert.equal(lost.spent, 160);
  assert.equal(db.change.commit, "c1");

  db = restart(db);
  assert.equal(execute(db, "first", { crashAt: "ci" }).status, "interrupted");
  assert.equal(count(db.pushes), 1);
  assert.equal(calls(db, "reviewer").length, 0);
  stop(db, "first");

  db = restart(db);
  const replacement = execute(db, "next", { reviews: ["changes", "approved"], crashAt: "merged" });
  assert.equal(replacement.status, "interrupted");
  assert.ok(path(replacement).includes("change.open"));
  assert.equal(replacement.spent, 340);
  assert.equal(db.change.commit, "c2");
  assert.equal(db.change.mergedAs, "m1");

  db = restart(db);
  assert.deepEqual(execute(db, "next").ending, done);
  const final = execute(db, "again");
  assert.deepEqual(final.ending, done);
  assert.equal(final.spent, 340);
  assert.equal(count(db.plans), 1);
  assert.equal(count(db.merges), 1);
  assert.equal(count(db.pending), 0);
  assert.deepEqual(Object.keys(db.pushes), ["c1", "c2"]);
  assert.deepEqual(
    Object.values(db.builds).map((item) => item.work.commit),
    ["c1", "c2"],
  );
  assert.deepEqual(
    calls(db, "reviewer").map((item) => item.work.patchSet.commit),
    ["c1", "c2"],
  );
  const [writer, fixer] = calls(db, "builder");
  assert.notEqual(writer.session, fixer.session);
  assert.equal(fixer.work.parent, "c1");
});
