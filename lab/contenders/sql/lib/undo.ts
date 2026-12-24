// Undo: takes back everything the last step changed in the tables the program lists. Public kernel face only.
// It needs no hook in the kernel: triggers see every write to a listed table, whoever made it, in the same transaction.
import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { type Input, type Library, type Migrations, Program, say } from "../kernel.ts";

export const Undone = Program.event("undone", { step: Schema.Int });
export const Redone = Program.event("redone", { step: Schema.Int });
export const NothingToUndo = Program.event("nothing-to-undo", {});
export const NothingToRedo = Program.event("nothing-to-redo", {});

const migrations: Migrations = {
  "0001_undo": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE undo_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT, step INTEGER NOT NULL, tbl TEXT NOT NULL, op TEXT NOT NULL,
      row INTEGER NOT NULL, before TEXT, after TEXT)`;
    yield* sql`CREATE TABLE undo_undone (step INTEGER PRIMARY KEY)`;
    yield* sql`CREATE TABLE undo_state (one INTEGER PRIMARY KEY CHECK (one = 1), recording INTEGER NOT NULL)`;
    yield* sql`INSERT INTO undo_state (one, recording) VALUES (1, 1)`;
  }),
};

export interface Undo extends Library {
  readonly inputs: { readonly undo: Input<{}>; readonly redo: Input<{}> };
}

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
// The step that is running is the newest handled input: the kernel marks it first, in the same transaction.
const currentStep = `(SELECT max(seq) FROM kalfa_inbox WHERE state = 'handled')`;

// One trigger set per table, rebuilt on every open so that a migrated table gets triggers for its new columns.
const track = Effect.fnUntraced(function* (table: string) {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ name: string }>`SELECT name FROM pragma_table_info(${table})`;
  const image = (row: string) =>
    `json_object(${columns.map((column) => `'${column.name}', ${row}.${quote(column.name)}`).join(", ")})`;
  const record = (op: string, row: string, before: string, after: string) => `
    DELETE FROM undo_log WHERE step IN (SELECT step FROM undo_undone);
    DELETE FROM undo_undone;
    INSERT INTO undo_log (step, tbl, op, row, before, after)
    VALUES (${currentStep}, '${table}', '${op}', ${row}.rowid, ${before}, ${after});`;
  const trigger = (suffix: string, event: string, body: string) =>
    Effect.andThen(
      sql.unsafe(`DROP TRIGGER IF EXISTS ${quote(`undo_${table}_${suffix}`)}`),
      sql.unsafe(`CREATE TRIGGER ${quote(`undo_${table}_${suffix}`)} AFTER ${event} ON ${quote(table)}
        WHEN (SELECT recording FROM undo_state) = 1 BEGIN ${body} END`),
    );
  yield* trigger("i", "INSERT", record("I", "new", "NULL", image("new")));
  yield* trigger("u", "UPDATE", record("U", "new", image("old"), image("new")));
  yield* trigger("d", "DELETE", record("D", "old", image("old"), "NULL"));
});

type Entry = { tbl: string; op: string; row: number; before: string | null; after: string | null };

const put = Effect.fnUntraced(function* (table: string, row: number, image: Record<string, unknown>) {
  const sql = yield* SqlClient.SqlClient;
  const columns = Object.keys(image);
  yield* sql.unsafe(
    `INSERT OR REPLACE INTO ${quote(table)} (rowid, ${columns.map(quote).join(", ")})
     VALUES (?, ${columns.map(() => "?").join(", ")})`,
    [row, ...columns.map((column) => image[column])],
  );
});
const remove = (table: string, row: number) =>
  SqlClient.SqlClient.use((sql) =>
    sql.unsafe(`DELETE FROM ${quote(table)} WHERE rowid = ?`, [row]),
  );

// Recording is off while images are put back, so undo does not record itself. All of it is one step.
const replay = Effect.fnUntraced(function* (step: number, direction: "back" | "forward") {
  const sql = yield* SqlClient.SqlClient;
  const entries = yield* sql<Entry>`SELECT tbl, op, row, before, after FROM undo_log WHERE step = ${step} ORDER BY id`;
  yield* sql`UPDATE undo_state SET recording = 0`;
  for (const entry of direction === "back" ? entries.toReversed() : entries) {
    const image = direction === "back" ? entry.before : entry.after;
    if (image === null) yield* remove(entry.tbl, entry.row);
    else yield* put(entry.tbl, entry.row, JSON.parse(image));
  }
  yield* sql`UPDATE undo_state SET recording = 1`;
});

export const make = (options: { readonly tables: ReadonlyArray<string> }): Undo => ({
  name: "undo",
  migrations,
  opened: Effect.forEach(options.tables, track, { discard: true }),
  inputs: {
    undo: Program.input(Schema.Struct({}), function* () {
      const sql = yield* SqlClient.SqlClient;
      const rows = yield* sql<{ step: number | null }>`
        SELECT max(step) AS step FROM undo_log WHERE step NOT IN (SELECT step FROM undo_undone)`;
      const step = rows[0]?.step ?? null;
      if (step === null) return yield* say(NothingToUndo, {});
      yield* replay(step, "back");
      yield* sql`INSERT INTO undo_undone (step) VALUES (${step})`;
      yield* say(Undone, { step });
    }),
    redo: Program.input(Schema.Struct({}), function* () {
      const sql = yield* SqlClient.SqlClient;
      const rows = yield* sql<{ step: number | null }>`SELECT min(step) AS step FROM undo_undone`;
      const step = rows[0]?.step ?? null;
      if (step === null) return yield* say(NothingToRedo, {});
      yield* replay(step, "forward");
      yield* sql`DELETE FROM undo_undone WHERE step = ${step}`;
      yield* say(Redone, { step });
    }),
  },
});
