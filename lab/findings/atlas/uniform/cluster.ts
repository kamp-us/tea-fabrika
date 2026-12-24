import { Effect, Layer, Schema } from "effect";
import { ClusterSchema, Entity } from "effect/cluster";
import { Rpc } from "effect/rpc";
import { event, inProcess, layer, state } from "../../../contenders/cluster/kernel.ts";
import type { Model } from "./model.ts";

const bumped = event("bumped", Schema.Struct({ n: Schema.Int }));
const count = state("count", { schema: Schema.Int, defaultValue: () => 0 });
export const model: Model = {
  name: "cluster",
  memory: false,
  state: (name, schema, initial) => {
    const made = state(name, { schema, defaultValue: () => initial });
    return { name, get: made.get, set: made.set };
  },
  say: (n) => bumped.say({ n }),
  bump: Effect.flatMap(count.update((n) => n + 1), (n) => bumped.say({ n })),
  total: count.get,
  life: (home, inputs, use) => {
    if (home.kind !== "sqlite") throw new Error("cluster has no memory home with transactions");
    const Bench = Entity.make(
      "Bench",
      Object.keys(inputs).map((name) =>
        Rpc.make(name, { payload: { key: Schema.String }, error: Schema.Unknown, primaryKey: (p: { key: string }) => p.key }),
      ) as any,
    )
      .annotateRpcs(ClusterSchema.Persisted, true)
      .annotateRpcs(ClusterSchema.WithTransaction, true);
    const live = (Bench as any).toLayer(Object.fromEntries(Object.entries(inputs).map(([name, body]) => [name, () => Effect.asVoid(body)]))).pipe(inProcess);
    return Effect.gen(function* () {
      const client = (yield* Bench.client)("p") as any;
      return yield* use({ send: (input, id) => client[input]({ key: id }) });
    }).pipe(
      // 100 ms is what the builder's own tests use. Upstream's default poll is 10 s.
      Effect.provide(live.pipe(Layer.provideMerge(layer({ filename: home.file, shardingConfig: { entityMessagePollInterval: "100 millis", entityTerminationTimeout: "1 second" } })))),
    ) as any;
  },
};
