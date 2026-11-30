// Ticket 2753, next/: a recovery store makes its tables once. L1 and L2 count the `CREATE`
// statements a counting `Sql` is sent, never wall time, on an in-memory node:sqlite database. A fresh
// store on the same rows is the oracle for every read the long-lived store answers.
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import * as Arr from "effect/Array";
import { nodeSql } from "../ledger/NodeSqlite.ts";
import type { Sql } from "../Sql.ts";
import { Receipt } from "./internal/recovery.ts";
import { recoveryStore, Storage } from "./RecoveryStore.ts";

/** The key of each Msg these laws write, made by a schema (0569, 0562). */
const Tag = Schema.TaggedUnion({
  save: {},
});

const NAME = "writer:1";

const PROCESS = "process_0000000000e008000000000001";

const CAPACITY = 1024 ** 3;

/** A journal as the runner saves it: its own fields beside every receipt it holds. */
const Journal = Schema.Struct({ name: Schema.String, n: Schema.Int, receipts: Schema.Array(Receipt) });

const store = (sql: Sql) => recoveryStore(sql, { name: NAME, capacity: CAPACITY, schema: Journal });

const small = (maximum: number) => Schema.Int.check(Schema.isBetween({ minimum: 0, maximum }));

/** One call on the store. A few letters only, so receipts and inputs are often found. */
const Call = Schema.Struct({
  move: Schema.Literals(["load", "save", "receipt", "input"]),
  letter: small(3),
  n: small(2),
  receipts: Schema.Array(small(3)).check(Schema.isMaxLength(3)),
});

type Call = typeof Call.Type;

/** Generator (a): 1 to 24 calls on one store. */
const Tape = Arbitrary.array(Arbitrary.schema(Call), { minLength: 1, maxLength: 24 });

const letter = (i: number) => `letter-${i}`;

const journal = (call: Call) => ({
  name: NAME,
  n: call.n,
  receipts: Arr.map(Arr.dedupe(call.receipts), (i) => ({
    letter: letter(i),
    input: { ...Tag.cases.save.make({}), value: call.n },
    errors: [],
    tries: 1,
    result: null,
    process: PROCESS,
  })),
});

/** What one call answers on `on`: the read's value, or nothing for a save. */
const answer = (on: ReturnType<typeof store>, call: Call) => {
  switch (call.move) {
    case "load":
      return on.load;
    case "save":
      return on.save(journal(call));
    case "receipt":
      return on.receipt(letter(call.letter));
    case "input":
      return on.input(letter(call.letter));
  }
};

const isCreate = (query: string) => /^\s*CREATE\b/i.test(query);

/** The store's Sql, counting every `CREATE` it is sent, and throwing the `throwAt`-th one (from 0) once. */
const counting = (sql: Sql, options: { readonly throwAt: number | null }) => {
  const count = { creates: 0, thrown: false };

  const wrapped: Sql = {
    exec: (query, ...params) => {
      if (isCreate(query)) {
        count.creates++;

        if (options.throwAt !== null && count.creates === options.throwAt + 1 && !count.thrown) {
          count.thrown = true;
          throw new Error("SQLITE_IOERR planted at one of the store's CREATE statements");
        }
      }

      return sql.exec(query, ...params);
    },
    transaction: (step) => sql.transaction(step),
    size: () => sql.size(),
  };

  return { sql: wrapped, count };
};

const memory = Effect.acquireRelease(
  Effect.sync(() => new DatabaseSync(":memory:")),
  (db) => Effect.sync(() => db.close()),
);

/** Runs `call` on the long-lived store, then on a fresh store over the same rows, and compares. */
const sameAsFresh = Effect.fnUntraced(function* (kept: ReturnType<typeof store>, raw: Sql, call: Call) {
  const mine = yield* Effect.exit(answer(kept, call));
  expect(Exit.isSuccess(mine), `${call.move} answers: ${String(mine)}`).toBe(true);

  if (call.move !== "save") {
    expect(mine).toEqual(yield* Effect.exit(answer(store(raw), call)));
  }
});

const options = { arbitrary: { seed: 119120, runs: runsFor({ fast: 25, full: 200 }) }, timeout: 120_000 };

it.effect.prop(
  "L1: a recovery store sends each of its CREATE statements once, on its first call, whatever the tape; every read answers as a fresh store's",
  { tape: Tape },
  ({ tape }) =>
    Effect.gen(function* () {
      const raw = nodeSql(yield* memory);
      const { sql, count } = counting(raw, { throwAt: null });
      const kept = store(sql);

      for (const [i, call] of tape.entries()) {
        yield* sameAsFresh(kept, raw, call);
        expect(count.creates, `CREATE statements sent after call ${i + 1} (${call.move})`).toBe(3);
      }
    }),
  options,
);

it.effect.prop(
  "L2: a call whose CREATE throws fails with Storage; the next call sends the CREATE statements again and answers as a fresh store",
  // Generator (b): the tape, and which of the 3 CREATE statements throws, so the tables before it exist.
  { tape: Tape, throwAt: Arbitrary.schema(small(2)) },
  ({ tape, throwAt }) =>
    Effect.gen(function* () {
      const raw = nodeSql(yield* memory);
      const { sql, count } = counting(raw, { throwAt });
      const kept = store(sql);
      const [first, ...rest] = tape;

      if (first === undefined) {
        return;
      }

      const failed = yield* Effect.flip(answer(kept, first));
      expect(failed.reason).toBeInstanceOf(Storage);
      expect(count.creates, "the failed call sent the CREATE statements up to the one that threw").toBe(throwAt + 1);

      // The next call goes first, before any fresh store makes the tables for it.
      for (const [i, call] of [first, ...rest].entries()) {
        yield* sameAsFresh(kept, raw, call);
        expect(count.creates, `CREATE statements sent after retry call ${i + 1} (${call.move})`).toBe(throwAt + 1 + 3);
      }
    }),
  options,
);
