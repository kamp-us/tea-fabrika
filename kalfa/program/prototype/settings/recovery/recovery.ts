import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { RemoteLedger, Revision } from "@kalfa/ledger";
import * as SqliteLedger from "@kalfa/ledger/sqlite";
import { Program, State } from "@kalfa/program";
import { JournalLedger } from "@kalfa/program/ledger";
import { Duration, Effect, Exit, Layer, Schema, Stream } from "effect";
import { WebCrypto } from "effect/crypto";

const Answer = Schema.Union([
  Schema.TaggedStruct("unresolved", {}),
  Schema.TaggedStruct("denied", {}),
  Schema.TaggedStruct("value", { duration: Schema.DurationFromMillis }),
  Schema.TaggedStruct("reference", { id: Schema.String }),
]);
const Saved = State.make("setting", {
  schema: Answer,
  defaultValue: () => ({ _tag: "unresolved" as const }),
});
const Input = Schema.Literals(["resolve", "begin", "inspect"]);
type Input = typeof Input.Type;

const dir = mkdtempSync(join(tmpdir(), "kalfa-setting-"));
const file = join(dir, "journal.db");
let source = 31_337;
let permitted = true;
let cutBeforeSave = false;
let sourceReads = 0;
let resolveSteps = 0;
const begins: number[] = [];
const inspections: (number | "denied")[] = [];

const life = async (run: string, protectedValue: boolean, ...events: [string, Input][]) => {
  const db = new DatabaseSync(file);
  try {
    // Research fixture, outside the existing Journal contract. The separate
    // table represents the protected owner. Access and request identities
    // here are synthetic booleans and strings.
    db.exec(
      "CREATE TABLE IF NOT EXISTS private_answers (id TEXT PRIMARY KEY, duration INTEGER NOT NULL)",
    );
    const lookup = () =>
      db.prepare("SELECT duration FROM private_answers WHERE id = ?").get(run)?.duration as
        | number
        | undefined;
    const program = Program.make(run).pipe(
      Program.inputs(Input, function* (input) {
        if (input === "resolve") {
          resolveSteps++;
          // Raw Program.deliver is not the authenticated Inbox; a duplicate can enter the step.
          // This simple one-setting run guards its already final result.
          if ((yield* Saved)._tag !== "unresolved") return;
          if (!permitted) {
            yield* Saved.set({ _tag: "denied" });
            return;
          }
          if (protectedValue) {
            const existing = lookup();
            if (existing === undefined) {
              sourceReads++;
              // Independent durable write, NOT an atomic journal confirmation.
              db.prepare("INSERT INTO private_answers VALUES (?, ?)").run(run, source);
            }
            yield* Saved.set({ _tag: "reference", id: run });
          } else {
            sourceReads++;
            yield* Saved.set({ _tag: "value", duration: Duration.millis(source) });
          }
          if (cutBeforeSave) {
            return yield* Effect.die("synthetic cut after read but before confirmation");
          }
          return;
        }
        const saved = yield* Saved;
        if (!permitted || saved._tag === "denied" || saved._tag === "unresolved") {
          if (input === "inspect") inspections.push("denied");
          return;
        }
        const duration = saved._tag === "value" ? Duration.toMillis(saved.duration) : lookup();
        assert.notEqual(duration, undefined);
        if (input === "inspect") inspections.push(duration!);
        if (input === "begin") begins.push(duration!); // $0 mock, separate confirmed step
      }),
    );
    const layer = SqliteLedger.layer(SqliteLedger.fromNodeSqlite(db));
    return await Effect.runPromiseExit(
      Stream.fromIterable(
        events.map(([id, input]) => Program.deliver(input, { id: Program.DeliveryId.make(id) })),
      ).pipe(
        program(),
        Stream.runDrain,
        Effect.provide(JournalLedger.layer().pipe(Layer.provide(layer))),
        Effect.provide(WebCrypto.layer(globalThis.crypto)),
      ),
    );
  } finally {
    db.close();
  }
};

const raw = async (run: string) => {
  const db = new DatabaseSync(file);
  try {
    return await Effect.runPromise(
      Effect.gen(function* () {
        const ledger = yield* RemoteLedger;
        return yield* Stream.runCollect(ledger.read("journal/" + run, Revision.make(0)));
      }).pipe(Effect.provide(SqliteLedger.layer(SqliteLedger.fromNodeSqlite(db)))),
    );
  } finally {
    db.close();
  }
};

const success = async (run: string, protect: boolean, ...events: [string, Input][]) => {
  const exit = await life(run, protect, ...events);
  if (Exit.isFailure(exit)) {
    console.dir(exit, { depth: 12 });
    throw new Error("failed");
  }
};

try {
  // Close + reopen the actual database each time. Defect at the selected
  // point simulates interrupted work without killing a process.
  cutBeforeSave = true;
  const before = await life("before", false, ["read", "resolve"]);
  assert(Exit.isFailure(before));
  assert.equal(begins.length, 0);
  assert(!JSON.stringify(await raw("before")).includes("31337"));
  cutBeforeSave = false;
  source = 300_000;
  await success("before", false, ["read", "resolve"], ["begin", "begin"]);
  assert.deepEqual(begins, [300_000]);
  assert.equal(sourceReads, 2);
  assert.equal(resolveSteps, 3); // recovered step + resent delivery entered the handler

  source = 31_337;
  await success("after", false, ["read", "resolve"]);
  assert.equal(begins.length, 1);
  assert(JSON.stringify(await raw("after")).includes("31337"));
  source = 300_000;
  await success("after", false, ["read", "resolve"], ["begin", "begin"]);
  assert.deepEqual(begins, [300_000, 31_337]);
  assert.equal(sourceReads, 3);
  await success("fresh", false, ["read", "resolve"], ["begin", "begin"]);
  assert.deepEqual(begins, [300_000, 31_337, 300_000]);
  assert.equal(sourceReads, 4);

  permitted = false;
  await success("after", false, ["inspect", "inspect"]);
  await success("denied", false, ["read", "resolve"], ["begin", "begin"]);
  assert.deepEqual(inspections, ["denied"]);
  assert.equal(sourceReads, 4);
  assert.equal(begins.length, 3);
  assert(JSON.stringify(await raw("after")).includes("31337"));
  assert(!JSON.stringify(await raw("denied")).includes("300000"));

  // An opaque reference can survive without exposing the typed value in raw history.
  // The read and the authority checks here are fixture code, not built-in services.
  permitted = true;
  source = 47_531;
  await success("protected", true, ["read", "resolve"]);
  source = 300_000;
  await success("protected", true, ["read", "resolve"], ["begin", "begin"]);
  assert.equal(begins.at(-1), 47_531);
  assert.equal(sourceReads, 5);
  permitted = false;
  await success("protected", true, ["inspect", "inspect"]);
  assert.deepEqual(inspections, ["denied", "denied"]);
  assert(!JSON.stringify(await raw("protected")).includes("47531"));

  // Demonstrate the unjoined write boundary rather than hiding it.
  permitted = true;
  source = 98_765;
  cutBeforeSave = true;
  assert(Exit.isFailure(await life("private-cut", true, ["read", "resolve"])));
  assert(!JSON.stringify(await raw("private-cut")).includes("98765"));
  cutBeforeSave = false;
  source = 300_000;
  await success("private-cut", true, ["begin", "begin"]);
  assert.equal(begins.at(-1), 98_765); // independent table had committed first
  assert.equal(sourceReads, 6);
  permitted = false;
  await success("private-cut", true, ["another-begin", "begin"]);
  assert.equal(begins.length, 5);

  console.log(
    "cut before confirmation: reload reads changed value (300000ms); 2 source reads, one begin",
  );
  console.log(
    "raw duplicate delivery entered handler; explicit final-state guard prevented a fresh read",
  );
  console.log("cut after confirmation: duplicate id retains 31337ms; fresh run reads 300000ms");
  console.log(
    "deny: no source read or begin; display denied on revocation; raw direct journal still reveals 31337ms",
  );
  console.log(
    "private-table fixture: reference replays 47531ms, revoked display denied, no raw value",
  );
  console.log(
    "private-table fixture cut before journal confirmation: separate row had already committed 98765ms; replay uses it, revoked begin refused",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
