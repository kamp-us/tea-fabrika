import { DatabaseSync } from "node:sqlite";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Ledger } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Effect, FileSystem, Layer, Path } from "effect";

import { planStory, sections } from "./PlanRows.test-support.ts";
import { TicketAdmission, tracker } from "./Tracker.ts";

it.effect(
  "scenario: A3 on a SQLite file that is closed after each lost reply, there is one plan",
  () =>
    Effect.gen(function* () {
      const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      const file = (yield* Path.Path).join(folder, "tickets.db");
      const { kept, answer, checked, rows } = yield* planStory(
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
      expect(kept.map((rows) => rows.length)).toEqual([1, 2, 3, 4, 4, 4]);
      for (const before of kept) expect(rows.slice(0, before.length)).toEqual(before);
      expect(answer).toEqual({ _tag: "recorded", ticket: 1, revision: 2 });
      expect(checked).toMatchObject({
        _tag: "ready",
        plan: { parts: sections(3).map((text) => ({ text })) },
      });
      expect(rows).toHaveLength(4);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
