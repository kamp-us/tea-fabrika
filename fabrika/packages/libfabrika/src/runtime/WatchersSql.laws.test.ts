// Ticket 2852, fabrika/: saved watchers make their table once and read with no transaction. A counting
// `Sql` counts the transactions and CREATE statements the layer sends, never wall time, on in-memory
// node:sqlite. A twin database where a fresh layer makes every call is the oracle for every
// delivery and saved row.
import { DatabaseSync } from "node:sqlite";

import { expect, it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import { Arbitrary, Context, Effect, Exit, Layer, Schema } from "effect";

import { nodeSql } from "../ledger/NodeSqlite.ts";
import type { Sql } from "../Sql.ts";
import { type Update, WatcherManager } from "./Entry.ts";
import { Gone, Unreachable, WatcherManagerError } from "./WatcherManager.ts";
import { Watchers } from "./Watchers.ts";
import * as WatchersSql from "./WatchersSql.ts";

const NAME = "counter:1";

const small = (maximum: number) => Schema.Int.check(Schema.isBetween({ minimum: 0, maximum }));

/** What the manager answers one delivery: sent, the client is gone, or it could not be reached. */
const Outcome = Schema.Literals(["sent", "gone", "unknown"]);

type Outcome = typeof Outcome.Type;

/** One call on the layer: which, for which of 4 clients, and what each of its deliveries meets. */
const Call = Schema.Struct({
  call: Schema.Literals(["open", "publish"]),
  client: small(3),
  outcomes: Schema.Array(Outcome).check(Schema.isMaxLength(4)),
});

type Call = typeof Call.Type;

/** Generator (f): 2 to 20 calls, with 0 to 4 clients held. */
const Walk = Arbitrary.array(Arbitrary.schema(Call), { minLength: 2, maxLength: 20 });

/** What the layer sent a `Sql`. */
type Sent = { transactions: number; creates: number };

/** The layer's `Sql`, counting in `sent`, and throwing once, after its step ran, in the transaction `cut` arms. */
const counting = (sql: Sql, sent: Sent, cut: { armed: boolean }): Sql => ({
  exec: (query, ...params) => {
    if (/^\s*CREATE\b/i.test(query)) {
      sent.creates++;
    }

    return sql.exec(query, ...params);
  },
  transaction: (step) => {
    sent.transactions++;

    return sql.transaction(() => {
      const answer = step();

      if (cut.armed) {
        cut.armed = false;
        throw new Error("SQLITE_IOERR planted after the step ran inside its transaction");
      }

      return answer;
    });
  },
  size: () => sql.size(),
});

/** A manager that answers each delivery of a call from its script, and records every delivery. */
const scripted = () => {
  const deliveries: Array<{ readonly client: string; readonly update: Update }> = [];
  const script: { outcomes: ReadonlyArray<Outcome>; next: number; gone: number } = {
    outcomes: [],
    next: 0,
    gone: 0,
  };

  const publish = (client: string, update: Update) =>
    Effect.suspend(() => {
      deliveries.push({ client, update });
      const outcome = script.outcomes[script.next++] ?? "sent";

      if (outcome === "gone") {
        script.gone++;

        return Effect.fail(new WatcherManagerError({ reason: new Gone({ cause: null }) }));
      }

      return outcome === "unknown"
        ? Effect.fail(new WatcherManagerError({ reason: new Unreachable({ cause: null }) }))
        : Effect.void;
    });

  /** Sets the script for the next call. */
  const play = (outcomes: ReadonlyArray<Outcome>) => {
    script.outcomes = outcomes;
    script.next = 0;
    script.gone = 0;
  };

  return { publish, deliveries, play, script };
};

const memory = Effect.acquireRelease(
  Effect.sync(() => new DatabaseSync(":memory:")),
  (db) => Effect.sync(() => db.close()),
);

const build = Effect.fnUntraced(function* (
  sql: Sql,
  publish: WatcherManager["Service"]["publish"],
) {
  const context = yield* Layer.build(
    WatchersSql.layer(sql, { name: NAME, build: "test" }).pipe(
      Layer.provide(Layer.succeed(WatcherManager, { publish })),
    ),
  );

  return Context.get(context, Watchers);
});

const client = (i: number) => `client-${i}`;

const answer = (watchers: Watchers["Service"], call: Call, rev: number) =>
  call.call === "open"
    ? watchers.open(client(call.client), { type: "whole", rev, view: { count: rev } })
    : watchers.publish({ type: "patch", base: rev - 1, rev, patch: [] });

/** The saved rows, if the table exists. */
const rows = (sql: Sql) =>
  sql.exec("SELECT name FROM sqlite_master WHERE name='process_watchers'").length === 0
    ? []
    : sql.exec("SELECT * FROM process_watchers ORDER BY name");

/** The twin: the same call through a fresh layer over its own rows, as each call did before. */
const twinCall = Effect.fnUntraced(function* (twin: Sql, call: Call, rev: number) {
  const manager = scripted();
  manager.play(call.outcomes);
  const exit = yield* Effect.exit(answer(yield* build(twin, manager.publish), call, rev));

  return { exit, deliveries: manager.deliveries };
});

const options = {
  arbitrary: { seed: 119120, runs: runsFor({ fast: 25, full: 200 }) },
  timeout: 120_000,
};

it.effect.prop(
  "T2852 L6: publish runs no transaction, open runs one, each gone client ends in one more; the layer sends its CREATE once; deliveries and rows equal a fresh layer per call",
  { walk: Walk },
  ({ walk }) =>
    Effect.gen(function* () {
      const raw = nodeSql(yield* memory);
      const twin = nodeSql(yield* memory);
      const sent: Sent = { transactions: 0, creates: 0 };
      const manager = scripted();
      const kept = yield* build(counting(raw, sent, { armed: false }), manager.publish);

      for (const [i, call] of walk.entries()) {
        const before = { ...sent, deliveries: manager.deliveries.length };
        manager.play(call.outcomes);
        const exit = yield* Effect.exit(answer(kept, call, i + 1));
        const fresh = yield* twinCall(twin, call, i + 1);

        expect(exit, `call ${i + 1} (${call.call}) answers as a fresh layer`).toEqual(fresh.exit);
        expect(manager.deliveries.slice(before.deliveries)).toEqual(fresh.deliveries);
        expect(rows(raw), `rows after call ${i + 1}`).toEqual(rows(twin));
        expect(
          sent.transactions - before.transactions,
          `transactions in call ${i + 1} (${call.call})`,
        ).toBe((call.call === "open" ? 1 : 0) + manager.script.gone);
        expect(sent.creates, `CREATE statements after call ${i + 1}`).toBe(1);
      }
    }),
  options,
);

it.effect.prop(
  "T2852 L7: after a first open whose transaction rolled back, the layer still finds its table and answers as a fresh layer",
  { walk: Walk },
  ({ walk }) =>
    Effect.gen(function* () {
      const raw = nodeSql(yield* memory);
      const twin = nodeSql(yield* memory);
      const sent: Sent = { transactions: 0, creates: 0 };
      const cut = { armed: true };
      const manager = scripted();
      const kept = yield* build(counting(raw, sent, cut), manager.publish);

      const first = yield* Effect.exit(answer(kept, { call: "open", client: 0, outcomes: [] }, 0));
      expect(Exit.isFailure(first), "the cut open fails").toBe(true);
      expect(cut.armed, "the cut was met").toBe(false);

      for (const [i, call] of walk.entries()) {
        manager.play(call.outcomes);
        const before = manager.deliveries.length;
        const exit = yield* Effect.exit(answer(kept, call, i + 1));
        const fresh = yield* twinCall(twin, call, i + 1);

        expect(exit, `call ${i + 1} (${call.call}) answers as a fresh layer`).toEqual(fresh.exit);
        expect(manager.deliveries.slice(before)).toEqual(fresh.deliveries);
        expect(rows(raw), `rows after call ${i + 1}`).toEqual(rows(twin));
      }
    }),
  options,
);
