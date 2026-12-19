import assert from "node:assert/strict";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

// One project. An explicit, authorized import supplies a checked outside issue.
// The provider id and permission result are stand-ins. An address can change.
const tmp = mkdtempDisposableSync(join(tmpdir(), "ordinary-import-"));
const file = join(tmp.path, "project.sqlite");
let db = new DatabaseSync(file);
function restart() {
  db.close();
  db = new DatabaseSync(file);
}

function read(ticket) {
  return db.prepare("SELECT * FROM ticket WHERE number = ?").get(ticket) ?? "missing";
}

function receive(allowed, request, issue, crashBeforeCommit = false) {
  if (!allowed) return "denied";
  const { provider, id, title, address } = issue;
  db.exec("BEGIN IMMEDIATE");
  try {
    const previous = db.prepare("SELECT * FROM receipt WHERE request = ?").get(request);
    if (previous) {
      db.exec("COMMIT");
      return previous.provider === provider && previous.external === id
        ? previous.ticket
        : "different issue";
    }
    const known = db
      .prepare("SELECT ticket FROM link WHERE provider = ? AND external = ?")
      .get(provider, id);
    const ticket =
      known?.ticket ??
      db.prepare("INSERT INTO ticket(title) VALUES (?)").run(title).lastInsertRowid;
    if (!known)
      db.prepare("INSERT INTO link VALUES (?, ?, ?, ?)").run(provider, id, ticket, address);
    db.prepare("INSERT INTO receipt VALUES (?, ?, ?, ?)").run(request, provider, id, ticket);
    if (crashBeforeCommit) {
      restart();
      return "interrupted";
    }
    db.exec("COMMIT");
    return ticket;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

try {
  db.exec(`
    CREATE TABLE ticket(number INTEGER PRIMARY KEY, title TEXT NOT NULL);
    CREATE TABLE link(provider TEXT, external TEXT, ticket INTEGER REFERENCES ticket(number),
      first_address TEXT, PRIMARY KEY(provider, external));
    CREATE TABLE receipt(request TEXT PRIMARY KEY, provider TEXT, external TEXT, ticket INTEGER REFERENCES ticket(number));
  `);
  const issue = {
    provider: "github",
    id: "A",
    address: "project/issues/7",
    title: "Help needs a link",
  };
  assert.equal(read(7), "missing");
  assert.equal(read(7), "missing");
  assert.equal(db.prepare("SELECT count(*) AS n FROM ticket").get().n, 0);
  console.log("Two ordinary reads leave the project empty.");
  db.exec("INSERT INTO ticket VALUES (7, 'Existing project work')");
  assert.equal(receive(false, "one", issue), "denied");
  assert.equal(receive(true, "one", issue, true), "interrupted");
  assert.equal(read(8), "missing");
  for (const table of ["ticket", "link", "receipt"]) {
    assert.equal(
      db.prepare("SELECT count(*) AS n FROM " + table).get().n,
      table === "ticket" ? 1 : 0,
    );
  }
  console.log("Before commit, a restart leaves no partial ticket, link or receipt.");

  const imported = receive(true, "one", issue);
  restart(); // The caller never got its answer.
  assert.equal(imported, 8);
  assert.equal(receive(true, "one", issue), imported);
  assert.equal(receive(false, "one", issue), "denied");
  const renamed = { ...issue, address: "renamed/issues/7", title: "Newer text" };
  assert.equal(receive(true, "two", renamed), imported);
  assert.equal(read(7).title, "Existing project work");
  assert.equal(read(imported).title, issue.title);
  assert.equal(db.prepare("SELECT count(*) AS n FROM link").get().n, 1);
  console.log(
    "A lost reply, a new request and a renamed repository still point to ticket 8. Ticket 7 is unchanged.",
  );

  const unrelated = { ...issue, id: "B", title: "A different issue at the same address" };
  assert.equal(receive(true, "one", unrelated), "different issue");
  assert.notEqual(receive(true, "three", unrelated), imported);
  assert.notEqual(receive(true, "four", { ...issue, provider: "other" }), imported);
  console.log("An address or a bare external id alone would join unrelated tickets.");
  console.log(
    "This trial assumes stable provider ids and an authorized snapshot. It runs no live import.",
  );
} finally {
  db.close();
  tmp.remove();
}
