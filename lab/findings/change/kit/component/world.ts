// Starts the programs over saved files. You should not need to change this file.
import { join } from "node:path";

import { SqliteClient } from "@effect/sql-sqlite-node";
import { Effect, Layer, Stream } from "effect";

import { Journal, Process } from "./kalfa/index.ts";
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
    Journal.layerSql.pipe(
      Layer.provide(SqliteClient.layer({ filename: join(folder, "db.sqlite") })),
    ),
    Effect.gen(function* () {
      const journal = yield* Journal.Journal;
      const last = (id: string) =>
        Effect.gen(function* () {
          let seq = 0;
          for (;;) {
            const page = yield* journal.read(id, seq);
            if (page.length === 0) return seq;
            seq = page.at(-1)!.seq;
          }
        });
      const notes = yield* Process.make(Notes, { id: "notes" });
      const brief = yield* Process.make(Brief, { id: "brief" });
      const all = { notes, brief } as unknown as Record<string, Process.Process<any>>;
      const heard: Record<string, Array<Event>> = { notes: [], brief: [] };
      for (const name of ["notes", "brief"]) {
        yield* all[name]!.events(yield* last(name)).pipe(
          Stream.runForEach((said) => Effect.sync(() => heard[name]!.push(event(said.event)))),
          Effect.forkScoped,
        );
      }
      yield* wire(notes, brief);
      return {
        send: (name, input, payload, id) =>
          Effect.map(
            all[name]!.send({ _tag: input, ...payload } as never, { id }) as Effect.Effect<
              ReadonlyArray<unknown>,
              unknown
            >,
            (said) => said.map(event),
          ).pipe(Effect.tap(Effect.sleep("5 millis"))),
        heard: { notes: () => heard["notes"]!, brief: () => heard["brief"]! },
        settle: Effect.sleep("150 millis"),
      };
    }),
  );
