---
summary: SQLite checks of deleting a post before a mention or paid admission, and preserving evidence when deletion comes later.
---

# Which happens first, deletion or paid admission?

[The deletion ruling](https://github.com/kamp-us/tea-fabrika/issues/3785#issuecomment-7894034664) distinguishes deletion, delivery and work. [Starting a paid turn](https://github.com/kamp-us/tea-fabrika/issues/3763#issuecomment-7865580672) requires the project to check the current facts and record its decision together. A stale read cannot order that decision against a later write.

## Observed on December 20, 2026

| Order                             | Visible posts | Inbox entries | Decisions | Mention outcome | Admitted turns | Turn | Cost evidence |
| --------------------------------- | ------------: | ------------: | --------: | --------------- | -------------: | ---- | ------------- |
| Delete before delivery            |             0 |             0 |         1 | Suppressed      |              0 | none | none          |
| Accept, delete, check admission   |             0 |             1 |         1 | Accepted        |              0 | none | none          |
| Accept, admit, delete, lose reply |             0 |             1 |         1 | Accepted        |              1 | t1   | unknown       |
| Same turn, late example report    |             0 |             1 |         1 | Accepted        |              1 | t1   | example-3     |
| Check, delete, admit on old check |             0 |             1 |         1 | Accepted        |              1 | t1   | unknown       |

The last row is the failed strategy. It admitted a turn after deletion because it trusted a check made before that deletion. Checking for deletion inside the [transaction that records admission](https://github.com/kamp-us/tea-fabrika/blob/321fb9ff1015cfcfe1cbea7e49c705e854f2e485/kalfa/ledger/src/Ledger.ts#L143-L152) ordered the decision against deletion in this store. In the second row it kept the accepted receipt for the same process, while blocking a turn. If deletion came before delivery, a sample final `Suppressed` outcome kept the mention from leaving.

In the third row, an admitted turn kept its id and original ready attempt after deletion and recovery. The project authorized the turn. Only the provider can show whether it ran. The example cost stayed unknown until the late fake report for that exact turn, attempt and process. A report from a new attempt was rejected. Repeating the first report kept one record. In every case, trying a new turn id from the deleted post was blocked.

## Repeat the check

From the repo root on Node 26.13.0 after `pnpm install --frozen-lockfile`, run this block. Each `open` reopens the real database using [the SQLite Ledger adapter](https://github.com/kamp-us/tea-fabrika/blob/321fb9ff1015cfcfe1cbea7e49c705e854f2e485/kalfa/ledger/src/SqliteLedger.ts#L96-L121). All content is represented by an opaque reference.

```sh
cd kalfa/ledger
node --input-type=module <<'JS'
import assert from "node:assert/strict";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Ledger } from "@kalfa/ledger";
import { fromNodeSqlite, layer } from "@kalfa/ledger/sqlite";
import { Effect, Option, Result } from "effect";

using dir = mkdtempDisposableSync(join(tmpdir(), "post-deletion-"));
const room = "room/land-7", inbox = "inbox/scout", outcomes = "outcomes";
const turns = "turns", evidence = "evidence";
const request = { post: "p1", send: "s1", target: "process-A", turn: "t1", attempt: "ready-A" };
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
function put(tx, stream, id, type, body) {
  const result = tx.append(stream, id, { type, body });
  if (Result.isFailure(result)) throw result.failure;
}
const get = (tx, stream, id) => Option.getOrUndefined(tx.get(stream, id))?.body;
const deleted = tx => Boolean(get(tx, room, "delete-p1"));
const remove = tx => put(tx, room, "delete-p1", "Deleted", { post: request.post });
function deliver(tx) {
  const prior = get(tx, outcomes, request.send);
  if (prior) return prior.answer;
  const answer = deleted(tx) ? "Suppressed" : "Accepted";
  if (answer === "Accepted") put(tx, inbox, request.send, "Mention", request);
  put(tx, outcomes, request.send, "Outcome", { request, answer });
  return answer;
}
function check(tx) {
  return get(tx, outcomes, request.send)?.answer === "Accepted" && !deleted(tx);
}
function admit(tx, staleCheck, turn = request) {
  const prior = get(tx, turns, turn.turn);
  if (prior) {
    assert.deepEqual(prior.request, turn);
    return prior.answer;
  }
  const allowed = staleCheck === undefined ? check(tx) : staleCheck;
  const answer = allowed ? "Admitted" : "Blocked";
  put(tx, turns, turn.turn, "Decision", { request: turn, answer });
  return answer;
}
function report(tx, proof) {
  const decision = get(tx, turns, proof.turn);
  if (decision?.answer !== "Admitted" || decision.request.attempt !== proof.attempt
      || decision.request.target !== proof.target) return false;
  put(tx, evidence, proof.turn, "ExampleUsage", proof);
  return true;
}
function counts(tx) {
  const receipt = get(tx, outcomes, request.send);
  const decision = get(tx, turns, request.turn);
  const proof = get(tx, evidence, request.turn);
  return [deleted(tx) ? 0 : 1, tx.head(inbox).revision, tx.head(outcomes).revision,
    receipt?.answer, decision?.answer === "Admitted" ? 1 : 0,
    decision?.answer === "Admitted" ? decision.request.turn : "none",
    decision?.answer === "Admitted" ? (proof?.cost ?? "unknown") : "none"];
}
for (const [name, boundary, expected] of [
  ["before-delivery", 0, [0, 0, 1, "Suppressed", 0, "none", "none"]],
  ["before-admission", 1, [0, 1, 1, "Accepted", 0, "none", "none"]],
  ["after-admission", 2, [0, 1, 1, "Accepted", 1, "t1", "unknown"]],
  ["stale-check", 3, [0, 1, 1, "Accepted", 1, "t1", "unknown"]],
]) {
  await open(name, tx => put(tx, room, request.post, "Post", { ref: "ref-A" }));
  if (boundary === 0) await open(name, remove);
  const receipt = await open(name, deliver);
  const staleCheck = boundary === 3 ? await open(name, check) : undefined;
  if (boundary === 1 || boundary === 3) await open(name, remove);
  const admission = await open(name, tx => admit(tx, staleCheck));
  if (boundary === 2) await open(name, remove);
  // Both the receipt and admission reply were lost. A retry asks for the same ids.
  await open(name, tx => assert.equal(deliver(tx), receipt));
  await open(name, tx => assert.equal(admit(tx), admission));
  await open(name, tx => {
    assert.equal(admit(tx, undefined, { ...request, turn: "t2", attempt: "ready-B" }), "Blocked");
    assert.equal(get(tx, outcomes, request.send).request.target, "process-A");
    assert.equal(tx.read(turns, 0).entries.filter(e => e.body.answer === "Admitted").length,
      expected[4]);
  });
  const result = await open(name, counts);
  assert.deepEqual(result, expected);
  console.log(name, ...result);
  if (boundary === 2) {
    // An example late report for the same turn and original ready attempt.
    const proof = { turn: "t1", attempt: "ready-A", target: "process-A", cost: "example-3" };
    await open(name, tx => assert.equal(report(tx, { ...proof, attempt: "ready-B" }), false));
    await open(name, tx => assert.equal(report(tx, proof), true));
    await open(name, tx => assert.equal(report(tx, proof), true));
    const later = await open(name, counts);
    assert.deepEqual(later, [...expected.slice(0, -1), "example-3"]);
    await open(name, tx => assert.equal(tx.head(evidence).revision, 1));
    console.log("same-turn-late-example", ...later);
  }
}
JS
```

## Limits

Only the storage is real. The post, deletion marker, inbox, project admission, final replies and report are sample entries. A closed database models a lost reply and restart. The example does not physically erase words, test reads or exports, enforce permissions, run a provider, or prove that a worker began a turn. It does not model the Mac's live attempt or the race between claiming a prompt and provider execution. Those checks and uncertain admission after a failure belong to [the paid turn decision](https://github.com/kamp-us/tea-fabrika/issues/3763#issuecomment-7865580672). All costs are examples. The test made no paid call. The [deletion ruling](https://github.com/kamp-us/tea-fabrika/issues/3785#issuecomment-7894034664) still requires the real product to keep the deleted words out of later reads, echoes and exports, recover original work once, and order deletion against a paid start.
