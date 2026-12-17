// Ticket 2852, fabrika/: saved replies make their table once, before any transaction. A counting `Sql`
// counts the CREATE statements the layer sends, never wall time, on in-memory node:sqlite. A twin
// database where a fresh layer makes every call is the oracle for every answer and saved row.
import { DatabaseSync } from "node:sqlite";

import { expect, it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import { Arbitrary, Context, Effect, Exit, Layer, Schema } from "effect";
import * as Str from "effect/String";

import { InputId } from "../Id.ts";
import { nodeSql } from "../ledger/NodeSqlite.ts";
import type { Sql } from "../Sql.ts";
import { type Reply, Replies } from "./Replies.ts";
import * as RepliesSql from "./RepliesSql.ts";

const small = (maximum: number) => Schema.Int.check(Schema.isBetween({ minimum: 0, maximum }));

/** One call: read a reply, or remember one, under one of a few names and letters, so keys repeat. */
const Call = Schema.Struct({
  call: Schema.Literals(["reply", "remember"]),
  name: small(1),
  id: small(2),
  /** `quota` is never saved; the rest are a program's own refusals. */
  reason: Schema.Literals(["quota", "full", "no"]),
});

type Call = typeof Call.Type;

/** Generator (g): 1 to 16 calls after the first, cut, remember. */
const Tape = Arbitrary.array(Arbitrary.schema(Call), { minLength: 1, maxLength: 16 });

const parent = (n: number) =>
  Schema.decodeUnknownSync(InputId)(`input_0000000000e008${Str.padStart(12, "0")(n.toString(16))}`);

const reply = (call: Call): Reply => ({
  name: `counter:${call.name}`,
  id: `letter_${call.id}`,
  parent: parent(call.id + 1),
  by: "SHA256:fixture",
  for: "person-test",
  digest: `digest-${call.id}`,
  answer: { _tag: "refused", reason: call.reason },
});

/** What the layer sent a `Sql`. */
type Sent = { creates: number };

/** The layer's `Sql`, counting in `sent`, and throwing once, after its step ran, in the transaction `cut` arms. */
const counting = (sql: Sql, sent: Sent, cut: { armed: boolean }): Sql => ({
  exec: (query, ...params) => {
    if (/^\s*CREATE\b/i.test(query)) {
      sent.creates++;
    }

    return sql.exec(query, ...params);
  },
  transaction: (step) =>
    sql.transaction(() => {
      const answer = step();

      if (cut.armed) {
        cut.armed = false;
        throw new Error("SQLITE_IOERR planted after the step ran inside its transaction");
      }

      return answer;
    }),
  size: () => sql.size(),
});

const memory = Effect.acquireRelease(
  Effect.sync(() => new DatabaseSync(":memory:")),
  (db) => Effect.sync(() => db.close()),
);

const build = Effect.fnUntraced(function* (sql: Sql) {
  return Context.get(yield* Layer.build(RepliesSql.layer(sql, { capacity: 1024 ** 3 })), Replies);
});

const answer = (replies: Replies["Service"], call: Call) =>
  call.call === "reply"
    ? replies.reply(`counter:${call.name}`, `letter_${call.id}`)
    : replies.rememberReply(reply(call));

/** The saved rows, if the table exists. */
const rows = (sql: Sql) =>
  sql.exec("SELECT name FROM sqlite_master WHERE name='process_replies'").length === 0
    ? []
    : sql.exec("SELECT * FROM process_replies ORDER BY name, id");

const options = {
  arbitrary: { seed: 119120, runs: runsFor({ fast: 25, full: 200 }) },
  timeout: 120_000,
};

it.effect.prop(
  "T2852 L7: the replies layer sends its CREATE once; after a first remember whose transaction rolled back, every call answers and writes as a fresh layer's",
  { tape: Tape, first: Arbitrary.schema(Call) },
  ({ tape, first }) =>
    Effect.gen(function* () {
      const raw = nodeSql(yield* memory);
      const twin = nodeSql(yield* memory);
      const sent: Sent = { creates: 0 };
      const cut = { armed: true };
      const kept = yield* build(counting(raw, sent, cut));

      // A quota refusal is never saved, so the first call remembers one that is.
      const cutCall: Call = { ...first, call: "remember", reason: "no" };
      const failed = yield* Effect.exit(answer(kept, cutCall));
      expect(Exit.isFailure(failed), "the cut remember fails").toBe(true);
      expect(cut.armed, "the cut was met").toBe(false);
      expect(sent.creates, "CREATE statements after the cut call").toBe(1);

      for (const [i, call] of tape.entries()) {
        const exit = yield* Effect.exit(answer(kept, call));
        const fresh = yield* Effect.exit(answer(yield* build(twin), call));

        expect(
          exit,
          `call ${i + 1} (${call.call}, ${call.reason}) answers as a fresh layer`,
        ).toEqual(fresh);
        expect(rows(raw), `rows after call ${i + 1}`).toEqual(rows(twin));
        expect(sent.creates, `CREATE statements after call ${i + 1}`).toBe(1);
      }
    }),
  options,
);
