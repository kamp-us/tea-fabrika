// Ticket 2852, next/: a checkpoint save reads the recovery journal only for an account. A recording
// `Sql` lists the statements one save sends, and a stand-in account records each charge, on
// in-memory node:sqlite; `recovering` on the same rows is the oracle for the charge's flag.
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import { Arbitrary, Cause, Context, Effect, Exit, Layer, Result, Schema } from "effect";
import * as Arr from "effect/Array";
import { processId } from "../Id.test-support.ts";
import { Doorbell } from "../ledger/Ledger.ts";
import * as LedgerSql from "../ledger/LedgerSql.ts";
import { nodeSql } from "../ledger/NodeSqlite.ts";
import type { Accounting } from "../processes/Quotas.ts";
import type { Sql } from "../Sql.ts";
import { ProcessStore } from "./ProcessStore.ts";
import { recovering } from "./RecoveryStore.ts";

const PID = Effect.runSync(processId);

const NAME = "counter:1";

const small = (maximum: number) => Schema.Int.check(Schema.isBetween({ minimum: 0, maximum }));

/** The journal row: none, in a state where the runner does the program's work, in recovery, or text that is not JSON. */
const JournalRow = Schema.Literals(["none", "idle", "checking", "stepping", "restarting", "writing_dead", "not_json"]);

/** Generator (h): one checkpoint save, with or without an account, over a journal row. */
const Save = Schema.Struct({
  account: Schema.Boolean,
  journal: JournalRow,
  count: small(9),
  placed: Schema.Array(small(3)).check(Schema.isMaxLength(3)),
});

const Saves = Arbitrary.array(Arbitrary.schema(Save), { minLength: 1, maxLength: 8 });

/** The store's Sql, recording every statement it is sent in `sent`. */
const recording = (sql: Sql, sent: Array<string>): Sql => ({
  exec: (query, ...params) => {
    sent.push(query);

    return sql.exec(query, ...params);
  },
  transaction: (step) => sql.transaction(step),
  size: () => sql.size(),
});

/** An account that takes every charge and records the recovery flag of each. */
const account = (flags: Array<boolean | undefined>): Accounting => ({
  check: Effect.void,
  recordFault: () => Effect.void,
  change: (_operation, _writes, _bytes, _at, recovery) => {
    flags.push(recovery);
  },
  protect: (step) => step(),
  status: Effect.die("these laws read no account status"),
  resume: Effect.void,
});

/** Writes the journal row as a recovery store saves it, or removes it. */
const writeJournal = (sql: Sql, state: typeof JournalRow.Type) => {
  sql.exec("CREATE TABLE IF NOT EXISTS process_recovery (name TEXT PRIMARY KEY, value TEXT NOT NULL)");
  sql.exec("DELETE FROM process_recovery");

  if (state === "not_json") {
    sql.exec("INSERT INTO process_recovery (name,value) VALUES (?,?)", NAME, "{ not json");
  } else if (state !== "none") {
    sql.exec(
      "INSERT INTO process_recovery (name,value) VALUES (?,?)",
      NAME,
      JSON.stringify({ v: 2, name: NAME, journal: { _tag: state }, receipts: [] }),
    );
  }
};

const memory = Effect.acquireRelease(
  Effect.sync(() => new DatabaseSync(":memory:")),
  (db) => Effect.sync(() => db.close()),
);

const storeOver = Effect.fnUntraced(function* (sql: Sql, accounting: Accounting | undefined) {
  const quiet = Layer.succeed(Doorbell, { ring: () => Effect.void });
  const context = yield* Layer.build(
    ProcessStore.layer(sql, accounting === undefined ? { process: PID } : { process: PID, accounting }).pipe(
      Layer.provide(LedgerSql.layer(sql, { reader: PID }).pipe(Layer.provide(quiet))),
    ),
  );

  return Context.get(context, ProcessStore);
});

const options = { arbitrary: { seed: 119120, runs: runsFor({ fast: 25, full: 200 }) }, timeout: 120_000 };

/** Makes each save on a charged and a free store over the same rows, and checks what it read and answered. */
const checkSaves = Effect.fnUntraced(function* (saves: ReadonlyArray<typeof Save.Type>) {
  const raw = nodeSql(yield* memory);
  const sent: Array<string> = [];
  const flags: Array<boolean | undefined> = [];
  const charged = yield* storeOver(recording(raw, sent), account(flags));
  const free = yield* storeOver(recording(raw, sent), undefined);

  for (const [i, save] of saves.entries()) {
    writeJournal(raw, save.journal);
    // A row that is not JSON makes `recovering` throw: only a save that reads the journal meets it.
    const expected = Result.try(() => recovering(raw));
    sent.length = 0;
    flags.length = 0;

    const exit = yield* Effect.exit(
      (save.account ? charged : free).save(
        { saved: { v: 1, build: "test", model: { count: save.count }, after: 0 }, turn: null, cmds: [] },
        Arr.map(Arr.dedupe(save.placed), (n) => ({ id: `letter_${i}_${n}`, rev: n + 1, pos: n + 1 })),
      ),
    );

    if (save.account && Result.isFailure(expected)) {
      expect(Exit.isFailure(exit), `save ${i + 1} with an account over a journal that is not JSON fails`).toBe(true);

      if (Exit.isFailure(exit)) {
        expect(Cause.squash(exit.cause)).toMatchObject({ _tag: "LedgerError", reason: "bad_row" });
      }

      continue;
    }

    expect(Exit.isSuccess(exit), `save ${i + 1} (journal ${save.journal}) answers: ${String(exit)}`).toBe(true);

    if (save.account) {
      expect(flags.length, `save ${i + 1} was charged`).toBeGreaterThan(0);
      expect(flags, `recovery flags in save ${i + 1} (journal ${save.journal})`).toEqual(
        Arr.map(flags, () => Result.getOrThrow(expected)),
      );
    } else {
      expect(
        Arr.filter(sent, (query) => query.includes("process_recovery")),
        `statements naming the journal in save ${i + 1} (journal ${save.journal})`,
      ).toEqual([]);
    }
  }
});

it.effect.prop(
  "T2852 L8: without an account a checkpoint save reads no recovery journal and succeeds whatever the row holds; with one, every charge's recovery flag is recovering() on the same rows, and a row that is not JSON fails the save",
  { saves: Saves },
  ({ saves }) => checkSaves(saves),
  options,
);

// Review of PR 2864: main failed a save with no account over a journal row that is not JSON; it now
// succeeds, since that save does not read the journal. With an account it still fails.
it.effect("pinned: T2852 L8, a journal row that is not JSON, with and without an account", () =>
  checkSaves([
    { account: false, journal: "not_json", count: 1, placed: [0] },
    { account: true, journal: "not_json", count: 2, placed: [1] },
  ]),
);
