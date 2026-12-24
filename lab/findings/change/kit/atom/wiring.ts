// The connections between the running processes. `notes` and `brief` are open processes.
import { Effect } from "effect";

import * as Process from "./kernel.ts";
import type { Brief } from "./programs/brief.ts";
import type { Notes } from "./programs/notes.ts";

type Open<P> =
  P extends Process.Program<infer Events, infer Inputs> ? Process.Process<Events, Inputs> : never;

export const wire = (notes: Open<typeof Notes>, brief: Open<typeof Brief>) =>
  Effect.gen(function* () {
    yield* Process.connect(notes, "found", brief, "heard");
  });
