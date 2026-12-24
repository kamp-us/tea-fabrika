// Probe: effect/sql 4.2.2 on a SQLite file (@effect/sql-sqlite-node, which uses node:sqlite).
import { SqliteClient, SqliteMigrator } from "@effect/sql-sqlite-node";
import { it } from "@effect/vitest";
import { Context, Deferred, Effect, Exit, Fiber, Layer, Option, Schema } from "effect";
import { Model } from "effect/schema";
import { Migrator, SqlClient, SqlModel, SqlSchema } from "effect/sql";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect } from "vitest";

const tmp = () => join(mkdtempSync(join(tmpdir(), "durable-sql-")), "db.sqlite");

let migrationRuns = 0;

// Keys are `<id>_<name>`. The id orders them and is what the migrations table records.
const migrations = Migrator.fromRecord({
  "0001_create_teas": Effect.gen(function* () {
    migrationRuns++;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE teas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      grams INTEGER NOT NULL,
      organic INTEGER NOT NULL DEFAULT 0,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    )`;
  }),
  "0002_create_log": Effect.gen(function* () {
    migrationRuns++;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE log (line TEXT NOT NULL)`;
  }),
});

const migrate = SqliteMigrator.run({ loader: migrations });

const db = (filename: string) => SqliteClient.layer({ filename }).pipe(Layer.orDie);

const lines = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ line: string }>`SELECT line FROM log ORDER BY rowid`;
  return rows.map((row) => row.line);
});

const TeaId = Schema.Int.pipe(Schema.brand("TeaId"));

// One field list, several schemas: Tea (select), Tea.insert, Tea.update, Tea.json and so on.
class Tea extends Model.Class<Tea>("Tea")({
  // Made by the database: absent from insert, needed by update. Model.GeneratedByDb would leave it out of update too.
  id: Model.Field({ select: TeaId, update: TeaId, json: TeaId }),
  name: Schema.NonEmptyString,
  grams: Schema.Int,
  organic: Model.BooleanSqlite,
  createdAt: Model.DateTimeInsert,
  updatedAt: Model.DateTimeUpdate,
}) {}

it.live("migrator: runs each migration once, records it, and a second run does nothing", () => {
  const file = tmp();
  migrationRuns = 0;
  return Effect.gen(function* () {
    const first = yield* migrate.pipe(Effect.provide(db(file)));
    expect(first).toEqual([
      [1, "create_teas"],
      [2, "create_log"],
    ]);
    // A new layer on the same file: nothing is pending.
    const second = yield* Effect.gen(function* () {
      const again = yield* migrate;
      const sql = yield* SqlClient.SqlClient;
      const recorded = yield* sql<{ migration_id: number; name: string }>`
        SELECT migration_id, name FROM effect_sql_migrations ORDER BY migration_id`;
      const mode = yield* sql<{ journal_mode: string }>`PRAGMA journal_mode`;
      return { again, recorded, mode, driver: sql.driver };
    }).pipe(Effect.provide(db(file)));
    expect(second.again).toEqual([]);
    expect(migrationRuns).toBe(2);
    expect(second.recorded).toEqual([
      { migration_id: 1, name: "create_teas" },
      { migration_id: 2, name: "create_log" },
    ]);
    expect(second.mode).toEqual([{ journal_mode: "wal" }]); // the driver turns WAL on by default
    expect(second.driver).toBe("sqlite-node");
  }).pipe(Effect.orDie);
});

it.live("migrator: a failing migration rolls back the whole run, its record included", () => {
  const file = tmp();
  const bad = SqliteMigrator.run({
    loader: Migrator.fromRecord({
      "1_ok": Effect.flatMap(SqlClient.SqlClient, (sql) => sql`CREATE TABLE a (x INTEGER)`),
      "2_bad": Effect.flatMap(SqlClient.SqlClient, (sql) => sql`CREATE TABLE b (`),
    }),
  });
  return Effect.gen(function* () {
    const error = yield* Effect.flip(bad);
    expect(error._tag).toBe("MigrationError");
    expect(error._tag === "MigrationError" && error.kind).toBe("Failed");
    const sql = yield* SqlClient.SqlClient;
    // Table a was created by migration 1 in the same transaction, so it is gone too (SQLite DDL is transactional).
    expect(yield* sql`SELECT name FROM sqlite_master WHERE name IN ('a', 'b')`).toEqual([]);
    expect(yield* sql`SELECT * FROM effect_sql_migrations`).toEqual([]);
  }).pipe(Effect.orDie, Effect.provide(db(file)));
});

it.live("withTransaction: commits on success; rolls back on failure, on a defect and on interruption", () => {
  const file = tmp();
  return Effect.gen(function* () {
    yield* migrate;
    const sql = yield* SqlClient.SqlClient;
    const add = (line: string) => sql`INSERT INTO log (line) VALUES (${line})`;

    yield* sql.withTransaction(Effect.andThen(add("kept 1"), add("kept 2")));
    expect(yield* lines).toEqual(["kept 1", "kept 2"]);

    const failed = yield* Effect.exit(sql.withTransaction(Effect.andThen(add("failed"), Effect.fail("no" as const))));
    expect(failed).toEqual(Exit.fail("no"));
    const died = yield* Effect.exit(sql.withTransaction(Effect.andThen(add("died"), Effect.die("bug"))));
    expect(Exit.isFailure(died)).toBe(true);
    expect(yield* lines).toEqual(["kept 1", "kept 2"]);

    // Interruption: a fiber writes inside a transaction and then sleeps. Interrupt it and the row is gone.
    const wrote = yield* Deferred.make<void>();
    const sleeper = yield* sql
      .withTransaction(
        Effect.gen(function* () {
          yield* add("interrupted");
          expect(yield* lines).toEqual(["kept 1", "kept 2", "interrupted"]); // visible inside
          yield* Deferred.succeed(wrote, undefined);
          yield* Effect.sleep("1 hour");
        }),
      )
      .pipe(Effect.forkChild);
    yield* Deferred.await(wrote);
    // A fiber outside the transaction waits for the one connection: it cannot read the open transaction.
    expect(Option.isNone(yield* lines.pipe(Effect.timeoutOption("100 millis")))).toBe(true);
    yield* Fiber.interrupt(sleeper);
    expect(yield* lines).toEqual(["kept 1", "kept 2"]);
  }).pipe(Effect.orDie, Effect.provide(db(file)));
});

it.live("withTransaction: a nested one is a savepoint; an inner failure that is caught undoes only the inner writes", () => {
  const file = tmp();
  return Effect.gen(function* () {
    yield* migrate;
    const sql = yield* SqlClient.SqlClient;
    const add = (line: string) => sql`INSERT INTO log (line) VALUES (${line})`;

    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* add("outer before");
        const inner = yield* Effect.exit(
          sql.withTransaction(Effect.andThen(add("inner"), Effect.fail("inner failed" as const))),
        );
        expect(inner).toEqual(Exit.fail("inner failed"));
        yield* sql.withTransaction(add("inner ok"));
        yield* add("outer after");
      }),
    );
    expect(yield* lines).toEqual(["outer before", "inner ok", "outer after"]);

    // Without the inner withTransaction there is no savepoint: catching the failure keeps the partial write.
    yield* sql.withTransaction(
      Effect.andThen(add("partial"), Effect.fail("x")).pipe(Effect.catch(() => Effect.void)),
    );
    expect((yield* lines).at(-1)).toBe("partial");

    // An outer failure after an inner commit undoes the inner writes too.
    yield* Effect.exit(
      sql.withTransaction(Effect.andThen(sql.withTransaction(add("inner then lost")), Effect.fail("outer failed"))),
    );
    expect(yield* lines).toEqual(["outer before", "inner ok", "outer after", "partial"]);
  }).pipe(Effect.orDie, Effect.provide(db(file)));
});

it.live("withTransaction: the connection rides in the fiber context, so a child fiber forked inside shares it", () => {
  const file = tmp();
  return Effect.gen(function* () {
    yield* migrate;
    const sql = yield* SqlClient.SqlClient;
    const add = (line: string) => sql`INSERT INTO log (line) VALUES (${line})`;

    // The child's write belongs to the parent's transaction: the parent fails and the child's row is gone.
    yield* Effect.exit(
      sql.withTransaction(
        Effect.gen(function* () {
          const inTx = yield* Effect.serviceOption(sql.transactionService);
          expect(Option.isSome(inTx)).toBe(true);
          const child = yield* Effect.forkChild(add("from child"));
          yield* Fiber.join(child);
          expect(yield* lines).toEqual(["from child"]);
          return yield* Effect.fail("parent failed");
        }),
      ),
    );
    expect(yield* lines).toEqual([]);
    expect(Option.isNone(yield* Effect.serviceOption(sql.transactionService))).toBe(true);

    // A fiber that outlives the transaction it was forked in cannot write: its statement fails with a SqlError.
    const go = yield* Deferred.make<void>();
    const late = yield* sql.withTransaction(
      Effect.forkDetach(Effect.andThen(Deferred.await(go), Effect.exit(add("too late")))),
    );
    yield* Deferred.succeed(go, undefined);
    const lateExit = yield* Fiber.join(late);
    expect(Exit.isFailure(lateExit)).toBe(true);
    expect(yield* lines).toEqual([]);

    // Forked with the transaction service left out, the child writes on its own, outside the transaction.
    const outside = yield* Deferred.make<void>();
    const free = yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* add("rolled back");
        const fiber = yield* Effect.andThen(Deferred.await(outside), add("independent")).pipe(
          Effect.updateContext((context: Context.Context<never>) => Context.omit(sql.transactionService)(context)),
          Effect.forkDetach,
        );
        return yield* Effect.fail(fiber);
      }),
    ).pipe(Effect.flip);
    yield* Deferred.succeed(outside, undefined);
    yield* Fiber.join(free as Fiber.Fiber<unknown, unknown>);
    expect(yield* lines).toEqual(["independent"]);
  }).pipe(Effect.orDie, Effect.provide(db(file)));
});

it.live("afterCommit: runs once the outermost transaction commits, and not at all on rollback", () => {
  const file = tmp();
  return Effect.gen(function* () {
    yield* migrate;
    const sql = yield* SqlClient.SqlClient;
    const seen: Array<string> = [];
    const note = (text: string) => sql.afterCommit(Effect.sync(() => void seen.push(text)));

    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* note("outer");
        yield* sql.withTransaction(note("inner"));
        yield* Effect.exit(sql.withTransaction(Effect.andThen(note("inner rolled back"), Effect.fail("x"))));
        expect(seen).toEqual([]); // nothing runs before the commit
      }),
    );
    expect(seen).toEqual(["outer", "inner"]);
    yield* Effect.exit(sql.withTransaction(Effect.andThen(note("rolled back"), Effect.fail("x"))));
    yield* note("no transaction"); // runs at once
    expect(seen).toEqual(["outer", "inner", "no transaction"]);
  }).pipe(Effect.orDie, Effect.provide(db(file)));
});

it.live("SqlSchema and Model: typed queries and a repository, read back after a restart on the same file", () => {
  const file = tmp();

  const session1 = Effect.gen(function* () {
    yield* migrate;
    const sql = yield* SqlClient.SqlClient;
    const repo = yield* SqlModel.makeRepository(Tea, { tableName: "teas", spanPrefix: "Teas", idColumn: "id" });

    // Tea.insert has no id (the database makes it) and fills both timestamps from the clock.
    const sencha = yield* repo.insert(yield* Tea.insert.makeEffect({ name: "sencha", grams: 50, organic: true }));
    const assam = yield* repo.insert(yield* Tea.insert.makeEffect({ name: "assam", grams: 100, organic: false }));
    expect(sencha).toBeInstanceOf(Tea);
    expect(sencha.organic).toBe(true); // stored as 1, decoded to a boolean
    expect(typeof sencha.id).toBe("number");

    const updated = yield* repo.update(
      yield* Tea.update.makeEffect({ id: assam.id, name: "assam", grams: 80, organic: false }),
    );
    expect(updated.grams).toBe(80);

    // A unique violation is a typed SqlError with a classified reason.
    const duplicate = yield* Effect.flip(
      repo.insert(yield* Tea.insert.makeEffect({ name: "sencha", grams: 1, organic: false })),
    );
    expect(duplicate._tag).toBe("SqlError");
    expect(duplicate._tag === "SqlError" && duplicate.reason._tag).toBe("UniqueViolation");

    // The raw row, as SQLite holds it.
    const raw = yield* sql<{ organic: number; createdAt: string }>`SELECT organic, createdAt FROM teas WHERE id = ${sencha.id}`;
    expect(raw[0]!.organic).toBe(1);
    expect(typeof raw[0]!.createdAt).toBe("string");
    return { senchaId: sencha.id, assamId: assam.id };
  }).pipe(Effect.orDie, Effect.provide(db(file)));

  const session2 = (ids: { readonly senchaId: Tea["id"]; readonly assamId: Tea["id"] }) =>
    Effect.gen(function* () {
      expect(yield* migrate).toEqual([]);
      const sql = yield* SqlClient.SqlClient;
      const repo = yield* SqlModel.makeRepository(Tea, { tableName: "teas", spanPrefix: "Teas", idColumn: "id" });

      // SqlSchema: the request is encoded with its schema, each row is decoded with the result schema.
      const heavierThan = SqlSchema.findAll({
        Request: Schema.Struct({ grams: Schema.Int }),
        Result: Tea,
        execute: ({ grams }) => sql`SELECT * FROM teas WHERE grams > ${grams} ORDER BY name`,
      });
      const byName = SqlSchema.findOneOption({
        Request: Schema.String,
        Result: Schema.Struct({ id: TeaId, grams: Schema.Int }),
        execute: (name) => sql`SELECT id, grams FROM teas WHERE name = ${name}`,
      });
      const found = yield* heavierThan({ grams: 60 });
      expect(found.map((tea) => [tea.name, tea.grams])).toEqual([["assam", 80]]);
      expect(found[0]).toBeInstanceOf(Tea);
      expect(yield* byName("sencha")).toEqual(Option.some({ id: ids.senchaId, grams: 50 }));
      expect(yield* byName("oolong")).toEqual(Option.none());

      // A row that does not fit the result schema fails with a SchemaError, not a wrong value.
      const wrong = SqlSchema.findAll({
        Request: Schema.Void,
        Result: Schema.Struct({ grams: Schema.String }),
        execute: () => sql`SELECT grams FROM teas`,
      });
      expect((yield* Effect.flip(wrong()))._tag).toBe("SchemaError");

      expect((yield* repo.findById(ids.senchaId)).name).toBe("sencha");
      yield* repo.delete(ids.assamId);
      expect((yield* Effect.flip(repo.findById(ids.assamId)))._tag).toBe("NoSuchElementError");
    }).pipe(Effect.orDie, Effect.provide(db(file)));

  return Effect.flatMap(session1, session2);
});
