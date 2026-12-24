# Contender "sql": a step is one SQLite transaction

Thesis: Kalfa hands transactions to the database. Not to Effect's in-memory machinery, and not to a journal of its own.
The handled mark of an input, every state write and every event commit in one `sql.withTransaction`, on a real file.

Run it from `lab/`: `npx vitest run contenders/sql` (33 tests, about 12 seconds) and `npx tsc --noEmit -p contenders/sql`.

## Notes, in full

```ts
import { Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";
import { Program, say } from "../kernel.ts"; // the only Kalfa import
import * as Sequence from "../lib/sequence.ts";
import * as Undo from "../lib/undo.ts";

export const Note = Schema.Struct({ id: Schema.Int, text: Schema.String });
export const Saved = Program.event("saved", { note: Note });
export const Found = Program.event("found", { text: Schema.String, notes: Schema.Array(Note) });
export const Archived = Program.event("archived", { note: Note });
export const Missing = Program.event("missing", { id: Schema.Int });

const ids = Sequence.make("notes/ids"); // a library's state, named by the caller
const undo = Undo.make({ tables: ["note"] }); // the sequence's table is left out on purpose: ids are never reused

export const Notes = Program.make("notes", {
  migrations: {
    "0001_note": SqlClient.SqlClient.use(
      (sql) => sql`CREATE TABLE note (id INTEGER PRIMARY KEY, text TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0)`,
    ),
  },
  uses: [ids, undo],
  inputs: {
    save: Program.input(Schema.Struct({ text: Schema.String }), function* ({ text }) {
      const sql = yield* SqlClient.SqlClient;
      const note = { id: yield* ids.next, text };
      yield* sql`INSERT INTO note ${sql.insert(note)}`;
      yield* say(Saved, { note });
    }),
    find: Program.input(Schema.Struct({ text: Schema.String }), function* ({ text }) {
      const sql = yield* SqlClient.SqlClient;
      const notes = yield* SqlSchema.findAll({
        Request: Schema.String,
        Result: Note,
        execute: (text) => sql`SELECT id, text FROM note WHERE archived = 0 AND instr(text, ${text}) > 0 ORDER BY id`,
      })(text);
      yield* say(Found, { text, notes });
    }),
    archive: Program.input(Schema.Struct({ id: Schema.Int }), function* ({ id }) {
      const sql = yield* SqlClient.SqlClient;
      const rows = yield* sql`UPDATE note SET archived = 1 WHERE id = ${id} AND archived = 0 RETURNING id, text`;
      if (rows[0] === undefined) return yield* say(Missing, { id });
      yield* say(Archived, { note: yield* Schema.decodeUnknownEffect(Note)(rows[0]) });
    }),
    ...undo.inputs, // `undo` and `redo`, each one atomic step
  },
});
```

```ts
const notes = yield* Process.open(Notes, { filename: "notes-1.db" }); // scoped: closing the scope is the process dying
yield* notes.send({ id: "m1", input: "save", payload: { text: "buy tea" } }); // [{ event: "saved", ... }]
yield* notes.send({ id: "m1", input: "save", payload: { text: "buy tea" } }); // same id: same answer, nothing runs
```

## The concepts

| Concept | What it is | Whose |
| --- | --- | --- |
| **Process** | One program on one SQLite file. Two processes are two files. | Kalfa |
| **Input** | A named message with a Schema and a body. `send` writes it to the inbox, then runs it. | Kalfa |
| **Step** | One input handled in one database transaction. `Step` is also the service only a running step has. Every write helper needs it. | Kalfa names it, SQLite does it |
| **State** | Rows. A real table made by a migration, or a typed **Cell** (one row of `kalfa_cell`, coded by a Schema). | Cell is Kalfa's, tables are SQL's |
| **Event** | `say(Saved, { note })`: one row in the outbox, in the step's transaction. | Kalfa |
| **Ask** | A host call. The step writes a request row. The host is called later with no transaction open. The answer comes back as an input. | Kalfa |
| **Library** | A name, optional migrations, an optional `opened` effect, an optional background fiber. | Kalfa |
| **Connection** | Data: `from.event -> to.input`. `Connection.deliver` copies one outbox into another inbox. | Kalfa |

A step body may need `SqlClient | Step` and nothing else. A body that needs a host service does not compile. That is how
the model keeps a slow host call out of a transaction.

## What Kalfa owns, and what it does not

Owned (`kernel.ts`, 377 lines without comments): five tables (`kalfa_inbox`, `kalfa_outbox`, `kalfa_cell`, `kalfa_ask`,
`kalfa_delivery`), the step loop, the ask loop, `Cell`, `say`, `Program`, `Process`, `Connection`, and one check the
upstream Migrator lacks (a file newer than the code is refused).

Handed to Effect: transactions, savepoints, rollback on failure and on interruption (`SqlClient.withTransaction`),
migrations (`Migrator`), typed queries (`SqlSchema`), codecs (`Schema`), services and requirements, scopes, fibers,
the clock and the test clock.

Handed to SQLite: atomic commit, crash safety, isolation between writers, the read-only connection, triggers (all of
Undo), JSON functions, schema changes that roll back.

## The files

- `kernel.ts`: what Kalfa would own.
- `lib/sequence.ts` (21 lines), `lib/undo.ts` (94), `lib/every.ts` (36): written against the kernel's public face.
- `programs/notes.ts` (42), `programs/watch.ts` (45), `programs/brief.ts` (39).
- `test/`: one file per group of questions. `test/crash.test.ts` kills a real child process with SIGKILL.
- `SKETCH.md`: the first 15 minutes, kept as written. `REPORT.md`: the verdicts.
