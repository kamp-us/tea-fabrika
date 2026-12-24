import { Effect, Layer, Schema } from "effect";
import { Journal, Process, Program, State } from "../../../contenders/ideal/kalfa/index.ts";
import * as JournalSql from "../../../contenders/ideal/kalfa/JournalSql.ts";
import type { Model } from "./model.ts";
import { sqlite } from "./stores.ts";

class Bumped extends Schema.TaggedClass<Bumped>()("bumped", { n: Schema.Int }) {}
const count = State.make("count", { schema: Schema.Int, initial: 0 });
export const model: Model = {
  name: "ideal",
  memory: true,
  state: (name, schema, initial) => {
    const made = State.make(name, { schema: schema as any, initial: initial as any });
    return { name, get: State.get(made) as any, set: (value) => State.set(made, value as any) };
  },
  // Events are returned here, not said: a body's last value is its event.
  say: (n) => Effect.succeed(new Bumped({ n })),
  bump: Effect.map(State.modify(count, (n) => [n + 1, n + 1]), (n) => new Bumped({ n })),
  total: State.get(count),
  life: (home, inputs, use) =>
    Effect.gen(function* () {
      const process = yield* Process.make(
        Program.make(
          "bench",
          Object.fromEntries(
            Object.entries(inputs).map(([name, body]) => [
              name,
              Program.input({ payload: Schema.Struct({}), says: [Bumped] }, function* () {
                const said = yield* body as Effect.Effect<unknown, any, never>;
                return said instanceof Bumped ? said : [];
              }),
            ]),
          ),
        ),
        { id: "p" },
      );
      return yield* use({ send: (input, id) => (process.send as any)[input]({}, { id }) });
    }).pipe(Effect.provide(home.kind === "memory" ? Journal.layerMemory(home.bytes) : JournalSql.layer.pipe(Layer.provide(sqlite(home.file)), Layer.orDie))) as any,
};
