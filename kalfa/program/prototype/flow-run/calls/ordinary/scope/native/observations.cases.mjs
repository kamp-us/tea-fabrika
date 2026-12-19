import assert from "node:assert/strict";
import test from "node:test";

// One public watcher. Only the checked start data chooses destinations and payloads.
// The source id stands for a stable actor, not its name or current pid.
const sandbox = "sandbox#1",
  github = "github#2";
function start(trial = 41, audit = 42, changes = sandbox, reviews = github) {
  const watch = (slot, actor, request) => ({
    id: "run7/" + slot,
    actor,
    input: "watch",
    request,
    sender: "Ada",
  });
  return {
    trial: watch("trial", changes, trial),
    audit: watch("audit", reviews, audit),
  };
}

// A real, import-free function over two small integer commit ids.
// (module (func (export "f") (param i32 i32) (result i32)
//   local.get 0 local.get 1 i32.eq))  Use i32.ne to model a buggy comparison.
function comparator(op = "46") {
  const bytes =
    "0061736d0100000001070160027f7f017f03020100070501016600000a0901070020002001" + op + "0b";
  return new WebAssembly.Module(Buffer.from(bytes, "hex"));
}

// Separate in-memory journals. Each write models a single local commit.
const restart = (state) => JSON.parse(JSON.stringify(state));
function run(plan = start()) {
  return {
    host: { saved: structuredClone(plan), seen: { trial: 0, audit: 0 }, latest: {}, results: [] },
    sources: { [sandbox]: {}, [github]: {} },
    allowed: [sandbox, github],
  };
}

// Register the return path in saved BEFORE contacting a listener. 'open' may
// answer synchronously. A retry reads the same receipt and the same answer log.
function open(r, slot, head, proposed = r.host.saved[slot]) {
  assert.deepEqual(proposed, r.host.saved[slot], "changed send");
  const { actor, id } = proposed;
  const source = r.sources[actor];
  assert.ok(source, "gone");
  if (source[id]) {
    assert.deepEqual(source[id].receipt, proposed, "changed delivery");
  } else {
    assert.ok(r.allowed.includes(actor), "denied");
    source[id] = { receipt: structuredClone(proposed), events: [head] };
  }
  return structuredClone(source[id].receipt);
}

// A shared change can advance multiple subscriptions independently.
function changed(r, actor, request, head) {
  for (const { receipt, events } of Object.values(r.sources[actor])) {
    if (receipt.request === request && events.at(-1) !== head) events.push(head);
  }
}

// A notification is only a wake. Pull the next observation from the original
// source log. No callback can claim a head, caller, slot, or destination.
function pull(r, slot, receipt, module = comparator()) {
  const { saved, seen, latest, results } = r.host;
  assert.deepEqual(receipt, saved[slot], "wrong receipt");
  const { actor, id } = saved[slot];
  assert.ok(r.allowed.includes(actor), "denied");
  const stream = r.sources[actor]?.[id];
  assert.deepEqual(stream?.receipt, saved[slot], "wrong source");
  const head = stream.events[seen[slot]];
  if (head === undefined) return;
  assert.ok(Number.isInteger(head) && head > 0 && head <= 0x7fffffff);
  const next = { ...latest, [slot]: { id, actor, head, number: seen[slot] + 1 } };
  const { trial, audit } = next;
  if (trial && audit) {
    assert.ok(r.sources[trial.actor] && r.sources[audit.actor], "gone");
    assert.ok(r.allowed.includes(trial.actor) && r.allowed.includes(audit.actor), "denied");
    assert.deepEqual(WebAssembly.Module.imports(module), []);
    const answer = new WebAssembly.Instance(module).exports.f(trial.head, audit.head);
    assert.ok(answer === 0 || answer === 1, "no commands or labels");
    results.push({ trial, audit, equal: Boolean(answer) });
  }
  r.host.latest = next;
  seen[slot]++;
  return head;
}

test("two genuine sources, reversed receipts and reversed delivery order", () => {
  const r = run(),
    a = open(r, "trial", 11),
    b = open(r, "audit", 12);
  assert.throws(() => pull(r, "trial", b), /wrong receipt/);
  assert.throws(() => pull(r, "audit", a), /wrong receipt/);
  assert.equal(pull(r, "audit", b), 12);
  assert.equal(r.host.results.length, 0);
  assert.equal(pull(r, "trial", a), 11);
  changed(r, sandbox, 41, 12);
  pull(r, "trial", a);
  assert.deepEqual(
    r.host.results.map((x) => x.equal),
    [false, true],
  );
  assert.deepEqual(
    r.host.results.map((x) => [x.trial.actor, x.audit.actor]),
    [
      [sandbox, github],
      [sandbox, github],
    ],
  );
  assert.deepEqual([a.request, b.request], [41, 42]);
});

test("even truthful sources and correct code cannot certify simultaneous agreement", () => {
  const r = run(),
    a = open(r, "trial", 11),
    b = open(r, "audit", 12);
  pull(r, "trial", a);
  pull(r, "audit", b);
  changed(r, sandbox, 41, 13); // real pair 11/12 -> 13/12
  changed(r, github, 42, 11); //           13/12 -> 13/11
  pull(r, "audit", b); // observed pair 11/11
  const match = r.host.results.at(-1);
  assert.equal(match.equal, true);
  assert.deepEqual([match.trial.number, match.audit.number], [1, 2]);
  pull(r, "trial", a);
  assert.deepEqual(
    r.host.results.map((x) => x.equal),
    [false, true, false],
  );
});

test("same exact watch twice, one push, two independent cursors", () => {
  const r = run(start(41, 41, sandbox, sandbox));
  const a = open(r, "trial", 11);
  changed(r, sandbox, 41, 12);
  const b = open(r, "audit", 12);
  assert.notEqual(a.id, b.id);
  assert.throws(() => pull(r, "trial", b), /wrong receipt/);
  changed(r, sandbox, 41, 13);
  changed(r, sandbox, 41, 13);
  assert.deepEqual(
    [pull(r, "audit", b), pull(r, "audit", b), pull(r, "audit", b)],
    [12, 13, undefined],
  );
  assert.equal(r.host.seen.trial, 0);
  assert.deepEqual([pull(r, "trial", a), pull(r, "trial", a), pull(r, "trial", a)], [11, 12, 13]);
  assert.deepEqual(r.host.seen, { trial: 3, audit: 2 });
});

test("a late edge misses the current answer; saved subscription survives lost receipt and crash", () => {
  const r = run();
  open(r, "trial", 11); // listener has already answered, receipt lost
  const log = r.sources[sandbox]["run7/trial"].events,
    late = log.length;
  changed(r, sandbox, 41, 12);
  assert.deepEqual(log.slice(late), [12]);
  const recovered = restart(r);
  const a = open(recovered, "trial", 99); // no second registration or fresh snapshot
  assert.equal(pull(recovered, "trial", a), 11);
  const again = restart(recovered);
  assert.equal(pull(again, "trial", a), 12);
  assert.equal(pull(again, "trial", a), undefined);
});

test("changed send is refused before first dispatch and cache, even to an allowed peer", () => {
  const r = run(),
    a = r.host.saved.trial;
  for (const pass of [0, 1]) {
    if (pass) open(r, "trial", 11);
    for (const edit of [
      { actor: github },
      { request: 42 },
      { id: "run7/audit" },
      { sender: "Noor" },
    ]) {
      assert.throws(() => open(r, "trial", 77, { ...a, ...edit }), /changed send/);
    }
    assert.equal(Object.keys(r.sources[sandbox]).length, pass);
    assert.deepEqual(r.sources[github], {});
  }
});

test("replaced source, revoked access, wrong origin or payload after both opens", () => {
  const r = run(),
    a = open(r, "trial", 11),
    b = open(r, "audit", 12);
  pull(r, "audit", b);
  r.allowed = [sandbox];
  assert.throws(() => pull(r, "trial", a), /denied/);
  r.allowed.push(github);
  assert.throws(() => pull(r, "trial", { ...a, actor: github }), /wrong receipt/);
  assert.throws(() => pull(r, "trial", { ...a, request: 42 }), /wrong receipt/);
  assert.throws(() => pull(r, "trial", { ...a, head: 12 }), /wrong receipt/);
  const stale = restart(r);
  delete stale.sources[github];
  assert.throws(() => pull(stale, "trial", a), /gone/); // cached audit is no live binding
  delete r.sources[sandbox];
  r.sources["sandbox#3"] = {};
  assert.throws(() => pull(r, "trial", a), /wrong source/);
  assert.deepEqual(r.host.results, []);
});

test("boundary: commands fail; an incorrect boolean, or false source data, still passes", () => {
  const r = run(),
    a = open(r, "trial", 11),
    b = open(r, "audit", 12);
  pull(r, "trial", a);
  assert.throws(() => pull(r, "audit", b, () => ({ to: github, request: 41 })), TypeError);
  assert.throws(() => pull(r, "audit", b, comparator("6a")), /no commands/); // i32.add
  pull(r, "audit", b, comparator("47"));
  const verdict = r.host.results[0];
  assert.equal(verdict.equal, true);
  assert.notEqual(verdict.trial.head, verdict.audit.head);
  const actualSandboxHead = 11;
  changed(r, sandbox, 41, 12); // trusted source falsely reports audit head as trial's
  pull(r, "trial", a);
  assert.equal(r.host.results[1].equal, true);
  assert.notEqual(r.host.results[1].trial.head, actualSandboxHead);
});

test("the checked data still determines power, including indirect sends from an edge", () => {
  // An approved but mistaken field mapping, and an edge that trusts the boolean.
  const r = run(start(42, 41));
  const a = open(r, "trial", 11),
    b = open(r, "audit", 12);
  assert.deepEqual([a.request, b.request], [42, 41]);
  pull(r, "trial", a);
  pull(r, "audit", b, comparator("47"));
  const outbound = r.host.results.filter((x) => x.equal).map(() => "send via approved edge");
  assert.equal(outbound.length, 1);
});
