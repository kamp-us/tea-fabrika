// Later-editor IO trial. The first build still edits private proposals inside Kalfa.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  mkdtempSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const root = mkdtempSync(join(tmpdir(), "fab-editor-example-"));
const draft = join(root, "profile.fab");
const session = join(root, "session.json");
const owner = join(root, "owner.sqlite");
const original = "from /packs/fabrika use ci\n";
const broken = "from /packs/fabrika use\n";
const repaired = "from /packs/fabrika use ci, review\n";
const newer = "from /packs/fabrika use ci, review, build\n";

function replace(path, text) {
  const temp = join(root, randomUUID());
  writeFileSync(temp, text, { mode: 0o600, flag: "wx" });
  renameSync(temp, path);
}

function openOwner() {
  const db = new DatabaseSync(owner);
  db.exec(`
    CREATE TABLE IF NOT EXISTS file (id TEXT, revision INTEGER, text TEXT);
    CREATE TABLE IF NOT EXISTS result (request TEXT PRIMARY KEY, comparison TEXT, outcome TEXT);
  `);
  return db;
}

const current = (db) => db.prepare("SELECT * FROM file").get();
const load = () => JSON.parse(readFileSync(session, "utf8"));
const keep = (state) => replace(session, JSON.stringify(state));
const digest = (text) => createHash("sha256").update(text).digest("hex");

function submit(db, request, interrupt = false) {
  const comparison = digest(JSON.stringify(request));
  db.exec("BEGIN IMMEDIATE");
  try {
    const repeat = db.prepare("SELECT * FROM result WHERE request = ?").get(request.id);
    if (repeat) {
      assert.equal(repeat.comparison, comparison, "request id reused with other content");
      db.exec("COMMIT");
      return JSON.parse(repeat.outcome);
    }
    const file = current(db);
    let outcome;
    if (file.id !== request.file || file.revision !== request.revision) {
      outcome = { status: "conflict" };
    } else {
      outcome = { status: "saved", file: file.id, revision: file.revision + 1 };
      db.prepare("UPDATE file SET revision = ?, text = ?").run(outcome.revision, request.text);
      if (interrupt) throw new Error("interrupted before result");
    }
    db.prepare("INSERT INTO result VALUES (?, ?, ?)").run(
      request.id,
      comparison,
      JSON.stringify(outcome),
    );
    db.exec("COMMIT");
    return outcome;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function stage() {
  const state = load();
  if (!state.pending) {
    state.pending = {
      id: randomUUID(),
      file: state.file,
      revision: state.revision,
      text: readFileSync(draft, "utf8"),
    };
    keep(state);
  }
  return state.pending;
}

function acknowledge(outcome) {
  const state = load();
  if (outcome.status === "saved") {
    state.file = outcome.file;
    state.revision = outcome.revision;
    state.accepted = digest(state.pending.text);
  }
  delete state.pending;
  keep(state);
}

function status() {
  const state = load();
  if (state.pending) return "save outcome unknown";
  if (digest(readFileSync(draft, "utf8")) !== state.accepted) return "local draft only";
  return "matches last acknowledged save";
}

// Only a sample lint rule, not the fabsh parser.
const lint = (text) => (text === broken ? "sample lint error at 1:24" : "sample lint clean");

try {
  let db = openOwner();
  db.prepare("INSERT INTO file VALUES (?, ?, ?)").run("file-a", 1, original);
  replace(draft, original);
  keep({ file: "file-a", revision: 1, accepted: digest(original) });
  assert.equal(statSync(root).mode & 0o777, 0o700);
  assert.equal(statSync(draft).mode & 0o777, 0o600);
  assert.equal(statSync(session).mode & 0o777, 0o600);

  // Many editors save by writing a temporary file and renaming over the path.
  const fd = openSync(draft, "r");
  const oldInode = statSync(draft).ino;
  try {
    replace(draft, broken);
    assert.notEqual(statSync(draft).ino, oldInode);
    assert.equal(readFileSync(fd, "utf8"), original);
    assert.equal(readFileSync(draft, "utf8"), broken);
    console.log("Naive open-file reader: missed disk replacement; reopening path reads new text.");
  } finally {
    closeSync(fd);
  }

  assert.equal(current(db).text, original);
  assert.equal(status(), "local draft only");
  const first = stage();
  assert.throws(() => submit(db, first, true), /interrupted before result/);
  db.close();
  db = openOwner();
  assert.equal(current(db).revision, 1);
  assert.equal(current(db).text, original);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM result").get().n, 0);
  assert.equal(stage().id, first.id);
  console.log(
    "Interrupted transaction: revision 1 unchanged, no result; pending request survives reopening.",
  );

  // Committed owner save but the response never reaches the adapter.
  assert.equal(submit(db, first).revision, 2);
  db.close();
  replace(draft, repaired);
  assert.equal(status(), "save outcome unknown");
  assert.equal(stage().text, broken);
  assert.equal(readFileSync(draft, "utf8"), repaired);
  console.log(
    "Reopen offline: interrupted request and newer repair survive separately; no owner outcome asserted.",
  );

  db = openOwner();
  const repeat = submit(db, stage());
  assert.equal(repeat.revision, 2);
  assert.equal(current(db).text, broken);
  assert.equal(lint(current(db).text), "sample lint error at 1:24");
  acknowledge(repeat);
  assert.equal(status(), "local draft only");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM result").get().n, 1);
  const second = submit(db, stage());
  acknowledge(second);
  assert.equal(second.revision, 3);
  assert.equal(lint(current(db).text), "sample lint clean");
  assert.equal(status(), "matches last acknowledged save");
  console.log(
    "Recovered original result at revision 2; saved broken text with lint error, then repaired at revision 3.",
  );

  // A second edit removes the old Kalfa file and creates an identical one.
  replace(draft, newer);
  db.exec("BEGIN IMMEDIATE");
  db.exec("DELETE FROM file");
  db.prepare("INSERT INTO file VALUES (?, ?, ?)").run("file-b", 4, repaired);
  db.exec("COMMIT");
  assert.equal(digest(current(db).text), load().accepted);
  console.log(
    "Naive content-only check: would overwrite new file-b since its text equals old file-a.",
  );
  const stale = stage();
  const conflict = submit(db, stale);
  assert.equal(conflict.status, "conflict");
  acknowledge(conflict);
  assert.equal(current(db).id, "file-b");
  assert.equal(current(db).text, repaired);
  assert.equal(readFileSync(draft, "utf8"), newer);
  assert.equal(status(), "local draft only");
  assert.equal(submit(db, stale).status, "conflict");
  assert.throws(
    () => submit(db, { ...stale, text: "from /packs/fabrika use deliver\n" }),
    /request id reused/,
  );
  console.log(
    "Checked save: stale file ID refused. Both owner and local draft survived. Exact repeated conflict stable.",
  );

  // A person sees both readable copies and chooses a new base.
  const selected = current(db);
  keep({ file: selected.id, revision: selected.revision, accepted: digest(selected.text) });
  const corrected = submit(db, stage());
  acknowledge(corrected);
  assert.equal(current(db).text, newer);
  assert.equal(current(db).id, "file-b");
  assert.equal(corrected.revision, 5);
  assert.equal(status(), "matches last acknowledged save");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM result").get().n, 4);
  assert.equal(submit(db, first).revision, 2);
  assert.equal(current(db).revision, 5);
  console.log(
    "Fresh choice saved file-b at revision 5; four results total, replay still returns revision 2.",
  );
  console.log("Draft and pending metadata stayed in a 0700 scratch directory, both files 0600.");
  db.close();
} finally {
  rmSync(root, { recursive: true, force: true });
}
