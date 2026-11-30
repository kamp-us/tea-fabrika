// Ticket 2996, next/: a live runner reads its checkpoint only when it folds. Real runner, mailbox,
// checkpoint and in-memory SQLite (the world of RunnerWorld.test-support.ts, with the door's append
// on). A law counts the statements on the runner's `Sql` whose rows carry checkpoint text.
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import type { Sql } from "../Sql.ts";
import { delivery, letterId, OWNER, world } from "./RunnerWorld.test-support.ts";

/** The runner's `Sql`, counting in `sent.reads` each statement whose answer holds checkpoint text. */
const counting =
  (sent: { reads: number }) =>
  (sql: Sql): Sql => ({
    exec: (query, ...params) => {
      const rows = sql.exec(query, ...params);

      if (rows.some((row) => "checkpoint" in row)) {
        sent.reads++;
      }

      return rows;
    },
    transaction: (step) => sql.transaction(step),
    size: () => sql.size(),
  });

const Body = Schema.String.check(Schema.isMaxLength(64));

/**
 * Generators (a) and (b): 0 to 8 accepted fresh letters (none is (a)), then 1 to 3 more
 * `open("watcher")` calls with no new letter.
 */
const Calls = Arbitrary.schema(
  Schema.Struct({
    bodies: Schema.Array(Body).check(Schema.isMaxLength(8)),
    opens: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 })),
  }),
);

const options = {
  arbitrary: { seed: 2996, runs: runsFor({ fast: 5, full: 30 }), concurrency: 1 },
  timeout: 120_000,
};

it.effect.prop(
  "T2996 L1: on a live runner, a call that folds no letter sends no checkpoint text read, and each accepted fresh letter sends exactly one",
  { calls: Calls },
  ({ calls }) =>
    Effect.gen(function* () {
      const sent = { reads: 0 };
      const w = yield* world({ append: "send", wrap: counting(sent) });
      const runner = yield* w.open([]);

      for (const [i, body] of calls.bodies.entries()) {
        const before = sent.reads;
        const answer = yield* runner.msg(delivery(letterId(i + 1), i + 1, body, OWNER));
        expect(answer._tag, `letter ${i + 1} is accepted`).toBe("accepted");
        expect(sent.reads - before, `checkpoint text reads for letter ${i + 1}`).toBe(1);
      }

      for (let i = 0; i < calls.opens; i++) {
        const before = sent.reads;
        yield* runner.open("watcher");
        expect(sent.reads - before, `checkpoint text reads for empty open ${i + 1}`).toBe(0);
      }
    }),
  options,
);
