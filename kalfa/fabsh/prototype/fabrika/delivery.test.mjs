import assert from "node:assert/strict";
import { test } from "node:test";

import { build } from "./build.test-support.mjs";
import { delivery } from "./delivery.mjs";
import { work } from "./work.mjs";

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
    builds: {},
    reviews: {},
    merges: {},
  };
  const ctx = {
    db,
    runId: "job",
    options,
    save() {},
    paid(call, role, work) {
      const turn = {
        id: call.id,
        runId: ctx.runId,
        role,
        agent: call.args.by,
        agentId: call.args.by,
        work,
        cents: 1,
        session: "session",
        input: call.input,
        path: call.path,
      };
      if (db.turns[call.id]) assert.deepEqual(db.turns[call.id], turn);
      db.turns[call.id] = turn;
      return call.id;
    },
  };
  const call = (name, input, id, data, args = {}) => ({
    name: "/packs/fabrika/" + name,
    path: name,
    args,
    input,
    data,
    id,
  });
  const push = () => {
    const prepared = work(
      ctx,
      call(
        "work/plan_work",
        "prepare",
        "plan",
        {
          brief: structuredClone(db.ticket),
        },
        { ticket: 7, by: "@scribe" },
      ),
    );
    return build(
      ctx,
      call("work/build_change", "write", "build", prepared.data, {
        ticket: 7,
        by: "@forge",
        reviewMaxAge: "5 minutes",
      }),
    ).data.commit;
  };
  const send = (name, input, id, commit, args) =>
    delivery(ctx, call(name, input, id, { commit }, args));
  return { ctx, db, push, send };
}

test("a lost CI reply returns its saved verdict; a fresh check of the same commit is different", () => {
  const { ctx, db, send } = fixture({ ci: ["passed", "failed"] });
  ctx.save = (label) => {
    if (label === "ci") throw new Error("lost reply");
  };
  assert.throws(() => send("ci", "check", "a", "c19"), /lost reply/);
  ctx.save = () => {};
  assert.equal(send("ci", "check", "a", "c19").event, "passed");
  assert.equal(send("ci", "observe", "lookup", "c19").event, "passed");
  assert.equal(send("ci", "check", "b", "c19").event, "failed");
  assert.equal(send("ci", "observe", "lookup2", "c19").event, "failed");
  assert.equal(Object.keys(db.builds).length, 2);
  assert.equal(send("ci", "observe", "lookup3", "c20").event, "unchecked");
});

test("review cannot consume a false push or a stale CI pass", () => {
  const { db, push, send } = fixture({ ci: ["passed", "failed"] });
  const commit = push();
  send("ci", "check", "ci1", commit);
  send("review", "check", "review1", commit, { by: "@scout" });
  send("ci", "check", "ci2", commit);
  assert.throws(() => send("deliver", "ready", "land1", commit), /passing CI/);
  db.pushes[commit].runId = "other-job";
  assert.throws(() => send("ci", "check", "ci3", commit), /authorized writer request/);
  assert.equal(Object.keys(db.merges).length, 0);
});

test("a new job observes approved review without a second paid turn, then recovers its queue and merge", () => {
  const { ctx, db, push, send } = fixture();
  const commit = push();
  send("ci", "check", "ci1", commit);
  send("review", "check", "review1", commit, { by: "@scout" });
  ctx.runId = "next-job";
  assert.equal(send("ci", "observe", "ci2", commit).event, "passed");
  assert.equal(send("review", "check", "review2", commit, { by: "@scout" }).event, "approved");
  assert.equal(Object.values(db.turns).filter((turn) => turn.role === "reviewer").length, 1);
  ctx.save = (label) => {
    if (label === "queued") throw new Error("queue reply lost");
  };
  assert.throws(() => send("deliver", "ready", "land2", commit), /queue reply lost/);
  assert.equal(db.change.status, "queued");
  ctx.save = (label) => {
    if (label === "merged") throw new Error("merge reply lost");
  };
  assert.throws(() => send("deliver", "ready", "land2", commit), /merge reply lost/);
  ctx.save = () => {};
  const expected = { event: "landed", data: { commit: "m1" } };
  assert.deepEqual(send("deliver", "ready", "land2", commit), expected);
  assert.deepEqual(send("deliver", "observe", "old-result", commit), expected);
  assert.equal(Object.keys(db.merges).length, 1);
  assert.equal(send("ci", "check", "after-merge", "m1").event, "passed");
});

test("a review-shaped record does not substitute a real reviewer turn", () => {
  const { db, push, send } = fixture();
  const commit = push();
  send("ci", "check", "ci1", commit);
  send("review", "check", "review1", commit, { by: "@scout" });
  db.turns.review1.runId = "wrong-job";
  assert.throws(() => send("deliver", "ready", "land", commit), /independent turn/);
  assert.equal(db.change.status, "open");
});

test("new check and review policies invalidate saved verdicts without forgetting the old work", () => {
  const { db, push, send } = fixture();
  const commit = push();
  const scout = { by: "@scout" };
  send("ci", "check", "ci1", commit);
  send("review", "check", "review1", commit, scout);
  db.checkPolicy = 2;
  assert.equal(send("ci", "observe", "observe2", commit).event, "unchecked");
  assert.throws(() => send("deliver", "ready", "land1", commit), /passing CI/);
  send("ci", "check", "ci2", commit);
  db.reviewPolicy = 2;
  assert.throws(() => send("deliver", "ready", "land1", commit), /review policy/);
  send("review", "check", "review2", commit, scout);
  assert.equal(Object.values(db.turns).filter((turn) => turn.role === "reviewer").length, 2);
});

test("dismissed or missing latest review cannot be restored by an earlier observation", () => {
  const { ctx, db, push, send } = fixture({ reviews: ["approved", "changes"] });
  const commit = push();
  const scout = { by: "@scout" };
  send("ci", "check", "ci1", commit);
  send("review", "check", "review1", commit, scout);
  ctx.runId = "observer";
  send("review", "check", "observation", commit, scout);
  db.reviews.review1.dismissed = true;
  assert.throws(() => send("deliver", "ready", "land", commit), /dismissed/);
  ctx.runId = "job";
  assert.equal(send("review", "check", "review2", commit, scout).event, "changes");
  ctx.runId = "observer";
  assert.throws(
    () => send("review", "check", "observation", commit, scout),
    /dismissed or superseded/,
  );
  assert.equal(send("review", "check", "new-observation", commit, scout).event, "changes");
  delete db.reviewVerdicts.review2;
  assert.throws(
    () => send("review", "check", "new-read", commit, scout),
    /latest review verdict is missing/,
  );
});

test("a queue rechecks current writer and verdict before merging", () => {
  const { ctx, db, push, send } = fixture();
  const commit = push();
  send("ci", "check", "ci1", commit);
  send("review", "check", "review1", commit, { by: "@scout" });
  ctx.save = (label) => {
    if (label === "queued") {
      db.reviews.review1.dismissed = true;
      throw new Error("lost queue reply");
    }
  };
  assert.throws(() => send("deliver", "ready", "land", commit), /lost queue reply/);
  ctx.save = () => {};
  assert.throws(() => send("deliver", "ready", "land", commit), /dismissed/);
  assert.equal(db.change.status, "queued");
  db.pushes[commit].runId = "other-job";
  assert.throws(() => send("deliver", "ready", "land", commit), /authorized writer request/);
  assert.equal(db.change.status, "queued");
});

test("queue recovery reports replacement only for a verified patch from another job", () => {
  const { ctx, db, push, send } = fixture();
  const commit = push();
  send("ci", "check", "ci1", commit);
  send("review", "check", "review1", commit, { by: "@scout" });
  ctx.save = (label) => {
    if (label === "queued") throw new Error("lost queue reply");
  };
  assert.throws(() => send("deliver", "ready", "land", commit), /lost queue reply/);
  ctx.save = () => {};
  // A second job edits this same verified change while its original delivery waits.
  db.change.status = "open";
  ctx.runId = "second-job";
  db.active[ctx.runId] = { scope: db.change.scope, commit, plan: db.change.plan };
  const pushed = build(ctx, {
    name: "/packs/fabrika/work/build_change",
    path: "build",
    input: "fix",
    id: "fix-2",
    args: { ticket: 7, by: "@forge", reviewMaxAge: "5 minutes" },
    data: { notes: "another fix" },
  });
  const next = pushed.data.commit;
  ctx.runId = "job";
  const receipt = db.pushes[next].receiptId;
  db.pushes[next].receiptId = "fabricated";
  assert.throws(() => send("deliver", "ready", "land", commit), /authorized writer request/);
  db.pushes[next].receiptId = receipt;
  assert.deepEqual(send("deliver", "ready", "land", commit), {
    event: "replaced",
    data: { commit: next },
  });
  assert.equal(db.change.status, "open");
  assert.equal(db.merges.land.mergedAs, null);
  assert.equal(send("ci", "observe", "next-ci", next).event, "unchecked");
});

test("tampering a CI result or a review verdict cannot make a merge pass", () => {
  const { db, push, send } = fixture({ ci: ["failed", "passed"] });
  const commit = push();
  send("ci", "check", "ci1", commit);
  db.builds.ci1.result = "passed";
  assert.throws(
    () => send("review", "check", "review1", commit, { by: "@scout" }),
    /matching build request/,
  );
  db.builds.ci1.result = "failed";
  send("ci", "check", "ci2", commit);
  send("review", "check", "review1", commit, { by: "@scout" });
  db.reviews.review1.result = "changes";
  assert.throws(() => send("deliver", "ready", "land", commit), /independent turn and verdict/);
  delete db.checkResults.ci2;
  assert.throws(() => send("ci", "observe", "read2", commit), /latest CI result is missing/);
});
