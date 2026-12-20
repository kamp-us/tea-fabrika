---
summary: Six reopen tests show why a room can hold one post and still lose or duplicate the mention that goes with it.
---

# One post, how many mentions?

Ada types `# @scout check the release step` once. The project keeps the post. The reply disappears. The project might also have sent the mention already. What should a retry do?

I ran six cases on the current [Kalfa SQLite Ledger](https://github.com/kamp-us/tea-fabrika/blob/321fb9ff1015cfcfe1cbea7e49c705e854f2e485/kalfa/ledger/src/SqliteLedger.ts). Each case closed the database after the post or after both writes, reopened the file and read all three streams back. The post stores a sample reference. No actual words, agent calls or credentials went through the Ledger.

| After reopening                                                   | Posts | Scout’s original inbox | Another inbox |
| ----------------------------------------------------------------- | ----: | ---------------------: | ------------: |
| Skip an existing post. The mention had yet to leave.              |     1 |                      0 |             0 |
| Send a new mention. The first one made it.                        |     1 |                      2 |             0 |
| Keep the mention id but change the destination stream.            |     1 |                      1 |             1 |
| Retry the same post, mention and destination after only the post. |     1 |                      1 |             0 |
| Retry the same three after both writes.                           |     1 |                      1 |             0 |
| Ada deliberately submits identical words again with new ids.      |     2 |                      2 |             0 |

The first two strategies fail in opposite directions. The third shows why a stable id alone is insufficient. [A Ledger entry id belongs to a stream](https://github.com/kamp-us/tea-fabrika/blob/321fb9ff1015cfcfe1cbea7e49c705e854f2e485/kalfa/ledger/src/Ledger.ts#L79-L94). The experiment uses two different streams to expose that property. A replacement process can also reuse a name and the very same stream. That case needs the [inbox’s separate target id check](https://github.com/kamp-us/tea-fabrika/issues/3644#issuecomment-7833339450).

For the [room decision](https://github.com/kamp-us/tea-fabrika/issues/3572#issuecomment-7804507118), the post is one fact and a mention is a send. A refused mention can leave the post in the room. Test recovery of the exact post and the _intended_ send independently. Compare keeping the intended send with the post in [one local transaction](https://github.com/kamp-us/tea-fabrika/blob/321fb9ff1015cfcfe1cbea7e49c705e854f2e485/kalfa/ledger/src/Ledger.ts#L74-L93) with recovering it from a durable record of work still owed. Neither strategy decides whether a known offline Enter should queue a post. The [recovery decision](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7864114970) leaves that choice open.

## Repeat the check

From the repo root on Node 26.13.0 after `pnpm install --frozen-lockfile`, run the following in a shell. The three columns printed after each case are the counts above.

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
import { Effect, Stream } from "effect";

using dir = mkdtempDisposableSync(join(tmpdir(), "room-check-"));
const room = "room/land-7", old = "inbox/scout", fresh = "inbox/replacement";
const post = { type: "Post", body: { textRef: "words" } };
const mention = { type: "Mention", body: { post: "p1" } };
async function open(name, step) {
  const db = new DatabaseSync(join(dir.path, name));
  try {
    return await Effect.runPromise(Effect.gen(function* () {
      return yield* step(yield* Ledger);
    }).pipe(Effect.provide(layer(fromNodeSqlite(db)))));
  } finally {
    db.close();
  }
}

for (const [name, delivered, target, id, expected] of [
  ["skip-existing", false, null, null, [1, 0, 0]],
  ["new-send", true, old, "m2", [1, 2, 0]],
  ["new-target", true, fresh, "m1", [1, 1, 1]],
  ["same-before", false, old, "m1", [1, 1, 0]],
  ["same-after", true, old, "m1", [1, 1, 0]],
  ["new-press", true, old, "m2", [2, 2, 0]],
]) {
  await open(name, function* (log) {
    yield* log.append(room, "p1", post);
    if (delivered) yield* log.append(old, "m1", mention);
  });
  await open(name, function* (log) {
    const key = name === "new-press" ? "p2" : "p1";
    yield* log.append(room, key, post);
    if (target) yield* log.append(target, id, { ...mention, body: { post: key } });
    const sizes = [];
    for (const stream of [room, old, fresh]) {
      sizes.push((yield* Stream.runCollect(log.read(stream, 0))).length);
    }
    assert.deepEqual(sizes, expected);
    console.log(name, ...sizes);
  });
}
JS
```

## Limits

Each append is real. The two entry types, destinations and retry rules are test data. The harness supplies the original ids after reopening. It does not implement durable dispatch, access checks, deletion, recovery after a power loss, the room program or a paid turn. Two entries tell us nothing about the number of billed turns. Verify that separately at [paid admission](https://github.com/kamp-us/tea-fabrika/issues/3763#issuecomment-7865580672).
