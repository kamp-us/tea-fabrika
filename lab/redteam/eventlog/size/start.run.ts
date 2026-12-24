/**
 * How long does one process take to start, and how much memory does it hold, when its state is the whole log?
 *
 *   cd lab && node --expose-gc --max-old-space-size=12000 redteam/eventlog/size/start.run.ts <shape> <commits>
 *
 * Shapes: `ids` (the builder's probe: one tiny event), `keep` (Notes: every commit saves a note that stays),
 * `churn` (Notes: save, then archive, so the state stays small), `asked` (Notes: 1,000 notes, then `find` each time).
 * The log is written to SQLite with the bytes the kernel would write. Then one new process opens it.
 */
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { SqliteClient } from "@effect/sql-sqlite-node";
import { Effect, Layer } from "effect";

import { layerSql } from "../../../contenders/eventlog/journals.ts";
import { read, spawn } from "../../../contenders/eventlog/kernel.ts";
import { active, noteIds, Notes, undo } from "../../../contenders/eventlog/programs/notes.ts";

const [shape = "churn", size = "10000"] = process.argv.slice(2);
const n = Number(size);
const dir = mkdtempSync(join(tmpdir(), "size-"));
const file = join(dir, "j.sqlite");

const db = new DatabaseSync(file);
db.exec("PRAGMA journal_mode = WAL; CREATE TABLE journal (process TEXT NOT NULL, seq INTEGER NOT NULL, line TEXT NOT NULL, PRIMARY KEY (process, seq)); BEGIN");
const insert = db.prepare("INSERT INTO journal VALUES ('n', ?, ?)");
const took = (k: number) => ({ name: "sequence/noteIds/took", payload: { n: k } });
const saved = (k: number) => ({ name: "notes/saved", payload: { id: `n${k}`, text: `check src/file-${k}.ts before the release` } });
let bytes = 0;
let given = 0;
const held: Array<unknown> = [];
for (let seq = 0; seq < n; seq++) {
  let events: Array<unknown>;
  if (shape === "ids") events = [took(++given)];
  else if (shape === "keep" || (shape === "asked" && seq < 1_000)) {
    events = [took(++given), saved(given)];
    if (shape === "asked") held.push(saved(given).payload);
  } else if (shape === "asked") events = [{ name: "notes/found", payload: { text: "", notes: held } }];
  else events = seq % 2 === 0 ? [took(++given), saved(given)] : [{ name: "notes/archived", payload: { id: `n${given}` } }];
  const line = JSON.stringify({ seq, at: 1_766_000_000_000 + seq, input: `client-7/message-${seq}`, events });
  bytes += line.length;
  insert.run(seq, line);
}
db.exec("COMMIT; PRAGMA wal_checkpoint(TRUNCATE)");
db.close();

const ms = (from: number) => Math.round(performance.now() - from);
globalThis.gc?.();
const heap0 = process.memoryUsage().heapUsed;
await Effect.runPromise(
  Effect.gen(function* () {
    let t = performance.now();
    const notes = yield* spawn(Notes, "n");
    const start = ms(t);
    t = performance.now();
    const length = (yield* notes.query(read(active))).length;
    yield* notes.query(read(noteIds.last));
    yield* notes.query(read(undo.stack));
    const folds = ms(t);
    globalThis.gc?.();
    const heap = Math.round((process.memoryUsage().heapUsed - heap0) / 1e6);
    t = performance.now();
    yield* notes.send("save", { text: "one more" }, "new");
    const next = ms(t);
    t = performance.now();
    yield* notes.send("undo", {});
    yield* notes.query(read(active));
    const undone = ms(t);
    console.log(
      `| ${shape} | ${n.toLocaleString("en")} | ${Math.round(bytes / 1e6)} (${Math.round(statSync(file).size / 1e6)} on disk) | ${start} | ${folds} | ${heap} | ${next} | ${undone} | ${length} |`,
    );
  }).pipe(Effect.provide(layerSql.pipe(Layer.provide(SqliteClient.layer({ filename: file }))))),
);
rmSync(dir, { recursive: true, force: true });
