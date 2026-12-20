---
summary: A SQLite trial of saving Ada's place despite hidden prompts, missed pages, late acknowledgments, repeated posts, deletion and rejoining.
---

# Which acknowledgment can safely advance a person's place?

[The room catch-up question](https://github.com/kamp-us/tea-fabrika/issues/3786) asks what two prompts should show one person following a room. The
[room ruling](https://github.com/kamp-us/tea-fabrika/issues/3572#issuecomment-7804507118) places joins, leaves and posts in
one room stream. The [post recovery ruling](https://github.com/kamp-us/tea-fabrika/issues/3785#issuecomment-7894264055)
reuses an original post's id across retries. A second deliberate Enter gets a new id even with the same words.
[Deleted words live separately from the log](../decisions/0037-message-words-live-apart.md). These trials compare three
ways of saving a place using sample entries in the real SQLite Ledger. The trial uses simulated membership and visibility rules. The ticket holds the decisions.

## Observed on December 20, 2026

Each result shows the saved room revision, unread posts and unread mentions, in order. Ada joins at revision 1. Noor posts an
ordinary line at 2 and mentions Ada at 3. The hidden terminal receives and prints both. Ada next sees only the first
line. Before her acknowledgment arrives, a new mention is saved at 4.

| Way to advance      | Before delivery | After hidden print | Ack after the racing post |
| ------------------- | --------------- | ------------------ | ------------------------- |
| Mark on print       | 1 / 2 / 1       | 3 / 0 / 0          | 3 / 1 / 1                 |
| Mark room head      | 1 / 2 / 1       | 1 / 2 / 1          | 4 / 0 / 0                 |
| Mark visible prefix | 1 / 2 / 1       | 1 / 2 / 1          | 2 / 2 / 2                 |

Printing in a hidden terminal swept away an unseen mention. Reading the latest head when the acknowledgment arrived
also swept away the mention that arrived during the click. The third way saved the exact last contiguous visible revision provided by the
prompt. The two unseen mentions remained.

Continuing that third trial through real database closes and reopens gave these results.

| Event                                                  | Answer               | Place / unread / mentions |
| ------------------------------------------------------ | -------------------- | ------------------------- |
| Other prompt fetches revision 4 but has a gap at 3     | gap                  | 2 / 2 / 2                 |
| Other prompt acknowledges revision 3                   | saved                | 3 / 1 / 1                 |
| Reply lost, retry after reopen                         | already              | 3 / 1 / 1                 |
| Old first-prompt acknowledgment of 2 arrives           | already              | 3 / 1 / 1                 |
| Retry the post at 4 with its original id               | one post             | 3 / 1 / 1                 |
| Publish again with a new id and same content reference | second post          | 3 / 2 / 2                 |
| Delete the original of those two posts, then retry it  | deleted stays absent | 3 / 1 / 1                 |
| Explicit leave                                         | old ack refused      | outside                   |
| One post during the break, one mention after rejoining | old ack refused      | 9 / 1 / 1                 |
| New membership acknowledges new mention                | saved                | 10 / 0 / 0                |

The first prompt's page still ended at 2 when the second's page ended at 3. Reopening preserved the shared place at 3.
The attention count uses post ids and excludes deleted posts. The old id still exists in the room stream at 4, but the
readable projection excludes it. The second deliberate post stays visible. The trial has no raw words to restore.

The rejoin example starts at the new join entry for illustration. It also checks an old prompt holding a page from the
new membership, whose acknowledgment is rejected even though its revision and entry ids are correct. Whether the
person can read or needs attention for posts made while away is a separate policy choice.

## Repeat the check

From the repo root on Node 26.13.0 after `pnpm install --frozen-lockfile`, run the shell block. Each step opens a
fresh SQLite connection to its temporary database, and reads follow every page (two rows per page here). The
[Ledger contract](../../kalfa/ledger/src/Ledger.ts) supplies transaction, head, id-based append and paged read. Closing
before reading the answer stands in for losing an acknowledgment reply. The sample `Place` entries save only the join
id and acknowledged revision, in a separate private stream.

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

using dir = mkdtempDisposableSync(join(tmpdir(), "catch-up-"));
const room = "room/land-7", places = "private/ada/land-7";
const put = (tx, stream, id, type, body) => {
  const result = tx.append(stream, id, { type, body });
  if (Result.isFailure(result)) throw result.failure;
  return result.success;
};
function read(tx, stream) {
  const all = [];
  let after = 0;
  for (;;) {
    const page = tx.read(stream, after, { limit: 2 });
    all.push(...page.entries);
    if (Option.isNone(page.next)) return all;
    after = page.next.value;
  }
}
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
const post = (tx, id, mention) => put(tx, room, id, "Post", { mention, textRef: "ref-A" });
const membership = tx => read(tx, room).filter(e => e.type === "Join" || e.type === "Leave").at(-1);
const place = tx => {
  const member = membership(tx);
  if (!member || member.type !== "Join") return undefined;
  const own = read(tx, places).filter(e => e.body.join === member.id);
  return { join: member.id, through: Math.max(member.revision, ...own.map(e => e.body.through)) };
};
const save = (tx, through, id) => put(tx, places, id, "Place", { ...place(tx), through });
function attention(tx) {
  const saved = place(tx);
  if (!saved) return "outside";
  const history = read(tx, room);
  const deleted = new Set(history.filter(e => e.type === "Delete").map(e => e.body.post));
  const unread = history.filter(e => e.type === "Post" && e.revision > saved.through && !deleted.has(e.id));
  return `${saved.through}/${unread.length}/${unread.filter(e => e.body.mention).length}`;
}
function ack(tx, proof, id) {
  const saved = place(tx);
  if (!saved || saved.join !== proof.join) return "membership";
  const wanted = proof.visible.at(-1)?.revision ?? 0;
  if (wanted <= saved.through) return "already";
  const missing = read(tx, room).filter(e => e.revision > saved.through && e.revision <= wanted);
  const covered = missing.every(e => proof.visible.some(v => v.revision === e.revision && v.id === e.id));
  if (wanted > tx.head(room).revision || !covered) return "gap";
  save(tx, wanted, id);
  return "saved";
}
const proof = (tx, after, limit) => ({ join: membership(tx).id,
  visible: tx.read(room, after, { limit }).entries.map(({ revision, id }) => ({ revision, id })) });
const check = (label, actual, expected) => {
  assert.deepEqual(actual, expected);
  console.log(label, actual);
};
for (const strategy of ["receipt", "head", "prefix"]) {
  await open(strategy, tx => {
    put(tx, room, "join-A", "Join", {});
    post(tx, "ordinary", false);
    post(tx, "mention", true);
    check(strategy + " joined, two posts", attention(tx), "1/2/1");
  });
  const visible = await open(strategy, tx => {
    // Hidden terminal receives and prints both entries. No proof of visibility.
    const received = proof(tx, 1, 2);
    if (strategy === "receipt") save(tx, received.visible.at(-1).revision, "auto");
    check(strategy + " hidden", attention(tx), strategy === "receipt" ? "3/0/0" : "1/2/1");
    // This prompt is visible now, but only saw the first post.
    return proof(tx, 1, 1);
  });
  await open(strategy, tx => post(tx, "race", true));
  await open(strategy, tx => {
    if (strategy === "head") save(tx, tx.head(room).revision, "auto");
    else if (strategy === "prefix") check("prefix ack", ack(tx, visible, "ackA"), "saved");
    check(strategy + " after race", attention(tx), { receipt: "3/1/1", head: "4/0/0", prefix: "2/2/2" }[strategy]);
  });
  if (strategy !== "prefix") continue;
  const second = await open(strategy, tx => {
    // The other prompt fetched the newest page before the earlier page.
    const later = proof(tx, 3, 1);
    check("gap", ack(tx, later, "gap"), "gap");
    check("gap leaves unread", attention(tx), "2/2/2");
    return proof(tx, 2, 1);
  });
  await open(strategy, tx => check("second prompt ack", ack(tx, second, "ackB"), "saved"));
  // Lose the reply, reopen, and retry. Then receive an older prompt's acknowledgment.
  await open(strategy, tx => {
    check("retry lost reply", ack(tx, second, "ackB"), "already");
    check("stale first prompt", ack(tx, visible, "ackA"), "already");
    check("reopened", attention(tx), "3/1/1");
    check("independent prompt positions", [visible.visible.at(-1).revision, second.visible.at(-1).revision], [2, 3]);
    post(tx, "race", true); // same id, same post
    check("repeat original id", attention(tx), "3/1/1");
    post(tx, "race-new", true); // same reference, new deliberate post
    check("repeat new id", attention(tx), "3/2/2");
  });
  const old = await open(strategy, tx => {
    put(tx, room, "delete-race", "Delete", { post: "race" });
    post(tx, "race", true); // delayed original post retry after deletion
    check("delete and retry", attention(tx), "3/1/1");
    const history = read(tx, room);
    const deleted = new Set(history.filter(e => e.type === "Delete").map(e => e.body.post));
    check("deleted absent from readable post ids", history.filter(e => e.type === "Post" && !deleted.has(e.id)).map(e => e.id), ["ordinary", "mention", "race-new"]);
    return proof(tx, 3, 3);
  });
  await open(strategy, tx => {
    put(tx, room, "leave-A", "Leave", {});
    check("left", attention(tx), "outside");
    check("old ack while outside", ack(tx, old, "old-outside"), "membership");
    post(tx, "during-break", true);
    put(tx, room, "join-B", "Join", {});
    post(tx, "new-mention", true);
    check("rejoin", attention(tx), "9/1/1");
    // Even an old prompt that reads a newer page must not acknowledge it for the new membership.
    const current = proof(tx, 9, 1);
    check("old membership ack", ack(tx, { ...current, join: old.join }, "old"), "membership");
    check("new mention remains", attention(tx), "9/1/1");
    check("new membership ack", ack(tx, current, "new"), "saved");
    check("new place", attention(tx), "10/0/0");
  });
}
JS
```

## Limits

This is a sequence of local SQLite transactions with fake people, proof of visibility, membership, deleted-content
references and private stream names. It does not authenticate the prompt, test permission changes independent of
membership, enforce private stream access, remove a real content row, simulate a network, run two writers at once,
or prove what a human actually saw. The sample uses a full history scan to make the checks easy to inspect. It does
not measure the cost of saving a place, nor choose access defaults, attention modes, the rejoin baseline, or when
visibility qualifies for acknowledgment. The [outside research](./room-catch-up-sources.md) records precedents for those
choices.
