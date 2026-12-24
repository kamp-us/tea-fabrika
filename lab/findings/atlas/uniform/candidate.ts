import { Effect, Layer, Schema } from "effect";
import { Journal, Process, Program, State } from "../synthesis/kalfa/index.ts";
import * as JournalSql from "../synthesis/kalfa/JournalSql.ts";
import type { Model } from "./model.ts";
import { sqlite } from "./stores.ts";

class Bumped extends Schema.TaggedClass<Bumped>()("bumped", { n: Schema.Int }) {}
const count = State.make("count", { schema: Schema.Int, defaultValue: () => 0 });
/** The candidate lists a program's states, so this collects the ones a test makes. Two of one name are refused, as they should be. */
let listed: Array<State.State<any>> = [];
export const model: Model = {
  name: "candidate",
  memory: true,
  state: (name, schema, initial) => {
    const made = State.make(name, { schema: schema as any, defaultValue: () => initial as any });
    listed.push(made);
    return { name, get: State.get(made) as any, set: (value) => State.set(made, value as any) };
  },
  say: (n) => Program.say(new Bumped({ n })) as any,
  bump: Effect.flatMap(State.modify(count, (n) => [n + 1, n + 1]), (n) => Program.say(new Bumped({ n }))) as any,
  total: State.get(count),
  life: (home, inputs, use) =>
    Effect.gen(function* () {
      const states = [count, ...listed];
      listed = [];
      const process = yield* Process.make(
        Program.make("bench", {
          states,
          inputs: Object.fromEntries(
            Object.entries(inputs).map(([name, body]) => [
              name,
              Program.input({ payload: {}, says: [Bumped] }, function* () {
                yield* body as Effect.Effect<unknown, any, never>;
              }),
            ]),
          ),
        }),
        { id: "p" },
      );
      return yield* use({ send: (input, id) => (process.send as any)[input]({}, { id }) });
    }).pipe(Effect.provide(home.kind === "memory" ? Journal.layerMemory(home.bytes) : JournalSql.layer.pipe(Layer.provide(sqlite(home.file)), Layer.orDie))) as any,
};
