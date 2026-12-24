// A store whose bytes outlive every process: one Map that the test keeps, and a KeyValueStore over it.
// `failAt` makes the n-th storage write die, to play a crash at that storage call.
import { Effect, Layer } from "effect";
import { KeyValueStore } from "effect/persistence";

export interface Disk {
  readonly bytes: Map<string, string>;
  writes: number;
  failAt: number | undefined;
  readonly layer: Layer.Layer<KeyValueStore.KeyValueStore>;
}

export const makeDisk = (): Disk => {
  const bytes = new Map<string, string>();
  const disk: Disk = {
    bytes,
    writes: 0,
    failAt: undefined,
    layer: Layer.succeed(
      KeyValueStore.KeyValueStore,
      KeyValueStore.makeStringOnly({
        get: (key) => Effect.sync(() => bytes.get(key)),
        set: (key, value) =>
          Effect.suspend(() => {
            disk.writes++;
            if (disk.failAt !== undefined && disk.writes === disk.failAt) return Effect.die("crash at storage write");
            bytes.set(key, value);
            return Effect.void;
          }),
        remove: (key) => Effect.sync(() => void bytes.delete(key)),
        clear: Effect.sync(() => bytes.clear()),
        size: Effect.sync(() => bytes.size),
        keys: Effect.sync(() => [...bytes.keys()]),
      }),
    ),
  };
  return disk;
};

/** Run one life of a process: open it, use it, then drop all memory (the scope closes). The disk stays. */
export const life = <A, E>(disk: Disk, body: Effect.Effect<A, E, KeyValueStore.KeyValueStore | import("effect").Scope.Scope>) =>
  body.pipe(Effect.scoped, Effect.provide(disk.layer));

/** Every event that was ever said, read from the bytes alone. */
export const eventsOnDisk = (disk: Disk): Array<{ readonly _tag: string } & Record<string, unknown>> =>
  [...disk.bytes.entries()]
    .filter(([key]) => key.includes("/step/"))
    .map(([key, raw]) => [Number(key.split("/").at(-1)), JSON.parse(raw).events] as const)
    .sort((left, right) => left[0] - right[0])
    .flatMap(([, events]) => events);
