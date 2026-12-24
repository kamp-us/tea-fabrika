// Probe code for questions 4 and 6: the smallest "durable TxRef" and "persist, then commit"
// that could be written on top of Effect.tx. Throwaway lab code, not a design.
import { Effect, Schema, Semaphore, TxRef } from "effect";

// ---------------------------------------------------------------------------
// A fake disk: an append-only log of write sets, each a map of key -> JSON text.
// ---------------------------------------------------------------------------

export type WriteRecord = Readonly<Record<string, string>>;

export interface Disk {
  log: Array<WriteRecord>;
  /** scheduler turns one write takes */
  latency: number;
  failNext: boolean;
  /** runs after a record is on disk, before `persist` returns: a place for a probe to interfere */
  afterWrite: Effect.Effect<void>;
}

export const makeDisk = (text?: string): Disk => ({
  log: text === undefined ? [] : (JSON.parse(text) as Array<WriteRecord>),
  latency: 2,
  failNext: false,
  afterWrite: Effect.void,
});

export const diskText = (disk: Disk): string => JSON.stringify(disk.log);

export const replay = (disk: Disk): Record<string, string> => Object.assign({}, ...disk.log);

export const persist = (disk: Disk, record: WriteRecord): Effect.Effect<void, "disk failed"> =>
  Effect.gen(function* () {
    const turns = disk.latency; // fixed when the write starts
    for (let i = 0; i < turns; i++) yield* Effect.yieldNow;
    if (disk.failNext) {
      disk.failNext = false;
      return yield* Effect.fail("disk failed" as const);
    }
    disk.log.push(record);
    yield* disk.afterWrite;
  });

// ---------------------------------------------------------------------------
// DurableRef: a TxRef plus the two things TxRef has no place for, a key and a codec.
// TxRef is a plain object with public fields, so a structural subtype is accepted by
// every TxRef function.
// ---------------------------------------------------------------------------

export interface DurableRef<A> extends TxRef.TxRef<A> {
  readonly key: string;
  readonly encode: (value: A) => string;
}

export const isDurableRef = (ref: TxRef.TxRef<any>): ref is DurableRef<any> => "key" in ref && "encode" in ref;

/** Opens the ref named `key`: its value comes from the disk if the disk has one, else `initial`. */
export const open = <A, E>(disk: Disk, key: string, schema: Schema.Codec<A, E>, initial: A): DurableRef<A> => {
  const json = Schema.toCodecJson(schema);
  const saved = replay(disk)[key];
  const value = saved === undefined ? initial : Schema.decodeUnknownSync(json)(JSON.parse(saved));
  return Object.assign(TxRef.makeUnsafe(value), {
    key,
    encode: (a: A) => JSON.stringify(Schema.encodeSync(json)(a)),
  });
};

// ---------------------------------------------------------------------------
// The write set, read from the public journal just before commit.
// ---------------------------------------------------------------------------

export interface Write {
  readonly ref: TxRef.TxRef<any>;
  /** the committed value right now; it is the value this attempt started from only if `fresh` */
  readonly before: unknown;
  readonly after: unknown;
  /** false: a rival committed this ref since we read it, so this attempt is already doomed */
  readonly fresh: boolean;
}

export const writeSet: Effect.Effect<Array<Write>, never, Effect.Transaction> = Effect.map(
  Effect.Transaction,
  (tx) => {
    const out: Array<Write> = [];
    for (const [ref, entry] of tx.journal) {
      if (!entry.written || Object.is(entry.value, ref.value)) continue;
      out.push({ ref, before: ref.value, after: entry.value, fresh: ref.version === entry.version });
    }
    return out;
  },
);

export const durableRecord: Effect.Effect<WriteRecord, never, Effect.Transaction> = Effect.map(writeSet, (writes) => {
  const record: Record<string, string> = {};
  for (const w of writes) if (isDurableRef(w.ref)) record[w.ref.key] = w.ref.encode(w.after);
  return record;
});

const persistRecord = (disk: Disk) =>
  Effect.flatMap(durableRecord, (record) => (Object.keys(record).length === 0 ? Effect.void : persist(disk, record)));

// ---------------------------------------------------------------------------
// Pattern A, naive: persist as the last step of the body, then let Effect.tx commit.
// ---------------------------------------------------------------------------

export const naiveTx =
  (disk: Disk) =>
  <A, E, R>(body: Effect.Effect<A, E, R>) =>
    Effect.tx(Effect.tap(body, () => Effect.uninterruptible(persistRecord(disk))));

// ---------------------------------------------------------------------------
// Pattern C: commit in memory first, persist after.
// ---------------------------------------------------------------------------

export const commitThenPersist =
  (disk: Disk) =>
  <A, E, R>(body: Effect.Effect<A, E, R>) =>
    Effect.uninterruptibleMask((restore) =>
      Effect.tx(Effect.flatMap(restore(body), (a) => Effect.map(durableRecord, (record) => [a, record] as const))).pipe(
        Effect.flatMap(([a, record]) => Effect.as(persist(disk, record), a)),
      ),
    );

// ---------------------------------------------------------------------------
// Pattern B, the smallest one found that holds: one writer at a time, and no
// interruptible point between "on disk" and "committed in memory".
//
//  - the lock means no other durable writer can commit between our persist and our commit,
//    so the attempt that persisted is the attempt that commits;
//  - the outer mask makes Effect.tx's own `restore` a no-op, so only `restore(body)` is
//    interruptible. An interrupt during the persist is held until after the commit.
// ---------------------------------------------------------------------------

export interface Store {
  readonly disk: Disk;
  readonly lock: Semaphore.Semaphore;
}

export const makeStore = (disk: Disk): Store => ({ disk, lock: Semaphore.makeUnsafe(1) });

export const durableTx =
  (store: Store) =>
  <A, E, R>(body: Effect.Effect<A, E, R>) =>
    store.lock.withPermit(
      Effect.uninterruptibleMask((restore) =>
        Effect.tx(Effect.tap(restore(body), () => persistRecord(store.disk))),
      ),
    );
