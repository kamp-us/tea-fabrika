import { join } from "node:path";

// Starts the programs over one SQLite file. You should not need to change this file.
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Effect, Layer, Stream } from "effect";
import { KeyValueStore } from "effect/persistence";

import * as Process from "./kernel.ts";
import { Brief } from "./programs/brief.ts";
import { Notes } from "./programs/notes.ts";
import { wire } from "./wiring.ts";
import { type Event, run, type World } from "./world-api.ts";

const event = ({ _tag, ...data }: any): Event => ({ event: _tag, data });

export const open = (folder: string): Promise<World> =>
  run(
    KeyValueStore.layerSql().pipe(
      Layer.provide(SqliteClient.layer({ filename: join(folder, "db.sqlite") })),
    ),
    Effect.gen(function* () {
      const notes = yield* Process.open(Notes, "notes");
      const brief = yield* Process.open(Brief, "brief");
      const all = { notes, brief } as Record<string, Process.Process<any, any>>;
      const heard: Record<string, Array<Event>> = { notes: [], brief: [] };
      for (const name of ["notes", "brief"]) {
        yield* all[name]!.events(all[name]!.seq()).pipe(
          Stream.runForEach((said) => Effect.sync(() => heard[name]!.push(event(said.event)))),
          Effect.forkScoped,
        );
      }
      yield* wire(notes, brief);
      return {
        send: (name, input, payload, id) =>
          Effect.map(
            all[name]!.send(input, payload, { id }) as Effect.Effect<
              Process.StepResult<any>,
              unknown
            >,
            (done) => (done.duplicate ? [] : done.events.map(event)),
          ).pipe(Effect.tap(Effect.sleep("5 millis"))),
        heard: { notes: () => heard["notes"]!, brief: () => heard["brief"]! },
        settle: Effect.sleep("150 millis"),
      };
    }),
  );
