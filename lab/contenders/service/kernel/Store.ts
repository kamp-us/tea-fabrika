/**
 * The store: one append-only log of text records per name. It is all the durability the kernel asks for.
 *
 * The one promise an implementation makes: `append` adds the whole record or nothing.
 */
import * as Fs from "node:fs";
import * as Path from "node:path";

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

/** Makes a store from its two real calls. `wait` is kept in this OS process: an append here wakes the waiters here. */
export const make = (raw: Pick<Store["Service"], "append" | "read">): Store["Service"] => {
  const waiting = new Map<string, Set<Deferred.Deferred<void>>>();
  return Store.of({
    append: (log, record) =>
      Effect.tap(raw.append(log, record), () =>
        Effect.sync(() => {
          for (const each of waiting.get(log) ?? []) Deferred.doneUnsafe(each, Effect.void);
          waiting.delete(log);
        }),
      ),
    read: raw.read,
    wait: (log, length) =>
      Effect.flatMap(Effect.orDie(raw.read(log, length)), (more) => {
        if (more.length > 0) return Effect.void;
        const deferred = Deferred.makeUnsafe<void>();
        waiting.set(log, (waiting.get(log) ?? new Set()).add(deferred));
        return Deferred.await(deferred);
      }),
  });
};

/** The bytes of a memory store. A test keeps it across a restart and drops everything else. */
export type Disk = Map<string, Array<string>>;

export const makeDisk = (): Disk => new Map();

/** A store in memory, over a disk the caller keeps. */
export const layerMemory = (disk: Disk): Layer.Layer<Store> =>
  Layer.sync(Store, () =>
    make({
      append: (log, record) => Effect.sync(() => void disk.set(log, [...(disk.get(log) ?? []), record])),
      read: (log, from) => Effect.sync(() => (disk.get(log) ?? []).slice(from)),
    }),
  );

/**
 * A store in a folder: one file per log, one line per record. A record is whole once its newline is on disk. A last
 * line with no newline is a write the machine died in: it is not read, and the next append cuts it off first.
 */
export const layerFile = (folder: string): Layer.Layer<Store> =>
  Layer.sync(Store, () => {
    const file = (log: string) => Path.join(folder, `${encodeURIComponent(log)}.jsonl`);
    const whole = (log: string): string => {
      const text = Fs.existsSync(file(log)) ? Fs.readFileSync(file(log), "utf8") : "";
      return text.slice(0, text.lastIndexOf("\n") + 1);
    };
    const attempt = <A>(run: () => A) => Effect.try({ try: run, catch: (cause) => new StoreError({ cause }) });
    return make({
      append: (log, record) =>
        attempt(() => {
          Fs.mkdirSync(folder, { recursive: true });
          const kept = whole(log);
          if (Fs.existsSync(file(log)) && Fs.statSync(file(log)).size !== Buffer.byteLength(kept))
            Fs.truncateSync(file(log), Buffer.byteLength(kept));
          Fs.appendFileSync(file(log), `${record}\n`);
        }),
      read: (log, from) => attempt(() => whole(log).split("\n").slice(0, -1).slice(from)),
    });
  });
