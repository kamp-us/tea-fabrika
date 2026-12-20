---
summary: A SQLite trial of saving a room post with its pending mention, restoring the exact target, and checking a receipt across a replacement.
---

# Can a pending mention find its original target after reopening?

The [six earlier checks](https://github.com/kamp-us/tea-fabrika/blob/9051c5c59d10b7d757202c2037c0236ef4cd91a9/.kalfa/research/first-run-post-retry.md) supplied the original ids from the test itself. This trial reads them back from disk. It replaces Scout with a new process id but keeps the same name and inbox stream.

The [room decision](https://github.com/kamp-us/tea-fabrika/issues/3572#issuecomment-7804507118) keeps a post and its send separate. The [inbox ruling](https://github.com/kamp-us/tea-fabrika/issues/3644#issuecomment-7833339450) requires an authenticated, exact retry to return its final receipt or refusal before checking permission and the current target. The receiver saves its answer with any inbox entry. This trial models those checks using real [SQLite Ledger](https://github.com/kamp-us/tea-fabrika/blob/321fb9ff1015cfcfe1cbea7e49c705e854f2e485/kalfa/ledger/src/SqliteLedger.ts#L96-L121) transactions and fake entries.

## Observed on December 20, 2026

| Reopen point                   | Posts | Inbox entries | Final decisions | Current check first | Saved decision first |
| ------------------------------ | ----: | ------------: | --------------: | ------------------- | -------------------- |
| Two saves, stop after the post |     1 |             0 |               0 | none                | none                 |
| Together, before delivery      |     1 |             1 |               1 | Accepted            | Accepted             |
| Together, after delivery       |     1 |             1 |               1 | Accepted            | Accepted             |
| Replacement before delivery    |     1 |             0 |               1 | NoProcess           | NoProcess            |
| Replacement after delivery     |     1 |             1 |               1 | NoProcess           | Accepted             |

The separate saves left no pending request to restore. Saving the pending request with the post let the retry recover both generated ids and the original target. The replacement with no old receipt got no message. When the old receipt existed, checking the current name first incorrectly said `NoProcess`. Reading the saved answer first returned `Accepted`, with one inbox entry for the old process. A fresh Enter with the same content reference and renewed permission made two posts and two inbox entries, one for each process id in the same stream.

A separate check deliberately reused a pending entry id with a different body. Returning from the transaction after that refusal kept one post. Throwing the refusal kept zero posts. The [public Ledger contract](https://github.com/kamp-us/tea-fabrika/blob/321fb9ff1015cfcfe1cbea7e49c705e854f2e485/kalfa/ledger/src/Ledger.ts#L74-L91) makes an append refusal a value. A transaction [rolls back when the step throws](https://github.com/kamp-us/tea-fabrika/blob/321fb9ff1015cfcfe1cbea7e49c705e854f2e485/kalfa/ledger/src/Ledger.ts#L143-L152). A caller must check each result.

## Repeat the check

From the repo root on Node 26.13.0 after `pnpm install --frozen-lockfile`, run the shell block. A close between calls stands for a lost reply and restart. The reads follow every page, even for this small history.

```sh
cd kalfa/ledger
node --input-type=module <<'JS'
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Ledger } from "@kalfa/ledger";
import { fromNodeSqlite, layer } from "@kalfa/ledger/sqlite";
import { Effect, Option, Result } from "effect";

using dir = mkdtempDisposableSync(join(tmpdir(), "post-reopen-"));
const room = "room/land-7", pending = "pending", facts = "names/scout";
const outcomes = "outcomes", inbox = "inbox/scout";
const post = { type: "Post", body: { textRef: "ref-A" } };
const put = (tx, stream, id, entry) => {
  const result = tx.append(stream, id, entry);
  if (Result.isFailure(result)) throw result.failure;
  return result.success;
};
function entries(tx, stream) {
  const all = [];
  let page = tx.read(stream, 0);
  for (;;) {
    all.push(...page.entries);
    if (Option.isNone(page.next)) return all;
    page = tx.read(stream, page.next.value);
  }
}
const current = (tx) => entries(tx, facts).at(-1).body;
async function open(name, step) {
  const db = new DatabaseSync(join(dir.path, name));
  try {
    return await Effect.runPromise(Effect.gen(function* () {
      const log = yield* Ledger;
      return yield* log.transaction(step);
    }).pipe(Effect.provide(layer(fromNodeSqlite(db)))));
  } finally {
    db.close();
  }
}
function holder(tx, id, allowed) {
  put(tx, facts, randomUUID(), { type: "Holder", body: { id, allowed } });
}
function enter(tx, both = true) {
  const body = { post: randomUUID(), send: randomUUID(), name: "scout",
    stream: inbox, target: current(tx).id, textRef: "ref-A" };
  put(tx, room, body.post, post);
  if (both) put(tx, pending, body.send, { type: "Pending", body });
}
function freshCheck(tx, request) {
  const now = current(tx);
  if (now.id !== request.target) return "NoProcess";
  return now.allowed ? "Accepted" : "Denied";
}
function deliver(tx, request) {
  const saved = tx.get(outcomes, request.send);
  if (Option.isSome(saved)) {
    assert.deepEqual(saved.value.body.request, request);
    return saved.value.body.answer;
  }
  const answer = freshCheck(tx, request);
  if (answer === "Accepted") {
    put(tx, request.stream, request.send, { type: "Mention", body: request });
  }
  put(tx, outcomes, request.send, { type: "Outcome", body: { request, answer } });
  return answer;
}
const owed = (tx) => entries(tx, pending).filter(e => e.type === "Pending"
  && Option.isNone(tx.get(pending, "done-" + e.id))).map(e => e.body);
for (const [name, both, sent, replacement, expected] of [
  ["separate-before-pending", false, false, false, [1, 0, 0, "none", "none"]],
  ["together-before-delivery", true, false, false, [1, 1, 1, "Accepted", "Accepted"]],
  ["together-after-delivery", true, true, false, [1, 1, 1, "Accepted", "Accepted"]],
  ["replacement-before-delivery", true, false, true, [1, 0, 1, "NoProcess", "NoProcess"]],
  ["replacement-after-delivery", true, true, true, [1, 1, 1, "NoProcess", "Accepted"]],
]) {
  await open(name, tx => { holder(tx, "process-A", true); enter(tx, both); });
  if (sent) await open(name, tx => assert.equal(deliver(tx, owed(tx)[0]), "Accepted"));
  if (replacement) await open(name, tx => holder(tx, "process-B", false));
  await open(name, tx => {
    const request = owed(tx)[0];
    let early = "none", answer = "none";
    if (request) {
      assert.equal(request.target, "process-A");
      assert.ok(Option.isSome(tx.get(room, request.post)));
      early = freshCheck(tx, request);
      answer = deliver(tx, request);
      put(tx, pending, "done-" + request.send, { type: "Done", body: { answer } });
    }
    const result = [entries(tx, room).length, entries(tx, inbox).length,
      entries(tx, outcomes).length, early, answer];
    assert.deepEqual(result, expected);
    console.log(name, ...result);
  });
  await open(name, tx => assert.equal(owed(tx).length, 0));
  if (name === "replacement-after-delivery") {
    await open(name, tx => { holder(tx, "process-B", true); enter(tx); });
    await open(name, tx => {
      assert.equal(deliver(tx, owed(tx)[0]), "Accepted");
      assert.deepEqual(entries(tx, inbox).map(e => e.body.target), ["process-A", "process-B"]);
      assert.equal(entries(tx, room).length, 2);
      console.log("fresh-identical-enter", 2, 2);
    });
  }
}
for (const throws of [false, true]) {
  const name = "append-refused-" + throws;
  await open(name, tx => put(tx, pending, "conflict", { type: "Earlier", body: {} }));
  const save = () => open(name, tx => {
    put(tx, room, "post", post);
    const result = tx.append(pending, "conflict", { type: "Pending", body: {} });
    assert.ok(Result.isFailure(result));
    if (throws) throw result.failure;
  });
  if (throws) await assert.rejects(save());
  else await save();
  await open(name, tx => {
    assert.equal(entries(tx, room).length, throws ? 0 : 1);
    console.log(name, entries(tx, room).length);
  });
}
JS
```

## Limits

The storage is real. Names, process ids, access facts, outcomes and the receiver are stand-ins. The test does not exercise authenticated identities, privacy of a real pending record, transport, concurrent writers or a physical power loss. The recipient's receipt and inbox write share one local transaction in the trial. There is no transaction across computers. The test says nothing about when a paid turn starts or whether it starts once. That is separate [paid admission work](https://github.com/kamp-us/tea-fabrika/issues/3763#issuecomment-7865580672).

This trial starts with a saved post. See [what stays in the prompt](https://github.com/kamp-us/tea-fabrika/issues/3785#issuecomment-7893937849) and [what the original laptop does on reconnect](https://github.com/kamp-us/tea-fabrika/issues/3785#issuecomment-7893972273).
