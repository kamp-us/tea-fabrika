// Linux, Node 26, built-ins only. Local lifecycle model for 3683.
// SIGSTOP suspends only this script's child. The scripted harness stays awake.
// Each START costs one simulated turn, even if the turn key is repeated.
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, createConnection } from "node:net";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as wait } from "node:timers/promises";

function open(path) {
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS turns(id TEXT PRIMARY KEY, state TEXT, result TEXT)`);
  return db;
}

async function runner(dir, policy) {
  const db = open(dir + "/runner.db");
  const read = () => db.prepare("SELECT * FROM turns WHERE id=?").get("t1");
  const report = (event) => process.send({ event, ...read() });
  const existing = read();
  if (existing && existing.state !== "started") return report("replay");
  if (!existing) db.prepare("INSERT INTO turns VALUES ('t1','started',NULL)").run();
  let action = existing ? "inspect" : "start";
  while (true) {
    const socket = createConnection(dir + "/harness.sock");
    const messages = createInterface({ input: socket });
    socket.write(action + " t1\n");
    action = "inspect"; // disconnect means check the original turn
    for await (const line of messages) {
      const [id, event, value] = line.split(" ");
      assert.equal(id, "t1");
      if (event === "accepted" || event === "running") {
        report(event);
        continue;
      }
      if (event === "unknown" && policy === "retry") {
        action = "start"; // intentionally broken control
        break;
      }
      if (event === "end") {
        db.prepare("UPDATE turns SET state='done', result=? WHERE id=?").run(value, id);
      } else if (event === "lost") {
        db.prepare("UPDATE turns SET state='lost' WHERE id=?").run(id);
      } else assert.equal(event, "unknown"); // leave unresolved
      report(event);
      socket.end();
      return;
    }
    socket.destroy();
  }
}

async function scenario(mode, evidence, policy = "safe") {
  const dir = mkdtempSync("/tmp/runner3683-");
  let current,
    starts = 0,
    inspections = 0,
    worker,
    exit;
  const peers = new Set();
  const server = createServer((peer) => {
    peers.add(peer);
    peer.on("close", () => peers.delete(peer));
    peer.on("error", (err) => {
      if (err.code !== "ECONNRESET") throw err;
    });
    createInterface({ input: peer }).on("line", (request) => {
      current = peer;
      if (request === "start t1") {
        starts++;
        peer.write("t1 accepted\n");
      } else {
        assert.equal(request, "inspect t1");
        inspections++;
        peer.write("t1 " + evidence + "\n");
      }
    });
  });
  const launch = () => {
    worker = fork(new URL(import.meta.url), [dir, policy]);
    exit = once(worker, "exit");
  };
  const expect = async (event, state = "started", result = null) => {
    const [actual] = await once(worker, "message", { signal: AbortSignal.timeout(4000) });
    assert.deepEqual(actual, { event, id: "t1", state, result });
  };
  const kill = async () => {
    if (!worker) return;
    worker.kill("SIGKILL");
    assert.deepEqual(await exit, [null, "SIGKILL"]);
    worker = null;
  };
  try {
    server.listen(dir + "/harness.sock");
    await once(server, "listening");
    launch();
    await expect("accepted");
    if (mode === "kill-result" || mode === "kill-start") {
      if (mode === "kill-result") {
        current.write("t1 end R1\n");
        await expect("end", "done", "R1");
      }
      await kill();
      launch();
      if (mode === "kill-result") await expect("replay", "done", "R1");
      else await expect("unknown");
    } else {
      assert(worker.kill("SIGSTOP"));
      const stopped = () =>
        /^State:\s+T/m.test(readFileSync("/proc/" + worker.pid + "/status", "utf8"));
      for (let i = 0; i < 200 && !stopped(); i++) await wait(5);
      assert(stopped());
      if (mode === "live") current.write("t1 end R1\n");
      else current.end();
      await wait(25);
      assert(stopped());
      assert(worker.kill("SIGCONT"));
      if (policy === "retry") await expect("accepted");
      else if (evidence === "running") {
        await expect("running");
        current.write("t1 end R1\n");
        await expect("end", "done", "R1");
      } else if (evidence === "end R1") await expect("end", "done", "R1");
      else if (evidence === "lost") await expect("lost", "lost");
      else await expect("unknown");
    }
    await kill();
    const db = open(dir + "/runner.db");
    const row = db.prepare("SELECT state, result FROM turns WHERE id=?").get("t1");
    db.close();
    const expected = evidence === "unknown" ? "started" : evidence === "lost" ? "lost" : "done";
    assert.equal(row.state, expected);
    assert.equal(row.result, expected === "done" ? "R1" : null);
    assert.equal(inspections, mode === "live" || mode === "kill-result" ? 0 : 1);
    const singleStart = () => assert.equal(starts, 1);
    if (policy === "retry") {
      assert.equal(starts, 2);
      assert.throws(singleStart, assert.AssertionError);
    } else singleStart();
    console.log(
      policy === "retry" ? "EXPECTED FAIL retry" : "PASS",
      mode,
      evidence,
      "=>",
      row.state,
      row.result ?? "-",
      { starts, inspections },
    );
  } finally {
    await kill();
    for (const peer of peers) peer.destroy();
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.send) {
  process.on("message", () => {}); // remain parked until crash injection
  await runner(...process.argv.slice(2));
} else {
  console.log("Linux child process simulation, scripted local harness");
  await scenario("live", "end R1");
  for (const evidence of ["running", "end R1", "lost", "unknown"]) await scenario("drop", evidence);
  await scenario("kill-start", "unknown");
  await scenario("kill-result", "end R1");
  await scenario("drop", "unknown", "retry");
}
