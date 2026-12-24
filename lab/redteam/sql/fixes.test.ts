/**
 * Three of the breaks are shallow. Each fix is a few words, applied to a copy of the prototype in a temporary folder.
 * The copy must pass the builder's own tests, and the counterexample must stop happening.
 */
import { Effect, Fiber, Schema } from "effect";
import { spawn } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { beforeAll, expect, it } from "vitest";

const lab = new URL("../..", import.meta.url).pathname;
const home = mkdtempSync(join(tmpdir(), "redteam-fixed-"));
const root = join(home, "contenders/sql");

const fixes: ReadonlyArray<{ readonly file: string; readonly from: string; readonly to: string }> = [
  { // Two live copies: take the row only while it is still pending, inside the transaction that handles it.
    file: "kernel.ts",
    from: "yield* sql`UPDATE kalfa_inbox SET state = 'handled' WHERE seq = ${row.seq}`;",
    to: "const mine = yield* sql`UPDATE kalfa_inbox SET state = 'handled' WHERE seq = ${row.seq} AND state = 'pending' RETURNING seq`;\n          if (mine.length === 0) return;",
  },
  { // A handler that ends in an interrupt of its own: an interrupt from outside never reaches this line.
    file: "kernel.ts",
    from: "if (Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause)) {",
    to: "if (Exit.isFailure(exit)) {",
  },
  { file: "kernel.ts", from: "      } else if (Exit.isFailure(exit)) {\n        return yield* Effect.failCause(exit.cause as Cause.Cause<never>);\n", to: "" },
  { // Undo of an update must update the row. INSERT OR REPLACE deletes it first, and the delete cascades.
    file: "lib/undo.ts",
    from: "else yield* put(entry.tbl, entry.row, JSON.parse(image));",
    to: "else if (entry.op === \"U\") {\n      const next = JSON.parse(image) as Record<string, any>;\n      yield* sql.unsafe(`UPDATE ${quote(entry.tbl)} SET ${Object.keys(next).map((column) => `${quote(column)} = ?`).join(\", \")} WHERE rowid = ?`, [...Object.values(next), entry.row]);\n    } else yield* put(entry.tbl, entry.row, JSON.parse(image));",
  },
];

const run = (command: string, args: ReadonlyArray<string>, cwd: string) =>
  new Promise<{ readonly code: number | null; readonly out: string }>((resolve) => {
    const child = spawn(command, args, { cwd, env: { ...process.env, CI: "1" } });
    let out = "";
    child.stdout.on("data", (data) => (out += data));
    child.stderr.on("data", (data) => (out += data));
    child.on("close", (code) => resolve({ code, out }));
  });

beforeAll(() => {
  cpSync(join(lab, "contenders/sql"), root, { recursive: true });
  for (const name of ["package.json", "vitest.config.ts", "tsconfig.json"]) cpSync(join(lab, name), join(home, name));
  symlinkSync(join(lab, "node_modules"), join(home, "node_modules"));
  for (const { file, from, to } of fixes) {
    const text = readFileSync(join(root, file), "utf8");
    if (text.split(from).length !== 2) throw new Error(`the prototype changed: ${from}`);
    writeFileSync(join(root, file), text.replace(from, () => to));
  }
});

it.concurrent("the patched copy passes the builder's own tests", async () => {
  const { code, out } = await run(process.execPath, [join(lab, "node_modules/vitest/vitest.mjs"), "run", "contenders/sql"], home);
  if (process.env["SHOW"] !== undefined) process.stderr.write(`${out.split("\n").filter((line) => /Tests|FAIL|Error/.test(line)).join("\n")}\n`);
  expect(code).toBe(0);
}, 120_000);

it.concurrent("fixed: two operating system processes on one file run each message once", async () => {
  const kernel = (await import(join(root, "kernel.ts"))) as typeof import("../../contenders/sql/kernel.ts");
  const { Notes } = (await import(join(root, "programs/notes.ts"))) as typeof import("../../contenders/sql/programs/notes.ts");
  const filename = join(home, "copies.db");
  await Effect.runPromise(Effect.scoped(kernel.Process.open(Notes, { filename })));
  const start = String(Date.now() + 2500);
  const child = join(lab, "redteam/sql/child/copy.ts");
  const reports = await Promise.all(["x", "y"].map((name) => run(process.execPath, ["--no-warnings", child, filename, start, "1000", name, root], home)));
  const db = new DatabaseSync(filename);
  if (process.env["SHOW"] !== undefined) process.stderr.write(reports.map((each) => each.out).join(""));
  expect(db.prepare("SELECT count(*) AS notes, count(DISTINCT text) AS texts FROM note").get()).toEqual({ notes: 1000, texts: 1000 });
  db.close();
}, 60_000);

it.concurrent("fixed: an interrupt inside a handler fails that input alone, and undo of a parent row keeps its children", async () => {
  const { Process, Program } = (await import(join(root, "kernel.ts"))) as typeof import("../../contenders/sql/kernel.ts");
  const Undo = (await import(join(root, "lib/undo.ts"))) as typeof import("../../contenders/sql/lib/undo.ts");
  const { SqlClient } = await import("effect/sql");
  const text = (sql: string) => SqlClient.SqlClient.use((client) => client.unsafe(sql));
  const undo = Undo.make({ tables: ["folder", "note"] });
  const program = Program.make("p", {
    migrations: {
      "0001_a": Effect.andThen(
        text("CREATE TABLE folder (id INTEGER PRIMARY KEY, name TEXT NOT NULL)"),
        text("CREATE TABLE note (id INTEGER PRIMARY KEY, folder INTEGER NOT NULL REFERENCES folder(id) ON DELETE CASCADE)"),
      ),
    },
    uses: [undo],
    inputs: {
      run: Program.input(Schema.Array(Schema.String), function* (all) { for (const each of all) yield* text(each); }),
      stop: Program.input(Schema.Struct({}), function* () { const child = yield* Effect.forkChild(Effect.never); yield* Fiber.interrupt(child); yield* Fiber.join(child); }),
      ...undo.inputs,
    },
  });
  await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
    const p = yield* Process.open(program, { filename: join(home, "both.db") });
    expect((yield* Effect.flip(p.send({ id: "0", input: "stop", payload: {} })))._tag).toBe("StepFailed");
    yield* p.send({ id: "1", input: "run", payload: ["INSERT INTO folder VALUES (1, 'home')", "INSERT INTO note VALUES (1, 1), (2, 1)"] });
    yield* p.send({ id: "2", input: "run", payload: ["UPDATE folder SET name = 'work'"] });
    yield* p.send({ id: "3", input: "undo", payload: {} });
    expect(yield* p.query(text("SELECT name, (SELECT count(*) FROM note) AS notes FROM folder"))).toEqual([{ name: "home", notes: 2 }]);
  })) as Effect.Effect<void, unknown>);
}, 30_000);
