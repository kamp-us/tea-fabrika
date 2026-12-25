/** Type-level checks for the combined page. `tsc --noEmit -p findings/v1` checks this file. */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import { Program, State } from "../author/kalfa.ts";

const Pad = Program.make("pad", {
  inputs: RpcGroup.make(
    Rpc.make("add", { payload: { text: Schema.String }, success: Schema.Int }),
    Rpc.make("drop", { payload: { at: Schema.Int } }),
  ),
  outputs: { size: Schema.Int },
});

// With `of` around the returned object, a handler's payload has its type from the declaration. No annotation.
export const withOf = Pad.toLayer(
  Effect.gen(function* () {
    const lines = yield* State.make("lines", {
      schema: Schema.Array(Schema.String),
      defaultValue: () => [],
    });
    return Pad.of({
      outputs: { size: Effect.map(State.get(lines), (all) => all.length) },
      inputs: {
        add: ({ text }) => State.modify(lines, (all) => [all.length + 1, [...all, text]]),
        drop: ({ at }) => State.update(lines, (all) => all.filter((_, index) => index !== at)),
      },
    });
  }),
);

// Without it too: a handler written as an arrow gets its payload's type from the declaration, through the generator's return.
export const without = Pad.toLayer(
  Effect.gen(function* () {
    const lines = yield* State.make("lines", {
      schema: Schema.Array(Schema.String),
      defaultValue: () => [],
    });
    return {
      outputs: { size: Effect.map(State.get(lines), (all) => all.length) },
      inputs: {
        add: ({ text }) => State.modify(lines, (all) => [all.length + 1, [...all, text]]),
        drop: ({ at }) => State.update(lines, (all) => all.filter((_, index) => index !== at)),
      },
    };
  }),
);

// So does a handler written with `Effect.fnUntraced(function* ...)`. No handler needs its payload typed by hand.
export const generator = Pad.toLayer(
  Effect.gen(function* () {
    const lines = yield* State.make("lines", {
      schema: Schema.Array(Schema.String),
      defaultValue: () => [],
    });
    return {
      outputs: { size: Effect.map(State.get(lines), (all) => all.length) },
      inputs: {
        add: Effect.fnUntraced(function* ({ text }) {
          return yield* State.modify(lines, (all) => [all.length + 1, [...all, text]]);
        }),
        drop: ({ at }) => State.update(lines, (all) => all.filter((_, index) => index !== at)),
      },
    };
  }),
);

// Q5. A write from an output, where no step runs. With a state of the kernel it does not compile.
export const fromRead = Pad.toLayer(
  // @ts-expect-error
  Effect.gen(function* () {
    const lines = yield* State.make("lines", {
      schema: Schema.Array(Schema.String),
      defaultValue: () => [],
    });
    return {
      outputs: {
        size: Effect.as(
          State.update(lines, (all) => [...all, "x"]),
          1,
        ),
      },
      inputs: {
        add: ({ text }) => State.modify(lines, (all) => [all.length + 1, [...all, text]]),
        drop: ({ at }) => State.update(lines, (all) => all.filter((_, index) => index !== at)),
      },
    };
  }),
);
