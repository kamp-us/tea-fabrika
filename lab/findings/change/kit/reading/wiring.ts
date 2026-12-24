// The connections between the running processes. `notes` and `brief` are open processes.
import { Effect } from "effect";

import { Connection, type Process } from "./kalfa/index.ts";
import type { Brief } from "./programs/Brief.ts";
import type { Notes } from "./programs/Notes.ts";

export const wire = (notes: Process.Process<typeof Notes>, brief: Process.Process<typeof Brief>) =>
  Effect.gen(function* () {
    yield* Connection.make({ from: notes, event: "found", to: brief, input: "heard" });
  });
