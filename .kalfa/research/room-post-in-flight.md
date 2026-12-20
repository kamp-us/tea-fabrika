---
summary: A SQLite trial of a missing post whose original request may still arrive, comparing lookup, retries and a final not-posted decision.
---

# Can a missing room post stay missing?

A laptop sent a request, lost the connection and now sees no project record. The original request might still be on its way. [An offline line that never left](https://github.com/kamp-us/tea-fabrika/issues/3785#issuecomment-7893937849) stays editable. Here the laptop may already have sent the line.

The [room ruling](https://github.com/kamp-us/tea-fabrika/issues/3572#issuecomment-7804507118) treats the post separately from its mention. The [inbox ruling](https://github.com/kamp-us/tea-fabrika/issues/3644#issuecomment-7833339450) distinguishes a lookup and a request, and stores the first final decision for an exact request. This trial uses that distinction as a model for a post. It compares a read, replaying the post and [closing an attempt if the post is absent](https://github.com/kamp-us/tea-fabrika/issues/3785#issuecomment-7893972273).

## Observed on December 20, 2026

| Action after missing lookup        | First answer | Delayed original's answer | Posts | Outcome records |
| ---------------------------------- | ------------ | ------------------------- | ----: | --------------: |
| Blind new post, either order       | Posted       | Posted                    |     2 |               2 |
| Same id replay, either order       | Posted       | Posted                    |     1 |               1 |
| Read-only lookup                   | Missing      | Posted                    |     1 |               1 |
| Final decision before the original | NotPosted    | NotPosted                 |     0 |               1 |
| Original before the final decision | Posted       | Posted                    |     1 |               1 |

At the initial missing lookup the project held zero posts and zero outcomes. Another lookup left both counts at zero. Once the original arrived, lookup returned `Posted`. A missing read therefore needs no write, and gives no promise about future arrivals.

Replay with the same id avoided a duplicate. When the original was genuinely missing at replay time, the replay itself saved one post. That matters if the person no longer wants the words sent. Blindly sending a new id made two posts in both arrival orders. The test reuses that second id when retrying the blind new post itself.

The explicit final decision used [one Ledger transaction](https://github.com/kamp-us/tea-fabrika/blob/321fb9ff1015cfcfe1cbea7e49c705e854f2e485/kalfa/ledger/src/Ledger.ts#L143-L152) to return an existing answer or record `NotPosted` for that id. When it won first, the original could arrive and retry without posting. When the original won first, the decision returned `Posted` and kept the post. Both results survived a lost reply and reopened database. A deliberate new Enter later made one new post in each case. The final counts were respectively one post and two outcomes, or two posts and two outcomes. The project must save an outcome even when no post was made.

## Repeat the check

From the repo root on Node 26.13.0 after `pnpm install --frozen-lockfile`, run the block below. Every call of `open` reopens the real SQLite database, with the [public SQLite Ledger adapter](https://github.com/kamp-us/tea-fabrika/blob/321fb9ff1015cfcfe1cbea7e49c705e854f2e485/kalfa/ledger/src/SqliteLedger.ts#L96-L121). The test keeps the original request outside the project database to simulate a delayed arrival. Each request holds only an opaque reference to the content.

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

using dir = mkdtempDisposableSync(join(tmpdir(), "post-in-flight-"));
const room = "room/land-7", outcomes = "post-outcomes";
const original = { id: "p1", textRef: "ref-A" };
const fresh = { ...original, id: "p2" };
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
function put(tx, stream, id, entry) {
  const result = tx.append(stream, id, entry);
  if (Result.isFailure(result)) throw result.failure;
}
function lookup(tx, request) {
  const found = tx.get(outcomes, request.id);
  if (Option.isNone(found)) return "Missing";
  assert.deepEqual(found.value.body.request, request);
  return found.value.body.answer;
}
function decide(tx, request, ifMissing) {
  const prior = lookup(tx, request);
  if (prior !== "Missing") return prior;
  if (ifMissing === "Posted") {
    put(tx, room, request.id, { type: "Post", body: { textRef: request.textRef } });
  }
  put(tx, outcomes, request.id, { type: "Outcome", body: { request, answer: ifMissing } });
  return ifMissing;
}
const post = (tx, request) => decide(tx, request, "Posted");
const settle = (tx, request) => decide(tx, request, "NotPosted");
const sizes = (tx) => [tx.head(room).revision, tx.head(outcomes).revision];

for (const [name, action, firstOriginal, expected] of [
  ["blind-new", tx => post(tx, fresh), false, ["Posted", "Posted", 2, 2]],
  ["blind-new-original-first", tx => post(tx, fresh), true, ["Posted", "Posted", 2, 2]],
  ["same-id-replay", tx => post(tx, original), false, ["Posted", "Posted", 1, 1]],
  ["same-id-original-first", tx => post(tx, original), true, ["Posted", "Posted", 1, 1]],
  ["readonly-only", tx => lookup(tx, original), false, ["Missing", "Posted", 1, 1]],
  ["settle-first", tx => settle(tx, original), false, ["NotPosted", "NotPosted", 0, 1]],
  ["original-first", tx => settle(tx, original), true, ["Posted", "Posted", 1, 1]],
]) {
  await open(name, tx => {
    assert.equal(lookup(tx, original), "Missing");
    assert.deepEqual(sizes(tx), [0, 0]);
  });
  if (firstOriginal) await open(name, tx => post(tx, original));
  // The action commits, but its reply is lost. Keep the answer for the assertion only.
  const answer = await open(name, action);
  if (name === "readonly-only") await open(name, tx => assert.deepEqual(sizes(tx), [0, 0]));
  if (name === "same-id-replay") await open(name, tx => assert.deepEqual(sizes(tx), [1, 1]));
  const arrival = await open(name, tx => post(tx, original));
  const result = [answer, arrival, ...await open(name, sizes)];
  assert.deepEqual(result, expected);
  console.log(name, ...result);
  // Repeat the same action after losing its answer and reconnecting again.
  await open(name, tx => assert.equal(action(tx), name === "readonly-only" ? "Posted" : answer));
  assert.deepEqual(await open(name, sizes), expected.slice(2));
  // An explicit final decision also survives another arrival of the original.
  if (name === "settle-first" || name === "original-first") {
    await open(name, tx => assert.equal(post(tx, original), answer));
    await open(name, tx => assert.equal(post(tx, fresh), "Posted"));
    const later = await open(name, sizes);
    assert.deepEqual(later, [expected[2] + 1, expected[3] + 1]);
    console.log(name + "-fresh-enter", ...later);
  }
}
JS
```

## Limits

The test uses real SQLite storage but fake post and outcome entries. Lookups call the transaction's read-only `get` method and append nothing. The trial sets the arrival order. It tests neither network delays nor simultaneous writers, actual power loss, authentication, private content storage, mention delivery or paid work. The sample id and content reference stand in for matching the original request. The test keeps every final outcome for delayed arrivals.
