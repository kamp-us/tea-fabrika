/**
 * The builder's `Journal` on the product's own Ledger. One commit is one entry, the process is the stream, and the
 * position is the expected revision.
 */
import { DatabaseSync } from "node:sqlite";

import { SqliteClient } from "@effect/sql-sqlite-node";
import { EntryId, Ledger, Revision } from "@kalfa/ledger";
import { fromNodeSqlite, layer as sqliteLayer } from "@kalfa/ledger/sqlite";
import { Effect, Layer, Stream } from "effect";

import { Journal, Stale } from "../../../contenders/eventlog/kernel.ts";

export const layerLedger = Layer.effect(
  Journal,
  Effect.gen(function* () {
    const ledger = yield* Ledger;
    return Journal.of({
      read: (process, from) =>
        ledger.read(process, Revision.make(from)).pipe(
          Stream.map((entry) => entry.body as string),
          Stream.runCollect,
          Effect.orDie,
        ),
      append: (process, at, line) =>
        ledger
          .append(process, EntryId.make(`${process}:${at}`), { type: "commit", body: line }, { expectedRevision: Revision.make(at) })
          .pipe(
            Effect.asVoid,
            Effect.catchTags({
              // The same place taken by another line: another copy of the process got there first.
              IdReused: () => Effect.fail(new Stale({ process, at })),
              RevisionConflict: () => Effect.fail(new Stale({ process, at })),
            }),
            // Any other failure is told as what it is, not as `Stale` (compare P4).
            Effect.catch((error) => (error._tag === "Stale" ? Effect.fail(error as Stale) : Effect.die(error))),
          ),
    });
  }),
);

/** The Ledger's own connection to the file the adapter names. */
export const layerLedgerSqlite = Layer.unwrap(
  Effect.gen(function* () {
    const { config } = yield* SqliteClient.SqliteClient;
    const db = yield* Effect.acquireRelease(
      Effect.sync(() => new DatabaseSync(config.filename)),
      (open) => Effect.sync(() => open.close()),
    );
    return Layer.provide(layerLedger, sqliteLayer(fromNodeSqlite(db as never)));
  }),
);
