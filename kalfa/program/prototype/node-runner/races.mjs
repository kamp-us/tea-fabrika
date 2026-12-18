// Behavior sketch for the Node.js runner. Only built-in modules. Run with node races.mjs.
// Each worker opens a separate SQLite connection. The team is the sole authority
// for the room flow. Two offline computers cannot both allocate a team name.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Worker, isMainThread, workerData, parentPort } from "node:worker_threads";

const open = (file) => new DatabaseSync(file, { timeout: 10000 });

function transition(db, operation, n, actor) {
  switch (operation) {
    case "claim":
      return db
        .prepare("INSERT OR IGNORE INTO names VALUES (?, 't7', ?)")
        .run("room-flow-" + n, actor).changes;
    case "finish":
      // An answer may already be in the inbox. Check when consuming it.
      return db
        .prepare(
          "UPDATE jobs SET outcome='Ada' WHERE id=? AND ask='A' AND owner='Ada' AND outcome IS NULL",
        )
        .run(n).changes;
    case "move":
      return db
        .prepare("UPDATE jobs SET owner='Noor', ask='N' WHERE id=? AND ask='A' AND outcome IS NULL")
        .run(n).changes;
    case "cancel":
    case "dispatch":
      return db
        .prepare("UPDATE waits SET status=? WHERE request=? AND status='waiting'")
        .run(operation, n).changes;
    default:
      throw Error("unknown transition");
  }
}
if (!isMainThread) {
  const { team, local, actor, ready } = workerData;
  const db = open(team),
    issuer = open(local);
  parentPort.on("message", ([op, n]) => {
    // Hold both connections on the same round until the coordinator releases them.
    parentPort.postMessage("ready");
    assert.notEqual(Atomics.wait(ready, 0, n, 10000), "timed-out");
    const connection = op === "cancel" || op === "dispatch" ? issuer : db;
    parentPort.postMessage(transition(connection, op, n, actor));
  });
  parentPort.postMessage("open");
} else {
  const folder = mkdtempSync(join(tmpdir(), "runner-races-"));
  const team = join(folder, "team.sqlite"),
    local = join(folder, "ada.sqlite");
  const db = open(team),
    issuer = open(local);
  const workers = [];
  try {
    db.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE names(scope TEXT, name TEXT, holder TEXT, PRIMARY KEY(scope, name));
      CREATE TABLE jobs(id INTEGER PRIMARY KEY, ask TEXT, owner TEXT, outcome TEXT);`);
    issuer.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE waits(request INTEGER PRIMARY KEY, status TEXT);`);
    const ready = new Int32Array(new SharedArrayBuffer(4));
    const next = async (w) => (await once(w, "message", { signal: AbortSignal.timeout(15000) }))[0];
    const start = ["Ada", "Noor"].map((actor) => {
      const worker = new Worker(new URL(import.meta.url), {
        workerData: { team, local, actor, ready },
      });
      workers.push(worker);
      return next(worker);
    });
    assert.deepEqual(await Promise.all(start), ["open", "open"]);
    let seq = 0;
    async function race(left, right) {
      const id = seq++;
      const ops = [left, right];
      const atBarrier = workers.map(next);
      workers.forEach((w, i) => w.postMessage([ops[i], id]));
      assert.deepEqual(await Promise.all(atBarrier), ["ready", "ready"]);
      const responses = workers.map(next);
      Atomics.store(ready, 0, seq);
      Atomics.notify(ready, 0);
      const [a, b] = await Promise.all(responses);
      assert.equal(a + b, 1);
      return a === 1;
    }
    const rounds = 100;
    const results = { claims: 0, oldWon: 0, moves: 0, dispatches: 0, cancellations: 0 };
    for (let i = 0; i < rounds; i++) {
      const name = "room-flow-" + seq;
      const ada = await race("claim", "claim");
      const row = db.prepare("SELECT holder FROM names WHERE scope=?").get(name);
      assert.equal(row.holder, ada ? "Ada" : "Noor");
      results.claims++;
      const job = seq;
      db.prepare("INSERT INTO jobs VALUES (?, 'A','Ada',NULL)").run(job);
      const finished = await race("finish", "move");
      const current = db.prepare("SELECT * FROM jobs WHERE id=?").get(job);
      if (finished) {
        results.oldWon++;
        assert.equal(current.outcome, "Ada");
        assert.equal(transition(db, "move", job), 0);
      } else {
        results.moves++;
        assert.equal(current.owner, "Noor");
        assert.equal(current.outcome, null);
        assert.equal(
          db
            .prepare(
              "UPDATE jobs SET outcome='Noor' WHERE id=? AND ask='N' AND owner='Noor' AND outcome IS NULL",
            )
            .run(job).changes,
          1,
        );
      }
      assert.equal(transition(db, "finish", job), 0);
      const request = seq;
      issuer.prepare("INSERT INTO waits VALUES (?, 'waiting')").run(request);
      const canceled = await race("cancel", "dispatch");
      results[canceled ? "cancellations" : "dispatches"]++;
      assert.equal(transition(issuer, canceled ? "dispatch" : "cancel", request), 0);
    }
    // Cover both serial orders even on a scheduler that always lets one worker win.
    for (const [a, b] of [
      ["move", "finish"],
      ["finish", "move"],
      ["cancel", "dispatch"],
      ["dispatch", "cancel"],
    ]) {
      const id = seq++;
      db.prepare("INSERT INTO jobs VALUES (?, 'A','Ada',NULL)").run(id);
      issuer.prepare("INSERT INTO waits VALUES (?, 'waiting')").run(id);
      const conn = ["move", "finish"].includes(a) ? db : issuer;
      assert.equal(transition(conn, a, id), 1);
      assert.equal(transition(conn, b, id), 0);
    }
    // Negative control. Ada was current when her answer was queued. Noor took
    // over before it was consumed. The flow still holds the ticket reservation.
    db.exec("INSERT INTO jobs VALUES (-1, 'A','Ada',NULL)");
    assert.equal(transition(db, "move", -1), 1);
    assert.equal(transition(db, "finish", -1), 0);
    const unsafe = db
      .prepare("UPDATE jobs SET outcome='Ada' WHERE id=-1 AND outcome IS NULL")
      .run();
    assert.equal(unsafe.changes, 1);
    assert.deepEqual(
      { ...db.prepare("SELECT owner,outcome FROM jobs WHERE id=-1").get() },
      { owner: "Noor", outcome: "Ada" },
    );
    console.log("PASS", JSON.stringify(results), "plus both serial orders for move and cancel");
    console.log(
      "Counterexample when only the job id is checked: Ada queued a reply, Noor took over, then Ada won.",
    );
  } finally {
    await Promise.all(workers.map((w) => w.terminate()));
    issuer.close();
    db.close();
    rmSync(folder, { recursive: true });
  }
}
