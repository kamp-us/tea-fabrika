// Starts the programs over saved files. You should not need to change this file.
import { join } from "node:path";

import { SqliteClient } from "@effect/sql-sqlite-node";
import { Effect, Layer, Stream } from "effect";

import { Process } from "./program/index.ts";
import { BriefImpl } from "./programs/Brief.ts";
import { NotesImpl } from "./programs/Notes.ts";
import * as StoreSql from "./store-sql/StoreSql.ts";
import { wire } from "./wiring.ts";
import { type Event, run, type World } from "./world-api.ts";

const event = (said: any): Event => {
  const { _tag, ...data } = JSON.parse(JSON.stringify(said));
  return { event: _tag, data };
};

export const open = (folder: string): Promise<World> =>
  run(
    StoreSql.layer.pipe(Layer.provide(SqliteClient.layer({ filename: join(folder, "db.sqlite") }))),
    Effect.gen(function* () {
      const notes = yield* Process.make(NotesImpl, { id: "notes" });
      const brief = yield* Process.make(BriefImpl, { id: "brief" });
      const all = { notes, brief } as Record<string, Process.Any>;
      const heard: Record<string, Array<Event>> = { notes: [], brief: [] };
      for (const name of ["notes", "brief"]) {
        yield* all[name]!.journal.refresh;
        yield* all[name]!.follow(all[name]!.journal.head()).pipe(
          Stream.runForEach((said) => Effect.sync(() => heard[name]!.push(event(said.event)))),
          Effect.forkScoped,
        );
      }
      yield* wire(notes, brief);
      return {
        send: (name, input, payload, id) =>
          Effect.map(all[name]!.send(input, payload, { id }), (said) => said.map(event)).pipe(
            Effect.tap(Effect.sleep("5 millis")),
          ),
        heard: { notes: () => heard["notes"]!, brief: () => heard["brief"]! },
        settle: Effect.sleep("150 millis"),
      };
    }),
  );
