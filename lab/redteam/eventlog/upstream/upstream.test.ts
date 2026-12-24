// Is "upstream effect/eventlog could not be used" true? Checked by building what the report says cannot be built.
import { it } from "@effect/vitest";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Effect, Layer, Redacted, Schema } from "effect";
import * as EventGroup from "effect/eventlog/EventGroup";
import * as EventJournal from "effect/eventlog/EventJournal";
import * as EventLog from "effect/eventlog/EventLog";
import * as SqlEventJournal from "effect/eventlog/SqlEventJournal";
import { SqlClient } from "effect/sql";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect } from "vitest";

import { conformance } from "../../../conformance/suite.ts";
import { Journal, read, spawn } from "../../../contenders/eventlog/kernel.ts";
import { active, Notes } from "../../../contenders/eventlog/programs/notes.ts";
import { make } from "../adapter.ts";
import { layerEventJournal, makeOverAny } from "./event-journal.ts";

const fresh = () => SqliteClient.layer({ filename: join(mkdtempSync(join(tmpdir(), "redteam-")), "j.sqlite") });

conformance(make("eventlog on upstream EventJournal", "settled", layerEventJournal), { seeds: 10 });

it.effect("X1 EventJournal refuses a stale second writer, and the refused entry is not in the journal", () =>
  Effect.gen(function* () {
    const one = yield* spawn(Notes, "n");
    const two = yield* spawn(Notes, "n");
    yield* one.send("save", { text: "from one" });
    expect((yield* Effect.flip(two.send("save", { text: "from two" })))._tag).toBe("Stale");
    const sql = yield* SqlClient.SqlClient;
    expect(yield* sql`SELECT count(*) AS n FROM effect_event_journal`).toEqual([{ n: 1 }]);
    expect((yield* (yield* spawn(Notes, "n")).query(read(active))).length).toBe(1);
  }).pipe(Effect.provide(Layer.provideMerge(layerEventJournal, fresh()))),
);

it.effect("X2 with no table of our own, on the in-memory EventJournal: Stale is refused too, under upstream's own lock", () =>
  Effect.gen(function* () {
    const upstream = yield* EventJournal.makeMemory;
    const journal = makeOverAny(upstream, "n" as never);
    yield* Effect.gen(function* () {
      const one = yield* spawn(Notes, "n");
      const two = yield* spawn(Notes, "n");
      yield* Effect.forEach(Array.from({ length: 100 }, (_, i) => i), (i) => one.send("save", { text: `${i}` }), { concurrency: "unbounded" });
      expect((yield* one.query(read(active))).length).toBe(100);
      expect((yield* Effect.flip(two.send("save", { text: "two" })))._tag).toBe("Stale");
      expect((yield* (yield* spawn(Notes, "n")).query(read(active))).length).toBe(100);
    }).pipe(Effect.provideService(Journal, journal));
  }),
);

// ---- EventLog itself: the builder's third probe raced three callers that decided OUTSIDE the log.

const Group = EventGroup.empty.add({
  tag: "save",
  primaryKey: () => "notes",
  payload: Schema.Struct({ text: Schema.String }),
  success: Schema.String,
});
const schema = EventLog.schema(Group);
const identity = Layer.succeed(
  EventLog.Identity,
  EventLog.Identity.of({ publicKey: "lab", privateKey: Redacted.make(new Uint8Array(32)) }),
);

it.effect("X3 a decision made INSIDE an EventLog handler does not race: the log holds the input, the handler is the step", () =>
  Effect.gen(function* () {
    const handlers = EventLog.group(Group, (h) =>
      h.handle("save", ({ payload }) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const [row] = yield* sql<{ n: number }>`SELECT count(*) AS n FROM notes`;
          yield* Effect.yieldNow; // the same gap the builder's probe opened
          const id = `n${row!.n + 1}`;
          yield* sql`INSERT INTO notes (id, text) VALUES (${id}, ${payload.text})`;
          return id;
        }).pipe(Effect.orDie),
      ),
    );
    const table = Layer.effectDiscard(SqlClient.SqlClient.use((sql) => sql`CREATE TABLE IF NOT EXISTS notes (id TEXT, text TEXT)`));
    const layer = EventLog.layer(schema, handlers, { replay: false }).pipe(
      Layer.provide(SqlEventJournal.layer()),
      Layer.provide(identity),
      Layer.provide(table),
      Layer.provideMerge(fresh()),
    );
    const ids = yield* Effect.gen(function* () {
      const log = yield* EventLog.EventLog;
      const save = log.write({ schema, event: "save", payload: { text: "x" } });
      return yield* Effect.all([save, save, save], { concurrency: "unbounded" });
    }).pipe(Effect.provide(layer));
    expect([...ids].sort()).toEqual(["n1", "n2", "n3"]);
  }),
);
