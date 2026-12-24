import { join } from "node:path";

// Starts the programs over one SQLite file. You should not need to change this file.
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Effect, Layer } from "effect";

import { layerSql } from "./journals.ts";
import { type Process, Reader, spawn } from "./kernel.ts";
import { Brief } from "./programs/brief.ts";
import { Notes } from "./programs/notes.ts";
import { wire } from "./wiring.ts";
import { type Event, run, type World } from "./world-api.ts";

const event = (said: any): Event => ({
  event: said.name.replace(/^(notes|brief|undo)\//, ""),
  data: said.payload,
});

export const open = (folder: string): Promise<World> =>
  run(
    layerSql.pipe(Layer.provide(SqliteClient.layer({ filename: join(folder, "db.sqlite") }))),
    Effect.gen(function* () {
      const notes = yield* spawn(Notes, "notes");
      const brief = yield* spawn(Brief, "brief");
      const all = { notes, brief } as Record<string, Process<any>>;
      const events = (name: string) =>
        Effect.map(
          all[name]!.query(Effect.flatMap(Reader, (reader) => reader.commits)),
          (commits) => commits.flatMap((c) => c.events),
        );
      const start: Record<string, number> = {};
      for (const name of ["notes", "brief"]) start[name] = (yield* events(name)).length;
      // Each connection is a reader of the sender's log. Here a fiber pumps them all, over and over.
      const connections = wire(brief);
      yield* Effect.forEach(connections, (connection) => connection.pump, { discard: true }).pipe(
        Effect.andThen(Effect.sleep("10 millis")),
        Effect.forever,
        Effect.forkScoped,
      );
      const heard = (name: string) => () =>
        Effect.runSync(events(name)).slice(start[name]!).map(event);
      return {
        send: (name, input, payload, id) =>
          Effect.map(all[name]!.send(input, payload, id) as Effect.Effect<any, unknown>, (said) =>
            said.map(event),
          ),
        heard: { notes: heard("notes"), brief: heard("brief") },
        settle: Effect.sleep("150 millis"),
      };
    }),
  );
