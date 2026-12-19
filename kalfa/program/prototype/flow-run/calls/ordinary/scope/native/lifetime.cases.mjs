// Throwaway model. Can a delayed reply use any address saved by this actor?
// One computer. The host supplies authenticated identities and already bound sends.
// JSON round trips stand in for recovery. No actual storage, signer or listener runs.
import assert from "node:assert/strict";
import { test } from "node:test";
import { isDeepStrictEqual } from "node:util";

const save = (value) => JSON.parse(JSON.stringify(value));
const key = ({ issuer, send }) => JSON.stringify([issuer, send]);
const trial = {
  issuer: "A",
  from: "trial",
  send: 42,
  sender: ["Ada", "Scout"],
  name: "sandbox",
  target: "S",
  input: { watch: 41 },
};
const other = { ...trial, issuer: "B", from: "peer" };

function start() {
  return {
    actors: {
      trial: { id: "A", pid: 1 },
      peer: { id: "B", pid: 2 },
      sandbox: { id: "S", pid: 3 },
      github: { id: "G", pid: 4 },
    },
    allowed: ["Ada", "Scout"],
    finals: {},
    inbox: [],
  };
}

// Model the inbox decision in one indivisible destination step.
// https://github.com/kamp-us/tea-fabrika/issues/3644#issuecomment-7833339450
function admit(state, message, authenticated = true) {
  if (!authenticated || !message.sender?.length) return "unauthenticated";
  const id = key(message);
  const prior = state.finals[id];
  if (prior) return isDeepStrictEqual(prior.message, message) ? prior.answer : "conflict";

  const actor = state.actors[message.name];
  let answer;
  if (actor?.id !== message.target) answer = "NoProcess";
  else if (actor.restart === "deciding") return "wait";
  else if (!message.sender.every((person) => state.allowed.includes(person))) answer = "denied";
  else answer = { receipt: state.inbox.push(save(message)) }; // Live or owed a restart.
  state.finals[id] = save({ message, answer });
  return answer;
}

test("the same send before and after a change, with loss on either side of admission", () => {
  const changes = [
    [(s) => (s.actors.sandbox = { id: "replacement", pid: 5 }), "NoProcess"],
    [(s) => delete s.actors.sandbox, "NoProcess"], // The project listener is still live.
    [(s) => (s.actors.sandbox = { id: "S", pid: 5 }), { receipt: 1 }],
    [(s) => (s.allowed = ["Ada"]), "denied"],
    [(s) => (s.allowed = ["Scout"]), "denied"],
  ];
  for (const [change, fresh] of changes) {
    for (const first of ["lost request", "deciding", "lost receipt", "owed"]) {
      const state = start();
      const accepted = first === "lost receipt" || first === "owed";
      if (first === "deciding" || first === "owed")
        state.actors.sandbox = { id: "S", restart: first };
      if (first !== "lost request") {
        assert.deepEqual(admit(state, trial), accepted ? { receipt: 1 } : "wait");
      }
      const resumed = save(state);
      if (resumed.actors.sandbox.restart) resumed.actors.sandbox = { id: "S", pid: 6 };
      change(resumed);
      const expected = accepted ? { receipt: 1 } : fresh;
      assert.deepEqual(admit(resumed, save(trial)), expected);
      assert.deepEqual(resumed.inbox, expected.receipt ? [trial] : []);
    }
  }
});

test("authentication and exact comparison precede a cached receipt", () => {
  const s = start();
  assert.equal(admit(s, trial, false), "unauthenticated");
  assert.equal(admit(s, { ...trial, sender: [] }), "unauthenticated");
  assert.deepEqual(s.finals, {});
  assert.deepEqual(admit(s, trial), { receipt: 1 });
  assert.equal(admit(s, trial, false), "unauthenticated");
  for (const changed of [
    { sender: ["Ada"] },
    { target: "replacement" },
    { name: "github", target: "G" },
    { input: { watch: 42 } },
  ]) {
    assert.equal(admit(s, { ...trial, ...changed }), "conflict");
  }
  assert.deepEqual(s.inbox, [trial]);
});

test("restored access takes a new send even when the first refusal was lost", () => {
  const s = start();
  s.allowed.pop();
  assert.equal(admit(s, trial), "denied");
  s.allowed.push("Scout");
  assert.equal(admit(s, trial), "denied");
  assert.deepEqual(admit(s, { ...trial, send: 43 }), { receipt: 1 });
});

// Hypothesis. The listener saved a reference to each accepted watch.
// Only the host selects the current actor, completed work and stable reply send id.
// The handler picks a saved reference. The weaker rule checks possession alone.
function reply(s, wake, ref, head, requireMatch = true) {
  const saved = s.finals[ref];
  if (!saved?.answer.receipt || saved.message.target !== wake.actor) return "wrong actor";
  if (!Object.hasOwn(saved.message.input, "watch")) return "no watch";
  if (requireMatch && wake.work !== ref) return "wrong work";
  const call = saved.message;
  return admit(s, {
    issuer: wake.actor,
    send: wake.send,
    sender: call.sender,
    name: call.from,
    target: call.issuer,
    replyTo: ref,
    input: { observe: call.input.watch, head },
  });
}

test("identical watches from two callers complete in reverse order", () => {
  const s = start();
  assert.deepEqual(admit(s, trial), { receipt: 1 });
  assert.deepEqual(admit(s, other), { receipt: 2 });
  const a = { actor: "S", work: key(trial), send: 8 };
  const b = { actor: "S", work: key(other), send: 7 };
  const weak = save(s);
  assert.deepEqual(reply(weak, b, a.work, "c2", false), { receipt: 3 });
  assert.equal(weak.inbox.at(-1).target, "A"); // B's completion went to A.

  const resumed = save(s);
  resumed.actors.sandbox.pid = 5;
  assert.equal(reply(resumed, b, a.work, "c2"), "wrong work");
  assert.deepEqual(reply(resumed, b, b.work, "c2"), { receipt: 3 });
  // Both callers used 42. The listener needs its own distinct number for each reply.
  assert.equal(reply(resumed, { ...a, send: b.send }, a.work, "c1"), "conflict");
  assert.deepEqual(reply(resumed, a, a.work, "c1"), { receipt: 4 });
  assert.deepEqual(
    resumed.inbox.slice(2).map((m) => m.target),
    ["B", "A"],
  );
  // Even a correct route cannot prove the handler reported the right head.
  assert.deepEqual(reply(s, b, b.work, "c1"), { receipt: 3 });
});

test("one incoming push can match both watches but names neither call", () => {
  const s = start();
  admit(s, trial);
  admit(s, other);
  const push = { watch: 41, head: "c3" };
  const matches = s.inbox.filter((m) => m.input.watch === push.watch);
  assert.deepEqual(matches.map(key), [key(trial), key(other)]);
  // With no independent match to the original work, the stricter rule rejects both.
  for (const match of matches) {
    assert.equal(reply(s, { actor: "S" }, key(match), push.head), "wrong work");
  }
  // A host that understands the subscriptions can associate each delivery separately.
  for (const [i, match] of matches.entries()) {
    const wake = { actor: "S", work: key(match), send: i + 1 };
    assert.deepEqual(reply(s, wake, key(match), push.head), { receipt: i + 3 });
  }
});

test("a caller restart preserves replies but a fresh caller or listener inherits nothing", () => {
  const s = start();
  admit(s, trial);
  const wake = { actor: "S", work: key(trial), send: 1 };
  const restarted = save(s);
  restarted.actors.trial.pid = 5;
  assert.deepEqual(reply(restarted, wake, wake.work, "c1"), { receipt: 2 });
  restarted.actors.trial = { id: "new caller", pid: 6 };
  assert.deepEqual(reply(restarted, wake, wake.work, "c1"), { receipt: 2 });
  assert.equal(restarted.inbox.length, 2);
  const replaced = save(s);
  replaced.actors.trial = restarted.actors.trial;
  assert.equal(reply(replaced, wake, wake.work, "c1"), "NoProcess");
  assert.deepEqual(replaced.inbox, [trial]);
  assert.equal(reply(s, { ...wake, actor: "G" }, wake.work, "c1"), "wrong actor");
  s.actors.sandbox = { id: "new listener", pid: 7 };
  const fresh = { ...wake, actor: s.actors.sandbox.id };
  assert.equal(reply(s, fresh, wake.work, "c1"), "wrong actor");
  assert.deepEqual(s.inbox, [trial]);
});

test("a delayed reply still carries both senders and checks their current access", () => {
  const s = start();
  admit(s, trial);
  s.allowed = ["Ada"];
  assert.equal(reply(s, { actor: "S", work: key(trial), send: 1 }, key(trial), "c1"), "denied");
  assert.deepEqual(s.inbox, [trial]);
});

test("an inbox receipt cannot answer the next identical question", () => {
  const s = start();
  const fix = { ...trial, name: "peer", target: "B", input: { fix: "rename", question: 3 } };
  assert.deepEqual(admit(s, fix), { receipt: 1 });
  const resumed = save(s);
  resumed.actors.peer.pid = 5;
  const open = 4;
  assert.deepEqual(admit(resumed, fix), { receipt: 1 });
  assert.deepEqual(admit(resumed, { ...fix, send: 43 }), { receipt: 2 });
  assert.deepEqual(admit(resumed, { ...fix, send: 44, input: { ...fix.input, question: open } }), {
    receipt: 3,
  });
  // At the flow. Other facts and permissions are unchanged across both questions.
  const answers = resumed.inbox.filter((m) => m.input.question === open);
  assert.deepEqual(
    answers.map((m) => m.send),
    [44],
  );
});
