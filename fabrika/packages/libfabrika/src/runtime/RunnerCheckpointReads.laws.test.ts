// Ticket 2996, fabrika/: a live runner reads its checkpoint only when it folds. Real runner, mailbox,
// checkpoint and in-memory SQLite (the world of RunnerWorld.test-support.ts, with the door's append
// on). A law counts the statements on the runner's `Sql` whose rows carry checkpoint text.
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import { Arbitrary, Effect, Schema } from "effect";

import type { Accounting } from "../processes/Quotas.ts";
import type { Sql } from "../Sql.ts";
import { delivery, letterId, OWNER, PID, world } from "./RunnerWorld.test-support.ts";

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

// Ticket 3049, fabrika/: a cold open saves recovery only when its loaded build moves the journal.
/** Records every journal charge, even when a save wrote no rows. */
const account = (charges: Array<number>): Accounting => ({
  check: Effect.void,
  recordFault: () => Effect.void,
  change: (operation, writes) => {
    if (operation === "journal") {
      charges.push(writes);
    }
  },
  protect: (step) => step(),
  status: Effect.die("these laws read no account status"),
  resume: Effect.void,
});

const idle = { _tag: "idle", process: PID };

const coldOpen = Effect.fnUntraced(function* (hash: string) {
  const w = yield* world();
  yield* Effect.scoped(w.open([]));
  expect(yield* w.savedRecovery).toMatchObject({ build: "test", journal: idle });

  const charges: Array<number> = [];
  const requestedBuilds: Array<string | undefined> = [];
  const opened = yield* Effect.scoped(
    Effect.gen(function* () {
      const runner = yield* w.cold({
        accounting: account(charges),
        loadHash: (requestedBuild) => {
          requestedBuilds.push(requestedBuild);

          return hash;
        },
      });

      return yield* runner.open("watcher");
    }),
  );
  expect(opened.view).toEqual({ count: 0 });
  expect(requestedBuilds, "the cold loader requests the saved build").toEqual(["test"]);

  return { charges, saved: yield* w.savedRecovery };
});

it.effect("scenario: T3049 L1: a cold open on the saved build attempts no recovery save", () =>
  Effect.gen(function* () {
    const { charges, saved } = yield* coldOpen("test");
    expect(charges, "journal save attempts").toEqual([]);
    expect(saved).toMatchObject({ build: "test", journal: idle });
  }),
);

it.effect(
  "scenario: T3049 L2: a cold open on another build saves it in the same idle journal once",
  () =>
    Effect.gen(function* () {
      const { charges, saved } = yield* coldOpen("next");
      expect(saved?.build, "persisted build").toBe("next");
      expect(saved?.journal).toEqual(idle);
      expect(charges, "journal save attempts").toEqual([1]);
    }),
);
