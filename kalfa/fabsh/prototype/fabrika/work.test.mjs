import assert from "node:assert/strict";
import { test } from "node:test";

import { build, buildCalls } from "./build.test-support.mjs";
import { checkedPlan, scope, verifyPush, work } from "./work.mjs";

function fixture(options = {}) {
  const db = {
    ticket: {
      id: 7,
      revision: 2,
      opening: 1,
      requirement: "Help link",
      assignee: null,
      plan: null,
    },
    plans: {},
    change: null,
    pushes: {},
    turns: {},
    active: {},
  };
  const context = {
    runId: "job",
    db,
    options,
    save() {},
    paid(call, role, input) {
      const turn = {
        id: call.id,
        runId: this.runId,
        role,
        agent: call.args.by,
        work: structuredClone(input),
        cents: 1,
        session: role,
        input: call.input,
        path: call.path,
      };
      if (db.turns[call.id]) assert.deepEqual(db.turns[call.id], turn);
      else db.turns[call.id] = turn;
      return call.id;
    },
  };
  return context;
}

function call(program, input, data, id = input) {
  return {
    name: `/packs/fabrika/work/${program}`,
    path: program,
    input,
    data,
    id,
    args: { ticket: 7, by: program === "plan_work" ? "@scribe" : "@forge" },
  };
}

function prepare(context) {
  const brief = structuredClone(context.db.ticket);
  return work(context, call("plan_work", "prepare", { brief }));
}

test("Discussion preserves a plan; reopening and changed parts do not", () => {
  const context = fixture();
  const { db } = context;
  const { data } = prepare(context);
  db.ticket.revision++;
  assert.equal(scope(db.ticket), data.plan.scope);
  assert.deepEqual(checkedPlan(db), data.plan);
  db.ticket.plan.parts.reverse();
  assert.throws(() => checkedPlan(db), /Unverified/);
  db.ticket.plan = structuredClone(data.plan);
  db.ticket.opening++;
  assert.equal(checkedPlan(db), null);
  assert.throws(() => build(context, call("build_work", "write", data)), /changed/);
  assert.equal(Object.keys(db.turns).length, 1);
});

test("An early fix stays refused after a plan and a verified push", () => {
  const context = fixture();
  const early = call("build_work", "fix", { notes: "Footer" });
  assert.equal(build(context, early).event, "stuck");
  const { data } = prepare(context);
  assert.equal(build(context, call("build_work", "write", data)).event, "pushed");
  assert.equal(build(context, early).event, "stuck");
  assert.equal(Object.keys(context.db.turns).length, 2);
  assert.equal(build(context, { ...early, id: "fresh-fix" }).event, "pushed");
  assert.equal(Object.keys(context.db.turns).length, 3);
});

test("Writer reply lost after publication: same receipt, one paid turn", () => {
  const context = fixture();
  const { data } = prepare(context);
  const write = call("build_work", "write", data);
  context.save = (label) => {
    if (label === "writer") throw new Error("Lost reply");
  };
  assert.throws(() => build(context, write), /Lost reply/);
  context.save = () => {};
  const result = build(context, write);
  assert.equal(result.event, "pushed");
  assert.equal(result.data.commit, "c1");
  assert.equal(verifyPush(context.db, context.db.change), true);
  assert.equal(Object.keys(context.db.turns).length, 2);
  assert.equal(Object.keys(context.db.pushes).length, 1);
});

test("A same-bot push belonging to another job cannot advance the builder", () => {
  const context = fixture({ wrongJob: true });
  const { data } = prepare(context);
  const write = call("build_work", "write", data);
  assert.throws(() => build(context, write), /authorized writer request/);
  assert.throws(() => build(context, write), /authorized writer request/);
  assert.equal(Object.keys(context.db.turns).length, 2);
});

test("An answered plan uses the prepared turn; changed work cannot use an old answer", () => {
  const context = fixture({ askPlan: true });
  assert.equal(prepare(context).event, "asks");
  const answer = call("plan_work", "answer", { choice: "/support" });
  assert.equal(work(context, answer).event, "ready");
  assert.equal(Object.keys(context.db.turns).length, 1);
  context.db.ticket.requirement = "Help link and live chat";
  assert.throws(() => work(context, answer), /no longer current/);
});

test("verification failure cannot produce a publishable checked id", () => {
  const context = fixture({ verifyFailed: true });
  const { data } = prepare(context);
  const calls = buildCalls(call("build_work", "write", data));
  const edited = work(context, calls.edit);
  const verified = work(context, calls.verify(edited.data.worktree));
  assert.equal(verified.event, "failed");
  assert.throws(() => work(context, calls.push("checked:write:verify")), /Verification/);
  assert.equal(context.db.change, null);
  assert.equal(Object.keys(context.db.turns).length, 2);
});

test("a forged worktree or checked id from a different build cannot publish", () => {
  const context = fixture();
  const { data } = prepare(context);
  const calls = buildCalls(call("build_work", "write", data));
  const edited = work(context, calls.edit);
  const verified = work(context, calls.verify(edited.data.worktree));
  const wrongPath = { ...calls.push(verified.data.checked), path: "other/push" };
  assert.throws(() => work(context, wrongPath), /current builder handoff/);
  context.db.edits[edited.data.worktree].work.parent = "wrong-commit";
  assert.throws(() => work(context, calls.push(verified.data.checked)), /completed edit turn/);
  assert.equal(context.db.change, null);
});
