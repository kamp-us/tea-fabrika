// Throwaway. The whole public handler table, with one private effect.
import { Effect } from "effect";

import { Build } from "./Build.ts";
import { Work } from "./turn.ts";

export const direct = Build.toLayer(
  Effect.gen(function* () {
    const work = yield* Work;
    return Build.of((args, publish) =>
      Effect.gen(function* () {
        const attempt = (notes: string | null) =>
          work({ ...args, notes }).pipe(Effect.map(publish));
        yield* attempt(null);
        return { fix: ({ notes }) => attempt(notes) };
      }),
    );
  }),
);
