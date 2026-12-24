import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Said, Sender } from "../kernel.ts";

const dir = mkdtempSync(join(tmpdir(), "kalfa-sql-"));
let n = 0;
/** A fresh SQLite file path. A real file, so closing and opening again is a real restart. */
export const tempFile = (name: string) => join(dir, `${name}-${process.pid}-${n++}.db`);

/** Every event the process has said, oldest first, read on the read-only connection. */
export const saidBy = (process: Sender) =>
  process.query(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const rows = yield* sql<{ event: string; payload: string }>`SELECT event, payload FROM kalfa_outbox ORDER BY seq`;
      return rows.map((row): Said => ({ event: row.event, payload: JSON.parse(row.payload) }));
    }),
  );

export const inbox = (process: Sender) =>
  process.query(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      return yield* sql<{ id: string; state: string }>`SELECT id, state FROM kalfa_inbox ORDER BY seq`;
    }),
  );

/** Lets forked fibers run. The lab's fibers do synchronous SQLite work, so a few turns are enough. */
export const turns = Effect.forEach(Array.from({ length: 20 }), () => Effect.yieldNow, { discard: true });
