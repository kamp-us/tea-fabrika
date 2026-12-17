import { constants } from "node:sqlite";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import * as TestDatabase from "@kampus/vitest/TestDatabase";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as ScopedRef from "effect/ScopedRef";

import { nodeSql } from "../../ledger/NodeSqlite.ts";
import type { Sql } from "../../Sql.ts";
import { makeStoredRows } from "./TasksStoredRows.test-support.ts";

const tables = ["entries", "measurements", "unsent"];
const direct = (sql: Sql) => tables.map((table) => sql.exec(`SELECT * FROM "${table}"`));

const open = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const folder = yield* fs.makeTempDirectoryScoped({ prefix: "tasks-stored-rows-" });
  const connect = TestDatabase.make(path.join(folder, "ledger.db")).pipe(
    Effect.map((db) => {
      const sql = nodeSql(db);
      return { db, sql, storedRows: makeStoredRows(sql, () => db.isTransaction) };
    }),
  );
  const held = yield* ScopedRef.fromAcquire(connect);
  const current = () => ScopedRef.getUnsafe(held);
  const { sql } = current();
  sql.exec("CREATE TABLE entries (id INTEGER PRIMARY KEY, value TEXT)");
  sql.exec("CREATE TABLE measurements (id INTEGER, value TEXT)");
  sql.exec("CREATE TABLE unsent (id INTEGER PRIMARY KEY, value TEXT)");
  sql.exec("CREATE TABLE unrelated (value TEXT)");
  return { current, reopen: ScopedRef.set(held, connect) };
}).pipe(Effect.provide(NodeServices.layer), Effect.orDie);

type Connection = ReturnType<Effect.Success<typeof open>["current"]>;

const parity = ({ sql, storedRows }: Connection, step: string) => {
  const rows = storedRows();
  expect(rows, step).toEqual(direct(sql));
  return rows;
};

const counted = ({ db, sql }: Connection) => {
  let calls = 0;
  let rows = 0;
  const storedRows = makeStoredRows(
    {
      ...sql,
      exec: (query, ...params) => {
        // Reinstall the authorizer so a reused prepared statement is counted again. SQLite
        // reports the actual table even when a query uses an alias, projection or aggregate.
        let read = false;
        db.setAuthorizer((action, table) => {
          if (action === constants.SQLITE_READ && table !== null && tables.includes(table)) {
            read = true;
          }
          return constants.SQLITE_OK;
        });
        const result = sql.exec(query, ...params);
        if (read) {
          calls++;
          rows += result.length;
        }
        return result;
      },
    },
    () => db.isTransaction,
  );
  const takeReads = () => {
    const result = { calls, rows };
    calls = 0;
    rows = 0;
    return result;
  };
  return { db, sql, storedRows, takeReads };
};

const observed = (reader: ReturnType<typeof counted>, calls: number, step: string) => {
  parity(reader, step);
  expect(reader.takeReads().calls, step).toBe(calls);
};

const expectRebuiltWitness = (sql: Sql) => {
  expect(
    sql.exec("SELECT table_name, revision FROM temp.tasks_stored_rows ORDER BY table_name"),
    "rebuilt counters start at zero",
  ).toEqual(tables.map((table_name) => ({ table_name, revision: 0 })));
  expect(
    sql.exec("SELECT name, tbl_name FROM sqlite_temp_master WHERE type = 'trigger' ORDER BY name"),
    "rebuilt triggers target the current main tables",
  ).toEqual(
    tables.flatMap((table) =>
      ["delete", "insert", "update"].map((action) => ({
        name: `tasks_stored_rows_${table}_${action}`,
        tbl_name: table,
      })),
    ),
  );
};

const draw = Schema.Struct({
  text: Schema.String,
  replacement: Schema.String,
  earlier: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 32 })),
  key: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 32 })),
});

it.effect.prop(
  "R1/R2: storedRows matches SQLite rows across writes, rollback, reopen and witness loss",
  [draw],
  ([{ text, replacement, earlier, key }]) =>
    Effect.scoped(
      Effect.gen(function* () {
        const { current, reopen } = yield* open;
        const first = `first-${text}`;
        const changed = `changed-${replacement}`;
        const committed = `committed-${replacement}`;
        parity(current(), "empty cold snapshot");
        for (const table of tables) {
          for (let i = 0; i < earlier; i++) {
            current().sql.exec(
              `INSERT INTO ${table} VALUES (?, ?)`,
              -i,
              i % 2 === 0 ? null : first,
            );
          }
        }
        current().sql.exec("INSERT INTO measurements VALUES (0, NULL)");
        parity(current(), "populated warm snapshot");
        yield* reopen;
        const cold = parity(current(), "populated cold snapshot");
        const original = direct(current().sql);
        parity(current(), "unchanged snapshot");
        current().sql.exec("INSERT INTO unrelated VALUES (?)", first);
        parity(current(), "unrelated write");

        for (const table of tables) {
          const { sql } = current();
          sql.exec(`INSERT INTO ${table} VALUES (?, ?)`, key, first);
          parity(current(), `${table} insert`);
          sql.exec(`UPDATE ${table} SET value = ? WHERE id = ?`, changed, key);
          const beforeSame = parity(current(), `${table} update`);
          sql.exec(`UPDATE ${table} SET value = value WHERE id = ?`, key);
          expect(parity(current(), `${table} same-value update`)).toEqual(beforeSame);
          sql.exec(`DELETE FROM ${table} WHERE id = ?`, key);
          parity(current(), `${table} delete`);
          sql.exec(`INSERT INTO ${table} VALUES (?, NULL)`, key);
          parity(current(), `${table} reinsert`);
        }
        expect(cold, "a prior snapshot keeps its rows").toEqual(original);

        const { sql } = current();
        sql.exec("BEGIN");
        sql.exec("UPDATE measurements SET value = ? WHERE id = ?", changed, key);
        parity(current(), "read in an open transaction");
        sql.exec("ROLLBACK");
        sql.transaction(() =>
          sql.exec("UPDATE measurements SET value = ? WHERE id = ?", committed, key),
        );
        parity(current(), "commit at the rolled-back counter value");

        yield* reopen;
        parity(current(), "cold snapshot at counter zero");
        yield* reopen;
        current().sql.exec("UPDATE entries SET value = ? WHERE id = ?", changed, key);
        parity(current(), "reopen observes writes before its first snapshot");
        current().sql.exec("UPDATE entries SET value = ? WHERE id = ?", committed, key);
        parity(current(), "reopen observes writes after its first snapshot");

        yield* reopen;
        const compatible = counted(current());
        observed(compatible, 3, "before compatible main schema change");
        compatible.sql.exec("UPDATE measurements SET value = ? WHERE id = ?", first, key);
        observed(compatible, 1, "counter advances before schema change");
        compatible.sql.exec("ALTER TABLE entries ADD COLUMN extra TEXT DEFAULT 'added'");
        observed(compatible, 3, "main schema change with intact TEMP triggers");
        expectRebuiltWitness(compatible.sql);
        for (const table of tables) {
          const inserted = key + 32;
          compatible.sql.exec(`INSERT INTO ${table} (id, value) VALUES (?, ?)`, inserted, first);
          observed(compatible, 1, `${table} insert after rebuild`);
          compatible.sql.exec(`UPDATE ${table} SET value = ? WHERE id = ?`, changed, inserted);
          observed(compatible, 1, `${table} update after rebuild`);
          compatible.sql.exec(`DELETE FROM ${table} WHERE id = ?`, inserted);
          observed(compatible, 1, `${table} delete after rebuild`);
          observed(compatible, 0, `${table} unchanged after rebuilt trigger fires`);
        }

        yield* reopen;
        const renamed = counted(current());
        observed(renamed, 3, "before renaming a watched table");
        renamed.sql.exec("ALTER TABLE entries RENAME TO retired");
        renamed.sql.exec("CREATE TABLE entries (id INTEGER PRIMARY KEY, value TEXT, extra TEXT)");
        renamed.sql.exec("INSERT INTO entries SELECT * FROM retired WHERE id <> ?", key);
        renamed.sql.exec("INSERT INTO entries VALUES (?, ?, 'added')", key, first);
        observed(renamed, 3, "rename and replace a watched table");
        expectRebuiltWitness(renamed.sql);
        renamed.sql.exec("UPDATE entries SET extra = ? WHERE id = ?", changed, key);
        observed(renamed, 1, "tracked write on the new entries table");
        renamed.sql.exec("UPDATE retired SET value = ? WHERE id = ?", changed, key);
        observed(renamed, 0, "a retired table is no longer watched");

        yield* reopen;
        const replaced = counted(current());
        observed(replaced, 3, "before table replacement");
        replaced.sql.exec("DROP TABLE entries");
        replaced.sql.exec("CREATE TABLE entries (id INTEGER PRIMARY KEY, value TEXT)");
        replaced.sql.exec("INSERT INTO entries VALUES (?, ?)", key, first);
        observed(replaced, 3, "drop and recreate at the same key");
        observed(replaced, 3, "simultaneous main and TEMP drift stays direct");

        yield* reopen;
        const lostTrigger = counted(current());
        observed(lostTrigger, 3, "before TEMP trigger loss");
        lostTrigger.sql.exec("DROP TRIGGER temp.tasks_stored_rows_entries_update");
        lostTrigger.sql.exec("UPDATE entries SET value = ? WHERE id = ?", changed, key);
        observed(lostTrigger, 3, "TEMP trigger loss before a write");
        observed(lostTrigger, 3, "TEMP-only drift stays direct");

        for (const reason of ["missing", "invalid"]) {
          yield* reopen;
          const broken = counted(current());
          broken.sql.exec("UPDATE entries SET value = ? WHERE id = ?", committed, key);
          observed(broken, 3, `before ${reason} counter`);
          broken.sql.exec(
            reason === "missing"
              ? "DELETE FROM temp.tasks_stored_rows WHERE table_name = 'entries'"
              : "UPDATE temp.tasks_stored_rows SET revision = -2 WHERE table_name = 'entries'",
          );
          broken.sql.exec("UPDATE entries SET value = ? WHERE id = ?", changed, key);
          observed(broken, 3, `${reason} counter before a write`);
          broken.sql.exec("UPDATE entries SET value = ? WHERE id = ?", first, key);
          broken.sql.exec("INSERT OR REPLACE INTO temp.tasks_stored_rows VALUES ('entries', 0)");
          for (let i = 0; i < 2; i++)
            observed(broken, 3, `repaired ${reason} counter stays direct`);
          broken.sql.exec(`CREATE TABLE after_${reason}_counter_repair (value TEXT)`);
          for (let i = 0; i < 2; i++)
            observed(broken, 3, `repaired ${reason} counter stays direct after main DDL`);
        }

        yield* reopen;
        const invalidBeforeRecovery = counted(current());
        observed(invalidBeforeRecovery, 3, "before invalid counters and main drift");
        invalidBeforeRecovery.sql.exec(
          "DELETE FROM temp.tasks_stored_rows WHERE table_name = 'entries'",
        );
        invalidBeforeRecovery.sql.exec("CREATE TABLE main_drift_with_invalid_witness (value TEXT)");
        observed(invalidBeforeRecovery, 3, "invalid counters preclude main schema recovery");
        invalidBeforeRecovery.sql.exec(
          "INSERT OR REPLACE INTO temp.tasks_stored_rows VALUES ('entries', 0)",
        );
        observed(invalidBeforeRecovery, 3, "main schema recovery never hides invalid old counters");
      }),
    ),
  { arbitrary: { seed: 119120, runs: runsFor({ fast: 10, full: 40 }), concurrency: 1 } },
);

it.effect("scenario: storedRows reports a missing watched table even on a warm connection", () =>
  Effect.gen(function* () {
    const { current, reopen } = yield* open;
    parity(current(), "before dropping a watched table");
    current().sql.exec("DROP TABLE entries");
    expect(current().storedRows).toThrow(/no such table: entries/);
    yield* reopen;
    expect(current().storedRows).toThrow(/no such table: entries/);
  }),
);

it.effect("pinned: storedRows reads only cold or changed tables at the SQLite edge (R3)", () =>
  Effect.gen(function* () {
    const { current } = yield* open;
    const { sql } = current();
    for (const table of tables) {
      for (let i = 0; i < 32; i++) {
        sql.exec(`INSERT INTO ${table} VALUES (?, 'synthetic')`, i);
      }
    }

    const reader = counted(current());
    const { storedRows, takeReads } = reader;
    const expectReads = (calls: number, rows: number) =>
      expect(takeReads()).toEqual({ calls, rows });
    storedRows();
    expectReads(3, 96);
    for (let i = 0; i < 8; i++) {
      const before = storedRows();
      sql.exec("INSERT INTO unrelated VALUES ('synthetic')");
      expect(storedRows()).toEqual(before);
    }
    expectReads(0, 0);
    sql.exec("UPDATE measurements SET value = 'replacement' WHERE id = 0");
    storedRows();
    expectReads(1, 32);
    const before = storedRows();
    expect(storedRows()).toEqual(before);
    expectReads(0, 0);

    sql.exec("CREATE TABLE lazy_main (id INTEGER, value TEXT)");
    sql.exec("CREATE INDEX lazy_main_value ON lazy_main (value)");
    parity(reader, "unrelated main DDL refreshes the exact arrays");
    expectReads(3, 96);
    for (let i = 0; i < 3; i++) {
      parity(reader, "unrelated main DDL does not disable reuse");
      expectReads(0, 0);
    }
  }),
);
