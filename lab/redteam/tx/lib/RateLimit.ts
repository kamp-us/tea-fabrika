/** A rate limit that survives a restart, as a stranger would write it. It imports the public surface only. */
import { Clock, Duration, Effect, Schema } from "effect";
import { Cell } from "../../../contenders/tx/kernel/index.ts";

export class TooMany extends Schema.TaggedError<TooMany>()("TooMany", { retryAt: Schema.Number }) {}

export const make = (name: string, options: { readonly limit: number; readonly window: Duration.Input }) => {
  const taken = Cell.make(`${name}/taken`, { schema: Schema.Array(Schema.Number), initial: [] });
  const window = Duration.toMillis(options.window);
  const take = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const recent = (yield* Cell.get(taken)).filter((at) => at > now - window);
    if (recent.length >= options.limit) return yield* new TooMany({ retryAt: recent[0]! + window });
    yield* Cell.set(taken, [...recent, now]);
  });
  return { cell: Cell.readonly(taken), take };
};
