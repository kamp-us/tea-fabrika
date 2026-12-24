/**
 * A stranger's library: at most `limit` uses in each `window`. Written against the prototype's public surface only.
 * Two doors: `take` for the middle of a handler, and `guard` to wrap a whole input, which can also say `limited`.
 */
import { Clock, Duration, Effect, Schema } from "effect";
import { Program, State, type Step } from "../../../contenders/ideal/kalfa/index.ts";

export class Limited extends Schema.TaggedClass<Limited>()("limited", { retryAt: Schema.Number }) {}

export interface RateLimit {
  readonly limit: number;
  readonly window: Duration.Duration;
  readonly used: State.State<{ readonly since: number; readonly count: number }>;
}

export const make = (name: string, options: { readonly limit: number; readonly window: Duration.Input }): RateLimit => ({
  limit: options.limit,
  window: Duration.fromInputUnsafe(options.window),
  used: State.make(`RateLimit/${name}`, {
    schema: Schema.Struct({ since: Schema.Number, count: Schema.Int }),
    initial: { since: 0, count: 0 },
  }),
});

/** Takes one use. Gives back `undefined` when there was one, or the event to say when there was none. */
export const take = Effect.fnUntraced(function* (self: RateLimit) {
  const now = yield* Clock.currentTimeMillis;
  const used = yield* State.get(self.used);
  const window = Duration.toMillis(self.window);
  const current = now >= used.since + window ? { since: now, count: 0 } : used;
  if (current.count >= self.limit) return new Limited({ retryAt: current.since + window });
  yield* State.set(self.used, { ...current, count: current.count + 1 });
  return undefined;
});

/** Wraps one input. The wrapped input may also say `limited`, and its type says so. */
export const guard = <P extends Schema.Codec<any, any>, Says extends Program.Event, E, R>(
  self: RateLimit,
  input: Program.Input<P, Says, E, R>,
): Program.Input<P, Says | typeof Limited, E, R | Step.Reads | Step.Writes> => ({
  ...input,
  says: [...input.says, Limited],
  handler: (payload) =>
    Effect.flatMap(take(self), (refused) =>
      refused === undefined ? (input.handler(payload) as Effect.Effect<any, E, R>) : Effect.succeed(refused as any),
    ),
});
