// Probe: effect/eventlog in one process, SQL journal on a SQLite file, no network, no crypto service.
import { SqliteClient } from "@effect/sql-sqlite-node";
import { it } from "@effect/vitest";
import { Cause, Effect, Exit, Layer, Redacted, Schema } from "effect";
import { EventGroup, EventJournal, EventLog, SqlEventJournal } from "effect/eventlog";
import { SqlClient } from "effect/sql";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect } from "vitest";

const Added = Schema.Struct({ id: Schema.String, key: Schema.String, n: Schema.Int });

const Counter = EventGroup.empty
  .add({ tag: "Added", primaryKey: (p) => p.id, payload: Added, success: Schema.Int })
  .add({ tag: "Boom", primaryKey: (p) => p.id, payload: Added, error: Schema.String });

const schema = EventLog.schema(Counter);

// What one build of the handler layer saw. `memory` is the in-memory projection, lost on restart.
interface Seen {
  runs: number;
  conflicts: Array<number>;
  readonly memory: Map<string, number>;
}
const newSeen = (): Seen => ({ runs: 0, conflicts: [], memory: new Map() });

// Handlers fold each event into two projections: a Map in memory and a `totals` table on the journal's SqlClient.
const handlers = (seen: Seen, group: typeof Counter = Counter) =>
  EventLog.group(
    group,
    Effect.fnUntraced(function* (h) {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`CREATE TABLE IF NOT EXISTS totals (key TEXT PRIMARY KEY, total INTEGER NOT NULL)`.pipe(Effect.orDie);
      const fold = (key: string, n: number) =>
        Effect.gen(function* () {
          seen.runs++;
          seen.memory.set(key, (seen.memory.get(key) ?? 0) + n);
          yield* sql`INSERT INTO totals (key, total) VALUES (${key}, ${n})
                     ON CONFLICT (key) DO UPDATE SET total = total + ${n}`.pipe(Effect.orDie);
          return seen.memory.get(key)!;
        });
      return h
        .handle("Added", ({ payload, conflicts }) => {
          seen.conflicts.push(conflicts.length);
          return fold(payload.key, payload.n);
        })
        .handle("Boom", ({ payload }) => Effect.andThen(fold(payload.key, 1000), Effect.fail("boom")));
    }),
  );

// A fixed identity: no EventLogEncryption, no crypto service. It only matters for a remote.
const IdentityLive = Layer.succeed(
  EventLog.Identity,
  EventLog.Identity.of({ publicKey: "local", privateKey: Redacted.make(new Uint8Array(32)) }),
);

const eventLog = (
  filename: string,
  seen: Seen,
  options?: { readonly replay?: boolean; readonly group?: typeof Counter },
) =>
  EventLog.layer(schema, handlers(seen, options?.group), options).pipe(
    Layer.provide(SqlEventJournal.layer()),
    Layer.provide(IdentityLive),
    Layer.provideMerge(SqliteClient.layer({ filename })),
    Layer.orDie,
  );

const tmp = () => join(mkdtempSync(join(tmpdir(), "durable-eventlog-")), "db.sqlite");

const sqlTotal = (key: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ total: number }>`SELECT total FROM totals WHERE key = ${key}`;
    return rows[0]?.total ?? 0;
  }).pipe(Effect.orDie);

const decodeAdded = Schema.decodeUnknownEffect(Counter.events["Added"]!.payloadSchemaBinary);

it.live("eventlog: writes go through the handler, then into a SQLite journal; no network or crypto needed", () => {
  const file = tmp();
  const seen = newSeen();
  return Effect.gen(function* () {
    const write = yield* EventLog.makeClient(schema);
    expect(yield* write({ event: "Added", payload: { id: "m1", key: "a", n: 2 } })).toBe(2);
    expect(yield* write({ event: "Added", payload: { id: "m2", key: "a", n: 3 } })).toBe(5);
    const log = yield* EventLog.EventLog;
    const entries = yield* log.entries;
    expect(entries.map((e) => [e.event, e.primaryKey])).toEqual([
      ["Added", "m1"],
      ["Added", "m2"],
    ]);
    expect(entries[0]?.id.length).toBe(16); // UUID v7 bytes, made by the journal
    expect(yield* decodeAdded(entries[1]!.payload)).toEqual({ id: "m2", key: "a", n: 3 });
    const sql = yield* SqlClient.SqlClient;
    const tables = yield* sql<{ name: string }>`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`;
    console.log("eventlog tables:", tables.map((t) => t.name).join(", "));
    expect(tables.map((t) => t.name)).toContain("effect_event_journal");
  }).pipe(Effect.provide(eventLog(file, seen)));
});

it.live("eventlog: after a restart the journal is read back, and handlers do NOT run again by themselves", () => {
  const file = tmp();
  const first = newSeen();
  const second = newSeen();
  return Effect.gen(function* () {
    yield* Effect.gen(function* () {
      const write = yield* EventLog.makeClient(schema);
      yield* write({ event: "Added", payload: { id: "m1", key: "a", n: 2 } });
      yield* write({ event: "Added", payload: { id: "m2", key: "a", n: 3 } });
    }).pipe(Effect.provide(eventLog(file, first)));
    expect(first.runs).toBe(2);

    // "Restart": a new layer on the same file. Nothing but the file names the log (default table names).
    yield* Effect.gen(function* () {
      const log = yield* EventLog.EventLog;
      expect((yield* log.entries).map((e) => e.primaryKey)).toEqual(["m1", "m2"]);
      expect(second.runs).toBe(0); // no handler ran
      expect(second.memory.size).toBe(0); // the in-memory projection is gone
      expect(yield* sqlTotal("a")).toBe(5); // the SQL projection is still there
    }).pipe(Effect.provide(eventLog(file, second)));
  });
});

it.live("eventlog: `replay: true` (or log.replay()) runs every handler again and rebuilds a projection", () => {
  const file = tmp();
  const second = newSeen();
  const third = newSeen();
  return Effect.gen(function* () {
    yield* Effect.gen(function* () {
      const write = yield* EventLog.makeClient(schema);
      yield* write({ event: "Added", payload: { id: "m1", key: "a", n: 2 } });
      yield* write({ event: "Added", payload: { id: "m2", key: "a", n: 3 } });
    }).pipe(Effect.provide(eventLog(file, newSeen())));

    yield* Effect.gen(function* () {
      expect(second.runs).toBe(2); // replayed while the layer was built
      expect(second.memory.get("a")).toBe(5); // the in-memory projection is rebuilt
      // The persisted projection was not empty, so it now counts every entry twice (the docs warn about this).
      expect(yield* sqlTotal("a")).toBe(10);
      expect((yield* (yield* EventLog.EventLog).entries).length).toBe(2); // replay writes nothing
    }).pipe(Effect.provide(eventLog(file, second, { replay: true })));

    // The same thing by hand, on a layer that did not replay.
    yield* Effect.gen(function* () {
      const log = yield* EventLog.EventLog;
      expect(third.runs).toBe(0);
      yield* log.replay();
      expect(third.memory.get("a")).toBe(5);
      expect(third.conflicts).toEqual([0, 0]);
    }).pipe(Effect.provide(eventLog(file, third)));
  });
});

it.live("eventlog: the same primaryKey twice is NOT deduped: two entries, two handler runs, no conflict", () => {
  const file = tmp();
  const seen = newSeen();
  return Effect.gen(function* () {
    const write = yield* EventLog.makeClient(schema);
    expect(yield* write({ event: "Added", payload: { id: "same", key: "a", n: 2 } })).toBe(2);
    expect(yield* write({ event: "Added", payload: { id: "same", key: "a", n: 2 } })).toBe(4);
    const entries = yield* (yield* EventLog.EventLog).entries;
    expect(entries.map((e) => e.primaryKey)).toEqual(["same", "same"]);
    expect(entries[0]?.idString).not.toBe(entries[1]?.idString);
    expect(seen.runs).toBe(2);
    expect(seen.conflicts).toEqual([0, 0]); // local writes never get conflicts
  }).pipe(Effect.provide(eventLog(file, seen)));
});

it.live("eventlog: a failed handler commits no entry, and its SQL writes on the journal's client roll back", () => {
  const file = tmp();
  const seen = newSeen();
  return Effect.gen(function* () {
    const write = yield* EventLog.makeClient(schema);
    yield* write({ event: "Added", payload: { id: "m1", key: "a", n: 2 } });
    const exit = yield* Effect.exit(write({ event: "Boom", payload: { id: "m2", key: "a", n: 0 } }));
    expect(exit).toEqual(Exit.fail("boom")); // the handler's own error, not retried
    expect((yield* (yield* EventLog.EventLog).entries).map((e) => e.primaryKey)).toEqual(["m1"]);
    expect(yield* sqlTotal("a")).toBe(2); // the +1000 rolled back with the journal's transaction
    expect(seen.memory.get("a")).toBe(1002); // a side effect outside SQL is not undone
  }).pipe(Effect.provide(eventLog(file, seen)));
});

it.live("eventlog: writeMany commits all events or none", () => {
  const file = tmp();
  const seen = newSeen();
  return Effect.gen(function* () {
    const log = yield* EventLog.EventLog;
    const exit = yield* Effect.exit(
      log.writeMany({
        schema,
        events: [
          { event: "Added", payload: { id: "m1", key: "a", n: 2 } },
          { event: "Boom", payload: { id: "m2", key: "a", n: 0 } },
        ],
      }),
    );
    expect(Exit.isFailure(exit)).toBe(true);
    expect((yield* log.entries).length).toBe(0);
    expect(yield* sqlTotal("a")).toBe(0);
  }).pipe(Effect.provide(eventLog(file, seen)));
});

// Schema change between two runs: `n` was an Int, the new code wants a String and a new field.
const AddedV2 = Schema.Struct({ id: Schema.String, key: Schema.String, n: Schema.String, extra: Schema.String });
const CounterV2 = EventGroup.empty
  .add({ tag: "Added", primaryKey: (p) => p.id, payload: AddedV2, success: Schema.Int })
  .add({ tag: "Boom", primaryKey: (p) => p.id, payload: Added, error: Schema.String });

it.live("eventlog: there is no event version; an old entry that no longer decodes makes replay die", () => {
  const file = tmp();
  let ran = 0;
  const v2Handlers = EventLog.group(CounterV2, (h) =>
    h
      .handle("Added", () => Effect.sync(() => ++ran))
      .handle("Boom", () => Effect.fail("boom")),
  );
  const v2 = EventLog.layer(EventLog.schema(CounterV2), v2Handlers).pipe(
    Layer.provide(SqlEventJournal.layer()),
    Layer.provide(IdentityLive),
    Layer.provideMerge(SqliteClient.layer({ filename: file })),
    Layer.orDie,
  );
  return Effect.gen(function* () {
    yield* Effect.gen(function* () {
      const write = yield* EventLog.makeClient(schema);
      yield* write({ event: "Added", payload: { id: "m1", key: "a", n: 2 } });
    }).pipe(Effect.provide(eventLog(file, newSeen())));

    yield* Effect.gen(function* () {
      const log = yield* EventLog.EventLog;
      expect((yield* log.entries).length).toBe(1); // raw entries still read: the journal never decodes payloads
      const exit = yield* Effect.exit(log.replay());
      expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
      console.log("eventlog replay of an old payload:", Exit.isFailure(exit) ? Cause.pretty(exit.cause).split("\n")[0] : "ok");
      expect(ran).toBe(0);
    }).pipe(Effect.provide(v2));
  });
});

it.live("eventlog: an entry whose event tag has no handler is skipped by replay; a write to it dies", () => {
  const file = tmp();
  const OnlyBoom = EventGroup.empty.add({ tag: "Boom", primaryKey: (p) => p.id, payload: Added, error: Schema.String });
  let ran = 0;
  const onlyBoom = EventLog.layer(
    EventLog.schema(OnlyBoom),
    EventLog.group(OnlyBoom, (h) => h.handle("Boom", () => Effect.sync(() => void ran++))),
  ).pipe(
    Layer.provide(SqlEventJournal.layer()),
    Layer.provide(IdentityLive),
    Layer.provideMerge(SqliteClient.layer({ filename: file })),
    Layer.orDie,
  );
  return Effect.gen(function* () {
    yield* Effect.gen(function* () {
      const write = yield* EventLog.makeClient(schema);
      yield* write({ event: "Added", payload: { id: "m1", key: "a", n: 2 } });
    }).pipe(Effect.provide(eventLog(file, newSeen())));

    yield* Effect.gen(function* () {
      const log = yield* EventLog.EventLog;
      yield* log.replay(); // "Added" has no handler now: logged at debug level and skipped
      expect(ran).toBe(0);
      // Writing a tag with no handler is a defect. The types forbid it, so go around them.
      const exit = yield* Effect.exit(
        log.write({ schema: schema as never, event: "Added" as never, payload: { id: "m3", key: "a", n: 1 } as never }),
      );
      expect(Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined).toBe('Event handler not found for: "Added"');
    }).pipe(Effect.provide(onlyBoom));
  });
});

it.live("eventlog: the journal alone is a plain append log of opaque bytes", () => {
  const file = tmp();
  return Effect.gen(function* () {
    const journal = yield* EventJournal.EventJournal;
    yield* journal.write({
      event: "Raw",
      primaryKey: "k",
      payload: new Uint8Array([1]),
      effect: () => Effect.void,
    });
    const entries = yield* journal.entries;
    expect(entries.map((e) => [e.event, e.primaryKey, Array.from(e.payload)])).toEqual([["Raw", "k", [1]]]);
  }).pipe(
    Effect.provide(SqlEventJournal.layer().pipe(Layer.provide(SqliteClient.layer({ filename: file })), Layer.orDie)),
  );
});
