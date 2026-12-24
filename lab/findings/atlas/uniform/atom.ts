import { Effect, Schema } from "effect";
import { Atom } from "effect/reactivity";
import * as Program from "../../../contenders/atom/kernel.ts";
import type { Model } from "./model.ts";
import { keyValue } from "./stores.ts";

const Bumped = Schema.TaggedStruct("bumped", { n: Schema.Int });
const count = Atom.make(0).pipe(Atom.serializable({ key: "count", schema: Schema.Int }));
export const model: Model = {
  name: "atom",
  memory: true,
  state: (name, schema, initial) => {
    const atom = Atom.make(initial as any).pipe(Atom.serializable({ key: name, schema: schema as any })) as any;
    return { name, get: Atom.get(atom) as any, set: (value) => Atom.set(atom, value) };
  },
  say: (n) => Program.say(Bumped.make({ n })),
  bump: Effect.flatMap(Atom.modify(count, (n) => [n + 1, n + 1]), (n) => Program.say(Bumped.make({ n }))),
  total: Atom.get(count),
  life: (home, inputs, use) =>
    Effect.gen(function* () {
      const process = yield* Program.open(
        Program.make("bench", {
          events: Bumped,
          inputs: Object.fromEntries(Object.entries(inputs).map(([name, body]) => [name, Program.input(Schema.Struct({}), () => Effect.asVoid(body))])),
        }),
        "p",
      );
      return yield* use({ send: (input, id) => process.send(input, {}, { id }) as any });
    }).pipe(Effect.scoped, Effect.provide(keyValue(home))) as any,
};
