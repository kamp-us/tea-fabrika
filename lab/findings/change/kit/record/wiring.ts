// The connections between the running processes. `notes` and `brief` are open processes.
import { Effect } from "effect";

import { Connection, type Process } from "./program/index.ts";
import type { Brief } from "./programs/Brief.ts";
import type { Notes } from "./programs/Notes.ts";

export const wire = (
  notes: Process.Process<typeof Notes, any>,
  brief: Process.Process<typeof Brief, any>,
) =>
  Effect.gen(function* () {
    yield* Connection.make(notes, brief, { found: "heard" });
  });
