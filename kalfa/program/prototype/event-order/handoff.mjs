// Exercise handoff and final-stop races in a real local SQLite Ledger.
// Identity, work, permission, and the Mac's durable live-attempt claim are stand-ins.
// No provider, cross-computer transport, real prompt, or charge is exercised.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { Ledger } from "@kalfa/ledger";
import { fromNodeSqlite, layer } from "@kalfa/ledger/sqlite";
import { Effect, Option, Result } from "effect";

const run = Effect.runPromise;
const directory = mkdtempSync(join(tmpdir(), "event-handoff-"));
const path = join(directory, "project.sqlite");
let db;
let ledger;
async function reopen() {
  db?.close();
  db = new DatabaseSync(path);
  ledger = await run(Effect.service(Ledger).pipe(Effect.provide(layer(fromNodeSqlite(db)))));
}
const transact = (fn) => run(ledger.transaction(fn));
const get = (tx, stream, id) => Option.getOrUndefined(tx.get(stream, id))?.body;
function save(tx, stream, id, body) {
  const result = tx.append(stream, id, { type: "fact", body });
  if (Result.isFailure(result)) throw result.failure;
  return result.success;
}
function state(tx, owner) {
  const stream = `owner/${owner}`;
  const head = tx.head(stream).revision;
  return (
    get(tx, stream, `state-${head}`) ?? { ended: false, grant: true, reservation: 1, paused: false }
  );
}
function change(tx, owner, delta) {
  const stream = `owner/${owner}`;
  save(tx, stream, `state-${tx.head(stream).revision + 1}`, { ...state(tx, owner), ...delta });
}
const update = (owner, delta) => transact((tx) => change(tx, owner, delta));
const request = (owner, id, input = "review") => ({
  issuer: "ada-prompt",
  id,
  owner,
  input,
  reservation: 1,
});
const key = (req) => `${req.issuer}-${req.id}`;
// Authenticate before looking up any prior answer; changed reuse cannot get the old receipt.
function decision(tx, stream, req, credential, decide) {
  if (credential !== req.issuer || req.issuer !== "ada-prompt")
    return { outcome: "unauthenticated" };
  const id = key(req);
  const prior = get(tx, stream, id);
  if (prior) {
    return JSON.stringify(prior.request) === JSON.stringify(req)
      ? prior.answer
      : { outcome: "conflict" };
  }
  const pendingStream = `${stream}/pending`;
  const pending = get(tx, pendingStream, id);
  if (pending && JSON.stringify(pending.request) !== JSON.stringify(req))
    return { outcome: "conflict" };
  const answer = decide();
  if (answer.outcome === "ancestor paused") {
    if (!pending) save(tx, pendingStream, id, { request: req });
  } else {
    save(tx, stream, id, { request: req, answer });
  }
  return answer;
}
const intent = (req) => transact((tx) => save(tx, "outgoing", key(req), req));
function accept(req, credential = req.issuer) {
  return transact((tx) =>
    decision(tx, "receipts", req, credential, () => {
      const facts = state(tx, req.owner);
      if (facts.ended) return { outcome: "ended" };
      if (!facts.grant) return { outcome: "denied" };
      const placement = save(tx, `inbox/${req.owner}`, key(req), req);
      return { outcome: "accepted", position: placement.position };
    }),
  );
}
function take(req) {
  return transact((tx) => {
    assert(get(tx, `inbox/${req.owner}`, key(req)));
    assert(!state(tx, req.owner).ended);
    save(tx, "taken", key(req), { owner: req.owner });
  });
}
function end(owner, requests) {
  return transact((tx) => {
    if (state(tx, owner).ended) return;
    change(tx, owner, { ended: true });
    for (const req of requests) {
      if (!get(tx, `inbox/${owner}`, key(req))) continue;
      const outcome = get(tx, "taken", key(req))
        ? "handling outcome unknown"
        : "accepted but never taken";
      save(tx, "sender-outcomes", key(req), { outcome });
    }
  });
}
const fate = (req) => transact((tx) => get(tx, "sender-outcomes", key(req))?.outcome);
// The Mac saves and retires attempts independently. Reopening this object is simulated,
// while reopening the project below really closes and opens its SQLite file.
const attempts = new Map();
const ready = (id) => attempts.set(id, "ready");
const retire = (id) => attempts.set(id, "retired");
function claim(id, answer) {
  if (attempts.get(id) !== "ready" || answer.outcome !== "admitted" || answer.attempt !== id)
    return false;
  attempts.set(id, "claimed");
  return true;
}
function admit(req, credential = req.issuer) {
  return transact((tx) =>
    decision(tx, "admissions", req, credential, () => {
      const facts = state(tx, req.owner);
      if (facts.ended) return { outcome: "ended" };
      if (facts.paused) return { outcome: "ancestor paused" };
      if (!facts.grant) return { outcome: "denied" };
      if (facts.reservation !== req.reservation) return { outcome: "wrong holder/version" };
      // The request represents the authenticated ready attempt. The project cannot
      // read current Mac state atomically; the Mac checks still-live readiness at claim.
      if (!req.attempt) return { outcome: "not ready" };
      return { outcome: "admitted", attempt: req.attempt };
    }),
  );
}
const turn = (owner, id) => ({ ...request(owner, id), attempt: `mac-${id}` });
const observe = (req) =>
  transact((tx) => get(tx, "usage", key(req)) ?? { outcome: "unknown; wait" });
function result(req, cents) {
  return transact((tx) => {
    assert.equal(attempts.get(req.attempt), "claimed");
    assert.equal(get(tx, "admissions", key(req)).answer.outcome, "admitted");
    const previous = get(tx, "usage", key(req));
    if (previous) {
      assert.equal(previous.cents, cents);
      return previous;
    }
    const record = { cents, routed: !state(tx, req.owner).ended };
    save(tx, "usage", key(req), record);
    if (record.routed) save(tx, "routes", key(req), { owner: req.owner });
    return record;
  });
}
const show = (message) => console.log(message);

try {
  await reopen();
  const pending = request("intent-owner", "intent");
  await intent(pending);
  await end(pending.owner, [pending]);
  await reopen();
  assert.deepEqual(await accept(pending), { outcome: "ended" });
  assert.equal(await fate(pending), undefined);
  show("Saved intent only: owner ends, no inbox acceptance or paid work.");

  const waiting = request("message-owner", "waiting");
  const handling = request(waiting.owner, "handling");
  const earlier = await accept(handling);
  const first = await accept(waiting);
  assert.equal(earlier.outcome, "accepted");
  assert.equal(first.outcome, "accepted");
  assert(earlier.position < first.position);
  await take(handling);
  await end(waiting.owner, [waiting, handling]);
  await reopen();
  await end(waiting.owner, [waiting, handling]);
  assert.equal(await transact((tx) => tx.head(`owner/${waiting.owner}`).revision), 1);
  assert.equal(await transact((tx) => tx.head("sender-outcomes").revision), 2);
  assert.deepEqual(await accept(waiting), first);
  assert.deepEqual(await accept(waiting, "other"), { outcome: "unauthenticated" });
  assert.deepEqual(await accept({ ...waiting, input: "changed" }), { outcome: "conflict" });
  assert.deepEqual(await accept({ ...waiting, owner: "replacement" }), { outcome: "conflict" });
  assert.equal(await fate(waiting), "accepted but never taken");
  assert.equal(await fate(handling), "handling outcome unknown");
  show(
    "Lost receipt: same placement after end/reopen, changed input/owner conflicts; untouched and handling-unknown stay distinct.",
  );

  const denied = turn("grant-owner", "denied");
  ready(denied.attempt);
  await update(denied.owner, { grant: false });
  assert.equal((await admit(denied)).outcome, "denied");
  await update(denied.owner, { grant: true });
  await reopen();
  assert.equal((await admit(denied)).outcome, "denied");
  const fresh = turn(denied.owner, "fresh");
  ready(fresh.attempt);
  assert.equal((await admit(fresh)).outcome, "admitted");
  retire(fresh.attempt);
  await end(fresh.owner, []);
  await reopen();
  const delayed = await admit(fresh);
  assert.equal(delayed.outcome, "admitted");
  assert(!claim(fresh.attempt, delayed));
  assert(!claim("mac-unknown", { outcome: "admitted", attempt: "mac-unknown" }));
  show(
    "Revocation: committed refusal survives regrant; fresh admission reply to retired attempt or unknown attempt cannot prompt.",
  );

  for (const [id, delta, outcome] of [
    ["reservation", { reservation: 2 }, "wrong holder/version"],
    ["stop", { ended: true }, "ended"],
  ]) {
    const req = turn(`${id}-owner`, id);
    ready(req.attempt);
    await update(req.owner, delta);
    assert.equal((await admit(req)).outcome, outcome);
  }
  const paused = turn("pause-owner", "paused");
  ready(paused.attempt);
  await update(paused.owner, { paused: true });
  const held = await admit(paused);
  assert.equal(held.outcome, "ancestor paused");
  assert(!claim(paused.attempt, held));
  assert.equal(await transact((tx) => get(tx, "admissions", key(paused))), undefined);
  await reopen();
  assert.deepEqual(await admit({ ...paused, input: "changed" }), { outcome: "conflict" });
  await update(paused.owner, { paused: false, grant: false });
  assert.equal((await admit(paused)).outcome, "denied");
  const resumed = turn("resume-owner", "resumed");
  ready(resumed.attempt);
  await update(resumed.owner, { paused: true });
  assert.equal((await admit(resumed)).outcome, "ancestor paused");
  await update(resumed.owner, { paused: false });
  assert.equal((await admit(resumed)).outcome, "admitted");
  retire(resumed.attempt);
  show(
    "New handoffs check reservation, pause and final end inside the write. Paused work holds; resume rechecks a live grant.",
  );

  const running = turn("paid-owner", "paid");
  ready(running.attempt);
  const approval = await admit(running);
  assert(claim(running.attempt, approval));
  await reopen();
  assert.deepEqual(await admit(running), approval);
  assert(!claim(running.attempt, approval));
  const admissions = await transact((tx) => tx.head("admissions").revision);
  assert.deepEqual(await observe(running), { outcome: "unknown; wait" });
  assert.deepEqual(await observe(running), { outcome: "unknown; wait" });
  assert.equal(await transact((tx) => tx.head("admissions").revision), admissions);
  assert.deepEqual(await admit({ ...running, attempt: "different-attempt" }), {
    outcome: "conflict",
  });
  show(
    "Silence after claim: repeat observation waits, creates no admission, and cannot change the attempt on retry.",
  );
  await end(running.owner, []);
  await reopen();
  assert.deepEqual(await result(running, 40), { cents: 40, routed: false });
  await reopen();
  assert.deepEqual(await result(running, 40), { cents: 40, routed: false });
  assert.equal(await transact((tx) => tx.head("usage").revision), 1);
  assert.equal(await transact((tx) => tx.head("routes").revision), 0);
  show(
    "Claim wins first: one simulated $0.40 usage entry after end and reopen, no further route, no repeat claim.",
  );
} finally {
  db?.close();
  rmSync(directory, { recursive: true, force: true });
}
