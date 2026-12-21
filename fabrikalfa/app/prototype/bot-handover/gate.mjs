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

const closeAttempt = (n, number, result) =>
  Schema.decodeUnknownSync(RecordJson)({
    _tag: "ChangeRequestCloseAttempt",
    asker: "owner",
    ask: askId(n),
    at,
    for: { repository: repo, number },
    result,
  });

const uncertain = { _tag: "Failed", why: { reason: "write_may_have_applied" } };

// Finite migration example: a trusted, complete history for one known old build.
// Until a legacy close attempt identifies the target, a grant might have affected any pull.
const holds = (rows, fencePosition) => {
  const grants = rows.filter(
    (row) =>
      row.position < fencePosition &&
      row.type === "Granted" &&
      row.body.given.repository === repo &&
      row.body.given.actions.some((action) => action === "open" || action === "close"),
  );
  return grants.flatMap((row) => {
    // An unfamiliar predecessor cannot safely be skipped.
    if (row.metadata.build?.["vcs.ref.head.revision"] !== old)
      return [{ ask: row.body.ask, number: "all" }];
    const answer = rows.find(
      (other) =>
        other.type === "ChangeRequestCloseAttempt" &&
        other.position > row.position &&
        other.metadata.build?.["vcs.ref.head.revision"] === old &&
        other.body.for.repository === row.body.given.repository &&
        other.body.ask === row.body.ask &&
        other.body.asker === row.body.asker,
    );
    if (answer?.body.result._tag === "Closed") return [];
    return [{ ask: row.body.ask, number: answer?.body.for.number ?? "all" }];
  });
};

const blocks = (held, number) =>
  held.some((item) => item.number === "all" || item.number === number);

const run = async (effect) => {
  const db = new DatabaseSync(":memory:");
  const ledger = SQLite.layer(SQLite.fromNodeSqlite(db), defaults, [Gate]).pipe(
    Layer.provide(gate),
  );
  try {
    await Effect.runPromise(effect.pipe(Effect.provide(ledger)));
  } finally {
    db.close();
  }
};

const stamped = (remote, build, operation) =>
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

const cleanInstall = Effect.gen(function* () {
  const remote = yield* RemoteLedger;
  yield* stamped(remote, old, keep(grant(12, repo, ["read", "push"]), 0));
  yield* stamped(remote, old, keep(grant(13, "example/other", ["open", "close"]), 0));
  const fence = yield* remote.append(controls, activationId, {
    type: "Activated",
    body: { build: next },
  });
  const refused = yield* Effect.result(
    stamped(remote, old, keep(grant(14, repo, ["open", "close"]), 0)),
  );
  assert(Result.isFailure(refused));
  assert.equal(refused.failure._tag, "AdmissionRefused");
  const rows = yield* Stream.runCollect(remote.read(STREAM, Revision.make(0)));
  assert.equal(rows.length, 2);
  const held = holds(rows, fence.position);
  assert.deepEqual(held, []);
  assert.equal(blocks(held, 7), false);
  console.log("clean install: no matching legacy grant, no PR hold");
});

const experiment = Effect.gen(function* () {
  const remote = yield* RemoteLedger;
  const as = (build, operation) => stamped(remote, build, operation);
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
  yield* check(
    "second old grant admitted before gate",
    as(old, keep(grant(10, repo, ["open", "close"]), 0)),
    false,
  );
  yield* check(
    "third old grant admitted before gate",
    as(old, keep(grant(11, repo, ["open", "close"]), 0)),
    false,
  );
  const fence = yield* remote.append(controls, activationId, {
    type: "Activated",
    body: { build: next },
  });
  yield* check("exact retry receives old placement", as(old, keep(prior, 0)), false);
  const readHolds = Effect.map(Stream.runCollect(remote.read(STREAM, Revision.make(0))), (rows) =>
    holds(rows, fence.position),
  );
  const allHeld = yield* readHolds;
  assert.deepEqual(
    allHeld,
    [1, 10, 11].map((n) => ({ ask: askId(n), number: "all" })),
  );
  assert.equal(blocks(allHeld, 7), true);
  assert.equal(blocks(allHeld, 8), true);
  checks.push(
    "a repeated grant stays in the original set. A missing target holds every possible PR",
  );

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
  yield* check(
    "old uncertain result may still be recorded",
    as(old, keep(closeAttempt(1, 7, uncertain), 0)),
    false,
  );
  const firstNarrow = yield* readHolds;
  assert.deepEqual(firstNarrow, [
    { ask: askId(1), number: 7 },
    { ask: askId(10), number: "all" },
    { ask: askId(11), number: "all" },
  ]);
  assert.equal(blocks(firstNarrow, 8), true);
  yield* check(
    "independent uncertain result may still be recorded",
    as(old, keep(closeAttempt(11, 9, uncertain), 0)),
    false,
  );
  yield* check(
    "separate affirmative result may still be recorded",
    as(old, keep(closeAttempt(10, 7, { _tag: "Closed" }), 0)),
    false,
  );
  const narrow = yield* readHolds;
  assert.deepEqual(narrow, [
    { ask: askId(1), number: 7 },
    { ask: askId(11), number: 9 },
  ]);
  assert.equal(blocks(narrow, 7), true);
  assert.equal(blocks(narrow, 8), false);
  assert.equal(blocks(narrow, 9), true);
  checks.push(
    "late evidence narrows one hold. A terminal answer clears only its ask. PR 8 can proceed",
  );

  assert.throws(() => grant(9, repo, ["*"]), "actions are literal, not wildcard");
  checks.push("wildcard invalid under real Granted schema");
  const rows = yield* Stream.runCollect(remote.read(STREAM, Revision.make(0)));
  assert.equal(rows.length, 10);
  // Negative controls: neither a missing build stamp nor a different
  // repository's answer can remove the last repository-wide hold.
  const unknownBuild = rows.map((row) =>
    row.body.ask === askId(10) && row.type === "Granted" ? { ...row, metadata: {} } : row,
  );
  assert.equal(blocks(holds(unknownBuild, fence.position), 8), true);
  const wrongRepo = rows.map((row) =>
    row.body.ask === askId(10) && row.type === "ChangeRequestCloseAttempt"
      ? { ...row, body: { ...row.body, for: { repository: "example/other", number: 7 } } }
      : row,
  );
  assert.equal(blocks(holds(wrongRepo, fence.position), 8), true);
  assert.equal(rows[0].metadata.build["vcs.ref.head.revision"], old);
  assert.equal(rows.filter((row) => row.body.ask === askId(1) && row.type === "Granted").length, 1);
  console.log(checks.join("\n"));
  console.log(
    `${rows.length} actual SQLite records. Refused and exact duplicate entries did not append.`,
  );
});

await run(cleanInstall);
await run(experiment);
