/**
 * Library 3, one that needs outside work: a saved answer for each key, asked for once and kept for a time. The program
 * says what to do when the answer is there (`then`), as a step: there is no way to hand the value back to the handler.
 */
import { Duration, Effect, Schema } from "effect";
import { Command, type Program } from "../../../candidates/record/program/index.ts";
import { State, Step } from "../../../candidates/record/state/index.ts";

export const make = <const Name extends string, A, Needs, Said extends Program.Said<{ readonly _tag: string }>, R>(
  name: Name,
  options: {
    readonly schema: Schema.Codec<A, any>;
    readonly keep: Duration.Input;
    readonly lookup: (key: string) => Effect.Effect<A, never, Needs>;
    readonly then: (key: string, value: A) => Effect.Effect<Said, never, R>;
  },
) => {
  const held = State.family(`Lookup/${name}`, { schema: Schema.Struct({ until: Schema.Finite, value: options.schema as Schema.Codec<A, any> }) }).annotate(State.ForwardOnly, true);
  const keep = Duration.toMillis(Duration.fromInputUnsafe(options.keep));
  const ask = Command.make(`Lookup/${name}`, {
    payload: { key: Schema.String },
    success: options.schema as Schema.Codec<A, any>,
    mode: "concurrent",
    run: ({ key }) => options.lookup(key),
    onSuccess: Effect.fnUntraced(function* (value, { key }) {
      const { at } = yield* Step.info;
      yield* State.set(held(key), { until: at + keep, value } as any);
      return yield* options.then(key, value);
    }),
  });
  /** From memory at once, or later through `then`. Two asks for one key while it is on its way are one request. */
  const get = (key: string) =>
    Effect.gen(function* () {
      const { at } = yield* Step.info;
      const last = (yield* State.get(held(key))) as { readonly until: number; readonly value: A } | undefined;
      if (last !== undefined && last.until > at) return yield* options.then(key, last.value);
      if (!(yield* Command.waiting(ask)).some((each) => each.key === key)) yield* Command.request(ask, { key });
      return [] as const;
    });
  return { states: [held] as const, commands: [ask] as const, get };
};
