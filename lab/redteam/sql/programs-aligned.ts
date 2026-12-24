// The prototype's Brief with two rules changed, so that the suite can look past them:
// 1. a `found` for a search is not the full list, so only an empty `text` replaces what Brief knows,
// 2. `repeated` compares with the last thing told about a path, not with everything ever told about it.
import { Effect, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";
import { Program, say } from "../../contenders/sql/kernel.ts";
import { Matched, Repeated, Unmatched } from "../../contenders/sql/programs/brief.ts";

const Note = Schema.Struct({ id: Schema.Int, text: Schema.String });

export const Brief = Program.make("brief", {
  migrations: {
    "0001_brief": Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`CREATE TABLE known (id INTEGER PRIMARY KEY, text TEXT NOT NULL)`;
      yield* sql`CREATE TABLE told (path TEXT PRIMARY KEY, change TEXT NOT NULL, notes TEXT NOT NULL)`;
    }),
  },
  inputs: {
    heard: Program.input(Schema.Struct({ text: Schema.String, notes: Schema.Array(Note) }), function* ({ text, notes }) {
      if (text !== "") return;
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
        ON CONFLICT (path) DO UPDATE SET change = excluded.change, notes = excluded.notes
          WHERE told.notes <> excluded.notes OR told.change <> excluded.change
        RETURNING path`;
      if (fresh.length === 0) return yield* say(Repeated, { path, change });
      if (notes.length === 0) return yield* say(Unmatched, { path, change });
      yield* say(Matched, { path, change, notes });
    }),
  },
});
