import { join } from "node:path";

// Starts the programs over one SQLite file. You should not need to change this file.
import { Effect, Layer } from "effect";

import { Connections, engine } from "./kernel.ts";
import { Brief, BriefLive } from "./programs/brief.ts";
import { NotesU, NotesULive } from "./programs/notes-undo.ts";
import { wiring } from "./wiring.ts";
import { type Event, run, type World } from "./world-api.ts";

const event = (said: any): Event => ({ event: said.event, data: said.payload });
const programs = { notes: NotesU, brief: Brief } as Record<string, any>;

export const open = (folder: string): Promise<World> => {
  const heard: Record<string, Array<Event>> = { notes: [], brief: [] };
  // Hears every event of both processes, for `said`.
  const ears = Layer.effectDiscard(
    Effect.gen(function* () {
      const { routes } = yield* Connections;
      for (const name of ["notes", "brief"])
        for (const each of Object.keys(programs[name].shape.events))
          routes.push({
            from: { program: programs[name].name, process: name, event: each },
            deliver: (payload) =>
              Effect.sync(() => void heard[name]!.push({ event: each, data: payload })),
          });
    }),
  );
  return run(
    Layer.mergeAll(NotesULive, BriefLive, wiring, ears).pipe(
      Layer.provideMerge(engine(join(folder, "db.sqlite"), 100)),
    ) as Layer.Layer<any>,
    Effect.gen(function* () {
      const context = yield* Effect.context<any>();
      return {
        send: (name, input, payload, id) =>
          Effect.map(
            programs[name].send(name, id, input, payload) as Effect.Effect<any, unknown>,
            (said) => said.map(event),
          ).pipe(Effect.provideContext(context)) as Effect.Effect<any, unknown>,
        heard: { notes: () => heard["notes"]!, brief: () => heard["brief"]! },
        settle: Effect.sleep("800 millis"),
      };
    }),
  );
};
