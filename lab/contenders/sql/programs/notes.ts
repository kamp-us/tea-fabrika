import { Effect, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";
import { Program, say } from "../kernel.ts";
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
    "0001_note": SqlClient.SqlClient.use((sql) => sql`CREATE TABLE note (id INTEGER PRIMARY KEY, text TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0)`),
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
