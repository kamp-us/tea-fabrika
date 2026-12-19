// Run from tea-fabrika/kalfa/ledger. See README.md for the model and its limits.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempDisposableSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

const fromLedger = createRequire(resolve("package.json"));
const load = (id) => import(fromLedger.resolve(id));
const { Ledger, EntryId } = await load("@kalfa/ledger");
const sqlite = await load("@kalfa/ledger/sqlite");
const { Effect, Option, Result } = await load("effect");
const run = Effect.runSync;
const open = (db) => run(Effect.provide(Ledger, sqlite.layer(sqlite.fromNodeSqlite(db))));
const step = (ledger, fn) => run(ledger.transaction(fn));
const rows = (tx, stream) => {
  const entries = [];
  let next = Option.some(0);
  while (Option.isSome(next)) {
    const page = tx.read(stream, next.value);
    entries.push(...page.entries);
    next = page.next;
  }
  return entries;
};
const keep = (tx, [stream, id, entry]) => {
  const result = tx.append(stream, EntryId.make(id), entry);
  if (Result.isFailure(result)) throw result.failure;
  return result.success;
};
const record = (ledger, id, [stream, type, body]) =>
  step(ledger, (tx) => keep(tx, [stream, id, { type, body }]));

const sender = "sender-1";
const request = { room: "room-1", flow: "flow-1", run: "run-1", name: "t7", target: "proc-1" };
const receipt = "requests/room-1",
  held = "names/t7",
  pending = "intents/flow-1";
const control = "state/flow-1",
  permission = "may-send/sender-1",
  inbox = "inbox/t7";
const acceptance = [
  [receipt, "press-1", { type: "Accepted", body: request, metadata: { by: sender } }],
  [held, "hold-1", { type: "Held", body: request }],
  [pending, "edge-1", { type: "Intent", body: { ...request, press: "press-1", by: sender } }],
];

// Only the first row identifies this request. Its Placed is the receipt.
// The split model returns on an existing request, assuming the other rows exist.
function accept(ledger, mode, by = sender, cut = () => {}) {
  const first = [receipt, "press-1", { type: "Accepted", body: request, metadata: { by } }];
  const start = (tx) => {
    const prior = Option.getOrUndefined(tx.get(receipt, "press-1"));
    if (prior && prior.metadata.by !== by) return { refused: "sender" };
    const placed = keep(tx, first); // Also checks the original type and body.
    if (prior) return { placed };
    if (mode === "atomic") {
      cut("after-request");
      keep(tx, acceptance[1]);
      keep(tx, acceptance[2]);
      cut("before-commit");
    }
    return { placed, fresh: true };
  };
  const answer = step(ledger, start);
  if (mode === "split" && answer.fresh) {
    cut("after-request");
    step(ledger, (tx) => keep(tx, acceptance[1]));
    cut("before-intent");
    step(ledger, (tx) => keep(tx, acceptance[2]));
  }
  cut("committed");
  return answer;
}

if (process.argv[2] === "--child") {
  const [, , , file, mode, cut] = process.argv;
  using db = new DatabaseSync(file);
  accept(open(db), mode, sender, (point) => {
    if (point !== cut) return;
    assert.equal(db.isTransaction, mode === "atomic" && cut !== "committed");
    process.exit(73);
  });
  throw Error("missed crash point");
}

using files = mkdtempDisposableSync(join(tmpdir(), "room-3751-"));
function verifyPrefix(ledger, count) {
  step(ledger, (tx) => {
    for (const [index, [stream, id, entry]] of acceptance.entries()) {
      const actual = rows(tx, stream).map(({ id, type, body, metadata, revision, position }) => ({
        id,
        type,
        body,
        metadata,
        revision,
        position,
      }));
      const expected = { id, metadata: {}, ...entry, revision: 1, position: index + 1 };
      assert.deepEqual(actual, index < count ? [expected] : []);
    }
  });
}
for (const mode of ["split", "atomic"]) {
  for (const cut of [
    "after-request",
    mode === "atomic" ? "before-commit" : "before-intent",
    "committed",
  ]) {
    const file = join(files.path, mode + cut);
    const child = spawnSync(process.execPath, [import.meta.filename, "--child", file, mode, cut], {
      stdio: "inherit",
    });
    if (child.error) throw child.error;
    assert.equal(child.status, 73, [mode, cut, child.signal].join(" "));
    using db = new DatabaseSync(file);
    const ledger = open(db);
    const before =
      cut === "committed" ? 3 : mode === "atomic" ? 0 : cut === "after-request" ? 1 : 2;
    const after = mode === "atomic" ? 3 : before;
    verifyPrefix(ledger, before);
    if (mode === "atomic" && cut === "committed") {
      // A replacement can find an accepted intent before any caller retries.
      record(ledger, "new-lease", [control, "Running", { epoch: 2 }]);
      record(ledger, "grant", [permission, "Allowed", {}]);
      const current = step(ledger, (tx) => snapshot(tx, inbox));
      assert.equal(finish(ledger, inbox, current, "guarded")._tag, "Placed");
      const sent = step(ledger, (tx) => rows(tx, inbox).map((e) => e.body));
      assert.deepEqual(sent, [acceptance[2][2].body]);
      console.log("replacement before caller retry -> 1 dispatch from saved intent");
    }
    const answer = accept(ledger, mode);
    assert.equal(Boolean(answer.fresh), before === 0);
    assert.deepEqual({ ...answer.placed }, { _tag: "Placed", revision: 1, position: 1 });
    assert.deepEqual(accept(ledger, mode).placed, answer.placed);
    verifyPrefix(ledger, after);
    console.log(mode, cut, "rows at reopen -> after 2 retries", before, "->", after);
  }
}

// One service and one SQLite connection. Worker A reads and yields. Worker B
// commits a change. Only then may A finish its stale decision.
const changes = {
  pause: [control, "Paused", {}],
  stop: [control, "Stopped", {}],
  takeover: [control, "Running", { epoch: 2 }],
  revoke: [permission, "Revoked", {}],
  reuse: [held, "Held", { ...request, target: "proc-2" }],
};
function start(ledger) {
  const first = accept(ledger, "atomic");
  record(ledger, "initial", [control, "Running", { epoch: 1 }]);
  record(ledger, "grant", [permission, "Allowed", {}]);
  return first.placed;
}
function snapshot(tx, destination) {
  const state = rows(tx, control).findLast((e) => e.type !== "Advanced");
  return {
    epoch: state.body.epoch,
    status: state.type,
    binding: rows(tx, held).at(-1).body,
    allowed: rows(tx, permission).at(-1).type === "Allowed",
    intent: rows(tx, pending)[0].body,
    revision: tx.head(destination).revision,
  };
}
function finish(ledger, destination, old, mode) {
  const type = destination === control ? "Advanced" : "Dispatched";
  const item = [destination, "effect-1", { type, body: old.intent }];
  if (mode === "guarded")
    return step(ledger, (tx) => {
      const now = snapshot(tx, destination);
      if (now.status !== "Running") return now.status;
      if (old.epoch !== now.epoch) return "stale epoch";
      if (!now.allowed) return "revoked";
      if (now.binding.target !== old.intent.target) return "rebound";
      return keep(tx, item);
    });
  const opts = mode === "head" ? { expectedRevision: old.revision } : {};
  const result = run(Effect.result(ledger.append(...item, opts)));
  if (Result.isFailure(result)) {
    assert.equal(result.failure._tag, "RevisionConflict");
    return result.failure._tag;
  }
  return result.success;
}

const blocked = ["Paused", "Stopped", "stale epoch", "revoked", "rebound"];
for (const mode of ["plain", "head", "guarded"]) {
  for (const destination of [control, inbox]) {
    const leaked = [];
    for (const [index, [change, event]] of Object.entries(changes).entries()) {
      using db = new DatabaseSync(join(files.path, mode + destination.split("/")[0] + change));
      const ledger = open(db);
      start(ledger);
      const resume = Promise.withResolvers();
      const workerA = (async () => {
        const old = step(ledger, (tx) => snapshot(tx, destination));
        await resume.promise;
        return finish(ledger, destination, old, mode);
      })();
      record(ledger, change, event);
      resume.resolve();
      const answer = await workerA;
      const stored = step(ledger, (tx) => rows(tx, destination).filter((e) => e.id === "effect-1"));
      if (stored.length) leaked.push(change);
      assert.equal(stored.length, answer?._tag === "Placed" ? 1 : 0);
      if (mode === "guarded") assert.equal(answer, blocked[index]);
    }
    const expected =
      mode === "guarded"
        ? []
        : mode === "head" && destination === control
          ? ["revoke", "reuse"]
          : Object.keys(changes);
    assert.deepEqual(leaked, expected);
    console.log(mode, destination, "stale writes", leaked.length + "/5", ...leaked);
  }
}

// Positive control and the distinction between a receipt and permission to act.
{
  using db = new DatabaseSync(join(files.path, "positive"));
  const ledger = open(db);
  const first = start(ledger);
  record(ledger, "takeover", changes.takeover);
  const current = step(ledger, (tx) => snapshot(tx, inbox));
  const sent = finish(ledger, inbox, current, "guarded");
  assert.equal(sent._tag, "Placed");
  assert.deepEqual(finish(ledger, inbox, current, "guarded"), sent);
  record(ledger, "revoke", changes.revoke);
  record(ledger, "reuse", changes.reuse);
  assert.deepEqual(accept(ledger, "atomic").placed, first);
  assert.deepEqual(accept(ledger, "atomic", "sender-2"), { refused: "sender" });
  const changed = { ...acceptance[0][2], metadata: { by: "sender-2" } };
  assert.deepEqual(run(ledger.append(receipt, "press-1", changed, { expectedRevision: 0 })), first);
  const conflict = run(
    Effect.result(
      ledger.append(receipt, "press-1", { ...changed, body: { ...request, run: "run-2" } }),
    ),
  );
  assert.equal(conflict.failure._tag, "IdReused");
  step(ledger, (tx) => {
    assert.equal(rows(tx, receipt)[0].metadata.by, sender);
    assert.equal(rows(tx, receipt).length, 1);
    assert.equal(rows(tx, pending).length, 1);
    assert.equal(rows(tx, held).length, 2);
    assert.deepEqual(
      rows(tx, inbox).map((e) => e.body),
      [acceptance[2][2].body],
    );
  });
  console.log("current executor twice -> 1 dispatch, first receipt retained after revoke + reuse");
  console.log(
    "changed sender metadata -> same Placed (raw), refused (model), changed run -> IdReused",
  );
}

// tx.append reports IdReused as a Result. Returning that value still commits.
for (const rollback of [false, true]) {
  using db = new DatabaseSync(join(files.path, "refusal-" + rollback));
  const ledger = open(db);
  record(ledger, "edge-1", [pending, "Intent", { run: "different" }]);
  const result = run(
    Effect.result(
      ledger.transaction((tx) => {
        keep(tx, acceptance[0]);
        keep(tx, acceptance[1]);
        if (rollback) return keep(tx, acceptance[2]);
        return tx.append(...acceptance[2]);
      }),
    ),
  );
  assert.equal(Result.isFailure(result), rollback);
  assert.equal((rollback ? result : result.success).failure._tag, "IdReused");
  const counts = step(ledger, (tx) => acceptance.map(([stream]) => rows(tx, stream).length));
  assert.deepEqual(counts, rollback ? [0, 0, 1] : [1, 1, 1]);
  console.log(
    rollback ? "throw" : "return",
    "IdReused -> new acceptance rows",
    counts[0] + counts[1],
  );
}
