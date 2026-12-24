import { Context, type Duration, Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { Ask, Program, say } from "../kernel.ts";
import * as Every from "../lib/every.ts";

export const Change = Schema.Struct({ path: Schema.String, change: Schema.String });
export const Scanned = Program.event("scanned", { changes: Schema.Array(Change) });
export const Changed = Program.event("changed", { path: Schema.String, change: Schema.String });

/** The host capability Watch needs. The lab gives a test implementation, never the real Git. */
export class Folder extends Context.Service<
  Folder,
  { readonly changes: (folder: string) => Effect.Effect<ReadonlyArray<typeof Change.Type>> }
>()("lab/sql/Folder") {}

// The host call. It runs outside any transaction. Its answer comes back as the input `watch/changes/answered`.
const changes = Ask.make("watch/changes", {
  request: Schema.Struct({ folder: Schema.String, why: Schema.Literals(["scan", "tick"]) }),
  answer: Schema.Array(Change),
  run: ({ folder }) => Folder.use((host) => host.changes(folder)),
});

export const Watch = (options: { readonly folder: string; readonly every: Duration.Input }) => {
  const tick = Every.make("watch/tick", { every: options.every });
  return Program.make("watch", {
    migrations: {
      // One row per watched path: what Watch last told about it. State per key is rows, made by no loop.
      "0001_told": SqlClient.SqlClient.use((sql) => sql`CREATE TABLE told (path TEXT PRIMARY KEY, change TEXT NOT NULL)`),
    },
    uses: [tick],
    asks: [changes],
    inputs: {
      scan: Program.input(Schema.Struct({}), function* () {
        yield* changes.ask({ folder: options.folder, why: "scan" });
      }),
      ...tick.on(function* () {
        yield* changes.ask({ folder: options.folder, why: "tick" });
      }),
      [changes.answered]: changes.onAnswer(function* ({ request, answer }) {
        if (request.why === "scan") return yield* say(Scanned, { changes: answer });
        const sql = yield* SqlClient.SqlClient;
        for (const each of answer) {
          const fresh = yield* sql`
            INSERT INTO told (path, change) VALUES (${each.path}, ${each.change})
            ON CONFLICT (path) DO UPDATE SET change = excluded.change WHERE told.change <> excluded.change
            RETURNING path`;
          if (fresh.length > 0) yield* say(Changed, each);
        }
      }),
    },
  });
};
