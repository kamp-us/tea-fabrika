// Run with node --test *.mjs. The driver plays the trusted scheduler and inbox.
// The native watcher sees only (shared state, input, listeners) and returns commands.
// No isolation of arbitrary JS, transport, durable store or real listener is modeled.
import assert from "node:assert/strict";
import test from "node:test";
import { isDeepStrictEqual as same } from "node:util";

const watch = (request, branch = "main") => ({ request, branch });
const send = (_, input, { changes }) => [changes.watch(input)];
const wait = (_, __, { changes }) => [changes.wait()];

class Host {
  live = { sandbox: "s1", github: "g1" };
  heads = { s1: "c11", g1: "c12", s2: "c13" };
  allowed = new Set(["Ada", "Scout"]);
  inbox = [];
  replies = [];
  receipts = new Map();
  log = { next: 0, ready: [], waiting: [], state: {}, turns: [], outbox: [] };

  constructor(fix = "all") {
    this.fix = fix;
  }

  // Prewired incoming edges. The body never supplies work, sender or actor.
  trial(input) {
    this.#accept(input, ["Ada"], { changes: "sandbox" });
  }
  audit(input) {
    this.#accept(input, ["Ada"], { changes: "github" });
  }
  delegatedAudit(input) {
    this.#accept(input, ["Ada", "Scout"], { changes: "github" });
  }
  compare(input) {
    this.#accept(input, ["Ada"], { changes: "sandbox", audit: "github" });
  }
  #accept(input, sender, ports) {
    const listeners = Object.entries(ports).map(([slot, name]) => ({
      slot,
      name,
      id: this.live[name],
    }));
    this.log.ready.push({
      work: ++this.log.next,
      input: structuredClone(input),
      sender,
      listeners,
    });
  }

  #step({ work, input, sender, listeners }, state, handler) {
    // The host recognizes commands made on this turn, never a claimed token id.
    const commands = new Map();
    function issue(action) {
      const token = Object.freeze({});
      commands.set(token, action);
      return token;
    }
    const available = {};
    for (const listener of listeners) {
      available[listener.slot] = {
        wait: () => issue({ wait: { work, input, sender, listeners: [listener] } }),
        watch: (body) =>
          issue({ work, sender, ...listener, op: "watch", body: structuredClone(body) }),
      };
    }
    return Array.from(handler(state, structuredClone(input), available), (token) => {
      const action = commands.get(token);
      if (!action) throw Error("foreign command");
      if (action.wait) return action;
      const { body } = action;
      if (
        !Number.isSafeInteger(body.request) ||
        typeof body.branch !== "string" ||
        !same(body, watch(body.request, body.branch))
      )
        throw Error("invalid fields");
      if (this.fix !== "none" && body.request !== input.request) throw Error("wrong request");
      if (this.fix === "all" && !same(body, input)) throw Error("wrong arguments");
      return action;
    });
  }

  next(handler) {
    const { ready, state: before, turns, waiting, outbox } = this.log;
    const frame = ready[0];
    const state = structuredClone(before);
    const actions = this.#step(frame, state, handler);
    ready.shift();
    turns.push({ frame, before, actions });
    this.log.state = state;
    for (const action of actions) {
      if (action.wait) waiting.push(action.wait);
      else outbox.push({ issuer: "watcher", number: outbox.length, ...action });
    }
  }
  wakeLast() {
    this.log.ready.push(this.log.waiting.pop());
  }
  replyLast() {
    // A test listener answers its own accepted watch. It selects no new listener.
    const { work, sender, slot, id } = this.replies.pop();
    this.log.ready.push({ work, sender, listeners: [], input: { slot, head: this.heads[id] } });
  }
  restart() {
    this.log = JSON.parse(JSON.stringify(this.log));
  }
  replayLast(handler) {
    const { frame, before, actions } = this.log.turns.at(-1);
    if (!same(this.#step(frame, structuredClone(before), handler), actions))
      throw Error("changed replay");
  }

  // The driver can delay, drop the reply, or try an altered packet. Every attempt
  // authenticates against the committed send before looking for a final answer.
  deliver(index, packet = this.log.outbox[index], authenticated = true) {
    const saved = this.log.outbox[index];
    if (!authenticated || !saved || !same(packet, saved)) return "conflict";
    const key = [saved.issuer, saved.number].join("/");
    if (this.receipts.has(key)) return this.receipts.get(key);
    let answer = "accepted";
    if (this.live[saved.name] !== saved.id) answer = "gone";
    else if (!saved.sender.every((person) => this.allowed.has(person))) answer = "denied";
    else {
      this.inbox.push(structuredClone(saved));
      this.replies.push(structuredClone(saved));
    }
    this.receipts.set(key, answer);
    return answer;
  }
}

test("one watcher handles 41 and 42, then resumes both in reverse after a checkpoint", () => {
  const h = new Host();
  h.trial(watch(41));
  h.audit(watch(42));
  h.next(wait);
  h.next(wait);
  h.restart();
  h.wakeLast();
  h.wakeLast();
  h.next(send);
  h.next(send);
  h.deliver(0);
  h.deliver(1);
  assert.deepEqual(
    h.inbox.map((m) => [m.body.request, m.id, m.sender]),
    [
      [42, "g1", ["Ada"]],
      [41, "s1", ["Ada"]],
    ],
  );
});

test("identical inputs cannot exchange saved commands or callbacks, even on the same edge", () => {
  const h = new Host("none");
  h.audit(watch(41));
  h.trial(watch(41));
  h.audit(watch(41));
  let saved, callback;
  h.next((_, body, { changes }) => {
    saved = changes.watch(body);
    callback = changes.watch;
    return [];
  });
  for (const target of ["s1", "g1"]) {
    for (const attempt of [() => saved, callback, (body) => ({ work: 1, id: "g1", body })]) {
      assert.throws(() => h.next((_, body) => [attempt(body)]), /foreign command/);
    }
    assert.throws(
      () => h.next((_, body, a) => [a.changes.watch({ ...body, work: 1, id: "g1" })]),
      /invalid fields/,
    );
    h.next(send);
    assert.equal(h.log.outbox.at(-1).id, target);
  }
  assert.equal(h.log.outbox.length, 2);
});

test("shared state sends 41 through audit 42 when only the listener is fixed", () => {
  const h = new Host("none");
  h.trial(watch(41, "trial-data"));
  h.audit(watch(42));
  h.next((state, body) => {
    state.saved = body;
    return [];
  });
  h.restart();
  h.next((state, _, { changes }) => [changes.watch(state.saved)]);
  h.deliver(0);
  assert.deepEqual(
    h.inbox.map((m) => [m.id, m.work, m.body]),
    [["g1", 2, watch(41, "trial-data")]],
  );
});

test("fixing the request still leaks the branch. Fixing both fields stops both substitutions", () => {
  for (const fix of ["request", "all"]) {
    const h = new Host(fix);
    h.trial(watch(41, "trial-data"));
    h.audit(watch(42));
    h.next((state, body) => {
      state.saved = body;
      return [];
    });
    assert.throws(() => h.next((s, _, a) => [a.changes.watch(s.saved)]), /wrong request/);
    const leak = (s, body, a) => [a.changes.watch({ ...body, branch: s.saved.branch })];
    if (fix === "all") {
      assert.throws(() => h.next(leak), /wrong arguments/);
      h.next(send);
    } else h.next(leak);
    h.deliver(0);
    assert.deepEqual(h.inbox[0].body, watch(42, fix === "all" ? "main" : "trial-data"));
  }
});

test("even exact arguments leave the decision to send observable", () => {
  const observed = [false, true].map((bit) => {
    const h = new Host();
    h.trial(watch(41, bit ? "yes" : "no"));
    h.audit(watch(42));
    h.next((s, input) => {
      s.bit = input.branch === "yes";
      return [];
    });
    h.next((s, input, a) => (s.bit ? send(s, input, a) : []));
    if (h.log.outbox.length) h.deliver(0);
    return h.inbox.length;
  });
  assert.deepEqual(observed, [0, 1]);
});

test("a comparison forks two waits and compares revisions after both replies", () => {
  const h = new Host();
  h.compare(watch(41));
  h.next((_, __, a) => [a.changes.wait(), a.audit.wait()]);
  h.restart();
  for (const slot of ["audit", "changes"]) {
    h.wakeLast();
    h.next((_, input, available) => {
      assert.deepEqual(Object.keys(available), [slot]);
      return [available[slot].watch(input)];
    });
  }
  h.deliver(0);
  h.deliver(1);
  assert.deepEqual(
    h.inbox.map((m) => [m.work, m.id, m.body.request]),
    [
      [1, "g1", 41],
      [1, "s1", 41],
    ],
  );
  const compareHeads = (state, { slot, head }, available) => {
    assert.deepEqual(available, {});
    state[slot] = head;
    if (state.changes && state.audit) state.match = state.changes === state.audit;
    return [];
  };
  h.replyLast();
  h.next(compareHeads);
  assert.equal(h.log.state.match, undefined);
  h.restart();
  h.replyLast();
  h.next(compareHeads);
  assert.deepEqual(h.log.state, { changes: "c11", audit: "c12", match: false });
});

test("an allowed comparison send cannot prove the source of identical data or that both were compared", () => {
  const [fromInput, fromState] = [false, true].map((useSaved) => {
    const h = new Host();
    h.trial(watch(41));
    h.next((s, body) => {
      s.saved = body;
      return [];
    });
    h.compare(watch(41));
    h.next((s, body, a) => [a.audit.watch(useSaved ? s.saved : body)]);
    assert.equal(h.deliver(0), "accepted");
    assert.deepEqual(
      h.inbox.map((m) => m.id),
      ["g1"],
    );
    return h.inbox;
  });
  assert.deepEqual(fromInput, fromState);
});

test("each sender is rechecked after a wait. A final refusal survives restored access", () => {
  const h = new Host();
  h.delegatedAudit(watch(42));
  h.next(wait);
  h.allowed.delete("Scout");
  h.wakeLast();
  h.next(send);
  assert.equal(h.deliver(0), "denied");
  h.allowed.add("Scout");
  assert.equal(h.deliver(0), "denied");
  h.delegatedAudit(watch(42));
  h.next(send);
  assert.equal(h.deliver(1), "accepted");
  assert.equal(h.inbox.length, 1);
});

for (const mode of ["repeat command", "call twice", "repeat wait", "two inputs"]) {
  test(`two deliveries with different send numbers: ${mode}`, () => {
    const h = new Host();
    h.trial(watch(41));
    if (mode === "two inputs") {
      h.trial(watch(41));
      h.next(send);
      h.next(send);
    } else if (mode === "repeat wait") {
      // An object copy fails. Returning the same valid wait twice saves two copies.
      assert.throws(
        () => h.next((_, __, a) => [structuredClone(a.changes.wait())]),
        /foreign command/,
      );
      h.next((_, __, a) => {
        const later = a.changes.wait();
        return [later, later];
      });
      h.restart();
      h.wakeLast();
      h.wakeLast();
      h.next(send);
      h.next(send);
    } else {
      h.next((_, input, { changes }) => {
        const first = changes.watch(input);
        return [first, mode === "repeat command" ? first : changes.watch(input)];
      });
    }
    for (const n of [0, 0, 1, 1]) assert.equal(h.deliver(n), "accepted");
    assert.equal(h.inbox.length, 2);
    assert.deepEqual([h.inbox[0].work, h.inbox[0].number], [1, 0]);
    assert.deepEqual(h.inbox[1], { ...h.inbox[0], work: mode === "two inputs" ? 2 : 1, number: 1 });
  });
}

test("a delayed send cannot follow a reused name. Fresh work can", () => {
  const h = new Host();
  h.trial(watch(41));
  h.next(wait);
  h.live.sandbox = "s2";
  h.restart();
  h.wakeLast();
  h.next(send);
  assert.equal(h.deliver(0), "gone");
  h.trial(watch(41));
  h.next(send);
  assert.equal(h.deliver(1), "accepted");
  assert.deepEqual(
    h.inbox.map((m) => m.id),
    ["s2"],
  );
});

test("lost reply, replacement and replay. Only an authenticated exact retry gets the old answer", () => {
  const h = new Host("none");
  h.trial(watch(41));
  h.next(send);
  h.deliver(0); // reply lost
  h.live.sandbox = "s2";
  h.allowed.delete("Ada");
  h.restart();
  h.replayLast(send);
  assert.throws(() => h.replayLast((_, __, a) => [a.changes.watch(watch(42))]), /changed replay/);
  const original = h.log.outbox[0];
  for (const edit of [{ sender: ["Scout"] }, { id: "s2" }, { work: 2 }, { body: watch(42) }]) {
    assert.equal(h.deliver(0, { ...original, ...edit }), "conflict");
  }
  assert.equal(h.deliver(0, original, false), "conflict");
  assert.equal(h.deliver(0), "accepted");
  assert.equal(h.log.outbox.length, 1);
  assert.deepEqual(
    h.inbox.map((m) => m.id),
    ["s1"],
  );
});
