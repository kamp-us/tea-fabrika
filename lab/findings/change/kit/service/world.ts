// Starts the programs over one folder. You should not need to change this file.
import { Effect } from "effect";
import { Process, Store } from "./kernel/index.ts";
import { BriefLive } from "./programs/brief.ts";
import { NotesLive } from "./programs/notes.ts";
import { wire } from "./wiring.ts";
import { type Event, run, type World } from "./world-api.ts";

const event = (said: any): Event => ({ event: said.name, data: said.payload });

export const open = (folder: string): Promise<World> =>
  run(
    Store.layerFile(folder),
    Effect.gen(function* () {
      const notes = yield* Process.make(NotesLive, "notes");
      const brief = yield* Process.make(BriefLive, "brief");
      const all = { notes, brief } as Record<string, Process.Process<any>>;
      const start: Record<string, number> = {};
      for (const name of ["notes", "brief"]) start[name] = (yield* all[name]!.events).length;
      yield* wire;
      const events = (name: string) => () => Effect.runSync(all[name]!.events).slice(start[name]!).map(event);
      return {
        send: (name, input, payload, id) => Effect.map(all[name]!.call(input, payload, { id }), (said) => said.map(event)),
        heard: { notes: events("notes"), brief: events("brief") },
        settle: Effect.sleep("150 millis"),
      };
    }),
  );
