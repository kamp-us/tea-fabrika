// T9: Undo by triggers. Every table here is an ordinary one, listed in `Undo.make({ tables })` as the prototype asks.
import { it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { TestClock } from "effect/testing";
import { expect } from "vitest";

import { Ask, Cell, type Migrations, Process, Program } from "../../contenders/sql/kernel.ts";
import * as Every from "../../contenders/sql/lib/every.ts";
import * as Sequence from "../../contenders/sql/lib/sequence.ts";
import * as Undo from "../../contenders/sql/lib/undo.ts";
import { file, inbox, rows, sqlText, turns } from "./support.ts";

const None = Schema.Struct({});
/** A program whose one input runs the SQL it is sent. The tables and Undo are the subject, not the handler. */
const program = (tables: ReadonlyArray<string>, migrations: Migrations) => {
  const undo = Undo.make({ tables });
  return Program.make("p", {
    migrations,
    uses: [undo],
    inputs: {
      run: Program.input(Schema.Array(Schema.String), function* (texts) { for (const text of texts) yield* sqlText(text); }),
      ...undo.inputs,
    },
  });
};
let n = 0;
const run = (p: Process<any, any>, ...texts: ReadonlyArray<string>) => p.sendEncoded({ id: `r${n++}`, input: "run", payload: JSON.stringify(texts) });
const undo = (p: Process<any, any>) => p.sendEncoded({ id: `u${n++}`, input: "undo", payload: "{}" });
const redo = (p: Process<any, any>) => p.sendEncoded({ id: `u${n++}`, input: "redo", payload: "{}" });

it.effect("BREAKS: undoing an edit of a parent row deletes all its children (ON DELETE CASCADE)", () =>
  Effect.gen(function* () {
    const p = yield* Process.open(program(["folder", "note"], {
      "0001_a": Effect.andThen(
        sqlText("CREATE TABLE folder (id INTEGER PRIMARY KEY, name TEXT NOT NULL)"),
        sqlText("CREATE TABLE note (id INTEGER PRIMARY KEY, folder INTEGER NOT NULL REFERENCES folder(id) ON DELETE CASCADE, text TEXT NOT NULL)"),
      ),
    }), { filename: file("cascade") });
    yield* run(p, "INSERT INTO folder VALUES (1, 'home')", "INSERT INTO note VALUES (1, 1, 'tea'), (2, 1, 'milk')");
    yield* run(p, "UPDATE folder SET name = 'work' WHERE id = 1");
    yield* undo(p);
    expect(yield* rows(p, "SELECT * FROM folder")).toEqual([{ id: 1, name: "home" }]);
    expect(yield* rows(p, "SELECT * FROM note")).toEqual([]); // both notes are gone
    yield* redo(p);
    expect(yield* rows(p, "SELECT * FROM note")).toEqual([]); // and redo does not bring them back
  }).pipe(Effect.scoped));

it.effect("BREAKS: undo after an upgrade takes back the upgrade's own rewrite with the last step", () =>
  Effect.gen(function* () {
    const filename = file("migrate");
    const v1: Migrations = { "0001_a": sqlText("CREATE TABLE price (id INTEGER PRIMARY KEY, amount INTEGER NOT NULL)") };
    const v2: Migrations = { ...v1, "0002_cents": sqlText("UPDATE price SET amount = amount * 100") }; // euros to cents
    yield* Effect.scoped(Effect.gen(function* () {
      const p = yield* Process.open(program(["price"], v1), { filename });
      yield* run(p, "INSERT INTO price VALUES (1, 5)");
      yield* run(p, "INSERT INTO price VALUES (2, 7)");
    }));
    const p = yield* Process.open(program(["price"], v2), { filename });
    expect(yield* rows(p, "SELECT * FROM price")).toEqual([{ id: 1, amount: 500 }, { id: 2, amount: 700 }]);
    yield* undo(p); // the person takes back the second price
    expect(yield* rows(p, "SELECT * FROM price")).toEqual([{ id: 1, amount: 5 }]); // the first is 5 cents now
  }).pipe(Effect.scoped));

it.effect("BREAKS: a migration that drops a column of a tracked table fails, and the process does not open", () =>
  Effect.gen(function* () {
    const filename = file("drop");
    const v1: Migrations = { "0001_a": sqlText("CREATE TABLE note (id INTEGER PRIMARY KEY, text TEXT, old TEXT)") };
    yield* Effect.scoped(Process.open(program(["note"], v1), { filename }));
    const error = yield* Effect.flip(Process.open(program(["note"], { ...v1, "0002_b": sqlText("ALTER TABLE note DROP COLUMN old") }), { filename }));
    expect(String(error)).toContain("OpenFailed");
    if (process.env["SHOW"] !== undefined) process.stderr.write(`${(error as any).reason}\n`);
    // Without Undo the same migration is fine.
    const plain = file("drop-plain");
    yield* Effect.scoped(Process.open(program([], v1), { filename: plain }));
    yield* Process.open(program([], { ...v1, "0002_b": sqlText("ALTER TABLE note DROP COLUMN old") }), { filename: plain });
  }).pipe(Effect.scoped));

it.effect("BREAKS: a step that changes the schema: undo loses the new column's value, and cannot bring back a dropped table", () =>
  Effect.gen(function* () {
    const p = yield* Process.open(program(["note"], { "0001_a": sqlText("CREATE TABLE note (id INTEGER PRIMARY KEY, text TEXT)") }), { filename: file("ddl") });
    yield* run(p, "ALTER TABLE note ADD COLUMN color TEXT");
    yield* run(p, "INSERT INTO note VALUES (1, 'tea', 'red')");
    yield* run(p, "DELETE FROM note");
    yield* undo(p);
    expect(yield* rows(p, "SELECT * FROM note")).toEqual([{ id: 1, text: "tea", color: null }]);

    const q = yield* Process.open(program(["note"], { "0001_a": sqlText("CREATE TABLE note (id INTEGER PRIMARY KEY, text TEXT)") }), { filename: file("ddl-drop") });
    yield* run(q, "INSERT INTO note VALUES (1, 'tea')");
    yield* run(q, "DROP TABLE note");
    // Undo never saw the drop. It goes for the step before, finds no table, and fails.
    const error: any = yield* Effect.flip(undo(q));
    expect(error.error).toContain("SqlError");
    expect(yield* rows(q, "SELECT name FROM sqlite_master WHERE name = 'note'")).toEqual([]);
  }).pipe(Effect.scoped));

it.effect("BREAKS: a tracked table with a blob cannot be written, and a big whole number comes back changed", () =>
  Effect.gen(function* () {
    const p = yield* Process.open(program(["blob", "big"], {
      "0001_a": Effect.andThen(sqlText("CREATE TABLE blob (id INTEGER PRIMARY KEY, data BLOB)"), sqlText("CREATE TABLE big (id INTEGER PRIMARY KEY, n INTEGER)")),
    }), { filename: file("values") });
    const error = yield* Effect.flip(run(p, "INSERT INTO blob VALUES (1, x'00ff')"));
    expect(error._tag).toBe("StepFailed");
    yield* run(p, "INSERT INTO big VALUES (1, 9007199254740993)");
    yield* run(p, "UPDATE big SET n = 0");
    yield* undo(p);
    expect(yield* rows(p, "SELECT CAST(n AS TEXT) AS n, typeof(n) AS t FROM big")).toEqual([{ n: "9007199254740992", t: "integer" }]);
  }).pipe(Effect.scoped));

it.effect("BREAKS: a table taken off Undo's list, or a program that drops Undo, keeps its triggers and is still recorded", () =>
  Effect.gen(function* () {
    const filename = file("stale");
    const v1: Migrations = { "0001_a": sqlText("CREATE TABLE note (id INTEGER PRIMARY KEY, text TEXT)") };
    yield* Effect.scoped(Process.open(program(["note"], v1), { filename }));
    const p = yield* Process.open(program([], v1), { filename }); // Undo tracks nothing now
    yield* run(p, "INSERT INTO note VALUES (1, 'tea')");
    yield* undo(p);
    expect(yield* rows(p, "SELECT * FROM note")).toEqual([]); // it was undone all the same
  }).pipe(Effect.scoped));

it.effect("BREAKS: an action that asks the host is two steps, so undo takes back half of it", () =>
  Effect.gen(function* () {
    const state = Cell.make("state", Schema.String, { initial: "idle" });
    const host = Ask.make("summary", { request: None, answer: Schema.String, run: () => Effect.succeed("short") });
    const undoing = Undo.make({ tables: [Cell.table] });
    const p = yield* Process.open(Program.make("p", {
      uses: [undoing],
      asks: [host],
      inputs: {
        summarize: Program.input(None, function* () { yield* Cell.set(state, "busy"); yield* host.ask({}); }),
        [host.answered]: host.onAnswer(function* ({ answer }) { yield* Cell.set(state, answer); }),
        ...undoing.inputs,
      },
    }), { filename: file("half") });
    yield* p.sendEncoded({ id: "1", input: "summarize", payload: "{}" });
    yield* p.settled;
    yield* undo(p);
    expect(yield* p.query(Cell.get(state))).toBe("busy"); // busy for good: no answer is on its way
    expect(yield* inbox(p)).toContain("ask/1 handled");
  }).pipe(Effect.scoped));

it.effect("Pattern 3: undo over a sequence gives an id twice, and undo over a timer kills it for good, a restart included", () =>
  Effect.gen(function* () {
    const ids = Sequence.make("ids");
    const undoing = Undo.make({ tables: ["sequence"] });
    const given: Array<number> = [];
    const p = yield* Process.open(Program.make("p", {
      uses: [ids, undoing],
      inputs: { take: Program.input(None, function* () { given.push(yield* ids.next); }), ...undoing.inputs },
    }), { filename: file("sequence") });
    yield* p.sendEncoded({ id: "1", input: "take", payload: "{}" });
    yield* undo(p);
    yield* p.sendEncoded({ id: "2", input: "take", payload: "{}" });
    expect(given).toEqual([1, 1]);

    const filename = file("undo-timer");
    let ticks = 0;
    const timer = Every.make("pulse", { every: "30 seconds" });
    const cells = Undo.make({ tables: [Cell.table] });
    const pulse = Program.make("pulse", { uses: [timer, cells], inputs: { ...timer.on(function* () { ticks++; }), ...cells.inputs } });
    const wait = Effect.gen(function* () { for (let i = 0; i < 6; i++) { yield* TestClock.adjust("30 seconds"); yield* turns; } });
    yield* Effect.scoped(Effect.gen(function* () {
      const q = yield* Process.open(pulse, { filename });
      yield* turns;
      yield* TestClock.adjust("30 seconds");
      yield* turns;
      expect(ticks).toBe(1);
      yield* undo(q);
      yield* wait;
    }));
    yield* Effect.scoped(Effect.gen(function* () { yield* Process.open(pulse, { filename }); yield* turns; yield* wait; }));
    expect(ticks).toBe(1);
  }).pipe(Effect.scoped));

