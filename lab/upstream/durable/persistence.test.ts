// Probe: effect/persistence 4.2.2. KeyValueStore on files, PersistedQueue and PersistedCache on a SQLite file.
import { NodeFileSystem, NodePath } from "@effect/platform-node";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { it } from "@effect/vitest";
import { Deferred, type Duration, Effect, Exit, Fiber, Layer, Option, Schedule, Schema } from "effect";
import { KeyValueStore, Persistable, PersistedCache, PersistedQueue, Persistence } from "effect/persistence";
import { SqlClient } from "effect/sql";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect } from "vitest";

const tmpDir = () => mkdtempSync(join(tmpdir(), "durable-persistence-"));

// ---- (a) KeyValueStore on the file system, with a schema-typed store ----

class Note extends Schema.Class<Note>("Note")({
  title: Schema.String,
  at: Schema.DateTimeUtcFromString,
  count: Schema.Int,
}) {}

const kvsFiles = (dir: string) =>
  KeyValueStore.layerFileSystem(dir).pipe(
    Layer.provide(NodeFileSystem.layer),
    Layer.provide(NodePath.layer),
    Layer.orDie,
  );

const notes = Effect.gen(function* () {
  const kvs = yield* KeyValueStore.KeyValueStore;
  return KeyValueStore.toSchemaStore(KeyValueStore.prefix(kvs, "note/"), Note);
});

it.live("kvs: a schema store on files survives a new layer on the same directory", () => {
  const dir = tmpDir();
  // Each Effect.provide builds the layer again, so this is a restart without a new process.
  const run = <A, E>(effect: Effect.Effect<A, E, KeyValueStore.KeyValueStore>) =>
    effect.pipe(Effect.provide(kvsFiles(dir)));
  return Effect.gen(function* () {
    const at = Schema.decodeSync(Schema.DateTimeUtcFromString)("2026-01-02T03:04:05.000Z");
    yield* run(Effect.flatMap(notes, (store) => store.set("a", new Note({ title: "first", at, count: 1 }))));

    // One file per key. The name is the percent-encoded key, the body is the schema's JSON.
    expect(readdirSync(dir)).toEqual(["note%2Fa"]);
    expect(JSON.parse(readFileSync(join(dir, "note%2Fa"), "utf8"))).toEqual({
      title: "first",
      at: "2026-01-02T03:04:05.000Z",
      count: 1,
    });

    const back = yield* run(Effect.flatMap(notes, (store) => store.get("a")));
    expect(Option.isSome(back) && back.value instanceof Note).toBe(true);
    expect(Option.getOrThrow(back).count).toBe(1);
    expect(yield* run(Effect.flatMap(notes, (store) => store.get("missing")))).toEqual(Option.none());

    // A stored value that no longer fits the schema fails the read with a SchemaError. Nothing is removed or migrated.
    writeFileSync(join(dir, "note%2Fa"), JSON.stringify({ title: "first", count: "one" }));
    const bad = yield* run(Effect.flatMap(notes, (store) => Effect.exit(store.get("a"))));
    expect(Exit.isFailure(bad)).toBe(true);
    const error = yield* run(Effect.flatMap(notes, (store) => Effect.flip(store.get("a"))));
    expect(error._tag).toBe("SchemaError");
    expect(readdirSync(dir)).toEqual(["note%2Fa"]);
  });
});

// ---- (b) modify is get then set: two modifies on one key lose an update ----

// The real file store, with a gate after each read so that both fibers read before either writes.
const gated = (kvs: KeyValueStore.KeyValueStore, bothRead: Deferred.Deferred<void>) => {
  let reads = 0;
  // Only the primitives are passed, so `make` supplies its own `modify` (the same one every built-in layer gets).
  return KeyValueStore.make({
    get: (key) =>
      kvs.get(key).pipe(
        Effect.tap(() => {
          reads++;
          return reads === 2 ? Deferred.succeed(bothRead, undefined) : Effect.void;
        }),
        Effect.tap(() => Deferred.await(bothRead)),
      ),
    getUint8Array: kvs.getUint8Array,
    set: kvs.set,
    remove: kvs.remove,
    clear: kvs.clear,
    size: kvs.size,
    keys: kvs.keys,
  });
};

it.live("kvs: two concurrent modify calls on one key lose an update (no compare-and-set)", () =>
  Effect.gen(function* () {
    const kvs = yield* KeyValueStore.KeyValueStore;
    yield* kvs.set("n", "0");
    const store = gated(kvs, yield* Deferred.make<void>());
    const inc = store.modify("n", (s) => String(Number(s) + 1));
    const results = yield* Effect.all([inc, inc], { concurrency: 2 });
    expect(results).toEqual(["1", "1"]); // both saw 0
    expect(yield* kvs.get("n")).toBe("1"); // two increments, one kept

    // The schema store's modify is its own get then set, with the same hole.
    const Counter = Schema.Struct({ n: Schema.Int });
    const plain = KeyValueStore.toSchemaStore(kvs, Counter);
    yield* plain.set("c", { n: 0 });
    const typed = KeyValueStore.toSchemaStore(gated(kvs, yield* Deferred.make<void>()), Counter);
    const bump = typed.modify("c", (c) => ({ n: c.n + 1 }));
    yield* Effect.all([bump, bump], { concurrency: 2 });
    expect(yield* plain.get("c")).toEqual(Option.some({ n: 1 }));

    // modify on a key that is not there writes nothing.
    expect(yield* kvs.modify("absent", () => "x")).toBeUndefined();
    expect(yield* kvs.has("absent")).toBe(false);
  }).pipe(Effect.provide(kvsFiles(tmpDir()))),
);

// ---- (c) PersistedQueue on a SQLite file ----

const Job = Schema.Struct({ n: Schema.Int });

const queueLayer = (filename: string, options?: { readonly lockExpiration?: Duration.Input }) =>
  PersistedQueue.layer.pipe(
    Layer.provideMerge(
      PersistedQueue.layerStoreSql({
        pollInterval: "20 millis",
        ...(options?.lockExpiration === undefined ? {} : { lockExpiration: options.lockExpiration }),
      }),
    ),
    Layer.provideMerge(SqliteClient.layer({ filename })),
    Layer.orDie,
  );

const jobs = PersistedQueue.make({
  name: "jobs",
  schema: Job,
  maxAttempts: 2,
  retrySchedule: Schedule.spaced(0),
});

type QueueRow = { readonly id: string; readonly state: string; readonly attempts: number };
const rows = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const all = yield* sql<QueueRow>`SELECT id, state, attempts FROM effect_queue ORDER BY sequence`.pipe(Effect.orDie);
  return all.map(({ id, state, attempts }) => ({ id, state, attempts }));
});

it.live("queue: same id offered twice is stored once; a failing handler is retried, then marked failed", () => {
  const file = join(tmpDir(), "queue.sqlite");
  return Effect.gen(function* () {
    const queue = yield* jobs;
    expect(yield* queue.offer({ n: 1 }, { id: "a" })).toBe("a");
    expect(yield* queue.offer({ n: 99 }, { id: "a" })).toBe("a"); // ignored, the first value stays
    expect(yield* rows).toEqual([{ id: "a", state: "pending", attempts: 0 }]);

    const seen: Array<{ n: number; id: string; attempts: number }> = [];
    const failing = queue.take((job, meta) => {
      seen.push({ n: job.n, ...meta });
      return Effect.fail("boom" as const);
    });
    // The handler's failure is the take's failure. The item stays, to be delivered again.
    expect(yield* Effect.flip(failing)).toBe("boom");
    expect(yield* rows).toEqual([{ id: "a", state: "pending", attempts: 1 }]);
    expect(yield* Effect.flip(failing)).toBe("boom");
    expect(seen).toEqual([
      { n: 1, id: "a", attempts: 1 },
      { n: 1, id: "a", attempts: 2 },
    ]);
    // maxAttempts 2 is used up: the row is kept as the dead-letter record and is not delivered again.
    expect(yield* rows).toEqual([{ id: "a", state: "failed", attempts: 2 }]);
    const third = yield* failing.pipe(Effect.timeoutOption("300 millis"), Effect.orDie);
    expect(Option.isNone(third)).toBe(true);

    // A success marks the row completed. The id stays reserved, so a later offer of it is ignored.
    yield* queue.offer({ n: 2 }, { id: "b" });
    expect(yield* queue.take((job) => Effect.succeed(job.n))).toBe(2);
    yield* queue.offer({ n: 3 }, { id: "b" });
    expect(yield* rows).toEqual([
      { id: "a", state: "failed", attempts: 2 },
      { id: "b", state: "completed", attempts: 1 },
    ]);

    // An interrupted take gives the attempt back.
    yield* queue.offer({ n: 4 }, { id: "c" });
    const started = yield* Deferred.make<void>();
    const hung = yield* queue
      .take(() => Effect.andThen(Deferred.succeed(started, undefined), Effect.never))
      .pipe(Effect.forkChild);
    yield* Deferred.await(started);
    expect((yield* rows)[2]).toEqual({ id: "c", state: "pending", attempts: 1 });
    yield* Fiber.interrupt(hung);
    expect((yield* rows)[2]).toEqual({ id: "c", state: "pending", attempts: 0 });
  }).pipe(Effect.provide(queueLayer(file)));
});

it.live("queue: an offer inside a SQL transaction that rolls back is not enqueued", () => {
  const file = join(tmpDir(), "queue.sqlite");
  return Effect.gen(function* () {
    const queue = yield* jobs;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE facts (id TEXT PRIMARY KEY)`;
    const writeAndOffer = (id: string, fail: boolean) =>
      Effect.gen(function* () {
        yield* sql`INSERT INTO facts (id) VALUES (${id})`;
        yield* queue.offer({ n: 1 }, { id });
        if (fail) return yield* Effect.fail("abort" as const);
      }).pipe(sql.withTransaction);
    expect(yield* Effect.flip(writeAndOffer("x", true))).toBe("abort");
    expect(yield* rows).toEqual([]);
    yield* writeAndOffer("y", false);
    expect(yield* rows).toEqual([{ id: "y", state: "pending", attempts: 0 }]);
    expect(yield* sql`SELECT id FROM facts`).toEqual([{ id: "y" }]);
  }).pipe(Effect.orDie, Effect.provide(queueLayer(file)));
});

it.live("queue: an item offered before a restart is taken after it, from the same file", () => {
  const file = join(tmpDir(), "queue.sqlite");
  return Effect.gen(function* () {
    yield* Effect.flatMap(jobs, (queue) => queue.offer({ n: 7 }, { id: "kept" })).pipe(
      Effect.provide(queueLayer(file)),
    );
    const taken = yield* Effect.flatMap(jobs, (queue) => queue.take((job, meta) => Effect.succeed({ job, meta }))).pipe(
      Effect.provide(queueLayer(file)),
    );
    expect(taken).toEqual({ job: { n: 7 }, meta: { id: "kept", attempts: 1 } });
  });
});

it.live("queue: a worker that never settles loses the item when its lock expires (at-least-once)", () => {
  const file = join(tmpDir(), "queue.sqlite");
  return Effect.gen(function* () {
    // Worker one takes the item and hangs. It stands in for a dead process: it never acks.
    const started = yield* Deferred.make<void>();
    const stuck = yield* Effect.gen(function* () {
      const queue = yield* jobs;
      yield* queue.offer({ n: 5 }, { id: "lease" });
      return yield* queue.take(() => Effect.andThen(Deferred.succeed(started, undefined), Effect.never));
    }).pipe(Effect.provide(queueLayer(file)), Effect.forkChild);
    yield* Deferred.await(started);

    // Worker two is a second store on the same file. It treats a lock older than one second as expired.
    const second = yield* Effect.flatMap(jobs, (queue) => queue.take((job, meta) => Effect.succeed({ job, meta }))).pipe(
      Effect.provide(queueLayer(file, { lockExpiration: "1 second" })),
    );
    // The same item ran twice. The first claim still counted as an attempt.
    expect(second).toEqual({ job: { n: 5 }, meta: { id: "lease", attempts: 2 } });
    yield* Fiber.interrupt(stuck);
  });
}, 20_000);

// ---- (d) PersistedCache on the same kind of SQLite file ----

class Quote extends Schema.Class<Quote>("Quote")({ sku: Schema.String, cents: Schema.Int }) {}

class GetQuote extends Persistable.Class<{ payload: { sku: string } }>()("GetQuote", {
  primaryKey: (req) => `GetQuote:${req.sku}`,
  success: Quote,
  error: Schema.String,
}) {}

const cacheLayer = (filename: string) =>
  Persistence.layerSql.pipe(Layer.provideMerge(SqliteClient.layer({ filename })), Layer.orDie);

it.live("cache: a PersistedCache result on SQLite survives a restart; a stored failure does too", () => {
  const file = join(tmpDir(), "cache.sqlite");
  let lookups = 0;
  const quotes = PersistedCache.make(
    (req: GetQuote) =>
      Effect.suspend(() => {
        lookups++;
        return req.sku === "none" ? Effect.fail("no such sku") : Effect.succeed(new Quote({ sku: req.sku, cents: 250 }));
      }),
    { storeId: "quotes", timeToLive: () => "1 hour" },
  );
  const session = Effect.gen(function* () {
    const cache = yield* quotes;
    const quote = yield* cache.get(new GetQuote({ sku: "tea" }));
    const missing = yield* Effect.flip(cache.get(new GetQuote({ sku: "none" })));
    const sql = yield* SqlClient.SqlClient;
    const stored = yield* sql<{ store_id: string; id: string; value: string; expires: number | null }>`
      SELECT store_id, id, value, expires FROM effect_persistence ORDER BY id`.pipe(Effect.orDie);
    return { quote, missing, stored };
  }).pipe(Effect.scoped, Effect.provide(cacheLayer(file)));

  return Effect.gen(function* () {
    const first = yield* session;
    expect(first.quote).toEqual(new Quote({ sku: "tea", cents: 250 }));
    expect(first.missing).toBe("no such sku");
    expect(lookups).toBe(2);
    // One row per request. The key is the store id plus the request's PrimaryKey, the value is the encoded Exit.
    expect(first.stored.map((row) => [row.store_id, row.id])).toEqual([
      ["quotes", "GetQuote:none"],
      ["quotes", "GetQuote:tea"],
    ]);
    expect(JSON.parse(first.stored[1]!.value)).toEqual({ _tag: "Success", value: { sku: "tea", cents: 250 } });
    expect(first.stored[1]!.expires).toBeGreaterThan(Date.now());

    // New layer, new in-memory cache, same file: the lookup does not run again, for the success or the failure.
    const second = yield* session;
    expect(second.quote).toEqual(first.quote);
    expect(second.quote).toBeInstanceOf(Quote);
    expect(second.missing).toBe("no such sku");
    expect(lookups).toBe(2);
  });
});

it.live("cache: the Persistence store reads and writes Exit values by request, with no cache in front", () =>
  Effect.gen(function* () {
    const store = yield* (yield* Persistence.Persistence).make({ storeId: "raw" });
    const key = new GetQuote({ sku: "mint" });
    expect(yield* store.get(key)).toBeUndefined();
    yield* store.set(key, Exit.succeed(new Quote({ sku: "mint", cents: 100 })));
    yield* store.set(key, Exit.succeed(new Quote({ sku: "mint", cents: 120 }))); // last write wins
    expect(yield* store.get(key)).toEqual(Exit.succeed(new Quote({ sku: "mint", cents: 120 })));
    yield* store.remove(key);
    expect(yield* store.get(key)).toBeUndefined();
  }).pipe(Effect.scoped, Effect.orDie, Effect.provide(cacheLayer(join(tmpDir(), "cache.sqlite")))),
);
