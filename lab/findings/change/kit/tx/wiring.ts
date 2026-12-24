// The connections between the running processes. `notes` and `brief` are open processes.
import { Effect } from "effect";

import { Connection, type Process } from "./kernel/index.ts";
import type { Brief } from "./programs/Brief.ts";
import type { Notes } from "./programs/Notes.ts";

export const wire = (notes: Process.Process<typeof Notes>, brief: Process.Process<typeof Brief>) =>
  Effect.gen(function* () {
    yield* Effect.forkScoped(
      Connection.run({ from: notes, event: "found", to: brief, input: "heard" }),
    );
  });
