// Throwaway experiment. Run with Node 26.13.0. Can a fresh remote check order a
// two-file save against withdrawal? Compare authorizing one exact accepted save
// in the project's transaction. No networking, signing, or production services.
// Scratch files stand for two computers; close/reopen simulates lost process state.
import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const directory = mkdtempSync(join(tmpdir(), "PROTOTYPE-permission-ordering-"));
const projectPath = join(directory, "project.sqlite");
const laptopPath = join(directory, "laptop.sqlite");
let project = new DatabaseSync(projectPath);
let laptop = new DatabaseSync(laptopPath);

function transaction(db, work) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function restart() {
  project.close();
  laptop.close();
  project = new DatabaseSync(projectPath);
  laptop = new DatabaseSync(laptopPath);
}

function state(db, table) {
  return db.prepare(`SELECT * FROM ${table}`).all();
}

// Only the laptop has the exact private operation (including contents). The
// project sees an opaque reference bound once by the trusted laptop to that
// operation, plus authenticated actors, an offer incarnation and grant epoch.
// A test key stands in for the laptop's protected comparison service.
// It survives reopening SQLite in this process only.
const comparisonKey = randomBytes(32);
function fingerprint(operation) {
  return createHmac("sha256", comparisonKey).update(JSON.stringify(operation)).digest("hex");
}

function prepare(request, generation, epoch, actors = ["Scout", "Ada"], press = true) {
  const targets = state(laptop, "files").map((file) => ({
    id: file.id,
    path: file.path,
    room: file.room,
    base: file.rev,
    bytes: file.path === "~/bin/land.fab" ? `fixes for ${request}` : "from ~/bin use land",
    withdrawals: actors.map(
      (actor) =>
        laptop
          .prepare("SELECT withdrawals FROM permissions WHERE room=? AND actor=?")
          .get(file.room, actor)?.withdrawals ?? null,
    ),
  }));
  const local = {
    request,
    issuer: "ada-laptop",
    responder: "Ada",
    actors,
    offer: "offer-1",
    generation,
    epoch,
    reference: randomUUID(),
    targets,
  };
  transaction(laptop, () => {
    laptop
      .prepare("INSERT INTO operations VALUES (?, ?, ?, 0)")
      .run(request, local.reference, fingerprint(local));
    laptop
      .prepare("INSERT INTO payloads VALUES (?, ?)")
      .run(local.reference, JSON.stringify(local));
  });
  if (press) assert.equal(accept(local, "Ada"), "accepted");
  return local;
}

function currentLocal(operation) {
  return operation.targets.every((target) => {
    const file = laptop.prepare("SELECT * FROM files WHERE path=?").get(target.path);
    const allowed = laptop.prepare(
      "SELECT canRead, canWrite, withdrawals FROM permissions WHERE room=? AND actor=?",
    );
    return (
      file?.id === target.id &&
      file.room === target.room &&
      file.rev === target.base &&
      operation.actors.every((actor, index) => {
        const access = allowed.get(target.room, actor);
        return (
          access?.canRead === 1 &&
          access?.canWrite === 1 &&
          access.withdrawals === target.withdrawals[index]
        );
      })
    );
  });
}

function finish(operation, decision) {
  laptop
    .prepare("INSERT INTO results VALUES (?, ?, ?)")
    .run(
      operation.request,
      decision,
      decision === "saved"
        ? JSON.stringify(operation.targets.map(({ id, base }) => [id, base + 1]))
        : null,
    );
  laptop.prepare("DELETE FROM payloads WHERE reference=?").run(operation.reference);
  return decision;
}

function accept(operation, responder) {
  if (responder !== "Ada" || responder !== operation.responder) return "wrong responder";
  return transaction(laptop, () => {
    const prior = laptop.prepare("SELECT * FROM operations WHERE request=?").get(operation.request);
    if (prior?.comparison !== fingerprint(operation)) return "changed request";
    const result = laptop
      .prepare("SELECT decision FROM results WHERE request=?")
      .get(operation.request);
    if (result) return result.decision;
    if (!currentLocal(operation)) return finish(operation, "refused");
    laptop.prepare("UPDATE operations SET accepted=1 WHERE request=?").run(operation.request);
    return "accepted";
  });
}

function envelope({ targets: _private, ...remote }) {
  return remote;
}

function projectCheck(request) {
  const current = project.prepare("SELECT * FROM policy").get();
  return current.allowed &&
    current.epoch === request.epoch &&
    current.generation === request.generation
    ? "authorized"
    : "refused";
}

function authorize(request, responder, fail = false) {
  // Authenticated issuer and responder are assumed by this local simulation.
  if (responder !== "Ada" || responder !== request.responder || request.issuer !== "ada-laptop")
    return "wrong responder";
  return transaction(project, () => {
    const exact = JSON.stringify(request);
    const prior = project
      .prepare("SELECT * FROM decisions WHERE issuer=? AND request=?")
      .get(request.issuer, request.request);
    if (prior) return prior.exact === exact ? JSON.parse(prior.result) : "changed request";
    const result = { request, decision: projectCheck(request) };
    project
      .prepare("INSERT INTO decisions VALUES (?, ?, ?, ?)")
      .run(request.issuer, request.request, exact, JSON.stringify(result));
    if (fail) throw Error("lost before project commit");
    return result;
  });
}

function withdraw() {
  transaction(project, () => project.exec("UPDATE policy SET allowed=0, epoch=epoch+1"));
}

function restore() {
  transaction(project, () => project.exec("UPDATE policy SET allowed=1, generation=generation+1"));
}

function save(operation, responder, evidence, fail = false) {
  if (responder !== "Ada" || responder !== operation.responder) return "wrong responder";
  return transaction(laptop, () => {
    const accepted = laptop
      .prepare("SELECT * FROM operations WHERE request=?")
      .get(operation.request);
    if (accepted?.comparison !== fingerprint(operation)) return "changed request";
    const prior = laptop
      .prepare("SELECT decision, savedRevisions FROM results WHERE request=?")
      .get(operation.request);
    if (prior) return prior.decision;
    if (!accepted.accepted || !evidence) return "waiting";
    const payload = laptop
      .prepare("SELECT exact FROM payloads WHERE reference=?")
      .get(accepted.reference);
    assert.equal(payload?.exact, JSON.stringify(operation));
    if (JSON.stringify(evidence.request) !== JSON.stringify(envelope(operation)))
      return "changed request";
    const decision =
      evidence.decision === "authorized" && currentLocal(operation) ? "saved" : "refused";
    if (decision === "saved") {
      for (const [index, target] of operation.targets.entries()) {
        laptop
          .prepare("UPDATE files SET rev=rev+1, bytes=? WHERE id=?")
          .run(target.bytes, target.id);
        if (fail && index === 0) throw Error("lost before laptop commit");
      }
    }
    return finish(operation, decision);
  });
}

function revisions() {
  return state(laptop, "files").map((file) => file.rev);
}

function trace(step) {
  console.log(
    step,
    JSON.stringify({
      policy: state(project, "policy"),
      projectDecisions: state(project, "decisions").map((row) => [
        row.request,
        JSON.parse(row.result).decision,
      ]),
      revisions: revisions(),
      laptopResults: state(laptop, "results"),
    }),
  );
}

try {
  project.exec(`CREATE TABLE policy(allowed INTEGER, epoch INTEGER, generation INTEGER);
    INSERT INTO policy VALUES (1, 1, 1);
    CREATE TABLE decisions(issuer TEXT, request TEXT, exact TEXT, result TEXT, PRIMARY KEY(issuer, request));`);
  laptop.exec(`CREATE TABLE operations(request TEXT PRIMARY KEY, reference TEXT UNIQUE, comparison TEXT, accepted INTEGER);
    CREATE TABLE payloads(reference TEXT PRIMARY KEY, exact TEXT);
    CREATE TABLE files(id TEXT PRIMARY KEY, path TEXT UNIQUE, room TEXT, rev INTEGER, bytes TEXT);
    INSERT INTO files VALUES ('script', '~/bin/land.fab', 'bin-ada', 1, 'original'), ('profile', '~/profile.fab', 'home-ada', 1, 'original');
    CREATE TABLE results(request TEXT PRIMARY KEY, decision TEXT, savedRevisions TEXT);
    CREATE TABLE permissions(room TEXT, actor TEXT, canRead INTEGER, canWrite INTEGER, withdrawals INTEGER, PRIMARY KEY(room,actor));
    INSERT INTO permissions VALUES ('bin-ada','Ada',1,1,0), ('bin-ada','Scout',1,1,0), ('home-ada','Ada',1,1,0), ('home-ada','Scout',1,1,0), ('other-room','Ada',1,1,0), ('other-room','Scout',1,1,0);`);

  const fresh = prepare("fresh", 1, 1);
  // Even a just-made positive read can cross a withdrawal before the save.
  const reply = { request: envelope(fresh), decision: projectCheck(envelope(fresh)) };
  assert.equal(reply.decision, "authorized");
  withdraw();
  assert.equal(save(fresh, "Ada", reply), "saved");
  assert.deepEqual(revisions(), [2, 2]);
  trace("Fresh check failed to order save against withdrawal");

  restore();
  const beforeSave = state(laptop, "files");
  const ordered = prepare("ordered", 2, 2);
  const wire = envelope(ordered);
  assert.equal(authorize(wire, "Noor"), "wrong responder");
  assert.equal(save(ordered, "Noor", undefined), "wrong responder");
  assert.equal(save(ordered, "Ada", undefined), "waiting");
  assert.throws(() => authorize(wire, "Ada", true), /before project commit/);
  restart();
  assert.equal(state(project, "decisions").length, 0);
  const first = authorize(wire, "Ada"); // Lose this reply after the project commits.
  assert.equal(first.decision, "authorized");
  withdraw();
  restore(); // Same offer id, new generation and changed grant epoch.
  restart();
  assert.equal(save(ordered, "Ada", undefined), "waiting");
  const recovered = authorize(wire, "Ada");
  assert.deepEqual(recovered, first);
  assert.equal(authorize(wire, "Noor"), "wrong responder");
  assert.equal(authorize({ ...wire, reference: randomUUID() }, "Ada"), "changed request");
  assert.equal(
    save(
      { ...ordered, targets: [{ ...ordered.targets[0], bytes: "other" }, ordered.targets[1]] },
      "Ada",
      recovered,
    ),
    "changed request",
  );
  assert.throws(() => save(ordered, "Ada", recovered, true), /before laptop commit/);
  restart();
  assert.deepEqual(state(laptop, "files"), beforeSave);
  assert.equal(
    state(laptop, "results").some((row) => row.request === "ordered"),
    false,
  );
  assert.equal(save(ordered, "Ada", recovered), "saved"); // Lose the laptop reply too.
  restart();
  assert.equal(save(ordered, "Ada", undefined), "saved");
  assert.deepEqual(revisions(), [3, 3]);
  const savedRecord = laptop.prepare("SELECT * FROM results WHERE request=?").get("ordered");
  assert.deepEqual(JSON.parse(savedRecord.savedRevisions), [
    ["script", 3],
    ["profile", 3],
  ]);
  trace("Authorization won before withdrawal. The exact save completed once after reopening.");

  assert.equal(save(ordered, "Ada", undefined), "saved");
  assert.deepEqual(
    laptop.prepare("SELECT * FROM results WHERE request=?").get("ordered"),
    savedRecord,
  );
  assert.equal(
    laptop.prepare("SELECT * FROM payloads WHERE reference=?").get(ordered.reference),
    undefined,
  );
  assert.equal(
    save(
      {
        ...ordered,
        targets: [{ ...ordered.targets[0], bytes: "changed on replay" }, ordered.targets[1]],
      },
      "Ada",
      undefined,
    ),
    "changed request",
  );
  const denied = prepare("denied", 3, 3);
  const delayed = prepare("delayed", 3, 3);
  withdraw(); // This withdrawal wins the project's transaction order.
  const refusal = authorize(envelope(denied), "Ada");
  assert.equal(refusal.decision, "refused");
  restore();
  restart();
  assert.deepEqual(authorize(envelope(denied), "Ada"), refusal);
  assert.equal(save(delayed, "Ada", authorize(envelope(delayed), "Ada")), "refused");
  assert.equal(save(denied, "Ada", refusal), "refused");
  restart();
  assert.equal(save(denied, "Ada", undefined), "refused");
  assert.deepEqual(revisions(), [3, 3]);
  trace("Withdrawal won. Refusal survives restored access and a reused offer id.");

  const changedFile = prepare("changed-file", 4, 4);
  const changedFileAuthorization = authorize(envelope(changedFile), "Ada");
  laptop.exec("UPDATE files SET id='replacement', rev=4 WHERE id='profile'");
  assert.equal(save(changedFile, "Ada", changedFileAuthorization), "refused");
  const changedRoom = prepare("changed-room", 4, 4);
  const roomAuthorization = authorize(envelope(changedRoom), "Ada");
  laptop.exec("UPDATE files SET room='other-room' WHERE id='replacement'");
  assert.equal(save(changedRoom, "Ada", roomAuthorization), "refused");
  laptop.exec("UPDATE files SET room='home-ada', rev=5 WHERE id='replacement'");
  const interrupted = prepare("interrupted", 4, 4, ["Scout", "Ada"], false);
  laptop.exec(
    "UPDATE permissions SET canWrite=0, withdrawals=withdrawals+1 WHERE actor='Scout' AND room='bin-ada'",
  );
  laptop.exec("UPDATE permissions SET canWrite=1 WHERE actor='Scout'");
  restart();
  assert.equal(accept(interrupted, "Noor"), "wrong responder");
  assert.equal(accept(interrupted, "Ada"), "refused");
  const localDenied = prepare("local-denied", 4, 4);
  const localAuthorization = authorize(envelope(localDenied), "Ada");
  laptop.exec(
    "UPDATE permissions SET canWrite=0, withdrawals=withdrawals+1 WHERE actor='Scout' AND room='home-ada'",
  );
  assert.equal(save(localDenied, "Ada", localAuthorization), "refused");
  laptop.exec("UPDATE permissions SET canWrite=1 WHERE actor='Scout'");
  restart();
  assert.equal(save(localDenied, "Ada", localAuthorization), "refused");
  const noSharing = prepare("no-sharing", 4, 4, ["Noor", "Scout", "Ada"], false);
  assert.equal(accept(noSharing, "Ada"), "refused");
  assert.deepEqual(revisions(), [3, 5]);
  assert.equal(state(laptop, "payloads").length, 0);
  assert.doesNotMatch(
    JSON.stringify(state(laptop, "operations")),
    /~\/|fixes for|from ~|original|bytes/,
  );
  trace(
    "Project authorization cannot override a changed file, room or permission. Noor lacks personal access.",
  );
  assert.doesNotMatch(
    JSON.stringify(state(project, "decisions")),
    /~\/|fixes for|from ~|original|bytes|home-ada|bin-ada/,
  );
  console.log(
    "The project decision authorizes one operation even after withdrawal. Permission at the later laptop commit is still unknown. Without the decision, Ada waits. This test uses no shared transaction, job, real crash, network authentication or production permission engine.",
  );
} finally {
  project.close();
  laptop.close();
  rmSync(directory, { recursive: true, force: true });
}
