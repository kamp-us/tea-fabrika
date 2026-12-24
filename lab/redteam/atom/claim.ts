// How a counterexample is kept. The body returns what really happened. `law` is what the model promises,
// `observed` is what we saw. A normal run pins `observed`, so the suite is green and exact. `SHOW=1` compares with
// `law` instead, so a third person sees each one fail:
//
//   npx vitest run redteam/atom            every counterexample still behaves as reported
//   SHOW=1 npx vitest run redteam/atom     every "BREAKS" test fails, with the law on one side and the fact on the other
import { Effect } from "effect";
import type { Scope } from "effect";
import { KeyValueStore } from "effect/persistence";
import { expect, it } from "vitest";

export const breaks = <A>(
  name: string,
  options: { readonly law: A; readonly observed: A; readonly body: () => Effect.Effect<A, unknown, never> },
): void => {
  it(`BREAKS ${name}`, async () => {
    const actual = await Effect.runPromise(options.body());
    expect(actual).toEqual(process.env["SHOW"] === undefined ? options.observed : options.law);
  });
};

/** A claim of the builder that we could not break. */
export const holds = <A>(name: string, options: { readonly law: A; readonly body: () => Effect.Effect<A, unknown, never> }): void => {
  it(`HOLDS ${name}`, async () => {
    expect(await Effect.runPromise(options.body())).toEqual(options.law);
  });
};

/** A store over a Map that outlives every process. `before` runs before each write lands, `after` once it has. */
export const makeDisk = () => {
  const bytes = new Map<string, string>();
  const disk = {
    bytes,
    before: (_key: string): Effect.Effect<void, KeyValueStore.KeyValueStoreError> => Effect.void,
    after: (_key: string): Effect.Effect<void, KeyValueStore.KeyValueStoreError> => Effect.void,
    store: undefined as unknown as KeyValueStore.KeyValueStore,
  };
  disk.store = KeyValueStore.makeStringOnly({
    get: (key) => Effect.sync(() => bytes.get(key)),
    set: (key, value) =>
      Effect.suspend(() => disk.before(key)).pipe(
        Effect.andThen(Effect.sync(() => void bytes.set(key, value))),
        Effect.andThen(Effect.suspend(() => disk.after(key))),
      ),
    remove: (key) => Effect.sync(() => void bytes.delete(key)),
    clear: Effect.sync(() => bytes.clear()),
    size: Effect.sync(() => bytes.size),
    keys: Effect.sync(() => [...bytes.keys()]),
  });
  return disk;
};
export type Disk = ReturnType<typeof makeDisk>;

/** One life: whatever the body opens is dropped at the end. The disk stays. */
export const life = <A, E>(disk: Disk, body: Effect.Effect<A, E, KeyValueStore.KeyValueStore | Scope.Scope>): Effect.Effect<A, E> =>
  body.pipe(Effect.scoped, Effect.provideService(KeyValueStore.KeyValueStore, disk.store));

export const storeError = (method: string) => new KeyValueStore.KeyValueStoreError({ method, message: "disk is busy" });

/** Let every ready fiber and scheduled task run. */
export const rest = (millis = 10) => Effect.sleep(millis);
