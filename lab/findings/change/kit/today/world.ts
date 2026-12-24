// Starts the programs over one SQLite file. You should not need to change this file.
import { join } from "node:path";

import * as App from "./host/app.ts";
import * as Disk from "./host/disk.ts";
import * as Brief from "./programs/brief.fab.ts";
import * as Notes from "./programs/notes.fab.ts";
import { wiring } from "./wiring.ts";
import type { Event, World } from "./world-api.ts";

export const open = async (folder: string): Promise<World> => {
  const notes = App.load(Notes);
  const brief = App.load(Brief);
  const app = await App.open(Disk.open(join(folder, "ledger.db")), {
    programs: [notes, brief],
    start: [
      { name: "notes", program: notes },
      { name: "brief", program: brief },
    ],
    connections: wiring,
  });
  const event = (said: App.Event): Event => ({ event: said.name, data: said.data });
  const start = {
    notes: (await app.events("notes")).length,
    brief: (await app.events("brief")).length,
  };
  const seen: Record<string, ReadonlyArray<Event>> = { notes: [], brief: [] };
  const look = async (name: "notes" | "brief") =>
    (seen[name] = (await app.events(name)).slice(start[name]).map(event));
  // The connections run by themselves, over and over, as a room's flow does.
  let open = true;
  const flow = (async () => {
    while (open) {
      await app.settle();
      await look("notes");
      await look("brief");
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  })();
  flow.catch((error) => {
    if (open) console.error("a connection stopped:", error);
  });
  return {
    send: async (name, input, payload, id = crypto.randomUUID()) => {
      const before = (await look(name)).length;
      const result = await app.send(name, id, { _tag: input, data: payload });
      if (result !== "done") throw new Error(`${name} ${input}: the step was ${result}`);
      return (await look(name)).slice(before);
    },
    said: (name) => seen[name]!,
    settle: async () => {
      await new Promise((resolve) => setTimeout(resolve, 150));
      await app.settle();
      await look("notes");
      await look("brief");
    },
    close: async () => {
      open = false;
      await flow.catch(() => undefined);
      await app.close();
    },
  };
};
