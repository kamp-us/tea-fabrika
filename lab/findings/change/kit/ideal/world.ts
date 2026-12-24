import { join } from "node:path";

// Starts the programs over one SQLite file. You should not need to change this file.
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Effect, Layer, Stream } from "effect";

import { Process } from "./kalfa/index.ts";
import * as JournalSql from "./kalfa/JournalSql.ts";
import { Brief } from "./programs/Brief.ts";
import { Notes } from "./programs/Notes.ts";
import { wire } from "./wiring.ts";
import { type Event, run, type World } from "./world-api.ts";

const event = (said: any): Event => {
  const { _tag, ...data } = JSON.parse(JSON.stringify(said));
  return { event: _tag, data };
};

export const open = (folder: string): Promise<World> =>
  run(
    JournalSql.layer.pipe(
      Layer.provide(SqliteClient.layer({ filename: join(folder, "db.sqlite") })),
    ),
    Effect.gen(function* () {
      const notes = yield* Process.make(Notes, { id: "notes" });
      const brief = yield* Process.make(Brief, { id: "brief" });
      const all = { notes, brief } as Record<string, Process.Any>;
      const heard: Record<string, Array<Event>> = { notes: [], brief: [] };
      for (const name of ["notes", "brief"]) {
        const last = (yield* all[name]!.history).at(-1)?.seq ?? 0;
        yield* all[name]!.commits(last).pipe(
          Stream.runForEach((commit) =>
            Effect.sync(() => heard[name]!.push(...commit.events.map(event))),
          ),
          Effect.forkScoped,
        );
      }
      yield* wire(notes, brief);
      return {
        send: (name, input, payload, id) => {
          // An input that takes an event of another program wants that event's tag as well.
          const schema = all[name]!.program.inputs[input]?.payload;
          const data =
            schema?.fields?._tag === undefined
              ? payload
              : JSON.parse(JSON.stringify(schema.make(payload)));
          return Effect.map(all[name]!.deliver(input, data, { id }), (said) =>
            said.map(event),
          ).pipe(Effect.tap(Effect.sleep("5 millis")));
        },
        heard: { notes: () => heard["notes"]!, brief: () => heard["brief"]! },
        settle: Effect.sleep("150 millis"),
      };
    }),
  );
