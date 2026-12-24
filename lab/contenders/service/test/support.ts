/** Test tools: a store that dies at a chosen call, and a way to run one "machine life" over a kept disk. */
import { Effect, Layer } from "effect";

import { Store } from "../kernel/index.ts";

export class Killed extends Error {
  readonly _tag = "Killed";
}

/**
 * A memory store that kills the machine at its `at`-th call (from 1). "before" loses the call. "after" does the call
 * and loses the answer. Once dead, every later call dies too. `calls` counts what was asked.
 */
export const layerKillable = (
  disk: Store.Disk,
  plan: { readonly at: number; readonly when: "before" | "after" } | undefined,
  count: { calls: number } = { calls: 0 },
): Layer.Layer<Store.Store> =>
  Layer.effect(
    Store.Store,
    Effect.gen(function* () {
      const inner = yield* Store.Store;
      let dead = false;
      const guard = <A, E>(call: Effect.Effect<A, E>): Effect.Effect<A, E> =>
        Effect.suspend(() => {
          if (dead) return Effect.die(new Killed());
          count.calls++;
          if (plan === undefined || count.calls !== plan.at) return call;
          dead = true;
          return plan.when === "before" ? Effect.die(new Killed()) : Effect.andThen(call, Effect.die(new Killed()));
        });
      return Store.Store.of({
        append: (log, record) => guard(inner.append(log, record)),
        read: (log, from) => guard(inner.read(log, from)),
        wait: inner.wait,
      });
    }),
  ).pipe(Layer.provide(Store.layerMemory(disk)));

/** One life of the machine: everything in `body` runs over the disk, and all memory is dropped when it ends. */
export const life = <A, E>(
  disk: Store.Disk,
  body: Effect.Effect<A, E, Store.Store | import("effect").Scope.Scope>,
  layer: Layer.Layer<Store.Store> = Store.layerMemory(disk),
): Effect.Effect<A, E> => Effect.scoped(body).pipe(Effect.provide(layer));
