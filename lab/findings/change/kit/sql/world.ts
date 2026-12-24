import { join } from "node:path";

// Starts the programs, each on its own SQLite file. You should not need to change this file.
import { Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";

import { Connection, Process } from "./kernel.ts";
import { Brief } from "./programs/brief.ts";
import { Notes } from "./programs/notes.ts";
import { wiring } from "./wiring.ts";
import { type Event, run, type World } from "./world-api.ts";

const event = (said: any): Event => ({ event: said.event, data: said.payload });

export const open = (folder: string): Promise<World> =>
  run(
    Layer.empty,
    Effect.gen(function* () {
      const notes = yield* Process.open(Notes, { filename: join(folder, "notes.db") });
      const brief = yield* Process.open(Brief, { filename: join(folder, "brief.db") });
      const all = { notes, brief } as Record<string, Process<any, any>>;
      const events = (name: string) =>
        all[name]!.query(
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            const rows = yield* sql<{
              event: string;
              payload: string;
            }>`SELECT event, payload FROM kalfa_outbox ORDER BY seq`;
            return rows.map((row) => ({ event: row.event, payload: JSON.parse(row.payload) }));
          }),
        );
      const start: Record<string, number> = {};
      for (const name of ["notes", "brief"]) start[name] = (yield* events(name)).length;
      yield* Effect.forEach(wiring, (connection) => Connection.deliver(connection, notes, brief), {
        discard: true,
      }).pipe(Effect.andThen(Effect.sleep("10 millis")), Effect.forever, Effect.forkScoped);
      const heard = (name: string) => () =>
        Effect.runSync(events(name) as Effect.Effect<any[]>)
          .slice(start[name]!)
          .map(event);
      return {
        send: (name, input, payload, id) =>
          Effect.map(
            all[name]!.sendEncoded({ id, input, payload: JSON.stringify(payload) }),
            (said) => said.map(event),
          ),
        heard: { notes: heard("notes"), brief: heard("brief") },
        settle: Effect.sleep("150 millis"),
      };
    }),
  );
