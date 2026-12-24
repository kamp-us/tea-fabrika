// The connections between the processes named "notes" and "brief".
import { Effect } from "effect";

import { Connection } from "./kernel/index.ts";
import { Brief } from "./programs/brief.ts";
import { Notes } from "./programs/notes.ts";

export const wire = Effect.gen(function* () {
  yield* Connection.make({
    from: { program: Notes, process: "notes" },
    event: "found",
    to: { program: Brief, process: "brief" },
    input: "heard",
  });
});
