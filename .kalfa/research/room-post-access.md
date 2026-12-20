---
summary: A SQLite trial of the access history check for an unfinished room mention.
---

# Can a restored grant release a pending mention?

[The room mention ruling](https://github.com/kamp-us/tea-fabrika/issues/3785#issuecomment-7894053200) requires continuous access from the saved post through inbox acceptance. The post and mention have separate outcomes. [The personal save decision](https://github.com/kamp-us/tea-fabrika/issues/3784#issuecomment-7893709553) already distinguishes losing one grant from losing the last route to a permission. A current yes cannot tell these apart.

This trial uses the real Permissions checker over small sample sets of relationships and real SQLite Ledger transactions. Noor mentions Ada's Scout in `land-7`. Each sample access entry describes all the relationships at one numbered change. The pending request keeps the number at the saved post. The responsible computer must know which changes ought to be present. A missing change prevents a new decision unless a recorded loss already proves refusal. Looking up the exact inbox answer comes first, as in the [earlier reopening trial](./room-post-reopen.md).

## Repeat the check

From the repo root, with Node 26.13.0 and `pnpm install --frozen-lockfile` complete, run this shell block. Each call closes the SQLite database. The caller can lose the reply between any two calls.

```sh
cd kalfa/permissions
node --input-type=module <<'JS'
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Effect, Exit, Option, Result } from "effect";
import { Ledger } from "@kalfa/ledger";
import { fromNodeSqlite, layer as sqlite } from "@kalfa/ledger/sqlite";
import { Model, Permission, Relation } from "@kalfa/permissions";
import { layer as memory } from "@kalfa/permissions/memory";

using dir = mkdtempDisposableSync(join(tmpdir(), "room-post-access-"));
const model = Model.make("room")
  .type("person", {})
  .type("agent", {
    relations: { direct: Relation.many(["person"]), role: Relation.many(["person"]) },
    permissions: { use: r => r.union("direct", "role") },
  });
const MayUse = Permission()("room/MayUse", { model, on: "agent", permission: "use" });
const subject = "person:noor", target = "agent:scout";
const allowed = routes => Exit.isSuccess(Effect.runSync(Effect.exit(MayUse.check(subject, target))
  .pipe(Effect.provide(memory(model, routes.map(relation => ({ subject, relation, object: target })))))));

const put = (tx, stream, id, type, body) => {
  const result = tx.append(stream, id, { type, body });
  if (Result.isFailure(result)) throw result.failure;
};
function read(tx, stream) {
  const all = [];
  let page = tx.read(stream, 0);
  for (;;) {
    all.push(...page.entries.map(e => e.body));
    if (Option.isNone(page.next)) return all;
    page = tx.read(stream, page.next.value);
  }
}
async function open(name, step) {
  const db = new DatabaseSync(join(dir.path, name));
  try {
    return await Effect.runPromise(Effect.gen(function* () {
      const log = yield* Ledger;
      return yield* log.transaction(step);
    }).pipe(Effect.provide(sqlite(fromNodeSqlite(db)))));
  } finally {
    db.close();
  }
}
function access(tx, revision, routes) {
  put(tx, "access", String(revision), "Access", { revision, routes });
}
function head(tx, revision) {
  put(tx, "head", randomUUID(), "Head", { revision });
}
const latest = tx => read(tx, "head").at(-1).revision;
function enter(tx) {
  const post = randomUUID(), send = randomUUID();
  put(tx, "room", post, "Post", { textRef: "ref-" + post });
  put(tx, "pending", send, "Mention", { post, send, subject, target, since: latest(tx) });
}
function current(tx) {
  return read(tx, "access").find(a => a.revision === latest(tx));
}
function decide(tx, request) {
  const prior = tx.get("private-outcomes/noor", request.send);
  if (Option.isSome(prior)) {
    assert.deepEqual(prior.value.body.request, request);
    return prior.value.body.result;
  }
  const through = latest(tx);
  const seen = read(tx, "access").filter(a => a.revision >= request.since && a.revision <= through);
  let result;
  if (seen.some(a => !allowed(a.routes))) result = "Refused";
  else if (seen.length !== through - request.since + 1) return "Waiting";
  else result = "Accepted";
  if (result === "Accepted") put(tx, "inbox/scout", request.send, "Mention", request);
  put(tx, "private-outcomes/noor", request.send, "Outcome", { request, result });
  return result;
}
const pending = tx => read(tx, "pending");
const counts = tx => [read(tx, "room").length, read(tx, "inbox/scout").length,
  read(tx, "private-outcomes/noor").length];

for (const [name, first, middle, last, early, expected] of [
  ["restore-after-loss", ["direct"], [], ["direct"], null, "Refused"],
  ["one-route-remains", ["direct", "role"], ["role"], ["role"], null, "Accepted"],
  ["missing-history", ["direct"], null, ["direct"], null, "Waiting"],
  ["receipt-before-loss", ["direct"], [], [], "Accepted", "Accepted"],
  ["refusal-before-restore", [], [], ["direct"], "Refused", "Refused"],
]) {
  await open(name, tx => { access(tx, 1, first); head(tx, 1); enter(tx); });
  if (early) await open(name, tx => assert.equal(decide(tx, pending(tx)[0]), early));
  await open(name, tx => {
    if (middle !== null) access(tx, 2, middle);
    access(tx, 3, last);
    head(tx, 3);
  });
  await open(name, tx => {
    assert.equal(allowed(current(tx).routes), last.length > 0);
    assert.equal(decide(tx, pending(tx)[0]), expected);
    const result = [1, Number(expected === "Accepted"), Number(expected !== "Waiting")];
    assert.deepEqual(counts(tx), result);
    console.log(name, "current", allowed(current(tx).routes), expected, ...result);
  });
  await open(name, tx => assert.equal(decide(tx, pending(tx)[0]), expected));
  if (name === "missing-history") {
    await open(name, tx => access(tx, 2, []));
    await open(name, tx => {
      assert.equal(decide(tx, pending(tx)[0]), "Refused");
      assert.deepEqual(counts(tx), [1, 0, 1]);
      console.log("missing-history-recovered", "Refused", ...counts(tx));
    });
  }
  if (name === "restore-after-loss") {
    await open(name, enter);
    await open(name, tx => {
      const [old, fresh] = pending(tx);
      assert.notEqual(old.send, fresh.send);
      assert.equal(decide(tx, old), "Refused");
      assert.equal(decide(tx, fresh), "Accepted");
      assert.deepEqual(counts(tx), [2, 1, 2]);
      console.log("fresh-identical-enter", ...counts(tx));
    });
    await open(name, tx => {
      assert.equal(decide(tx, pending(tx)[1]), "Accepted");
      assert.deepEqual(counts(tx), [2, 1, 2]);
    });
  }
}
JS
```

## What this checks

The counts below are posts, inbox entries and final private answers. A wait has no final answer.

| Case                                   | Current access | Mention outcome | Posts | Inbox | Answers |
| -------------------------------------- | -------------- | --------------- | ----: | ----: | ------: |
| Lose access and restore                | Yes            | Refused         |     1 |     0 |       1 |
| Remove one route, keep another         | Yes            | Accepted        |     1 |     1 |       1 |
| Missing middle change                  | Yes            | Waiting         |     1 |     0 |       0 |
| Recover missing change, showing loss   | Yes            | Refused         |     1 |     0 |       1 |
| Already accepted before access loss    | No             | Accepted        |     1 |     1 |       1 |
| Already refused before access restored | Yes            | Refused         |     1 |     0 |       1 |
| New Enter after loss and restoration   | Yes            | Accepted        |     2 |     1 |       2 |

A fresh permission check gave yes after restoration. Looking back through the saved access changes found the earlier denial. Removing a direct grant while the other route held kept continuous permission. The old outcome was stable after reopening again, including after a deliberate repeat. Each new Enter gets a separate content reference even if the words match.

## Limits

The access model uses two sample direct relationships to represent alternative grants. The real permission checker evaluates each sample. It does not supply the ordered history or evidence of completeness. The trial supplies those facts, room posts, pending mentions and private outcomes itself. In the real project include membership, all needed permissions, inherited rules and every sender. The project must check and record the inbox admission in the same order as changes to those facts. It needs protected outcome records and authenticated exact retries. This trial does not exercise those facilities, live agents, transports, concurrent writers or actual private storage. Inbox acceptance says nothing about a paid turn.
