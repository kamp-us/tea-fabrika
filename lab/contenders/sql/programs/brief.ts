import { Effect, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";
import { Program, say } from "../kernel.ts";

const Note = Schema.Struct({ id: Schema.Int, text: Schema.String });
export const Matched = Program.event("matched", { path: Schema.String, change: Schema.String, notes: Schema.Array(Note) });
export const Unmatched = Program.event("unmatched", { path: Schema.String, change: Schema.String });
export const Repeated = Program.event("repeated", { path: Schema.String, change: Schema.String });

export const Brief = Program.make("brief", {
  migrations: {
    "0001_brief": Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`CREATE TABLE known (id INTEGER PRIMARY KEY, text TEXT NOT NULL)`;
      yield* sql`CREATE TABLE told (path TEXT NOT NULL, change TEXT NOT NULL, notes TEXT NOT NULL, PRIMARY KEY (path, change))`;
    }),
  },
  inputs: {
    // Notes' `found` carries the full list, so what Brief knows is replaced.
    heard: Program.input(Schema.Struct({ text: Schema.String, notes: Schema.Array(Note) }), function* ({ notes }) {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`DELETE FROM known`;
      for (const note of notes) yield* sql`INSERT INTO known ${sql.insert(note)}`;
    }),
    changed: Program.input(Schema.Struct({ path: Schema.String, change: Schema.String }), function* ({ path, change }) {
      const sql = yield* SqlClient.SqlClient;
      const notes = yield* SqlSchema.findAll({
        Request: Schema.String,
        Result: Note,
        execute: (path) => sql`SELECT id, text FROM known WHERE instr(text, ${path}) > 0 ORDER BY id`,
      })(path);
      const about = JSON.stringify(notes);
      const fresh = yield* sql`
        INSERT INTO told (path, change, notes) VALUES (${path}, ${change}, ${about})
        ON CONFLICT (path, change) DO UPDATE SET notes = excluded.notes WHERE told.notes <> excluded.notes
        RETURNING path`;
      if (fresh.length === 0) return yield* say(Repeated, { path, change });
      if (notes.length === 0) return yield* say(Unmatched, { path, change });
      yield* say(Matched, { path, change, notes });
    }),
  },
});
