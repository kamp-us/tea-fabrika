// The connections between the running processes. `notes` and `brief` are open processes.
import { Effect } from "effect";

import { Process } from "./kalfa/index.ts";
import type { Brief } from "./programs/Brief.ts";
import type { Notes } from "./programs/Notes.ts";

export const wire = (
  notes: Process.Process<(typeof Notes)["inputs"]>,
  brief: Process.Process<(typeof Brief)["inputs"]>,
) =>
  Effect.gen(function* () {
    yield* Process.connect(notes, brief, { found: "heard" });
  });
