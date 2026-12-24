import { Effect, Layer, Schema } from "effect";
import { engine, program, state, step } from "../../../contenders/workflow/kernel.ts";
import type { Model } from "./model.ts";

const events = { bumped: Schema.Struct({ n: Schema.Number }) };
const talk = program("bench", { inputs: {}, events });
const count = state("count", Schema.Number, () => 0);
export const model: Model = {
  name: "workflow",
  memory: false,
  state: (name, schema, initial) => {
    const made = state(name, schema, () => initial);
    return { name, get: made.get, set: made.set };
  },
  say: (n) => talk.say("bumped", { n }),
  bump: Effect.flatMap(count.update((n) => n + 1), (n) => talk.say("bumped", { n })),
  total: count.get,
  life: (home, inputs, use) => {
    if (home.kind !== "sqlite") throw new Error("workflow has no memory home with transactions");
    const bench = program("bench", { inputs: Object.fromEntries(Object.keys(inputs).map((name) => [name, Schema.Struct({})])), events });
    const live = bench.toLayer(
      Object.fromEntries(
        Object.entries(inputs).map(([name, body]) => [name, () => step(name, Effect.asVoid(body) as Effect.Effect<void, any, any>, { error: Schema.Unknown as any }).pipe(Effect.orDie) as any]),
      ),
    );
    return use({ send: (input, id) => bench.send("p", id, input, {}) as any }).pipe(
      Effect.provide(live.pipe(Layer.provideMerge(engine(home.file, 100))) as any),
    ) as any;
  },
};
