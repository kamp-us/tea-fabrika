/**
 * One small library, a count, written three ways. Each way is a different answer to "what does a library need to keep
 * durable state".
 */
import { readFileSync, writeFileSync } from "node:fs";

import { Effect, Option, Schema } from "effect";
import { KeyValueStore } from "effect/persistence";

/**
 * By Effect's `KeyValueStore`: the library knows Effect and nothing of Kalfa. It is the shape of Effect's own
 * `Persistence.layerKvs`, `PersistedCache` and `RateLimiter` stores.
 */
export const onKeyValueStore = (kv: KeyValueStore.KeyValueStore) => {
  const store = KeyValueStore.toSchemaStore(kv, Schema.Int);
  const count = Effect.orDie(
    Effect.map(
      store.get("count"),
      Option.getOrElse(() => 0),
    ),
  );
  return { bump: Effect.flatMap(count, (n) => Effect.orDie(store.set("count", n + 1))), count };
};

/**
 * By a slice, as `@kampus/tea` does it (`liftSlice`): the library is a schema and pure functions over its own value.
 * It keeps nothing. The author makes the state and applies the function.
 */
export const Pure = { Slice: Schema.Int, empty: () => 0, bump: (n: number) => n + 1 };

/** A durable `KeyValueStore` that is not the kernel's: one JSON file. The control for "kept with the step". */
export const fileStore = (path: string) => {
  const read = (): Record<string, string> => {
    try {
      return JSON.parse(readFileSync(path, "utf8"));
    } catch {
      return {};
    }
  };
  const write = (all: Record<string, string>) => writeFileSync(path, JSON.stringify(all));
  return KeyValueStore.makeStringOnly({
    get: (key) => Effect.sync(() => read()[key]),
    set: (key, value) => Effect.sync(() => write({ ...read(), [key]: value })),
    remove: (key) =>
      Effect.sync(() =>
        write(Object.fromEntries(Object.entries(read()).filter(([k]) => k !== key))),
      ),
    clear: Effect.sync(() => write({})),
    size: Effect.sync(() => Object.keys(read()).length),
    keys: Effect.sync(() => Object.keys(read())),
  });
};
