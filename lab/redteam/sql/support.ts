import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Sender } from "../../contenders/sql/kernel.ts";

const dir = mkdtempSync(join(tmpdir(), "redteam-sql-"));
let n = 0;
export const file = (name: string) => join(dir, `${name}-${n++}.db`);

/** Rows of a query on the process's read-only connection. */
export const rows = (process: Sender, text: string) =>
  process.query(SqlClient.SqlClient.use((sql) => sql.unsafe<Record<string, any>>(text)));

/** Runs one SQL text in whatever transaction is open. For migrations and for handlers that behave badly. */
export const sqlText = (text: string) => SqlClient.SqlClient.use((sql) => sql.unsafe(text));

export const said = (process: Sender) =>
  Effect.map(rows(process, "SELECT event, payload FROM kalfa_outbox ORDER BY seq"), (all) =>
    all.map((row) => ({ event: row["event"] as string, payload: JSON.parse(row["payload"]) })),
  );

export const inbox = (process: Sender) =>
  Effect.map(rows(process, "SELECT id, state FROM kalfa_inbox ORDER BY seq"), (all) => all.map((row) => `${row["id"]} ${row["state"]}`));

export const turns = Effect.forEach(Array.from({ length: 40 }), () => Effect.yieldNow, { discard: true });
