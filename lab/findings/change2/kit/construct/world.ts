// Starts the programs over one file of saved data. You should not need to change this file.
import { existsSync } from "node:fs";
import { join } from "node:path";

import { Effect, Layer, Stream } from "effect";

import { Process } from "./kalfa/index.ts";
import { Brief, BriefLayer } from "./programs/Brief.ts";
import { Notes, NotesLayer } from "./programs/Notes.ts";
import * as Store from "./store.ts";
import { wire } from "./wiring.ts";
import { type Event, run, type World } from "./world-api.ts";

const event = (said: any): Event => {
  const { _tag, ...data } = JSON.parse(JSON.stringify(said));
  return { event: _tag, data };
};

export const open = async (folder: string): Promise<World> => {
  const file = join(folder, "ledger.db");
  const before = existsSync(file) ? Store.saidBefore(file) : { notes: 0, brief: 0 };
  const store = Store.open(file);
  return run(
    Layer.mergeAll(NotesLayer, BriefLayer).pipe(Layer.provideMerge(store.layer)),
    Effect.gen(function* () {
      const notes = yield* Process.make(Notes, { id: "notes", settings: { recheck: "20 millis" } });
      const brief = yield* Process.make(Brief, { id: "brief", settings: { recheck: "20 millis" } });
      const all = { notes, brief } as Record<string, any>;
      const heard: Record<"notes" | "brief", Array<Event>> = { notes: [], brief: [] };
      for (const name of ["notes", "brief"] as const) {
        yield* (all[name].events as Stream.Stream<unknown>).pipe(
          Stream.drop(before[name]),
          Stream.runForEach((said) => Effect.sync(() => heard[name].push(event(said)))),
          Effect.forkScoped,
        );
      }
      yield* wire(notes, brief);
      return {
        send: (name, input, payload, id) =>
          Effect.map(
            all[name].send(input, payload, { id }) as Effect.Effect<ReadonlyArray<unknown>, unknown>,
            (said) => said.map(event),
          ).pipe(Effect.tap(Effect.sleep("5 millis"))),
        heard: { notes: () => heard.notes, brief: () => heard.brief },
        settle: Effect.sleep("250 millis"),
      };
    }),
  ).then(
    (world) => ({ ...world, close: () => world.close().finally(store.close) }),
    (error) => {
      store.close();
      throw error;
    },
  );
};
