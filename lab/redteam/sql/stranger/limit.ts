/** A rate limit for one key: at most `most` in each `window`. Public surface only. */
import { Clock, Duration, Effect, Schema } from "effect";

import { Cell } from "../../../contenders/sql/kernel.ts";

export const make = (name: string, options: { readonly most: number; readonly window: Duration.Input }) => {
  const window = Duration.toMillis(Duration.fromInputUnsafe(options.window));
  return {
    /** Counts one use. Answers false when the key has none left. */
    take: (key: string) =>
      Effect.gen(function* () {
        const uses = Cell.make(`limit/${name}/${key}`, Schema.Array(Schema.Number), { initial: [] });
        const now = yield* Clock.currentTimeMillis;
        const recent = (yield* Cell.get(uses)).filter((at) => at > now - window);
        if (recent.length >= options.most) return false;
        yield* Cell.set(uses, [...recent, now]);
        return true;
      }),
  };
};
