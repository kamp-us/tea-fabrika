// Ticket 2753, fabrika/: `nodeSql` hands back each row as a plain object, the columns in SELECT order,
// and refuses a blob. On an in-memory node:sqlite database.
import { DatabaseSync } from "node:sqlite";

import { expect, it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";

import { nodeSql } from "./NodeSqlite.ts";

const memory = Effect.acquireRelease(
  Effect.sync(() => new DatabaseSync(":memory:")),
  (db) => Effect.sync(() => db.close()),
);

const SafeInt = Schema.Int.check(
  Schema.isBetween({ minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER }),
);

/** Text SQLite keeps as it was given: UTF-8 cannot hold a lone surrogate, so SQLite swaps it for U+FFFD. */
const Text = Schema.String.check(
  Schema.makeFilter((s) => !/\p{Surrogate}/u.test(s) || "a lone surrogate"),
);

/** A value the ledger writes: text, a safe integer or null. */
const Value = Schema.Union([Text, SafeInt, Schema.Null]);

const COLUMNS = ["c0", "c1", "c2", "c3", "c4", "c5"] as const;

/** Generator (h): 1 to 8 rows of 6 values; the law keeps the first `width` columns, in `order`. */
const Table = Schema.Struct({
  width: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 6 })),
  order: Schema.Array(Schema.Int).check(Schema.isMinLength(6), Schema.isMaxLength(6)),
  rows: Schema.Array(Schema.Array(Value).check(Schema.isMinLength(6), Schema.isMaxLength(6))).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(8),
  ),
});

type Table = typeof Table.Type;

/** The kept columns, in the order the SELECT names them. */
const selected = (table: Table) =>
  Arr.sort(
    Arr.map(COLUMNS.slice(0, table.width), (name, i) => ({ name, i, key: table.order[i] ?? 0 })),
    Order.mapInput(Order.Number, (c: { readonly key: number }) => c.key),
  );

/** Writes every row with all 6 columns; the columns carry no type, so each keeps what was bound. */
const write = (db: DatabaseSync, rows: ReadonlyArray<ReadonlyArray<unknown>>) => {
  db.exec(`CREATE TABLE t (${Arr.join(COLUMNS, ", ")})`);
  const insert = db.prepare(
    `INSERT INTO t VALUES (${Arr.join(
      Arr.map(COLUMNS, () => "?"),
      ", ",
    )})`,
  );

  for (const row of rows) {
    // SAFETY: each value is text, a number, null or bytes, every one a value node:sqlite binds.
    insert.run(...(row as ReadonlyArray<string | number | null | Uint8Array>));
  }
};

const options = { arbitrary: { seed: 119120, runs: runsFor({ fast: 50, full: 500 }) } };

it.effect.prop(
  "L8: exec returns plain objects, equal to the rows written, with keys in SELECT order",
  { table: Arbitrary.schema(Table) },
  ({ table }) =>
    Effect.gen(function* () {
      const db = yield* memory;
      write(db, table.rows);
      const columns = selected(table);
      const names = Arr.map(columns, (c) => c.name);

      const got = nodeSql(db).exec(`SELECT ${Arr.join(names, ", ")} FROM t ORDER BY rowid`);

      const expected = Arr.map(table.rows, (row) =>
        Object.fromEntries(Arr.map(columns, (c) => [c.name, row[c.i] ?? null])),
      );

      expect(got).toStrictEqual(expected);

      for (const row of got) {
        expect(Object.getPrototypeOf(row), "a row is a plain object").toBe(Object.prototype);
        expect(Object.keys(row)).toEqual(names);
      }
    }),
  options,
);

/** Generator (i): a table as in (h), with one column of each row a blob of 0 to 16 bytes. */
const Blobbed = Schema.Struct({
  table: Table,
  at: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 })),
  bytes: Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 255 }))).check(
    Schema.isMaxLength(16),
  ),
});

it.effect.prop(
  "L9: a blob column throws a TypeError from exec",
  { blobbed: Arbitrary.schema(Blobbed) },
  ({ blobbed: { table, at, bytes } }) =>
    Effect.gen(function* () {
      const db = yield* memory;
      const column = at % table.width;
      write(
        db,
        Arr.map(table.rows, (row) =>
          Arr.map(row, (v, i) => (i === column ? new Uint8Array(bytes) : v)),
        ),
      );
      const names = Arr.map(selected(table), (c) => c.name);

      expect(() => nodeSql(db).exec(`SELECT ${Arr.join(names, ", ")} FROM t`)).toThrow(TypeError);
    }),
  options,
);
