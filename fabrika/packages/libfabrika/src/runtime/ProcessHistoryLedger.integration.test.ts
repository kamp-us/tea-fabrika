import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Schema } from "effect";
import * as fc from "fast-check";

import {
  A,
  B,
  again,
  CRASHED,
  events,
  first,
  from,
  manager,
  storage,
  W,
} from "../processes/Process.test-support.ts";
import { BadRow, ProcessHistory } from "../processes/ProcessHistory.ts";
import * as ProcessHistoryLedger from "../processes/ProcessHistoryLedger.ts";
import { ProcessManager } from "../processes/ProcessManager.ts";
import {
  invalidReasons,
  legacyReasonExamples,
  legacyReasons,
  overlongReasons,
} from "../processes/RestartReason.test-support.ts";
import * as Chaos from "./Chaos.ts";

const NAME = "counter:1";

describe("ProcessHistoryLedger reason replay", () => {
  it.effect("bounded legacy reasons project like canonical reasons; malformed rows do not", () =>
    Effect.promise(() =>
      fc.assert(
        fc.asyncProperty(legacyReasons, overlongReasons, (reason, overlong) => {
          const store = storage();
          const history = ProcessHistory.use((h) => h.read(NAME));

          return Effect.runPromise(
            Effect.gen(function* () {
              const processes = yield* ProcessManager;
              yield* processes.start(first(), from());
              yield* processes.exit(A, CRASHED, from());
              yield* processes.start(again(A), from());
              yield* processes.exit(B, CRASHED, from());
              yield* processes.start({ ...again(B), reason }, from());
              const rows = (yield* events(NAME)).filter((row) => row._tag === "restarted");
              const [canonical, legacy] = rows;
              expect(rows).toHaveLength(2);
              expect(rows.map((row) => row.body)).toMatchObject([
                { reason: "restart" },
                { reason },
              ]);
              const facts = (
                [
                  [canonical!, A, B],
                  [legacy!, B, W],
                ] as const
              ).map(([row, after, process]) => ({
                ref: row.id,
                rev: row.rev,
                arrivedAt: row.arrivedAt,
                name: NAME,
                after,
                process,
              }));
              expect((yield* history).restarts).toEqual(facts);
              expect(Chaos.restarts(rows)).toEqual(facts);

              const { reason: _reason, ...body } = Schema.decodeUnknownSync(
                Schema.Record(Schema.String, Schema.Json),
              )(legacy!.body);
              for (const malformed of invalidReasons(overlong)) {
                const damaged = malformed === undefined ? body : { ...body, reason: malformed };
                store.sql.exec(
                  "UPDATE entries SET body=? WHERE stream=? AND id=?",
                  JSON.stringify(damaged),
                  legacy!.stream,
                  legacy!.id,
                );
                expect(yield* Effect.result(history)).toMatchObject({
                  _tag: "Failure",
                  failure: { reason: expect.any(BadRow) },
                });
                expect(
                  Chaos.restarts((yield* events(NAME)).filter((row) => row._tag === "restarted")),
                ).toEqual(facts.slice(0, 1));
              }
            }).pipe(
              Effect.provide(ProcessHistoryLedger.layer.pipe(Layer.provideMerge(manager(store)))),
            ),
          );
        }),
        {
          seed: 119120,
          numRuns: 40,
          examples: legacyReasonExamples.map((reason) => [reason, "x".repeat(258)]),
        },
      ),
    ),
  );
});
