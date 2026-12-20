import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";

import { EntryId, Ledger, Revision, type Transaction } from "@kalfa/ledger";
import * as SqliteLedger from "@kalfa/ledger/sqlite";
import { Duration, Effect, Option, Result, Schema } from "effect";

const Activation = Schema.Struct({
  // The trusted installer must assign increasing activation numbers in order
  // of accepted project changes, independently of particular setting values.
  number: Schema.Int.check(Schema.isGreaterThan(0)),
  pair: Schema.Struct({
    value: Schema.DurationFromMillis,
    origin: Schema.Literals(["project-file", "pack-default"]),
  }),
});
type Activation = typeof Activation.Type;
const encode = Schema.encodeSync(Activation);
const decode = Schema.decodeUnknownSync(Activation);

const active = "project-config";
const reads = "project-config-reads";
const id = EntryId.make;
const dir = mkdtempSync(join(tmpdir(), "kalfa-activation-"));
const file = join(dir, "ledger.db");
let permitted = true;

const head = (tx: Transaction) => {
  const last = tx.head(active).revision;
  if (last === 0) return undefined;
  const entry = tx.read(active, Revision.make(last - 1)).entries[0];
  assert(entry);
  return decode(entry.body);
};

const save = (tx: Transaction, request: string, choice: Activation) => {
  const entry = tx.append(reads, id(request), { type: "read", body: encode(choice) });
  assert(Result.isSuccess(entry));
};

const rehearsal = Effect.gen(function* () {
  const ledger = yield* Ledger;

  function install(input: unknown) {
    // Installer, schema validity and project-safe origin checks are modeled.
    const proposed = decode(input);
    return ledger.transaction((tx) => {
      const current = head(tx);
      if (current && proposed.number < current.number) return "stale";
      if (current && proposed.number === current.number) {
        return isDeepStrictEqual(encode(proposed), encode(current)) ? "repeat" : "conflict";
      }
      const entry = tx.append(active, id(String(proposed.number)), {
        type: "activation",
        body: encode(proposed),
      });
      assert(Result.isSuccess(entry));
      return "accepted";
    });
  }

  function resolve(request: string) {
    return ledger.transaction((tx) => {
      if (!permitted) return "denied";
      if (Option.isSome(tx.get(reads, id(request)))) return "saved";
      // The accepted head and the first saved answer are read/written in
      // one real local transaction. No outside callback or asynchronous read.
      const current = head(tx);
      assert(current);
      save(tx, request, current);
      return "saved";
    });
  }

  function deliver(request: string) {
    return ledger.transaction((tx) => {
      if (!permitted) return "denied";
      const answer = tx.get(reads, id(request));
      if (Option.isNone(answer)) return "missing";
      const saved = decode(answer.value.body);
      return [saved.number, Duration.toMillis(saved.pair.value), saved.pair.origin] as const;
    });
  }

  // Deliberately unsafe split: a caller can retain an old checked pair
  // while the currently accepted activation changes.
  const peek = ledger.transaction(head);
  function unsafeSave(request: string, choice: Activation) {
    return ledger.transaction((tx) => save(tx, request, choice));
  }

  return { install, resolve, deliver, peek, unsafeSave, ledger };
});

function withDatabase<A, E>(run: (ops: Effect.Success<typeof rehearsal>) => Effect.Effect<A, E>) {
  const db = new DatabaseSync(file);
  return Effect.runPromise(
    Effect.flatMap(rehearsal, run).pipe(
      Effect.provide(SqliteLedger.layer(SqliteLedger.fromNodeSqlite(db))),
      Effect.ensuring(Effect.sync(() => db.close())),
    ),
  );
}

const original = { number: 1, pair: { value: 300_000, origin: "pack-default" } };
const changed = { number: 3, pair: { value: 60_000, origin: "project-file" } };
const rollback = { number: 4, pair: original.pair };
const first = [1, 300_000, "pack-default"];
const second = [3, 60_000, "project-file"];
const third = [4, 300_000, "pack-default"];

try {
  await withDatabase((ops) =>
    Effect.gen(function* () {
      assert.equal(yield* ops.install(original), "accepted");
      const stale = yield* ops.peek;
      assert(stale);

      // Order one: save the first choice before the activation. It will
      // remain attached to that read after the project changes.
      assert.equal(yield* ops.resolve("early"), "saved");
      assert.deepEqual(yield* ops.deliver("early"), first);
      assert.equal(yield* ops.install(changed), "accepted");

      // Split read/save loses this ordering guarantee.
      yield* ops.unsafeSave("split-new", stale);
      assert.deepEqual(yield* ops.deliver("split-new"), first);

      // Order two: a new read after activation sees the new pair.
      assert.equal(yield* ops.resolve("early"), "saved");
      assert.deepEqual(yield* ops.deliver("early"), first);
      assert.equal(yield* ops.resolve("later"), "saved");
      assert.deepEqual(yield* ops.deliver("later"), second);
      console.log(
        "split read/save wrote activation 1 after activation 3; atomic reads pick their transaction order",
      );
    }),
  );

  // Close and reopen the actual SQLite file before another change.
  await withDatabase((ops) =>
    Effect.gen(function* () {
      assert.deepEqual(yield* ops.deliver("early"), first);
      assert.deepEqual(yield* ops.deliver("later"), second);

      // Deliberate rollback uses a new activation even for identical settings.
      assert.equal(yield* ops.install(rollback), "accepted");
      assert.equal(yield* ops.install(rollback), "repeat");
      assert.equal(yield* ops.install({ ...rollback, pair: changed.pair }), "conflict");
      // An earlier delivery with the exact same pair does not become current.
      assert.equal(yield* ops.install({ number: 2, pair: rollback.pair }), "stale");
      assert.equal((yield* ops.peek)?.number, 4);
      assert.equal(yield* ops.resolve("early"), "saved");
      assert.equal(yield* ops.resolve("later"), "saved");
      assert.deepEqual(yield* ops.deliver("early"), first);
      assert.deepEqual(yield* ops.deliver("later"), second);
      assert.equal(yield* ops.resolve("new"), "saved");
      assert.deepEqual(yield* ops.deliver("new"), third);

      // The answer exists, but a later denial blocks delivery. The mock
      // permission check runs for each new/repeated read and final delivery.
      permitted = false;
      assert.equal(yield* ops.deliver("new"), "denied");
      assert.equal(yield* ops.resolve("early"), "denied");
      assert.equal(yield* ops.resolve("denied-new"), "denied");
      permitted = true;
      assert.deepEqual(yield* ops.deliver("early"), first);
      assert.equal(yield* ops.deliver("denied-new"), "missing");
      assert.deepEqual(yield* ops.deliver("new"), third);
      const count = yield* ops.ledger.transaction((tx) => ({
        activations: tx.head(active).revision,
        reads: tx.head(reads).revision,
      }));
      assert.deepEqual(count, { activations: 3, reads: 4 }); // includes deliberately unsafe split
      console.log(
        "reopened: deliberate rollback 4 restored value from 1; delayed activation 2 with identical pair refused",
      );
      console.log(
        "repeat old reads retain 1 and 3; fresh request reads 4; denied delivery reveals no answer",
      );
    }),
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
