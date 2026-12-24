import { Effect, Schema } from "effect";
import { Cell, Process, Program, say } from "../../../contenders/sql/kernel.ts";
import type { Model } from "./model.ts";

const Bumped = Program.event("bumped", { n: Schema.Int });
const count = Cell.make("count", Schema.Int, { initial: 0 });
export const model: Model = {
  name: "sql",
  memory: false,
  state: (name, schema, initial) => {
    const cell = Cell.make(name, schema, { initial });
    return { name, get: Cell.get(cell), set: (value) => Cell.set(cell, value as any) };
  },
  say: (n) => say(Bumped, { n }),
  bump: Effect.flatMap(Cell.update(count, (n) => n + 1), (n) => say(Bumped, { n })),
  total: Cell.get(count),
  life: (home, inputs, use) => {
    if (home.kind !== "sqlite") throw new Error("sql keeps everything in a file");
    return Effect.gen(function* () {
      const process = yield* Process.open(
        Program.make("bench", {
          inputs: Object.fromEntries(Object.entries(inputs).map(([name, body]) => [name, Program.input(Schema.Struct({}), function* () { yield* body as Effect.Effect<unknown, any, never>; })])),
        }),
        { filename: home.file },
      );
      return yield* use({ send: (input, id) => process.send({ id, input, payload: {} } as any) as any });
    }).pipe(Effect.scoped) as any;
  },
};
