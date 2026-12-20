// Throwaway trial: can an isolated project practice run keep its private copy and
// its public facts consistent across retries and final deletion?
// The SQLite adapter is real. The protected-row conditional write is a model of
// the missing Ledger operation, not a feature of the current Ledger API.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { fromNodeSqlite } from "@kalfa/ledger/sqlite";

const file = "/.kalfa/etc/onboarding.fab";
const bytes = readFileSync(
  new URL("../../../fabsh/prototype/onboarding/project" + file, import.meta.url),
);
const reply = "Line 8: the sample title must match before release";
const scratch = mkdtempSync(join(tmpdir(), "PROTOTYPE-practice-host-"));
const database = join(scratch, "PROTOTYPE-private-copy.sqlite");
const project = randomUUID(),
  child = randomUUID(),
  startId = randomUUID(),
  endId = randomUUID();
const members = new Set(["Ada", "Noor"]); // Simulated, current project membership.
const reopen = () => {
  const db = new DatabaseSync(database);
  return { db, store: fromNodeSqlite(db) };
};
let { db, store } = reopen();
db.exec(`
  CREATE TABLE practice (child TEXT PRIMARY KEY, project TEXT, learner TEXT, access TEXT,
    pack TEXT, revision INTEGER, state TEXT);
  CREATE TABLE public_events (operation TEXT PRIMARY KEY, child TEXT, revision INTEGER,
    type TEXT, ref TEXT, UNIQUE (child, revision));
  CREATE TABLE private_copies (ref TEXT PRIMARY KEY, child TEXT UNIQUE, source TEXT, bytes BLOB,
    reply TEXT);
`);
const run = (sql, ...params) => db.prepare(sql).run(...params);
const get = (sql, ...params) => db.prepare(sql).get(...params);
const practice = () => get("SELECT * FROM practice WHERE child=?", child);
const event = (operation, revision, type, ref = null) =>
  run("INSERT INTO public_events VALUES (?,?,?,?,?)", operation, child, revision, type, ref);
const publicRead = (actor) => {
  assert(members.has(actor), "sign-in required");
  return db.prepare("SELECT * FROM public_events ORDER BY revision").all();
};
const learner = (actor) => {
  const current = practice();
  assert(
    members.has(actor) && current?.learner === actor && current.access === "OWN",
    "not the learner",
  );
  return current;
};
function bind(actor) {
  store.transaction(() => {
    assert(members.has(actor), "project member required");
    run(
      "INSERT INTO practice VALUES (?,?,?,?,?,?,?)",
      child,
      project,
      actor,
      "OWN",
      "sample-only@1",
      1,
      "bound",
    );
    event(randomUUID(), 1, "practice-bound");
  });
}
function start(actor, expected, pack, { fail = false, lose = false } = {}) {
  const result = store.transaction(() => {
    const current = learner(actor);
    assert.equal(pack, current.pack, "sample-only program required");
    const previous = get("SELECT * FROM public_events WHERE operation=?", startId);
    if (previous) return previous; // Same fixed fixture and request; recover first result.
    assert.equal(current.revision, expected, "stale head");
    assert.equal(current.state, "bound");
    const ref = randomUUID();
    run("INSERT INTO private_copies VALUES (?,?,?,?,?)", ref, child, file, bytes, null);
    event(startId, expected + 1, "practice-started", ref);
    run("UPDATE practice SET revision=?,state='running' WHERE child=?", expected + 1, child);
    if (fail) throw new Error("simulated crash before commit");
    return get("SELECT * FROM public_events WHERE operation=?", startId);
  });
  return lose ? undefined : result;
}
function copy(actor) {
  // Project execution service identity is separate from signed-in members.
  assert.equal(actor, "project-sample-worker", "execution copy is protected");
  assert.equal(practice().state, "running");
  return get("SELECT bytes FROM private_copies WHERE child=?", child)?.bytes;
}
function recordRefusal(actor, expected) {
  store.transaction(() => {
    const current = learner(actor);
    assert.equal(current.revision, expected, "stale head");
    assert.equal(current.state, "running");
    run("UPDATE private_copies SET reply=? WHERE child=?", reply, child);
    // A refusal changes no shared room fact.
  });
}
function privateReply(actor) {
  learner(actor);
  return get("SELECT reply FROM private_copies WHERE child=?", child)?.reply;
}
function finish(actor, expected, fail = false) {
  store.transaction(() => {
    assert.equal(actor, "project-sample-worker", "execution service must end the run");
    const current = practice();
    if (get("SELECT * FROM public_events WHERE operation=?", endId)) return;
    assert.equal(current.revision, expected, "stale head");
    assert.equal(current.state, "running");
    run("DELETE FROM private_copies WHERE child=?", child);
    event(endId, expected + 1, "practice-ended");
    run("UPDATE practice SET revision=?,state='ended' WHERE child=?", expected + 1, child);
    if (fail) throw new Error("simulated crash before final commit");
  });
}
const reopenStore = () => {
  db.close();
  ({ db, store } = reopen());
};
function show(label, state, facts, copies) {
  const raw = publicRead("Noor");
  const words = JSON.stringify(raw);
  for (const privateWord of [file, "logni typo", "@change", reply])
    assert(!words.includes(privateWord));
  const view = {
    state: practice()?.state,
    facts: raw.map(({ type }) => type),
    copies: get("SELECT count(*) AS count FROM private_copies").count,
  };
  assert.deepEqual(view, { state, facts, copies });
  console.log(label, view);
}

try {
  assert.throws(() => start("Ada", 0, "sample-only@1"), /not the learner/);
  bind("Ada");
  assert.equal(practice().access, "OWN");
  assert.throws(() => bind("Noor"), /UNIQUE constraint/);
  assert.throws(() => start("Noor", 1, "sample-only@1"), /not the learner/);
  assert.throws(() => start("Ada", 1, "workspace.write"), /sample-only/);
  assert.throws(() => start("Ada", 0, "sample-only@1"), /stale head/);
  show(
    "bound before content; refused another learner and broader program",
    "bound",
    ["practice-bound"],
    0,
  );
  assert.throws(() => start("Ada", 1, "sample-only@1", { fail: true }), /simulated crash/);
  reopenStore();
  show("failed start rolled back", "bound", ["practice-bound"], 0);
  assert.equal(start("Ada", 1, "sample-only@1", { lose: true }), undefined);
  reopenStore();
  const accepted = start("Ada", 1, "sample-only@1");
  assert.equal(accepted.revision, 2);
  assert.equal(accepted.ref, get("SELECT ref FROM private_copies WHERE child=?", child).ref);
  assert.deepEqual(Buffer.from(copy("project-sample-worker")), bytes);
  assert.equal(privateReply("Ada"), null);
  recordRefusal("Ada", 2);
  assert.equal(privateReply("Ada"), reply);
  assert.throws(() => privateReply("Noor"), /not the learner/);
  assert.throws(() => copy("Ada"), /protected/);
  assert.throws(() => copy("Noor"), /protected/);
  show(
    "lost start reply recovered; one copy and one start fact; private refusal",
    "running",
    ["practice-bound", "practice-started"],
    1,
  );
  assert.throws(() => finish("Ada", 2), /execution service/);
  assert.throws(() => finish("project-sample-worker", 1), /stale head/);
  assert.throws(() => finish("project-sample-worker", 2, true), /simulated crash/);
  reopenStore();
  assert.deepEqual(Buffer.from(copy("project-sample-worker")), bytes);
  assert.equal(privateReply("Ada"), reply);
  show(
    "failed final end rolled back; execution can recover",
    "running",
    ["practice-bound", "practice-started"],
    1,
  );
  finish("project-sample-worker", 2);
  reopenStore();
  finish("project-sample-worker", 2);
  assert.equal(privateReply("Ada"), undefined);
  assert.throws(() => copy("project-sample-worker"), /running/);
  members.add("Later reader");
  assert.deepEqual(publicRead("Later reader"), publicRead("Ada"));
  assert.throws(() => privateReply("Later reader"), /not the learner/);
  assert.throws(() => copy("Later reader"), /protected/);
  assert.equal(start("Ada", 1, "sample-only@1").ref, accepted.ref);
  show(
    "final end deletes copy; old receipt stays; later member sees only public facts",
    "ended",
    ["practice-bound", "practice-started", "practice-ended"],
    0,
  );
  console.log("Scratch database:", scratch);
} finally {
  db.close();
}
