import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

import { defaults, EntryId, RemoteLedger, Revision, LedgerMiddleware } from "@kalfa/ledger";
import * as SQLite from "@kalfa/ledger/sqlite";
import { BuildStamp, buildLayer } from "@kalfa/telemetry/ledger";
import { Context, Effect, Layer, Option, Result, Schema, Stream } from "effect";

import { Granted, RecordJson, keep, STREAM } from "../../src/Record.ts";

const old = "a".repeat(40);
const next = "b".repeat(40);
const repo = "example/project";
const controls = "handover/activation";
const activationId = EntryId.make("activate");
const decode = Schema.decodeUnknownOption(RecordJson);
const decodeGrant = Schema.decodeUnknownSync(Schema.toCodecJson(Granted));
class Gate extends Context.Service()("prototype/GrantGate") {}

const gate = Layer.succeed(Gate, {
  admit(entry, tx) {
    if (entry.stream !== STREAM || entry.type !== "Granted") return Result.void;
    if (Option.isNone(tx.get(controls, activationId))) return Result.void;
    const parsed = decode(entry.body);
    if (Option.isNone(parsed) || parsed.value._tag !== "Granted") {
      return Result.fail("Unrecognized grant");
    }
    const { given } = parsed.value;
    const relevant =
      given.repository === repo &&
      given.actions.some((action) => action === "open" || action === "close");
    if (!relevant) return Result.void;
    return entry.metadata.build?.["vcs.ref.head.revision"] === next
      ? Result.void
      : Result.fail("Old or unknown build");
  },
});

const at = "2026-01-01T12:00:00.000Z";
const askId = (n) => n.toString(16).padStart(32, "0");
const grant = (n, repository, asked, actions = asked) =>
  decodeGrant({
    _tag: "Granted",
    asker: "owner",
    ask: askId(n),
    at,
    for: { repository, actions: asked },
    given: {
      repository,
      account: { id: 123, name: "example[bot]" },
      gives: actions,
      actions,
      expires: "2026-01-01T13:00:00.000Z",
    },
  });

const result = Schema.decodeUnknownSync(RecordJson)({
  _tag: "ChangeRequestCloseAttempt",
  asker: "owner",
  ask: askId(1),
  at,
  for: { repository: repo, number: 7 },
  result: { _tag: "Closed" },
});
const db = new DatabaseSync(":memory:");
const ledger = SQLite.layer(SQLite.fromNodeSqlite(db), defaults, [Gate]).pipe(Layer.provide(gate));

const experiment = Effect.gen(function* () {
  const remote = yield* RemoteLedger;
  const as = (build, operation) =>
    operation.pipe(
      Effect.provide(
        LedgerMiddleware.wrapRemote(BuildStamp).pipe(
          Layer.provide([
            Layer.succeed(RemoteLedger, remote),
            buildLayer({ revision: build, version: "0.0.0" }),
          ]),
        ),
      ),
    );
  const checks = [];
  const check = Effect.fnUntraced(function* (label, operation, refusal) {
    const answer = yield* Effect.result(operation);
    if (refusal) {
      assert(Result.isFailure(answer));
      assert.equal(answer.failure._tag, "AdmissionRefused");
    } else {
      assert(Result.isSuccess(answer));
    }
    checks.push(label);
  });
  const prior = grant(1, repo, ["open", "close"]);
  yield* check("old grant admitted before gate", as(old, keep(prior, 0)), false);
  yield* remote.append(controls, activationId, { type: "Activated", body: { build: next } });
  yield* check("exact retry receives old placement", as(old, keep(prior, 0)), false);
  yield* check(
    "new old close/open grant refused",
    as(old, keep(grant(2, repo, ["open", "close"]), 0)),
    true,
  );
  yield* check(
    "wider actual grant refused",
    as(old, keep(grant(3, repo, ["read"], ["read", "open", "close"]), 0)),
    true,
  );
  yield* check(
    "push-only grant allowed",
    as(old, keep(grant(4, repo, ["read", "push"]), 0)),
    false,
  );
  yield* check(
    "comment-only grant allowed",
    as(old, keep(grant(5, repo, ["read", "comment"]), 0)),
    false,
  );
  yield* check(
    "other repository grant allowed",
    as(old, keep(grant(6, "example/other", ["open", "close"]), 0)),
    false,
  );
  yield* check("missing stamp fails closed", keep(grant(7, repo, ["open", "close"]), 0), true);
  yield* check(
    "approved new build granted",
    as(next, keep(grant(8, repo, ["open", "close"]), 0)),
    false,
  );
  yield* check("old result may still be recorded", as(old, keep(result, 0)), false);
  assert.throws(() => grant(9, repo, ["*"]), "actions are literal, not wildcard");
  checks.push("wildcard invalid under real Granted schema");
  const rows = yield* Stream.runCollect(remote.read(STREAM, Revision.make(0)));
  assert.equal(rows.length, 6);
  assert.equal(rows[0].metadata.build["vcs.ref.head.revision"], old);
  assert.equal(rows.filter((row) => row.body.ask === askId(1) && row.type === "Granted").length, 1);
  console.log(checks.join("\n"));
  console.log(
    `${rows.length} actual SQLite records. Refused and exact duplicate entries did not append.`,
  );
});

try {
  await Effect.runPromise(experiment.pipe(Effect.provide(ledger)));
} finally {
  db.close();
}
