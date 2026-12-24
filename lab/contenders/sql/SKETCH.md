# Sketch: a step is one SQLite transaction

Written in the first 15 minutes, before the code ran. It may not compile yet. `README.md` and `REPORT.md` say what held.

## The idea

- **A process is one SQLite file.** That is also what a Cloudflare Durable Object gives. Two processes of Notes are two
  files, so they cannot share notes.
- **A step is one `sql.withTransaction`.** Inside it: the "this input is handled" mark, every state write of the
  program and of its libraries, and the events it says (rows in an outbox table). SQLite commits all of it or none.
  Kalfa keeps no journal and no in-memory copy of state.
- **State is rows.** A program picks: a typed **cell** (one row of a key-value table, coded with a Schema), or a **real
  table** it creates with a migration and reads with `SqlSchema`. Both are named, never positional.
- **A library sees other libraries' writes through the database.** Undo installs triggers on the tables the program
  lists. The triggers record before and after images in the same transaction. Undo needs no hook in the kernel.
- **A host call is never inside a step.** The step's handler type allows `SqlClient | Step` and nothing else, so a
  handler that needs the host does not compile. A step *asks*: it writes a request row. A worker outside any transaction
  calls the host and sends the answer back as an input, which is a new step. The write lock is never held for a minute.

## Notes, in full

```ts
import { Effect, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";
import { Program, say } from "../kernel.ts"; // the only Kalfa import
import * as Sequence from "../lib/sequence.ts";
import * as Undo from "../lib/undo.ts";

const Note = Schema.Struct({ id: Schema.Int, text: Schema.String });
const Saved = Program.event("saved", { note: Note });
const Found = Program.event("found", { text: Schema.String, notes: Schema.Array(Note) });
const Archived = Program.event("archived", { note: Note });
const Missing = Program.event("missing", { id: Schema.Int });

const ids = Sequence.make("notes/ids"); // a library's state, named by the caller
const undo = Undo.make({ tables: ["note"] }); // the sequence's table is left out on purpose: ids are never reused

export const Notes = Program.make("notes", {
  // Real migrations, run by effect/sql's Migrator when the process opens. Libraries bring their own.
  migrations: {
    "0001_note": Effect.flatMap(SqlClient.SqlClient, (sql) =>
      sql`CREATE TABLE note (id INTEGER PRIMARY KEY, text TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0)`),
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
      const note = rows[0];
      if (note === undefined) return yield* say(Missing, { id });
      yield* say(Archived, { note: yield* Schema.decodeUnknownEffect(Note)(note) });
    }),
    ...undo.inputs, // `undo` and `redo`, each one atomic step
  },
});
```

Running it:

```ts
const notes = yield* Process.open(Notes, { filename: "notes-1.db" }); // scoped: closing the scope is "the process died"
const said = yield* notes.send({ id: "m1", input: "save", payload: { text: "buy tea" } }); // [saved]
yield* notes.send({ id: "m1", input: "save", payload: { text: "buy tea" } }); // same id: same answer, no second note
```

## A typed cell, for small state

```ts
const lastTold = Cell.make("watch/last-told", Schema.Array(Change), { initial: [] });
yield* Cell.get(lastTold); // needs SqlClient
yield* Cell.set(lastTold, changes); // needs SqlClient | Step, so read-only code cannot call it
```

## A host call: ask outside, answer as a step

```ts
const changes = Ask.make("watch/changes", {
  request: Schema.Struct({ folder: Schema.String }),
  answer: Schema.Array(Change),
  ask: ({ folder }) => Effect.flatMap(Folder.asEffect(), (host) => host.changes(folder)), // runs with no transaction open
});
// in a step:        yield* changes.ask({ folder })        (one row, same transaction)
// in the program:   inputs: { [changes.answered]: Program.input(changes.Answered, function* ({ request, answer }) { ... }) }
```

If the process dies while the host works, the request row is still there, so the host is asked again. The answer is
recorded once, because the answer's input id is the request's id.

## The Undo library's public face

```ts
export const make: (options: { readonly tables: ReadonlyArray<string> }) => Undo;
export interface Undo {
  readonly migrations: Program.Migrations; // its own tables and one trigger set per tracked table
  readonly inputs: { readonly undo: Program.Input<{}>; readonly redo: Program.Input<{}> };
}
export const Undone: Program.Event<"undone", { step: number }>;
export const Redone: Program.Event<"redone", { step: number }>;
export const NothingToUndo: Program.Event<"nothing-to-undo", {}>;
```

Events that the undone step said stay said. Undo says `undone { step }` so a listener can react.

## What Kalfa would own

1. Four tables in each process file: `kalfa_inbox`, `kalfa_outbox`, `kalfa_cell`, `kalfa_ask`.
2. `Program.make(name, { migrations, uses, inputs, asks })`, `Program.input(schema, handler)`, `Program.event(name, fields)`.
3. `Step`: the service that only a running step has. Writes need it. It carries the step's number.
4. `say(event, payload)`: one outbox row.
5. `Cell.make / get / set / update`: a typed row in `kalfa_cell`.
6. `Ask.make(name, { request, answer, ask })`: a host call outside the transaction.
7. `Process.open(program, { filename })` gives `send`, `query` (on a read-only connection) and `settled`.
8. `Connection.make({ from, event, to, input })` and a delivery loop that reads one outbox and writes another inbox,
   with the message id `sender/sequence`, so a redelivery is dropped.

Everything else is Effect's or SQLite's: transactions and savepoints (`SqlClient.withTransaction`), migrations
(`Migrator`), typed queries (`SqlSchema`), codecs (`Schema`), services, layers, scopes, the clock.

## What I expect to break

- Raw SQL is stringly. Types cannot stop `sql\`DELETE FROM note\`` in read-only code. The read-only connection can.
- Undo by trigger sees rows, not meaning. It will undo a library's private table only if the program lists it.
- A store that is not SQL loses all of it: the transaction, the triggers, the migrations.
