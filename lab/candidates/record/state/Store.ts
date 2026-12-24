/**
 * What a journal needs from storage, whole:
 *
 * 1. `append` keeps one record at a place the writer names, all of it or none of it, and answers `false` when that
 *    place is taken or that id was used. When it answers `true`, the record is durable.
 * 2. `read` gives the records after a place, in order, with none left out. `find` gives the record with an id.
 * 3. A snapshot is a cache. It may be lost or old at any time, and nothing may be lost with it.
 *
 * `laws.ts` holds a store to these: run it against a new one.
 */
import { Context, Effect, Layer, Schema } from "effect";

export class StoreError extends Schema.TaggedError<StoreError>()("StoreError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

export interface Entry {
  readonly seq: number;
  readonly id: string | undefined;
  readonly text: string;
}

export class Store extends Context.Service<
  Store,
  {
    readonly append: (journal: string, entry: Entry) => Effect.Effect<boolean, StoreError>;
    readonly read: (journal: string, after: number, limit: number) => Effect.Effect<ReadonlyArray<string>, StoreError>;
    readonly find: (journal: string, id: string) => Effect.Effect<string | undefined, StoreError>;
    readonly loadSnapshot: (journal: string) => Effect.Effect<string | undefined, StoreError>;
    /** Keeps the snapshot, unless one of a later place is there. */
    readonly saveSnapshot: (journal: string, seq: number, text: string) => Effect.Effect<void, StoreError>;
  }
>()("@kalfa/state/Store") {}

/** The bytes of an in-memory store. Keep the value and drop the rest to model a crash. */
export class Disk {
  readonly records = new Map<string, { readonly texts: Array<string>; readonly ids: Map<string, string> }>();
  readonly snapshots = new Map<string, { readonly seq: number; readonly text: string }>();
}

export const makeMemory = (disk: Disk = new Disk()): Store["Service"] =>
  Store.of({
    append: (journal, { seq, id, text }) =>
      Effect.sync(() => {
        let held = disk.records.get(journal);
        if (held === undefined) disk.records.set(journal, (held = { texts: [], ids: new Map() }));
        if (held.texts.length !== seq - 1 || (id !== undefined && held.ids.has(id))) return false;
        held.texts.push(text);
        if (id !== undefined) held.ids.set(id, text);
        return true;
      }),
    read: (journal, after, limit) => Effect.sync(() => disk.records.get(journal)?.texts.slice(after, after + limit) ?? []),
    find: (journal, id) => Effect.sync(() => disk.records.get(journal)?.ids.get(id)),
    loadSnapshot: (journal) => Effect.sync(() => disk.snapshots.get(journal)?.text),
    saveSnapshot: (journal, seq, text) =>
      Effect.sync(() => {
        if ((disk.snapshots.get(journal)?.seq ?? 0) < seq) disk.snapshots.set(journal, { seq, text });
      }),
  });

export const layerMemory: Layer.Layer<Store> = Layer.sync(Store, () => makeMemory());
