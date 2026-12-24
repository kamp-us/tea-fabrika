/** An audit trail: which input changed which row, by triggers, as the prototype's Undo works. Public surface only. */
import { Effect } from "effect";
import { SqlClient } from "effect/sql";

import type { Library } from "../../../contenders/sql/kernel.ts";

const text = (sql: string) => SqlClient.SqlClient.use((client) => client.unsafe(sql));

export const make = (options: { readonly tables: ReadonlyArray<string> }): Library => ({
  name: "audit",
  migrations: { "0001_audit": text("CREATE TABLE audit (id INTEGER PRIMARY KEY, input TEXT, tbl TEXT NOT NULL, op TEXT NOT NULL, row INTEGER NOT NULL)") },
  // A trigger cannot read the `Step` service. It has to know the kernel's own table and the order the kernel writes it in.
  opened: Effect.forEach(options.tables.flatMap((table) => (["INSERT", "UPDATE", "DELETE"] as const).map((op) => [table, op] as const)), ([table, op]) =>
    Effect.andThen(
      text(`DROP TRIGGER IF EXISTS "audit_${table}_${op}"`),
      text(`CREATE TRIGGER "audit_${table}_${op}" AFTER ${op} ON "${table}" BEGIN
        INSERT INTO audit (input, tbl, op, row) VALUES (
          (SELECT input FROM kalfa_inbox WHERE state = 'handled' ORDER BY seq DESC LIMIT 1), '${table}', '${op}', ${op === "DELETE" ? "old" : "new"}.rowid); END`),
    ), { discard: true }),
});
