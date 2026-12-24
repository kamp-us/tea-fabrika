import { join } from "node:path";

// Starts the programs over one SQLite file. You should not need to change this file.
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Effect, Layer } from "effect";
import { layerSql } from "effect/persistence/KeyValueStore";

import { Process } from "./kernel/index.ts";
import { Brief } from "./programs/Brief.ts";
import { Notes } from "./programs/Notes.ts";
import { wire } from "./wiring.ts";
import { type Event, run, type World } from "./world-api.ts";

const event = ({ _tag, ...data }: any): Event => ({ event: _tag, data });

export const open = (folder: string): Promise<World> =>
  run(
    layerSql().pipe(Layer.provide(SqliteClient.layer({ filename: join(folder, "db.sqlite") }))),
    Effect.gen(function* () {
      const notes = yield* Process.open(Notes, "notes");
      const brief = yield* Process.open(Brief, "brief");
      const all = { notes, brief } as Record<string, Process.Process<any>>;
      const start: Record<string, number> = {};
      for (const name of ["notes", "brief"]) start[name] = (yield* all[name]!.events).length;
      yield* wire(notes, brief);
      const events = (name: string) => () =>
        Effect.runSync(all[name]!.events).slice(start[name]!).map(event);
      return {
        send: (name, input, payload, id) =>
          Effect.gen(function* () {
            const before = (yield* all[name]!.events).length;
            yield* all[name]!.send(input, payload, { id });
            return (yield* all[name]!.events).slice(before).map(event);
          }),
        heard: { notes: events("notes"), brief: events("brief") },
        settle: Effect.sleep("150 millis"),
      };
    }),
  );
