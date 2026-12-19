import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

// Two stores, with no transaction that can span the Ledger and its provider.
const dir = mkdtempSync(join(tmpdir(), "tracker-sync-"));
let ledger = new DatabaseSync(join(dir, "ledger.db"));
let github = new DatabaseSync(join(dir, "github.db"));

function restart() {
  ledger.close();
  github.close();
  ledger = new DatabaseSync(join(dir, "ledger.db"));
  github = new DatabaseSync(join(dir, "github.db"));
}

function ticket() {
  return ledger.prepare("SELECT * FROM ticket").get();
}

function issue() {
  return github.prepare("SELECT * FROM issue").get();
}

function job(id) {
  return ledger.prepare("SELECT * FROM job WHERE id = ?").get(id);
}

function effect(id, kind) {
  return github.prepare("SELECT * FROM effect WHERE id = ? AND kind = ?").get(id, kind);
}

// Stand-in for a provider that might let us discover a prior effect. The
// experiment also hides effects to model inconclusive provider observations.
function apply(id, kind) {
  github.exec("BEGIN");
  if (kind === "explain") {
    github.prepare("INSERT INTO effect VALUES (?, ?)").run(id, kind);
  } else {
    github.prepare("UPDATE issue SET state = ?, change = change + 1").run(kind);
    github.prepare("INSERT INTO effect VALUES (?, ?)").run(id, kind);
  }
  github.exec("COMMIT");
}

function prepare(id, action) {
  const current = ticket();
  ledger
    .prepare("INSERT INTO job VALUES (?, ?, ?, ?, ?, 'ready')")
    .run(id, current.opening, current.revision, issue().external, action);
}

function saveClose(id) {
  const previous = job(id);
  if (previous) return previous;
  assert.equal(ticket().remaining, 0);
  ledger.exec("BEGIN");
  ledger.exec("UPDATE ticket SET revision = revision + 1");
  prepare(id, "closed");
  ledger.exec("COMMIT");
  return job(id);
}

function providerClose(change) {
  github.prepare("UPDATE issue SET state = 'closed', change = ?").run(change);
}

// Wake means look again. A notification alone grants no permission to reopen.
function wake(change) {
  if (issue().change !== change || issue().state !== "closed" || !ticket().remaining) {
    return "no action";
  }
  const id = `issue-${issue().external}-change-${change}`;
  if (!job(id)) prepare(id, "open");
  return id;
}

function sync(id, stop, observeEffects = true) {
  const pending = job(id);
  const current = ticket();
  const view = issue();
  if (pending.phase === "done") return "already done";
  if (
    pending.external !== view.external ||
    pending.opening !== current.opening ||
    pending.revision !== current.revision
  )
    return "superseded";
  const phase = (value) => ledger.prepare("UPDATE job SET phase = ? WHERE id = ?").run(value, id);
  const write = (kind) => {
    if (observeEffects && effect(id, kind)) return "recognized";
    if (view.state === kind) return "unknown delivery";
    apply(id, kind);
    return "sent";
  };

  if (pending.phase !== "reopened" && pending.phase !== "sending-explanation") {
    if (
      pending.action === "open" &&
      view.state === "closed" &&
      id !== `issue-${view.external}-change-${view.change}`
    )
      return "conflicting change";
    const result = write(pending.action);
    if (result === "unknown delivery") return result;
    if (stop === "after state") return "lost state reply";
    if (pending.action === "closed") {
      phase("done");
      return result;
    }
    phase("reopened");
  }
  if (issue().state !== "open") return "conflicting change";
  if (observeEffects && effect(id, "explain")) {
    phase("done");
    return "recognized explanation";
  }
  if (pending.phase === "sending-explanation") return "unknown delivery";
  phase("sending-explanation");
  apply(id, "explain");
  if (stop === "after explanation") return "lost explanation reply";
  phase("done");
  return "explained";
}

function check(label, actual, expected) {
  assert.equal(actual, expected, label);
  console.log(label, actual);
}

try {
  ledger.exec(`
    CREATE TABLE ticket (opening INTEGER, revision INTEGER, remaining INTEGER);
    INSERT INTO ticket VALUES (1, 1, 1);
    CREATE TABLE job (id TEXT PRIMARY KEY, opening INTEGER, revision INTEGER,
      external TEXT, action TEXT, phase TEXT);
  `);
  github.exec(`
    CREATE TABLE issue (external TEXT, number INTEGER, state TEXT, change INTEGER, title TEXT);
    INSERT INTO issue VALUES ('A', 7, 'open', 0, 'Help label');
    CREATE TABLE effect (id TEXT, kind TEXT);
  `);

  providerClose(1);
  const first = wake(1);
  check("Merge closes with screenshot missing", first, "issue-A-change-1");
  check("Crash after reopen", sync(first, "after state"), "lost state reply");
  restart();
  github.exec("UPDATE issue SET title = 'Help link'");
  check("Current open state without evidence", sync(first, undefined, false), "unknown delivery");
  check(
    "Previous reopen found, title edit stands, explanation sent",
    sync(first, "after explanation"),
    "lost explanation reply",
  );
  restart();
  check("Cannot see whether comment arrived", sync(first, undefined, false), "unknown delivery");
  // Compare a blind repeat using a rolled-back provider write.
  github.exec("SAVEPOINT unsafe");
  github.prepare("INSERT INTO effect VALUES (?, 'explain')").run(first);
  check(
    "Unsafe repeated post",
    github.prepare("SELECT count(*) AS n FROM effect WHERE kind = 'explain'").get().n,
    2,
  );
  github.exec("ROLLBACK TO unsafe; RELEASE unsafe");
  check("Previous explanation found", sync(first), "recognized explanation");
  check("Repeated wake does no work", wake(1), "no action");
  check("Title survives unrelated edit", issue().title, "Help link");

  providerClose(3); // Another closure, notification has not arrived.
  ledger.exec("UPDATE ticket SET remaining = 0, revision = revision + 1");
  const receipt = saveClose("saved-close");
  check("Delayed wake after screenshot accepted", wake(3), "no action");
  check("Legitimate close still stands", issue().state, "closed");
  ledger.exec("UPDATE ticket SET opening = opening + 1, remaining = 1, revision = revision + 1");
  github.exec("UPDATE issue SET state = 'open', change = change + 1");
  restart();
  assert.deepEqual(saveClose("saved-close"), receipt);
  check("Retry returns old receipt", receipt.opening, 1);
  check("Old close write cannot close new opening", sync("saved-close"), "superseded");
  check("New opening still open", issue().state, "open");

  providerClose(5);
  const next = wake(5);
  providerClose(6); // A different state change happened before the pending write.
  check("Another close with unknown order/intention", sync(next), "conflicting change");
  check("New closure left for resolution", issue().state, "closed");

  const changedIssue = wake(6);
  github.exec("UPDATE issue SET external = 'B'");
  check("Wrong issue with same number and state", sync(changedIssue), "superseded");
  assert.equal(github.prepare("SELECT count(*) AS n FROM effect WHERE kind = 'open'").get().n, 1);
  assert.equal(
    github.prepare("SELECT count(*) AS n FROM effect WHERE kind = 'explain'").get().n,
    1,
  );
  console.log("One successful reopen and one explanation remain in provider history.");
  console.log("The provider effect history and readable change numbers are simulated.");
  console.log("No provider guarantees, permissions or race between read and write tested.");
} finally {
  ledger.close();
  github.close();
  rmSync(dir, { recursive: true, force: true });
}
