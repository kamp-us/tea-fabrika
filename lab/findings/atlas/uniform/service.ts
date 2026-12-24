import { Effect, Schema } from "effect";
import { Process, Program, State } from "../../../contenders/service/kernel/index.ts";
import type { Model } from "./model.ts";
import { serviceStore } from "./stores.ts";

const events = { bumped: Schema.Struct({ n: Schema.Int }) };
const talk = Program.make("bench", { inputs: {}, events });
const count = State.make("count", { schema: Schema.Int, defaultValue: () => 0 });
export const model: Model = {
  name: "service",
  memory: true,
  state: (name, schema, initial) => {
    const made = State.make(name, { schema: schema as any, defaultValue: () => initial as any });
    return { name, get: made as any, set: (value) => made.set(value as any) as any };
  },
  say: (n) => talk.say("bumped", { n }),
  bump: Effect.flatMap(count.modify((n) => [n + 1, n + 1]), (n) => talk.say("bumped", { n })) as any,
  total: count as any,
  life: (home, inputs, use) =>
    Effect.gen(function* () {
      const Bench = Program.make("bench", { inputs: Object.fromEntries(Object.keys(inputs).map((name) => [name, Schema.Struct({})])), events, error: Schema.Unknown as any });
      const process = yield* Process.make(
        Program.implement(Bench, { inputs: Object.fromEntries(Object.entries(inputs).map(([name, body]) => [name, () => Effect.asVoid(body)])) as any }),
        "p",
      );
      return yield* use({ send: (input, id) => process.call(input, {}, { id }) as any });
    }).pipe(Effect.scoped, Effect.provide(serviceStore(home))) as any,
};
