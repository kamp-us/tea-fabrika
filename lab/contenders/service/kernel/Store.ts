/**
 * The store: one append-only log of text records per name. It is all the durability the kernel asks for.
 *
 * The one promise an implementation makes: `append` adds the whole record or nothing.
 */
import { Context, Deferred, Effect, Layer, Schema } from "effect";

/** The store could not do what was asked. */
export class StoreError extends Schema.TaggedError<StoreError>()("StoreError", {
  cause: Schema.Defect(),
}) {}

export class Store extends Context.Service<
  Store,
  {
    /** Adds one record at the end of a log, whole or not at all. */
    readonly append: (log: string, record: string) => Effect.Effect<void, StoreError>;
    /** The records of a log from an index on. */
    readonly read: (log: string, from: number) => Effect.Effect<ReadonlyArray<string>, StoreError>;
    /** Returns once the log holds more than `length` records. */
    readonly wait: (log: string, length: number) => Effect.Effect<void>;
  }
>()("lab/service/Store") {}

/** The bytes of a memory store. A test keeps it across a restart and drops everything else. */
export type Disk = Map<string, Array<string>>;

export const makeDisk = (): Disk => new Map();

/** A store in memory, over a disk the caller keeps. */
export const layerMemory = (disk: Disk): Layer.Layer<Store> => {
  const waiting = new Map<string, Set<Deferred.Deferred<void>>>();
  const records = (log: string) => disk.get(log) ?? [];
  return Layer.succeed(
    Store,
    Store.of({
      append: (log, record) =>
        Effect.sync(() => {
          disk.set(log, [...records(log), record]);
          for (const each of waiting.get(log) ?? []) Deferred.doneUnsafe(each, Effect.void);
          waiting.delete(log);
        }),
      read: (log, from) => Effect.sync(() => records(log).slice(from)),
      wait: (log, length) =>
        Effect.suspend(() => {
          if (records(log).length > length) return Effect.void;
          const deferred = Deferred.makeUnsafe<void>();
          waiting.set(log, (waiting.get(log) ?? new Set()).add(deferred));
          return Deferred.await(deferred);
        }),
    }),
  );
};
