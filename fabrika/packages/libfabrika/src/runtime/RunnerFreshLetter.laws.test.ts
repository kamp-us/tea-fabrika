// Ticket 2852, fabrika/: a fresh letter costs the same work whatever came before it. Real runner, mailbox,
// checkpoint, watchers and in-memory SQLite (the world of RunnerWorld.test-support.ts, with the door's
// append on). A law counts what the runner's `Sql` is sent and the `JSON.stringify` calls it makes
// during each `runner.msg`, through stand-ins, never wall time.
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { vi } from "vitest";

import type { Sql } from "../Sql.ts";
import { delivery, letterId, OWNER, world } from "./RunnerWorld.test-support.ts";

/** What one `runner.msg` sent the runner's own `Sql`. */
type Sent = { transactions: number; creates: number; journalReads: number };

/** The runner's `Sql`, counting its transactions, its CREATE statements and its reads of the journal row in `sent`. */
const counting =
  (sent: Sent) =>
  (sql: Sql): Sql => ({
    exec: (query, ...params) => {
      if (/^\s*CREATE\b/i.test(query)) {
        sent.creates++;
      }

      // The journal row only: its generation and receipt tables are other names.
      if (/\bFROM process_recovery\b(?!_)/.test(query)) {
        sent.journalReads++;
      }

      return sql.exec(query, ...params);
    },
    transaction: (step) => {
      sent.transactions++;

      return sql.transaction(step);
    },
    size: () => sql.size(),
  });

const Body = Schema.String.check(Schema.isMaxLength(64));

/** Generator (i): 1 to 12 fresh letters, each with a body of 0 to 64 characters. */
const Letters = Arbitrary.schema(
  Schema.Array(Body).check(Schema.isMinLength(1), Schema.isMaxLength(12)),
);

const options = {
  arbitrary: { seed: 119120, runs: runsFor({ fast: 5, full: 30 }), concurrency: 1 },
  timeout: 120_000,
};

it.effect.prop(
  "T2852 L9: every accepted fresh letter costs the same: 16 transactions on its own Sql, 6 journal reads, the same JSON.stringify count, and no CREATE after the first",
  { bodies: Letters },
  ({ bodies }) =>
    Effect.gen(function* () {
      const sent: Sent = { transactions: 0, creates: 0, journalReads: 0 };
      const w = yield* world({ append: "send", wrap: counting(sent) });
      const runner = yield* w.open([]);
      const stringify = yield* Effect.acquireRelease(
        Effect.sync(() => vi.spyOn(JSON, "stringify")),
        (spy) => Effect.sync(() => spy.mockRestore()),
      );
      const letters: Array<Sent & { stringify: number }> = [];

      for (const [i, body] of bodies.entries()) {
        const before = { ...sent, stringify: stringify.mock.calls.length };
        const answer = yield* runner.msg(delivery(letterId(i + 1), i + 1, body, OWNER));
        expect(answer._tag, `letter ${i + 1} is accepted`).toBe("accepted");
        letters.push({
          transactions: sent.transactions - before.transactions,
          creates: sent.creates - before.creates,
          journalReads: sent.journalReads - before.journalReads,
          stringify: stringify.mock.calls.length - before.stringify,
        });
      }

      const [first] = letters;

      for (const [i, letter] of letters.entries()) {
        // Main sent 17: the watchers' read took one. The manager's 3 status reads and its ack run on
        // its own database in this world, so the plan's 21 and 20 are 17 and 16 here.
        expect(letter.transactions, `transactions for letter ${i + 1}`).toBe(16);
        expect(letter.journalReads, `journal row reads for letter ${i + 1}`).toBe(6);
        expect(letter.stringify, `JSON.stringify calls for letter ${i + 1}, as for the first`).toBe(
          first?.stringify,
        );

        if (i > 0) {
          expect(letter.creates, `CREATE statements for letter ${i + 1}`).toBe(0);
        }
      }
    }),
  options,
);
