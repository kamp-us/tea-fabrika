import { Effect } from "effect";

import { Build } from "./Build.ts";
import { Work } from "./turn.ts";

// A counterexample. The public ports still fit if a fix never reports a result.
export const silent = Build.toLayer(
  Effect.gen(function* () {
    const attempt = yield* Work;
    return Build.of((flags, publish) =>
      Effect.gen(function* () {
        publish(yield* attempt({ ...flags, notes: null }));
        return { fix: () => Effect.void };
      }),
    );
  }),
);
