import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import * as SqliteLedger from "@kalfa/ledger/sqlite";
import { Program, Tool } from "@kalfa/program";
import { JournalLedger } from "@kalfa/program/ledger";
import { Effect, Layer, Stream } from "effect";

import { readOccurrence, type Update } from "./evidence.ts";
import { Inputs, ledgerIssues, Source } from "./ledger-issues.ts";

const assignment = { id: "assign-7", ticket: 7, kind: "assign", member: "Ada" } as const;
const question = {
  id: "ask-7",
  ticket: 7,
  kind: "ask",
  question: "q57",
  prompt: "Proceed?",
} as const;
const close = { id: "close-7", ticket: 7, kind: "close" } as const;
const reopen = { id: "reopen-7", ticket: 7, kind: "reopen" } as const;
const closeAgain = { ...close, id: "close-again-7" } as const;
const changes = [assignment, question, close, reopen, closeAgain];
const reply = { _tag: "reply", ticket: 7, question: "q57", notes: "Proceed" } as const;
const apply = (update: Update): typeof Inputs.Type => ({ _tag: "apply", update });
const delivery = (id: string, input: typeof Inputs.Type, member?: string) =>
  Program.deliver(input, { id: Program.DeliveryId.make(id), metadata: member ? { member } : {} });

// Stand in for the approved sequence of ticket updates. It holds no current view or provider state.
function fixture() {
  let interrupt = false;
  const keys: Tool.Key[] = [];
  return {
    interrupt() {
      interrupt = true;
    },
    keys,
    service: Source.of({
      change: (id, key) =>
        Effect.gen(function* () {
          keys.push(key);
          if (interrupt) {
            interrupt = false;
            return yield* Effect.interrupt;
          }
          const index = changes.findIndex((item) => item.id === id);
          const change = changes[index];
          return change ? { change, revision: index + 1 } : null;
        }),
    }),
  };
}

function host(path: string, source: Source["Service"]) {
  // Opening and closing the actual database tests persistence across lifetimes.
  return async (...inputs: Program.Delivery<typeof Inputs.Type>[]) => {
    const db = new DatabaseSync(path);
    const layer = JournalLedger.layer().pipe(
      Layer.provide(SqliteLedger.layer(SqliteLedger.fromNodeSqlite(db))),
    );
    try {
      return await Effect.runPromise(
        Stream.runCollect(ledgerIssues()(Stream.fromIterable(inputs))).pipe(
          Effect.provide(layer),
          Effect.provideService(Source, source),
        ),
      );
    } finally {
      db.close();
    }
  };
}

test("the program's own journal keeps one view across a lost result, a reopen and an old close", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ledger-issues-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = fixture();
  const run = host(join(dir, "program.sqlite"), source.service);
  const first = await run(delivery("d-1", apply(assignment)));
  assert.deepEqual(first[0]?.event, {
    event: "synced",
    payload: { update: assignment, receipt: { id: assignment.id } },
  });
  assert.equal(first[0]?.view[0]?.member, "Ada");
  await run(delivery("d-2", apply(question))); // lose the displayed result
  assert.deepEqual(await run(), []); // a restart by itself generates no work
  const next = await run(
    delivery("d-3", apply(question)),
    delivery("d-4", apply({ ...question, prompt: "Forged" })),
    delivery("d-5", apply({ ...assignment, id: "missing" })),
  );
  assert.equal(next[0]?.event?.event, "synced");
  assert.deepEqual(next[0]?.view[0]?.questions, [{ question: "q57", prompt: "Proceed?" }]);
  assert.deepEqual(next[1]?.event, {
    event: "failed",
    payload: { update: { ...question, prompt: "Forged" }, why: "different source change" },
  });
  assert.deepEqual(next[2]?.event, {
    event: "failed",
    payload: { update: { ...assignment, id: "missing" }, why: "missing source change" },
  });
  assert.deepEqual(next[2]?.view, next[0]?.view);

  const replies = await run(
    delivery("d-6", reply),
    delivery("d-7", { ...reply, question: "q58" }, "Noor"),
    delivery("d-8", reply, "Noor"),
  );
  assert.equal(replies[0]?.event, null);
  assert.equal(replies[1]?.event, null);
  assert.deepEqual(replies[2]?.event, {
    event: "answer",
    payload: { ticket: 7, question: "q57", notes: "Proceed", member: "Noor" },
  });
  assert.deepEqual(replies[2]?.view, next[0]?.view);
  // A caller cannot set the member with an extra input field.
  const fake = { ...reply, member: "Noor" };
  assert.equal((await run(delivery("d-9", fake)))[0]?.event, null);
  assert.deepEqual((await run(delivery("d-10", fake, "Ada")))[0]?.event, {
    event: "answer",
    payload: { ticket: 7, question: "q57", notes: "Proceed", member: "Ada" },
  });

  const closed = await run(delivery("d-11", apply(close)));
  assert.equal(closed[0]?.view[0]?.status, "closed");
  const opened = await run(delivery("d-12", apply(reopen)));
  assert.equal(opened[0]?.view[0]?.status, "open");
  const old = await run(delivery("d-13", apply(close)));
  assert.deepEqual(old[0]?.event, {
    event: "failed",
    payload: { update: close, why: "superseded" },
  });
  assert.deepEqual(old[0]?.view, opened[0]?.view);
  const closedAgain = await run(delivery("d-14", apply(closeAgain)));
  assert.equal(closedAgain[0]?.view[0]?.status, "closed");
  const sameStatus = await run(delivery("d-15", apply(close)));
  assert.deepEqual(sameStatus[0]?.event, old[0]?.event);
  assert.equal(sameStatus[0]?.view[0]?.status, "closed");
  // All three event forms decode with the existing provider schemas.
  [first[0], replies[2], sameStatus[0]].forEach((item, index) => {
    const occurrence = readOccurrence({ id: "board", sequence: index + 1, ...item?.event });
    assert.equal(occurrence.event, ["synced", "answer", "failed"][index]);
  });
});

test("recovery, a repeated delivery and a fresh request have different effects", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ledger-issues-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = fixture();
  const run = host(join(dir, "program.sqlite"), source.service);
  source.interrupt();
  await assert.rejects(run(delivery("interrupted", apply(assignment))));
  const recovered = await run();
  assert.equal(recovered[0]?.event?.event, "synced");
  assert.equal(source.keys.length, 2);
  assert.equal(source.keys[0], source.keys[1]);
  const repeated = delivery("same-delivery-id", apply(assignment));
  const twice = await run(repeated, repeated);
  assert.equal(twice.length, 2);
  assert.deepEqual(twice[0]?.view, twice[1]?.view);
  // Direct deliveries bypass the inbox. Two new steps call the tool twice under one key.
  assert.equal(source.keys.length, 4);
  assert.equal(source.keys[2], source.keys[3]);
  assert.notEqual(source.keys[1], source.keys[2]);
  const fresh = await run(delivery("new-request", apply(assignment)));
  assert.equal(source.keys.length, 5);
  assert.equal(new Set(source.keys).size, 3);
  assert.deepEqual(fresh[0]?.view, twice[0]?.view);
  const skipped = await run(delivery("missing-q", apply(close)));
  assert.deepEqual(skipped[0]?.event, {
    event: "failed",
    payload: { update: close, why: "missing change" },
  });
  assert.equal(skipped[0]?.view[0]?.status, "open");
  assert.deepEqual(await run(), []);
});
