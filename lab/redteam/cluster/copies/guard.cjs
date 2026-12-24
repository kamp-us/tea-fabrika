// A guard the kernel could own in one line: hold the file with SQLite's own exclusive lock. `node guard.cjs`
// A second copy is refused at once with a clear error, and a killed copy's lock goes with its process.
const { DatabaseSync } = require("node:sqlite");
const { fork } = require("node:child_process");
const { mkdtempSync } = require("node:fs");
const { join } = require("node:path");
const file = process.argv[2];
if (file) {
  const t = Date.now();
  try {
    const db = new DatabaseSync(file);
    db.exec("PRAGMA busy_timeout = 300");
    db.prepare("PRAGMA journal_mode = WAL").get();
    db.prepare("PRAGMA locking_mode = EXCLUSIVE").get();
    db.exec("CREATE TABLE IF NOT EXISTS t (a); INSERT INTO t VALUES (1)");
    process.send(`open after ${Date.now() - t} ms`);
    setInterval(() => db.isOpen, 1000);
  } catch (error) {
    process.send(`refused: ${error.message}`, () => process.exit());
  }
} else {
  const db = join(mkdtempSync(join(require("node:os").tmpdir(), "redteam-guard-")), "db.sqlite");
  const start = () => new Promise((resolve) => { const c = fork(__filename, [db]); c.once("message", (m) => resolve([c, m])); });
  (async () => {
    const [a, first] = await start();
    const [, second] = await start();
    a.kill("SIGKILL");
    await new Promise((r) => a.once("exit", r));
    const [c, third] = await start();
    console.log(`first copy: ${first}\nsecond copy beside it: ${second}\na copy after a SIGKILL of the first: ${third}`);
    c.kill("SIGKILL");
  })();
}
