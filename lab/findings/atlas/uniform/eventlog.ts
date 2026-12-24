import { Effect, Layer, Schema } from "effect";
import { layerDisk, layerSql } from "../../../contenders/eventlog/journals.ts";
import { emit, event, fold, program, read, spawn, step } from "../../../contenders/eventlog/kernel.ts";
import type { Model } from "./model.ts";
import { sqlite } from "./stores.ts";

const Bumped = event("bench/bumped", Schema.Struct({ n: Schema.Number }));
const Said = event("bench/said", Schema.Struct({ n: Schema.Number }));
const count = fold("bench/count", 0).on(Bumped, (_, { n }) => n);
export const model: Model = {
  name: "eventlog",
  memory: true,
  // A state you can just set is not how this model is meant to be used: it becomes one event and a fold of the last.
  state: (name, schema, initial) => {
    const Set = event(`${name}/set`, Schema.Struct({ value: schema }) as any) as any;
    const last = fold<any>(name, initial).on(Set, (_: unknown, payload: any) => payload.value);
    return { name, get: read(last), set: (value) => emit(Set({ value })) };
  },
  say: (n) => emit(Said({ n })),
  bump: Effect.flatMap(read(count), (n) => emit(Bumped({ n: n + 1 }))),
  total: read(count),
  life: (home, inputs, use) =>
    Effect.gen(function* () {
      const process = yield* spawn(
        program("bench", Object.fromEntries(Object.entries(inputs).map(([name, body]) => [name, step(Schema.Struct({}), () => Effect.asVoid(body))]))),
        "p",
      );
      return yield* use({ send: (input, id) => process.send(input, {}, id) as any });
    }).pipe(Effect.provide(home.kind === "memory" ? layerDisk({ lines: home.bytes, calls: 0 }) : layerSql.pipe(Layer.provide(sqlite(home.file))))) as any,
};
