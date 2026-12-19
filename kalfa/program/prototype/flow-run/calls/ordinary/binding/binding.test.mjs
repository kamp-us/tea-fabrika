import assert from "node:assert/strict";
import { test } from "node:test";

import { bind, github, linear, source } from "./bind.mjs";
import { connect, startActor } from "./simulation.mjs";

const actor = { folder: github.folder, name: "tracker" };
const clock = { ...github, inputs: {}, events: { tick: {} } };
const withProgram = (declaration) => ({ registry: { github_issues: declaration, tracker: actor } });
const forms = ["start-github", "start-linear", "start-github-quoted", "start-linear-quoted"];
const start = (name) => bind(source(name));

test("all three providers and both lifetimes use the same tracker and arrows", () => {
  const reference = start(forms[0]).graph;
  assert.equal(reference.edges.length, 4);
  assert.equal(reference.calls.length, 0);
  for (const name of [...forms, "start-ledger", "start-ledger-quoted"]) {
    assert.deepEqual(start(name).graph, reference);
  }
  assert.equal(start("start-ledger").binding.kind, "attach");
  assert.equal(start("start-ledger-quoted").binding.kind, "start");
  assert.throws(
    () =>
      bind(source("start-ledger").replace("ledger_issues as", "ledger_issues --repo outside as")),
    /unknown-flag/,
  );
});

for (const name of ["start-github", "start-github-quoted"]) {
  test(
    name + " rejects a clock, a dropped update, a broken failure, and a one-shot provider",
    () => {
      const input = source(name);
      assert.throws(() => bind(input, withProgram(clock)), /unknown-input/);
      assert.throws(
        () => bind(input, withProgram({ ...github, inputs: { apply: {} } })),
        /expected apply with update/,
      );
      assert.throws(
        () =>
          bind(
            input,
            withProgram({
              ...github,
              events: { ...github.events, failed: { why: { kind: "text" } } },
            }),
          ),
        /edge-does-not-fit/,
      );
      assert.throws(
        () => bind(input, withProgram({ ...github, finals: { synced: github.events.synced } })),
        /stay live/,
      );
      assert.throws(() => bind(input.replace("--repo", "--team")), /unknown-flag/);
      assert.throws(() => bind(input.replace("github_issues, ", "")), /unavailable program/);
    },
  );
}

test("the actual running declaration wins over a changed start file", () => {
  const running = new Map([["board", { id: "old/1", declaration: clock }]]);
  assert.throws(() => bind(source("start-github"), { running }), /unknown-input/);
  assert.throws(() => bind(source("start-github").replace("@board", "@absent")), /unknown actor/);
  assert.throws(() =>
    bind(source("start-github-quoted").replace("kamp-us/tea-fabrika", "demo as extra")),
  );
});

const assign = { id: "a", ticket: 7, kind: "assign", member: "Ada" };
const ask = { id: "b", ticket: 7, kind: "ask", question: "q57", prompt: "Where should Help link?" };
const close = { id: "c", ticket: 7, kind: "close" };
const reopen = { id: "d", ticket: 7, kind: "reopen" };
const unrelated = { id: "other", ticket: 8, kind: "assign", member: "Noor" };

function scenario(name, beforeReopen = () => {}) {
  const plan = start(name);
  const shared = plan.binding.kind === "attach";
  const createProject = (saved) =>
    shared ? startActor(plan.binding.id, plan.actor.program, saved) : undefined;
  let project = createProject();
  let link = connect(plan, "sync", project);
  const trace = [];
  function checkpoint(label) {
    trace.push({ label, view: link.actor.port.observe(7), log: structuredClone(link.state.log) });
  }
  function restart() {
    const saved = link.save();
    project = createProject(project?.save());
    link = connect(plan, "sync", project, saved);
  }
  link.submit(assign);
  assert.deepEqual(link.drain(), ["confirm"]);
  checkpoint("assigned");
  link.ask(7, "q57", "Noor");
  link.actor.port.failNext();
  link.submit(ask);
  assert.deepEqual(link.drain(), ["record_failure"]);
  assert.equal(link.state.pending.length, 1);
  assert.equal(link.actor.port.observe(7).questions.length, 0);
  checkpoint("unavailable");
  restart();
  link.submit(ask);
  restart(); // after posting but before consuming the saved event
  link.submit(ask); // known update id, lost acknowledgement
  assert.deepEqual(link.drain(), ["confirm", "unrelated or already settled"]);
  assert.deepEqual(link.state.pending, []);
  assert.equal(link.actor.port.observe(7).questions.length, 1);
  link.actor.comment(7, "q57", "Noor", "Use /support");
  assert.deepEqual(link.drain(), ["accepted"]);
  const [answer] = link.state.answers;
  assert.deepEqual(answer, { ticket: 7, question: "q57", member: "Noor", notes: "Use /support" });
  assert.equal(link.answerHere({ ...answer, notes: "Use /contact" }), "old question");
  trace.push({ answer });
  checkpoint("one question");
  link.submit(close);
  const old = link.actor.events.at(-1);
  link.drain();
  assert.equal(link.actor.port.observe(7).status, "closed");
  checkpoint("closed");
  beforeReopen(link.actor.port);
  link.submit(reopen);
  restart();
  link.drain();
  assert.equal(link.receive(old), "already seen");
  assert.equal(
    link.actor.port.observe(7).status,
    "open",
    "reopen must leave the outside issue open",
  );
  assert.equal(link.actor.port.observe(7).member, "Ada");
  assert.deepEqual(link.actor.port.observe(8), {
    ticket: 8,
    status: "open",
    member: null,
    questions: [],
  });
  assert.deepEqual(link.state.log, [
    { id: "a", observed: true },
    { id: "b", why: "unavailable" },
    { id: "b", observed: true },
    { id: "c", observed: true },
    { id: "d", observed: true },
  ]);
  assert.throws(
    () => link.actor.port.apply({ ...ask, prompt: "Other work" }),
    /conflicting update id/,
  );
  checkpoint("reopened");
  const native = link.actor.port.toJSON();
  link.stop();
  assert.equal(link.actor.alive, shared);
  return { trace, native };
}

test("four runs agree through a failure, lost acknowledgement, user answer and delayed close", () => {
  const [gh, lin, quotedGh, quotedLin] = forms.map((form) => scenario(form));
  for (const other of [lin, quotedGh, quotedLin]) assert.deepEqual(other.trace, gh.trace);
  assert.deepEqual(gh.native, quotedGh.native);
  assert.deepEqual(lin.native, quotedLin.native);
  assert.notDeepEqual(gh.native.issues, lin.native.issues);
  assert.equal(gh.native.issues[0].comments.length, 2);
  assert.equal(gh.native.issues[0].comments[1].body, "Use /support");
  assert.equal(lin.native.issues[0].threads[0].replies[0].markdown, "Use /support");
  assert.equal(lin.native.issues[0].threads[0].replies.length, 1);
});

for (const name of forms.slice(0, 2)) {
  test(name + " does not adopt old work or another flow's result, even on the same ticket", () => {
    const plan = start(name);
    const board = startActor(plan.binding.id, plan.actor.program);
    board.send({ input: "apply", payload: { update: unrelated } });
    const first = connect(plan, "first", board);
    const other = connect(plan, "second", board);
    assert.deepEqual(first.drain(), []);
    first.submit(assign);
    other.submit(ask);
    // A naive listener using only ticket number would accept both acknowledgements.
    assert.equal(board.events.filter((e) => e.payload.update.ticket === 7).length, 2);
    assert.equal(first.receive(board.events[2]), "gap");
    assert.deepEqual(first.drain(), ["confirm", "unrelated or already settled"]);
    assert.deepEqual(other.drain(), ["unrelated or already settled", "confirm"]);
    assert.deepEqual(first.state.log, [{ id: "a", observed: true }]);
    assert.deepEqual(other.state.log, [{ id: "b", observed: true }]);
    first.stop();
    assert.equal(board.alive, true);
    other.submit(close);
    assert.deepEqual(other.drain(), ["confirm"]);
    assert.throws(() => first.drain(), /ended/);
    const saved = other.save();
    const replacement = startActor("root/board/2", plan.actor.program);
    assert.throws(() => connect(plan, "second", replacement, saved), /replaced/);
    assert.equal(other.receive({ ...board.events.at(-1), id: replacement.id }), "wrong source");
    const changedPlan = bind(source(name), {
      running: new Map([["board", { ...plan.actor, id: replacement.id }]]),
    });
    assert.throws(() => connect(changedPlan, "second", replacement, saved), /old binding/);
  });
}

test("an observer that lost access cannot react to queued events after permission returns", () => {
  const plan = start("start-linear");
  const board = startActor(plan.binding.id, linear.name);
  const link = connect(plan, "one", board);
  link.submit(assign);
  assert.equal(link.receive(board.events[0], false), "revoked");
  assert.throws(() => link.receive(board.events[0], true), /ended/);
  assert.deepEqual(link.state.log, []);
  assert.equal(board.alive, true);
});

test("a clock supplied in either form fails on the same missing input", () => {
  const registry = { tracker: actor, clock: { ...clock, name: "clock", args: {} } };
  const header = "from /packs/fabrika use clock, tracker\n";
  for (const body of [
    'summon tracker --provider "clock" as tracker',
    "summon clock as clock\nsummon tracker --provider @clock as tracker",
  ])
    assert.throws(() => bind(header + body, { registry }), /unknown-input/);
});

test("a late q57 comment never fills q58, including after a restart", () => {
  for (const name of forms) {
    const plan = start(name);
    const shared =
      plan.binding.kind === "attach" ? startActor(plan.binding.id, plan.actor.program) : undefined;
    let link = connect(plan, "sync", shared);
    link.ask(7, "q57", "Noor");
    link.submit(ask);
    link.drain();
    assert.equal(
      link.answerHere({ ticket: 7, question: "q57", member: "Noor", notes: "Answered in fabsh" }),
      "accepted",
    );
    link.ask(7, "q58", "Noor");
    link.submit({ ...ask, id: "b2", question: "q58", prompt: "Which label?" });
    link.actor.comment(7, "q57", "Noor", "Late reply");
    link.actor.comment(7, "q58", "Ada", "Ineligible reply");
    link.actor.comment(7, "q58", "Noor", "Keep Help");
    link = connect(plan, "sync", shared, link.save());
    assert.deepEqual(link.drain(), ["confirm", "old question", "not permitted", "accepted"]);
    assert.deepEqual(
      link.state.answers.map((a) => a.notes),
      ["Answered in fabsh", "Keep Help"],
    );
    assert.deepEqual(link.drain(), []);
  }
});

test("the same behavior check detects a correctly shaped success that lies about reopening", () => {
  function breakReopen(port) {
    // The declared fields fit, yet no native state changes.
    port.apply = (update) => ({ event: "synced", payload: { update, receipt: { id: update.id } } });
  }
  for (const name of forms)
    assert.throws(() => scenario(name, breakReopen), /reopen must leave the outside issue open/);
});

test("missing evidence keeps the update pending and releases no further action", () => {
  for (const problem of [
    "offline",
    "different",
    "false success",
    "wrong ticket",
    "incomplete view",
  ]) {
    const plan = start("start-github");
    const board = startActor(plan.binding.id, plan.actor.program);
    const link = connect(plan, "one", board);
    if (problem === "offline")
      board.port.observe = () => {
        throw Error("offline");
      };
    if (problem === "incomplete view") board.port.observe = () => ({ status: "closed" });
    if (problem === "different")
      board.port.observe = () => ({ ticket: 7, status: "open", member: null, questions: [] });
    if (problem === "wrong ticket")
      board.port.observe = () => ({ ticket: 8, status: "closed", member: null, questions: [] });
    if (problem === "false success")
      board.port.apply = (update) => ({
        event: "synced",
        payload: { update, receipt: { id: update.id } },
      });
    link.submit(close);
    const expected =
      problem === "different" || problem === "false success" ? "different" : "unknown";
    assert.deepEqual(link.drain(), [expected]);
    assert.deepEqual(link.state.log, [{ id: "c", hold: expected }]);
    assert.deepEqual(link.state.pending, [close]);
    assert.equal(board.events.length, 1);
    const resumed = connect(plan, "one", board, link.save());
    assert.deepEqual(resumed.drain(), []);
    assert.deepEqual(resumed.state.pending, [close]);
  }
});

test("check both the actual saved event and its schema at delivery", () => {
  const plan = start("start-linear");
  const board = startActor(plan.binding.id, plan.actor.program);
  const link = connect(plan, "one", board);
  for (const bad of [
    { ...close, ticket: "7" },
    { ...close, ticket: -1 },
    { ...close, extra: true },
    { ...ask, prompt: null },
  ]) {
    assert.throws(() => link.submit(bad));
  }
  assert.equal(board.events.length, 0);
  assert.deepEqual(link.state.pending, []);
  link.submit(close);
  const forged = structuredClone(board.events[0]);
  forged.payload.update.ticket = 8;
  assert.equal(link.receive(forged), "unverified source record");
  assert.deepEqual(link.state.log, []);
  const actual = structuredClone(board.events[0]);
  delete board.events[0].payload.receipt;
  assert.throws(() => link.drain());
  assert.deepEqual(link.state.log, []);
  assert.equal(link.state.cursor, 0);
  board.events[0] = actual;
  assert.deepEqual(link.drain(), ["confirm"]);
});

test("a differently identified receipt and a changed update cannot settle pending work", () => {
  for (const fault of ["unrelated receipt", "changed body"]) {
    const plan = start("start-linear");
    const board = startActor(plan.binding.id, plan.actor.program);
    const link = connect(plan, "one", board);
    link.submit(close);
    if (fault === "changed body") board.events[0].payload.update.ticket = 8;
    else board.events[0].payload.receipt.id = "other";
    assert.deepEqual(link.drain(), ["conflict"]);
    assert.deepEqual(link.state.log, []);
    assert.deepEqual(link.state.pending, [close]);
  }
});

test("a stale binding cannot silently switch implementations or skip lost history", () => {
  const plan = start("start-github");
  const board = startActor(plan.binding.id, plan.actor.program);
  const link = connect(plan, "one", board);
  link.submit(assign);
  link.drain();
  const saved = link.save();
  assert.throws(
    () => connect(plan, "one", startActor(board.id, "linear_issues"), saved),
    /different running program/,
  );
  assert.throws(
    () => connect(plan, "one", startActor(board.id, plan.actor.program), saved),
    /missing event history/,
  );
});
