import { Effect, Schema } from "effect";
import { Cell, Process, Program } from "../../../contenders/tx/kernel/index.ts";
import type { Model } from "./model.ts";
import { keyValue } from "./stores.ts";

const Bumped = Schema.TaggedStruct("bumped", { n: Schema.Int });
const count = Cell.make("count", { schema: Schema.Int, initial: 0 });
export const model: Model = {
  name: "tx",
  memory: true,
  state: (name, schema, initial) => {
    const cell = Cell.make(name, { schema, initial });
    return { name, get: Cell.get(cell), set: (value) => Cell.set(cell, value) };
  },
  say: (n) => Process.say(Bumped, { n }),
  bump: Effect.flatMap(Cell.modify(count, (n) => [n + 1, n + 1]), (n) => Process.say(Bumped, { n })),
  total: Cell.get(count),
  life: (home, inputs, use) =>
    Effect.gen(function* () {
      const program = Program.make("bench", {
        inputs: Object.fromEntries(Object.entries(inputs).map(([name, body]) => [name, Program.input(Schema.Struct({}), () => Effect.asVoid(body))])),
      });
      const process = yield* Process.open(program, "p");
      return yield* use({ send: (input, id) => process.send(input as never, {} as never, { id }) as any });
    }).pipe(Effect.scoped, Effect.provide(keyValue(home))) as any,
};
