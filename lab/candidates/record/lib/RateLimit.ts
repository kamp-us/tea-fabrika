/** At most so many uses in each window, over restarts too. It needs only the state library. */
import { Duration, Effect, Schema } from "effect";
import { State, Step } from "../state/index.ts";

export class RateLimited extends Schema.TaggedError<RateLimited>()("RateLimited", { limit: Schema.String, retryAt: Schema.Finite }) {}

export interface RateLimit<out Name extends string> {
  readonly name: Name;
  readonly limit: number;
  readonly window: number;
  readonly states: readonly [State.State<`RateLimit/${Name}`, { readonly since: number; readonly count: number }>];
}

export const make = <const Name extends string>(name: Name, options: { readonly limit: number; readonly window: Duration.Input }): RateLimit<Name> => ({
  name,
  limit: options.limit,
  window: Duration.toMillis(Duration.fromInputUnsafe(options.window)),
  states: [
    State.make(`RateLimit/${name}`, {
      schema: Schema.Struct({ since: Schema.Finite, count: Schema.Int }),
      defaultValue: () => ({ since: 0, count: 0 }),
    }).annotate(State.ForwardOnly, true),
  ],
});

/** Counts one use, or fails. A step that fails is not kept, so a refused use is not counted. */
export const take = <Name extends string>(self: RateLimit<Name>): Effect.Effect<void, RateLimited, State.Write<`RateLimit/${Name}`>> =>
  Effect.gen(function* () {
    const { at } = yield* Step.info;
    const last = yield* State.get(self.states[0]);
    // A clock that was far ahead, and was set right, starts a new window.
    const used = Math.abs(at - last.since) < self.window ? last : { since: at, count: 0 };
    // Refused before anything is written, so that a program that catches this has counted nothing.
    if (used.count >= self.limit) return yield* new RateLimited({ limit: self.name, retryAt: used.since + self.window });
    yield* State.set(self.states[0], { since: used.since, count: used.count + 1 });
  }) as any;

/** Puts a limit before a handler. A handler is a function that returns an Effect, so nothing of the kernel is needed. */
export const guard =
  <Name extends string, Payload, A, E, R>(self: RateLimit<Name>, handler: (payload: Payload) => Effect.Effect<A, E, R>) =>
  (payload: Payload): Effect.Effect<A, E | RateLimited, R | State.Write<`RateLimit/${Name}`>> =>
    Effect.andThen(take(self), handler(payload));
