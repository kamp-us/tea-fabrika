// Real loopback TCP, forced server exits and two independent file-backed SQLite DBs.
// The identity and the door's permission decision are inputs to this experiment.
// Neither the harness nor the real kernel is running.
import { strict as assert } from "node:assert";
import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createConnection, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

function open(path) {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL");
  return db;
}
function team(path) {
  const db = open(path);
  db.exec(`CREATE TABLE IF NOT EXISTS inbox(placement INTEGER PRIMARY KEY, target TEXT, input TEXT);
    CREATE TABLE IF NOT EXISTS replies(issuer TEXT, number INT, packet TEXT, reply TEXT, PRIMARY KEY(issuer,number));
    CREATE TABLE IF NOT EXISTS live(name TEXT PRIMARY KEY, id TEXT, allowed INT);
    INSERT OR IGNORE INTO live VALUES ('t7','flow-a',1);`);
  return db;
}
function deliver(db, packet, crash) {
  // Exact bytes here, with a fixed field order. A real receiver must validate and
  // compare the authenticated request, even before returning a cached answer.
  const { issuer, number, name, target, input } = JSON.parse(packet);
  db.exec("BEGIN IMMEDIATE");
  const prior = db
    .prepare("SELECT packet,reply FROM replies WHERE issuer=? AND number=?")
    .get(issuer, number);
  let reply;
  if (prior) reply = packet === prior.packet ? prior.reply : "Conflict";
  else {
    const holder = db.prepare("SELECT id,allowed FROM live WHERE name=?").get(name);
    if (holder?.id !== target) reply = "NoProcess";
    else if (!holder.allowed) reply = "Denied";
    else {
      const placement = db
        .prepare("INSERT INTO inbox(target,input) VALUES (?,?)")
        .run(target, input);
      reply = "receipt-" + placement.lastInsertRowid;
    }
    db.prepare("INSERT INTO replies VALUES (?,?,?,?)").run(issuer, number, packet, reply);
  }
  if (crash === "before") process.kill(process.pid, "SIGKILL");
  db.exec("COMMIT");
  if (crash === "after") process.kill(process.pid, "SIGKILL");
  return reply;
}
async function server(path, crash) {
  const db = team(path);
  const listener = createServer({ allowHalfOpen: true }, (socket) => {
    let packet = "";
    socket.setEncoding("utf8");
    socket.on("data", (part) => (packet += part));
    socket.on("end", () => socket.end(deliver(db, packet, crash)));
  });
  listener.listen(0, "127.0.0.1");
  await once(listener, "listening");
  process.send(listener.address().port);
  process.on("disconnect", () => listener.close(() => db.close()));
}
async function send(port, packet) {
  const socket = createConnection(port, "127.0.0.1");
  socket.setTimeout(4000, () => socket.destroy(Error("server timeout")));
  socket.end(packet);
  let data = "";
  try {
    for await (const chunk of socket) data += chunk;
  } catch (error) {
    if (error.code !== "ECONNRESET") throw error;
  } finally {
    socket.destroy();
  }
  return data || "unknown";
}
async function check(crash, allowed, replace) {
  const dir = mkdtempSync(join(tmpdir(), "receipt-"));
  const path = join(dir, "team.db"),
    local = join(dir, "ada.db");
  let db, mac, worker, exit;
  const start = async (fault) => {
    worker = fork(new URL(import.meta.url), [path, fault]);
    exit = once(worker, "exit");
    const [port] = await once(worker, "message", { signal: AbortSignal.timeout(5000) });
    return port;
  };
  try {
    const request = {
      issuer: "prompt-a",
      number: 42,
      sender: "Ada",
      name: "t7",
      target: "flow-a",
      input: "fix",
    };
    mac = open(local);
    mac.exec("CREATE TABLE saved(packet TEXT, answer TEXT)");
    mac.prepare("INSERT INTO saved VALUES (?,NULL)").run(JSON.stringify(request));
    mac.close();
    db = team(path);
    if (!allowed) db.exec("UPDATE live SET allowed=0");
    db.close();
    const first = await send(await start(crash), JSON.stringify(request));
    assert.equal(first, "unknown");
    assert.deepEqual(await exit, [null, "SIGKILL"]);
    worker = null;
    db = team(path);
    const count = (table) => db.prepare("SELECT COUNT(*) AS n FROM " + table).get().n;
    assert.equal(count("inbox"), Number(crash === "after" && allowed));
    assert.equal(count("replies"), Number(crash === "after"));
    db.exec("UPDATE live SET allowed=1");
    if (replace) db.exec("UPDATE live SET id='flow-b'");
    mac = open(local);
    const { packet, answer } = mac.prepare("SELECT * FROM saved").get();
    assert.equal(answer, null);
    const port = await start("normal");
    const expected =
      crash === "before" ? (replace ? "NoProcess" : "receipt-1") : allowed ? "receipt-1" : "Denied";
    const replies = await Promise.all(Array.from({ length: 12 }, () => send(port, packet)));
    assert(replies.every((reply) => reply === expected));
    mac.prepare("UPDATE saved SET answer=?").run(replies[0]);
    assert.equal(count("inbox"), Number(expected === "receipt-1"));
    assert.equal(count("replies"), 1);
    assert.equal(db.prepare("SELECT count(*) AS n FROM inbox WHERE target='flow-b'").get().n, 0);
    for (const changed of [{ input: "stop" }, { target: "flow-b" }, { sender: "Noor" }]) {
      assert.equal(await send(port, JSON.stringify({ ...request, ...changed })), "Conflict");
    }
    assert.equal(count("inbox"), Number(expected === "receipt-1"));
    // A second prompt has a separate number space.
    assert.equal(
      await send(
        port,
        JSON.stringify({ ...request, issuer: "prompt-b", target: replace ? "flow-b" : "flow-a" }),
      ),
      expected === "receipt-1" ? "receipt-2" : "receipt-1",
    );
    assert.equal(count("replies"), 2);
    worker.disconnect();
    assert.deepEqual(await exit, [0, null]);
    worker = null;
    console.log(
      "PASS crash",
      crash,
      "commit, initially",
      allowed ? "allowed" : "denied",
      replace ? "then replaced" : "same target",
      "=> 12 retries:",
      expected,
    );
  } finally {
    if (worker) {
      worker.kill("SIGKILL");
      await exit;
    }
    if (mac?.isOpen) mac.close();
    if (db?.isOpen) db.close();
    rmSync(dir, { recursive: true });
  }
}
if (process.send) await server(...process.argv.slice(2));
else {
  for (const crash of ["before", "after"])
    for (const allowed of [true, false])
      for (const replace of [false, true]) await check(crash, allowed, replace);
}
