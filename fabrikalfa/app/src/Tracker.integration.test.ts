import { DatabaseSync } from "node:sqlite";

import { NodeServices } from "@effect/platform-node";
import { it } from "@effect/vitest";
import { Ledger } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Effect, FileSystem, Layer, Path } from "effect";

import { closes } from "./Criteria.test-support.ts";
import { story } from "./Tracker.test-support.ts";
import { TicketAdmission, tracker } from "./Tracker.ts";
import { trace } from "./Work.test-support.ts";

const sqlite = (run: typeof story | typeof trace) =>
  Effect.gen(function* () {
    const file = (yield* Path.Path).join(
      yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped(),
      "tickets.db",
    );
    yield* run(
      Effect.gen(function* () {
        const host = tracker();
        const db = yield* Effect.acquireRelease(
          Effect.sync(() => new DatabaseSync(file)),
          (db) => Effect.sync(() => db.close()),
        );
        const ledger = yield* Ledger.pipe(
          Effect.provide(
            Sqlite.layer(Sqlite.fromNodeSqlite(db), undefined, [TicketAdmission]).pipe(
              Layer.provide(Layer.succeed(TicketAdmission, host.admission)),
            ),
          ),
        );
        return { ledger, host };
      }),
    );
  }).pipe(Effect.provide(NodeServices.layer));

it.effect("T8 scenario: ticket 7 survives a lost reply and reopening SQLite without sync", () =>
  sqlite(story),
);
it.effect("C7 scenario: both closes survive reopening SQLite", () => sqlite(closes));
it.effect(
  "R8 scenario: ticket 7 keeps the assignee and historical receipts across SQLite reopen",
  () => sqlite(trace),
);
