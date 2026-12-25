/** A small program made to hurt a door: odd fields, changed types, a dying handler, and a middleware that refuses. */
import { Context, Effect, Schema } from "effect";
import { Rpc, RpcGroup, RpcMiddleware } from "effect/rpc";

import { Program, State } from "../../candidate2/kalfa.ts";

export class Odd extends Schema.TaggedError<Odd>()("Odd", {
  message: Schema.String,
  name: Schema.String,
  stack: Schema.String,
  cause: Schema.String,
  plain: Schema.String,
}) {}
export class Denied extends Schema.TaggedError<Denied>()("Denied", { why: Schema.String }) {}
export class Guard extends RpcMiddleware.Service<Guard>()("Guard", { error: Denied }) {}

export const Probe = Program.make("probe", {
  inputs: RpcGroup.make(
    Rpc.make("say", { payload: { text: Schema.String }, success: Schema.Int }),
    Rpc.make("odd", { success: Schema.Int, error: Odd }),
    Rpc.make("die", { success: Schema.Int }),
    Rpc.make("nothing"),
    Rpc.make("until", { payload: { at: Schema.DateFromString }, success: Schema.String }),
    Rpc.make("measure", { payload: { size: Schema.Number }, success: Schema.Number }),
  ).merge(RpcGroup.make(Rpc.make("locked", { success: Schema.Int, error: Odd })).middleware(Guard)),
  reads: RpcGroup.make(
    Rpc.make("said", { success: Schema.Array(Schema.String) }),
    Rpc.make("year", { payload: { at: Schema.DateFromString }, success: Schema.Int }),
    Rpc.make("dies", { success: Schema.Int }),
  ),
  events: { spoke: Schema.Struct({ text: Schema.String }) },
});

export const ProbeLive = Probe.toLayer(
  Effect.gen(function* () {
    const texts = yield* State.make("texts", {
      schema: Schema.Array(Schema.String),
      defaultValue: () => [],
    });
    const odd = () =>
      Effect.fail(new Odd({ message: "m", name: "n", stack: "s", cause: "c", plain: "p" }));
    return {
      middleware: Context.make(
        Guard,
        Guard.of(() => Effect.fail(new Denied({ why: "shut" }))),
      ),
      outputs: {},
      reads: {
        said: () => State.get(texts),
        year: ({ at }) => Effect.succeed(at.getUTCFullYear()),
        dies: () => Effect.die(new Error("a bug in a question")),
      },
      inputs: {
        say: Effect.fnUntraced(function* ({ text }) {
          yield* State.update(texts, (all) => [...all, text]);
          yield* Probe.emit("spoke", { text });
          return (yield* State.get(texts)).length;
        }),
        odd,
        die: () => Effect.die(new Error("a bug in a handler")),
        nothing: () => Effect.void,
        until: ({ at }) => Effect.succeed(at.toISOString()),
        measure: ({ size }) => Effect.succeed(size),
        locked: odd,
      },
    };
  }),
);
