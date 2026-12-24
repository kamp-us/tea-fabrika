// The builder's kernel, unchanged, on the product's Ledger. Its report says "fits far better" by reading only.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { SqliteClient } from "@effect/sql-sqlite-node";
import { EntryId, Ledger } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import * as SqliteLedger from "@kalfa/ledger/sqlite";
import { Effect, Layer } from "effect";
import { expect, it } from "vitest";

import { conformance } from "../../../conformance/suite.ts";
import { Journal, read, spawn } from "../../../contenders/eventlog/kernel.ts";
import { active, noteIds, Notes } from "../../../contenders/eventlog/programs/notes.ts";
import { make } from "../adapter.ts";
import { layerLedger, layerLedgerSqlite } from "./journal.ts";

conformance(make("eventlog on the product's Ledger", "settled", layerLedgerSqlite as never), { seeds: 10 });

const memory = Layer.provideMerge(layerLedger, MemoryLedger.layer());
const run = <A, E>(effect: Effect.Effect<A, E, Journal | Ledger>) => Effect.runPromise(Effect.provide(effect, memory as Layer.Layer<Journal | Ledger>));

it("G1 a second live copy is refused as Stale", () =>
  run(
    Effect.gen(function* () {
      const one = yield* spawn(Notes, "n");
      const two = yield* spawn(Notes, "n");
      yield* one.send("save", { text: "from one" });
      expect((yield* Effect.flip(two.send("save", { text: "from two" })))._tag).toBe("Stale");
      expect((yield* one.query(read(active))).length).toBe(1);
    }),
  ));

it("G2 the Ledger already refuses a repeated id by itself, with the first answer: the kernel's `seen` map is not needed for it", () =>
  run(
    Effect.gen(function* () {
      const ledger = yield* Ledger;
      const send = ledger.append("inbox", EntryId.make("message-1"), { type: "input", body: { text: "tea" } });
      expect(yield* send).toEqual(yield* send);
      const other = yield* Effect.flip(ledger.append("inbox", EntryId.make("message-1"), { type: "input", body: { text: "coffee" } }));
      expect(other._tag).toBe("IdReused"); // louder than the kernel, which answers the first step's events
    }),
  ));

it("G3 one step's commit has a size limit on the Ledger, and a question can pass it", () =>
  run(
    Effect.gen(function* () {
      const notes = yield* spawn(Notes, "n");
      for (let i = 0; i < 30; i++) yield* notes.send("save", { text: "x".repeat(100_000) });
      const exit = yield* Effect.exit(notes.send("find", { text: "" }));
      expect(exit._tag).toBe("Failure"); // 3 MB in one `notes/found`. The limit is 2 MB
      expect(JSON.stringify(exit)).toContain("TooBig");
    }),
  ));

it("G4 how long one process takes to start from the Ledger", async () => {
  for (const n of [10_000, 100_000]) {
    const file = join(mkdtempSync(join(tmpdir(), "ledger-")), "l.sqlite");
    const client = SqliteClient.layer({ filename: file });
    await Effect.runPromise(
      Effect.gen(function* () {
        const { config } = yield* SqliteClient.SqliteClient;
        // Written in one transaction, to spend the time on the start and not on 100,000 commits to disk.
        const db = new DatabaseSync(config.filename);
        const layer = SqliteLedger.layer(SqliteLedger.fromNodeSqlite(db as never));
        const fill = Ledger.use((ledger) =>
          ledger.transaction((tx) => {
            for (let seq = 0; seq < n; seq++) {
              const body = JSON.stringify({ seq, at: seq, input: `m${seq}`, events: [{ name: "sequence/noteIds/took", payload: { n: seq + 1 } }] });
              tx.append("n", EntryId.make(`n:${seq}`), { type: "commit", body });
            }
          }),
        );
        yield* Effect.provide(fill, layer);
        db.close();
        const t = performance.now();
        const notes = yield* spawn(Notes, "n");
        const start = Math.round(performance.now() - t);
        expect(yield* notes.query(read(noteIds.last))).toBe(n);
        process.stderr.write(`G4: ${n} commits, start from the Ledger ${start} ms\n`);
      }).pipe(Effect.provide(Layer.provideMerge(layerLedgerSqlite as Layer.Layer<Journal, any, any>, client))) as Effect.Effect<void>,
    );
  }
}, 600_000);
