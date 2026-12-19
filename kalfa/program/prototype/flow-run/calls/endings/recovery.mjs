import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { landArgs } from "../../landing/programs.ts";
import { project, registry } from "../fixtures.ts";
import { compileEndings, projectOutput } from "./compile.ts";
const ordinary = process.argv.includes("--ordinary");
const { leaves, folder } = ordinary
  ? await import("../ordinary/programs.ts")
  : { leaves: registry };
const services = ordinary ? { github: {} } : { ...project, github: {} };
const directory = new URL(ordinary ? "../ordinary/" : "./", import.meta.url);
const reader = compileEndings(
  "read_ticket",
  readFileSync(new URL("read_ticket.fab", directory), "utf8"),
  leaves,
  { ticket: "7" },
  services,
);
const source = readFileSync(new URL("land.fab", directory), "utf8");
const programs = {
  ...leaves,
  read_ticket: ordinary ? { ...reader.visible, folder } : reader.visible,
};
// The caller explicitly decides to stop on a terminal exit for this trial.
// The added route and empty stopped output make the effect observable.
const land = compileEndings(
  "land",
  source.replace("withdrawn { account }", "withdrawn { account }\n        stopped { }") +
    "\n@lookup: ended -> stopped!\n",
  programs,
  landArgs,
  services,
);
assert.deepEqual(reader.diagnostics, []);
assert.deepEqual(land.diagnostics, []);
assert.equal(land.data.edges.length, 17);
if (ordinary) {
  assert.equal(reader.data.calls.length, 0);
  assert.equal(land.data.calls.length, 0);
}

const brief = { ticket: 7, revision: 2, title: "Help text", criteria: ["Keep --help"] };
const found = projectOutput(
  reader.data.edges.find((edge) => edge.target.event === "found").target,
  {
    brief,
  },
);
const defect = { event: "ended", final: true, payload: { reason: "defect" } };
const shutdown = { event: "ended", final: true, payload: { reason: "shutdown" } };

// Only the receiver has the caller's policy and interprets the compiled route.
function route(alias, result) {
  const edge = land.data.edges.find((edge) => edge.from === alias && edge.event === result.event);
  assert.ok(edge);
  if (edge.target._tag === "emit") return projectOutput(edge.target, result.payload);
  assert.equal(edge.target._tag, "send");
  return {
    to: edge.target.to,
    input: edge.target.input,
    payload: Object.fromEntries(
      Object.entries(edge.target.take).map(([key, from]) => {
        assert.ok(Object.hasOwn(result.payload, from));
        return [key, result.payload[from]];
      }),
    ),
  };
}

const work = mkdtempSync(join(tmpdir(), "wayfinder-endings-recovery-"));
const senderFile = join(work, "sender.sqlite");
const receiverFile = join(work, "receiver.sqlite");
let sender, receiver;
let reopens = 0;
function reopen() {
  if (sender) {
    sender.close();
    receiver.close();
    reopens++;
  }
  sender = new DatabaseSync(senderFile);
  receiver = new DatabaseSync(receiverFile);
  for (const db of [sender, receiver])
    db.exec("PRAGMA synchronous = FULL; PRAGMA journal_mode = DELETE");
}
reopen();
sender.exec(`
  CREATE TABLE terminal (child TEXT PRIMARY KEY, result TEXT NOT NULL);
  CREATE TABLE outbox (
    id TEXT PRIMARY KEY, child TEXT NOT NULL UNIQUE, result TEXT NOT NULL,
    ack INTEGER NOT NULL DEFAULT 0 CHECK (ack IN (0,1))
  );
`);
receiver.exec(`
  CREATE TABLE binding (child TEXT PRIMARY KEY, alias TEXT NOT NULL);
  CREATE TABLE accepted (
    id TEXT PRIMARY KEY, child TEXT NOT NULL, result TEXT NOT NULL, effect TEXT NOT NULL
  );
`);

function tx(db, fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

// Sender never calls route. It stores the child event verbatim in one transaction
// with its pending delivery. The sender never reads the receiver's database.
function stage(child, result) {
  assert.ok(result.final);
  const serialized = JSON.stringify(result);
  if (
    !sender.prepare("INSERT OR IGNORE INTO terminal VALUES (?, ?)").run(child, serialized).changes
  )
    return false;
  sender
    .prepare("INSERT INTO outbox (id, child, result) VALUES (?, ?, ?)")
    .run(child + "/terminal", child, serialized);
  return true;
}
const save = (child, result) => tx(sender, () => stage(child, result));
// Notifications are wakeups keyed by child identity. Their observed event
// cannot choose or alter the result already recorded in the outbox.
const wake = ({ child }) =>
  sender.prepare("SELECT id, child, result FROM outbox WHERE child = ? AND ack = 0").get(child);
function bind(child) {
  receiver.prepare("INSERT INTO binding VALUES (?, 'lookup')").run(child);
}
// Only after it receives the saved event does the receiver choose a route.
// Acceptance, dedupe and recording the requested effect share one local transaction.
function receive(delivery) {
  if (!delivery) return false;
  return tx(receiver, () => {
    const previous = receiver
      .prepare("SELECT child, result FROM accepted WHERE id = ?")
      .get(delivery.id);
    if (previous) {
      assert.deepEqual({ ...previous }, { child: delivery.child, result: delivery.result });
      return false;
    }
    const binding = receiver
      .prepare("SELECT alias FROM binding WHERE child = ?")
      .get(delivery.child);
    assert.ok(binding);
    const effect = route(binding.alias, JSON.parse(delivery.result));
    receiver
      .prepare("INSERT INTO accepted VALUES (?, ?, ?, ?)")
      .run(delivery.id, delivery.child, delivery.result, JSON.stringify(effect));
    return true;
  });
}
function ack(delivery) {
  tx(sender, () => sender.prepare("UPDATE outbox SET ack = 1 WHERE id = ?").run(delivery.id));
}
function verify(child, first) {
  assert.equal(
    sender.prepare("SELECT result FROM terminal WHERE child = ?").get(child).result,
    JSON.stringify(first),
  );
  const rows = receiver
    .prepare("SELECT id, result, effect FROM accepted WHERE child = ?")
    .all(child);
  assert.equal(rows.length, 1);
  assert.deepEqual(
    { ...rows[0] },
    {
      id: child + "/terminal",
      result: JSON.stringify(first),
      effect: JSON.stringify(route("lookup", first)),
    },
  );
  assert.equal(sender.prepare("SELECT ack FROM outbox WHERE child = ?").get(child).ack, 1);
}

let cases = 0;
let duplicates = 0;
let competingSavesRejected = 0;
for (const [first, conflicting] of [
  [found, defect],
  [shutdown, found],
]) {
  for (const order of [
    [first, conflicting],
    [conflicting, first],
    [first, first, conflicting, conflicting],
    [conflicting, conflicting, first, first],
  ]) {
    for (let reopenAt = 0; reopenAt <= order.length; reopenAt++) {
      const child = "child-" + cases++;
      bind(child);
      assert.equal(save(child, first), true);
      // A real second terminal save (not merely an exit notification) after disk reopen.
      reopen();
      assert.equal(save(child, conflicting), false);
      competingSavesRejected++;
      let firstDelivery;
      for (let index = 0; index < order.length; index++) {
        if (index === reopenAt) reopen();
        // The incoming notice may be a late failure, even if the saved answer is found.
        // The sender's durable outbox chooses the delivery, not notice arrival.
        const delivery = wake({ child, observed: order[index] });
        assert.ok(delivery);
        if (firstDelivery) assert.deepEqual(delivery, firstDelivery);
        else firstDelivery = delivery;
        assert.equal(delivery.result, JSON.stringify(first));
        assert.equal(receive(delivery), index === 0);
        if (index > 0) duplicates++;
      }
      if (reopenAt === order.length) reopen();
      // Receiver has committed acceptance, sender has not received an acknowledgement.
      reopen();
      const retry = wake({ child, observed: conflicting });
      assert.deepEqual(retry, firstDelivery);
      assert.equal(receive(retry), false);
      duplicates++;
      ack(retry);
      assert.equal(wake({ child, observed: first }), undefined);
      verify(child, first);
    }
  }
}

const interrupted = "interrupted";
bind(interrupted);
sender.exec("BEGIN IMMEDIATE");
assert.equal(stage(interrupted, found), true);
// Close before commit: neither terminal nor pending delivery survives.
reopen();
assert.equal(
  sender.prepare("SELECT result FROM terminal WHERE child = ?").get(interrupted),
  undefined,
);
assert.equal(wake({ child: interrupted, observed: found }), undefined);
assert.equal(save(interrupted, defect), true);
reopen();
const recovered = wake({ child: interrupted, observed: found });
assert.equal(recovered.result, JSON.stringify(defect));
assert.equal(receive(recovered), true);
ack(recovered);
verify(interrupted, defect);
cases++;

const summary = receiver
  .prepare(`
  SELECT count(*) AS total,
    sum(CASE WHEN json_extract(effect, '$.input') = 'write' THEN 1 ELSE 0 END) AS writes,
    sum(CASE WHEN json_extract(effect, '$.event') = 'stopped' THEN 1 ELSE 0 END) AS stops
  FROM accepted
`)
  .get();
assert.deepEqual({ ...summary }, { total: 33, writes: 16, stops: 17 });
sender.close();
receiver.close();
console.log(
  JSON.stringify(
    {
      cases,
      pairedDatabaseReopens: reopens,
      competingSavesRejected,
      duplicates,
      accepted: { ...summary },
      path: work,
      rawFound: route("lookup", found),
      rawDefect: route("lookup", defect),
    },
    null,
    2,
  ),
);
