import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";

import { EntryId, Ledger, Revision } from "@kalfa/ledger";
import * as SqliteLedger from "@kalfa/ledger/sqlite";
import { Deferred, Duration, Effect, Fiber, Option, Result, Schema, Stream } from "effect";

const Request = Schema.Struct({
  issuer: Schema.String,
  id: Schema.String,
  callers: Schema.Array(Schema.String),
  run: Schema.String,
  provider: Schema.String,
  argument: Schema.Literal("reviewMaxAge"),
});
type Request = typeof Request.Type;
const Decision = Schema.Struct({ request: Request, duration: Schema.DurationFromMillis });
type Decision = typeof Decision.Type;
const encode = Schema.encodeSync(Decision);
const decode = Schema.decodeUnknownSync(Decision);
const stream = "public-setting-decisions";
const key = (request: Request) =>
  EntryId.make(Buffer.from(JSON.stringify([request.issuer, request.id])).toString("base64url"));

const dir = mkdtempSync(join(tmpdir(), "kalfa-parallel-"));
const db = new DatabaseSync(join(dir, "ledger.db"));

try {
  await Effect.runPromise(
    Effect.gen(function* () {
      const ledger = yield* Ledger;
      const source = new Map([
        ["project-config", 300_000],
        ["urgent-config", 30_000],
      ]);
      const reads: string[] = [];
      const completed: string[] = [];

      // This fixture supplies requests already checked by a trusted owner, and
      // models the provider with an in-memory map. The transaction is real.
      function resolve(request: Request) {
        return ledger.transaction((tx) => {
          const existing = tx.get(stream, key(request));
          if (Option.isSome(existing)) {
            const decision = decode(existing.value.body);
            return isDeepStrictEqual(decision.request, request) ? decision : "conflict";
          }
          const value = source.get(request.provider);
          assert(value !== undefined);
          reads.push(request.run);
          const decision: Decision = { request, duration: Duration.millis(value) };
          const entry = tx.append(stream, key(request), { type: "read", body: encode(decision) });
          assert(Result.isSuccess(entry));
          return decision;
        });
      }

      // The consumer knows its original request, and looks up the owner's
      // saved decision. Even a well-typed incoming reply is only evidence.
      function accept(expected: Request, evidence: unknown) {
        return ledger.transaction((tx) => {
          const parsed = Schema.decodeUnknownResult(Decision)(evidence);
          if (Result.isFailure(parsed)) return "refused";
          const received = parsed.success;
          if (!isDeepStrictEqual(received.request, expected)) return "refused";
          const row = tx.get(stream, key(expected));
          if (Option.isNone(row)) return "refused";
          const saved = decode(row.value.body);
          if (!isDeepStrictEqual(saved.request, expected)) return "refused";
          if (!isDeepStrictEqual(encode(saved), encode(received))) return "refused";
          return Duration.toMillis(saved.duration);
        });
      }

      const ada: Request = {
        issuer: "ada-device",
        id: "read-7",
        callers: ["Ada"],
        run: "land-7",
        provider: "project-config",
        argument: "reviewMaxAge",
      };
      const noor: Request = {
        issuer: "noor-device",
        id: "read-8",
        callers: ["Noor", "Scout"],
        run: "land-8",
        provider: "urgent-config",
        argument: "reviewMaxAge",
      };

      const startedAda = yield* Deferred.make<void>();
      const startedNoor = yield* Deferred.make<void>();
      const releaseAda = yield* Deferred.make<void>();
      const releaseNoor = yield* Deferred.make<void>();

      const reader = (
        request: Request,
        started: Deferred.Deferred<void>,
        release: Deferred.Deferred<void>,
      ) =>
        Effect.gen(function* () {
          const decision = yield* resolve(request);
          assert(decision !== "conflict");
          yield* Deferred.succeed(started, undefined);
          yield* Deferred.await(release);
          completed.push(request.run);
          return encode(decision);
        });

      const a = yield* Effect.forkChild(reader(ada, startedAda, releaseAda));
      const n = yield* Effect.forkChild(reader(noor, startedNoor, releaseNoor));
      yield* Deferred.await(startedAda);
      yield* Deferred.await(startedNoor);
      assert.equal(reads.length, 2);
      // Both jobs are waiting. Deliver Noor's already-saved answer first.
      yield* Deferred.succeed(releaseNoor, undefined);
      const noorReply = yield* Fiber.join(n);
      yield* Deferred.succeed(releaseAda, undefined);
      const adaReply = yield* Fiber.join(a);
      assert.deepEqual(completed, ["land-8", "land-7"]);
      assert.equal(yield* accept(ada, adaReply), 300_000);
      assert.equal(yield* accept(noor, noorReply), 30_000);
      assert.equal(yield* accept(ada, noorReply), "refused");
      assert.equal(
        yield* accept(noor, { ...noorReply, request: { ...noor, argument: "other" } }),
        "refused",
      );
      const unknown = { ...noor, id: "never-saved" };
      assert.equal(yield* accept(unknown, { ...noorReply, request: unknown }), "refused");
      assert.equal(yield* accept(noor, { ...noorReply, duration: 60_000 }), "refused");
      assert.equal(yield* accept({ ...noor, provider: "project-config" }, noorReply), "refused");
      assert.equal(yield* accept({ ...noor, callers: ["Scout"] }, noorReply), "refused");
      assert.equal(yield* resolve({ ...noor, run: "land-other" }), "conflict");

      source.set("urgent-config", 60_000);
      const repeats = yield* Effect.all([resolve(noor), resolve(noor)], { concurrency: 2 });
      for (const repeated of repeats) {
        assert(repeated !== "conflict");
        assert.equal(yield* accept(noor, encode(repeated)), 30_000);
      }
      assert.equal(reads.length, 2);

      const fresh = { ...noor, id: "read-9", run: "land-9" };
      const newDecision = yield* resolve(fresh);
      assert(newDecision !== "conflict");
      assert.equal(yield* accept(fresh, encode(newDecision)), 60_000);
      assert.equal(reads.length, 3);
      const raw = yield* Stream.runCollect(ledger.read(stream, Revision.make(0)));
      assert.equal(raw.length, 3);
      assert.deepEqual(
        raw.map((one) => one.revision),
        [1, 2, 3],
      );
      console.log(
        "2 concurrent readers saved before replies, then delivered Noor 30s before Ada 5min",
      );
      console.log(
        "cross-run, changed-value, caller and provider evidence refused; changed request id use conflicts",
      );
      console.log(
        "2 concurrent redeliveries after config changed return 30s; fresh request reads 60s",
      );
      console.log("real Ledger has exactly 3 typed public decisions, one per request");
    }).pipe(Effect.provide(SqliteLedger.layer(SqliteLedger.fromNodeSqlite(db)))),
  );
} finally {
  db.close();
  rmSync(dir, { recursive: true, force: true });
}
