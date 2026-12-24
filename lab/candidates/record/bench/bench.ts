/** Time, disk and start time, on a SQLite file. Run it from `lab/`: `node --no-warnings candidates/record/bench/bench.ts`. */
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { join } from "node:path";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";
import { Process } from "../program/index.ts";
import { NotesImpl } from "../programs/Notes.ts";
import { NotesAsList } from "../readings/NotesAsList.ts";
import { Store } from "../state/index.ts";
import * as StoreSql from "../store-sql/StoreSql.ts";

const ms = (from: number) => Math.round((performance.now() - from) * 10) / 10;
const files = (file: string) => ["", "-wal"].reduce((all, end) => { try { return all + statSync(file + end).size; } catch { return all; } }, 0);
const inFile = <A>(file: string, effect: Effect.Effect<A, any, any>) => {
  const client = SqliteClient.layer({ filename: file });
  return Effect.runPromise(Effect.scoped(Effect.provide(effect, StoreSql.layer.pipe(Layer.provideMerge(client)))) as Effect.Effect<A>);
};
const start = (impl: typeof NotesImpl, settings: object = {}) => Process.make(impl, { id: "notes", ...settings });
/** The median of five starts, each on a new connection, after one that warms up the code. */
const starts = async (file: string, impl: typeof NotesImpl) => {
  const times: Array<number> = [];
  for (let n = 0; n < 6; n++) times.push(await inFile(file, Effect.gen(function* () {
    yield* Store.Store;
    const from = performance.now();
    yield* start(impl);
    return ms(from);
  })));
  return times.slice(1).toSorted((a, b) => a - b)[2]!;
};

const measure = async (name: string, impl: typeof NotesImpl, count: number) => {
  const dir = mkdtempSync(join(tmpdir(), "kalfa-bench-"));
  const file = join(dir, "notes.db");
  const row: Record<string, unknown> = { shape: name, saves: count };
  try {
    await inFile(file, Effect.gen(function* () {
      const process = yield* start(impl);
      const from = performance.now();
      for (let n = 1; n <= count; n++) yield* process.send("save", { text: `note number ${n}, forty letters long or so` }, { id: `m${n}` });
      row["ms"] = Math.round(ms(from));
      const last = performance.now();
      for (let n = 1; n <= 100; n++) yield* process.send("save", { text: `one more note, ${n}` });
      row["ms for one save at the end"] = Math.round(ms(last)) / 100;
      const undone = performance.now();
      yield* process.send("undo", {});
      row["ms for one undo"] = ms(undone);
      yield* (yield* SqlClient.SqlClient)`PRAGMA wal_checkpoint(TRUNCATE)`;
      const [sizes] = yield* (yield* SqlClient.SqlClient)<{ records: number }>`SELECT SUM(LENGTH(text)) AS records FROM kalfa_record`;
      row["bytes in a record"] = Math.round(sizes!.records / (count + 101));
    }));
    row["MB on disk"] = Math.round(files(file) / 10_000) / 100;
    row["ms to start"] = await starts(file, impl);
    await inFile(file, Effect.gen(function* () { yield* (yield* SqlClient.SqlClient)`DELETE FROM kalfa_snapshot`; }));
    row["ms to start with no snapshot"] = await starts(file, impl);
  } finally {
    rmSync(dir, { recursive: true });
  }
  return row;
};

// `node bench.ts family 1000`: one row, so that the rows can run apart.
const [shape = "family", count = "1000"] = process.argv.slice(2);
console.log(`Node ${process.version}, ${cpus().length} cores, ${cpus()[0]?.model}`);
console.log(JSON.stringify(await measure(shape === "family" ? "a state for each note" : "one list", (shape === "family" ? NotesImpl : NotesAsList) as typeof NotesImpl, Number(count)), null, 1));
