// T7. Evolution is real migrations, run by effect/sql's Migrator in the transaction that opens the process.
import { it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { Migrator, SqlClient } from "effect/sql";
import { expect } from "vitest";
import { Cell, type Migrations, OpenFailed, Process, Program } from "../kernel.ts";
import * as Undo from "../lib/undo.ts";
import { tempFile } from "./support.ts";

const run = (text: string) => SqlClient.SqlClient.use((sql) => sql.unsafe(text));
const rows = (process: Process<string, any>, text: string) => process.query(run(text));

// Version 1 keeps its notes as a list in one cell, as a first draft would.
const list = Cell.make("notes", Schema.Array(Schema.Struct({ id: Schema.Int, text: Schema.String })), { initial: [] });
const V1 = Program.make("notes", {
  inputs: {
    save: Program.input(Schema.Struct({ id: Schema.Int, text: Schema.String }), function* (note) {
      yield* Cell.update(list, (all) => [...all, note]);
    }),
  },
});

// Each later version adds migrations. The inputs write the shape of that version.
const version = (migrations: Migrations, table: string, undo?: Undo.Undo) =>
  Program.make("notes", {
    migrations,
    uses: undo === undefined ? [] : [undo],
    inputs: {
      save: Program.input(Schema.Struct({ id: Schema.Int, text: Schema.String }), function* (note) {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO ${sql(table)} ${sql.insert(note)}`;
      }),
      ...(undo?.inputs ?? {}),
    },
  });

// (c) the list in a cell becomes rows keyed by id. (d) the old cell is removed.
const m2: Migrations = {
  "0002_rows": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE note (id INTEGER PRIMARY KEY, text TEXT NOT NULL)`;
    yield* sql`INSERT INTO note (id, text)
               SELECT json_extract(each.value, '$.id'), json_extract(each.value, '$.text')
               FROM kalfa_cell, json_each(kalfa_cell.value) AS each WHERE kalfa_cell.name = 'notes'`;
    yield* sql`DELETE FROM kalfa_cell WHERE name = 'notes'`;
  }),
};
// (a) Note gains a field.
const m3: Migrations = { ...m2, "0003_tag": run(`ALTER TABLE note ADD COLUMN tag TEXT NOT NULL DEFAULT 'none'`) };
// (b) the state gets a new name.
const m4: Migrations = { ...m3, "0004_rename": run(`ALTER TABLE note RENAME TO memo`) };
// A migration that fails half way.
const broken: Migrations = {
  ...m4,
  "0005_broken": Effect.andThen(run(`ALTER TABLE memo ADD COLUMN extra TEXT`), run(`INSERT INTO no_such_table VALUES (1)`)),
};

it.effect("T7 a-d, f: a cell list becomes rows, gains a field, gets a new name; no copy to a new process", () =>
  Effect.gen(function* () {
    const filename = tempFile("evolve");
    const opened = <P extends Program<"notes", any, never>>(program: P) => Process.open(program, { filename });
    yield* Effect.scoped(
      Effect.gen(function* () {
        const notes = yield* opened(V1);
        yield* notes.send({ id: "1", input: "save", payload: { id: 1, text: "one" } });
        yield* notes.send({ id: "2", input: "save", payload: { id: 2, text: "two" } });
      }),
    );
    yield* Effect.scoped(
      Effect.gen(function* () {
        const notes = yield* opened(version(m2, "note"));
        expect(yield* rows(notes, "SELECT id, text FROM note ORDER BY id")).toEqual([
          { id: 1, text: "one" },
          { id: 2, text: "two" },
        ]);
        expect(yield* rows(notes, "SELECT * FROM kalfa_cell WHERE name = 'notes'")).toEqual([]);
      }),
    );
    yield* Effect.scoped(
      Effect.gen(function* () {
        const notes = yield* opened(version(m3, "note"));
        yield* notes.send({ id: "3", input: "save", payload: { id: 3, text: "three" } });
        expect(yield* rows(notes, "SELECT id, tag FROM note ORDER BY id")).toEqual([
          { id: 1, tag: "none" },
          { id: 2, tag: "none" },
          { id: 3, tag: "none" },
        ]);
      }),
    );
    // A migration that fails leaves the file exactly as it was: the schema change before the failure is gone too.
    const failed = yield* Effect.flip(Effect.scoped(opened(version(broken, "memo"))));
    expect(failed).toBeInstanceOf(OpenFailed);
    yield* Effect.scoped(
      Effect.gen(function* () {
        const notes = yield* opened(version(m3, "note"));
        expect((yield* rows(notes, "SELECT * FROM note")).length).toBe(3);
      }),
    );
    yield* Effect.scoped(
      Effect.gen(function* () {
        // Undo is tracking the renamed table from here on: its triggers are rebuilt on every open.
        const notes = yield* opened(version(m4, "memo", Undo.make({ tables: ["memo"] })));
        yield* notes.send({ id: "4", input: "save", payload: { id: 4, text: "four" } });
        expect((yield* rows(notes, "SELECT * FROM memo")).length).toBe(4);
        yield* notes.send({ id: "5", input: "undo", payload: {} });
        expect(yield* rows(notes, "SELECT id, text, tag FROM memo ORDER BY id DESC LIMIT 1")).toEqual([
          { id: 3, text: "three", tag: "none" },
        ]);
      }),
    );
    // (e) Old code meets new data: the kernel refuses to open.
    const refused = yield* Effect.flip(Effect.scoped(opened(version(m3, "note"))));
    expect(refused).toBeInstanceOf(OpenFailed);
    expect((refused as OpenFailed).reason).toContain("newer than this code");
  }),
);

it.effect("T7e probe: upstream's Migrator alone lets old code open a newer file without a word", () =>
  Effect.gen(function* () {
    const filename = tempFile("evolve-probe");
    yield* Effect.scoped(Process.open(version(m4, "memo"), { filename }));
    const notes = yield* Process.open(Program.make("other", { inputs: {} }), { filename });
    const ran = yield* Migrator.make({})({ loader: Migrator.fromRecord(m3), table: "kalfa_migrations_program_notes" }).pipe(
      Effect.provideService(SqlClient.SqlClient, notes.sql),
    );
    expect(ran).toEqual([]); // no error, nothing run: the old code would go on to query a table that is gone
  }).pipe(Effect.scoped),
);

it.effect("T7 breaks: undo across a migration puts back an image that has the old columns", () =>
  Effect.gen(function* () {
    const filename = tempFile("evolve-undo");
    const undo = () => Undo.make({ tables: ["note"] });
    const create: Migrations = { "0002_rows": run(`CREATE TABLE note (id INTEGER PRIMARY KEY, text TEXT NOT NULL)`) };
    const drop: Migrations = { ...create, "0003_drop": run(`ALTER TABLE note RENAME COLUMN text TO body`) };
    yield* Effect.scoped(
      Effect.gen(function* () {
        const notes = yield* Process.open(version(create, "note", undo()), { filename });
        yield* notes.send({ id: "1", input: "save", payload: { id: 1, text: "one" } });
        yield* notes.sendEncoded({ id: "2", input: "undo", payload: "{}" });
      }),
    );
    const notes = yield* Process.open(version(drop, "note", undo()), { filename });
    // Redo wants to insert a row with a `text` column that no longer exists. The step fails, whole, with a typed error.
    const error = yield* Effect.flip(notes.sendEncoded({ id: "3", input: "redo", payload: "{}" }));
    expect(error._tag).toBe("StepFailed");
    expect(yield* rows(notes, "SELECT * FROM note")).toEqual([]);
  }).pipe(Effect.scoped),
);
