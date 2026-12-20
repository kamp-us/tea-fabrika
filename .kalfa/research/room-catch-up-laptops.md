---
summary: Separate SQLite ledgers test a laptop's shared read place across sleeping, leaving and losing room access.
---

# When a laptop stops following a room

[The room catch-up question](https://github.com/kamp-us/tea-fabrika/issues/3786) asks how a room catches up.
The [first trial](./room-catch-up-places.md) saved a person's place after an acknowledgment.
Here the room's entries and Ada's private read place live in two different SQLite files.
Ada's two prompts on her laptop share that place but keep separate pages and follow requests.
Noor and `scout` post to `land-7` while Ada is away.

## Rules supplied to the trial

Ada marks read by choice, through the last revision of the page shown to her. Mentions are the default attention flag.
Delivery and scrolling alone move no saved place. Mark read waits if the laptop cannot obtain current evidence
from the mini. The choice to mark read can be retried through the exact original revision, after checking the
current room history for deletion, membership and continuous read permission. A known loss of membership or read
permission invalidates the choice immediately. Joining starts attention at the join revision. Closing a prompt or sleeping
does not end membership. Repeating a join request answers with its first result, even after leaving, and a join while already
a member leaves the current place alone.

For this trial, access is sufficient if either of two artificial grants holds. Loss of all read access ends the current
view even if access returns before the laptop wakes. To make the new visibility precise in this example, restoration
starts new attention at the restoration revision, and the new live view starts there. An explicit history request
may read all currently permitted undeleted posts, including those before restoration or rejoin
([room history ruling](https://github.com/kamp-us/tea-fabrika/issues/3571#issuecomment-7827748529)). Every follow and delivery carries the
membership and access window it belongs to. A new view has a new follow id. There is no automatic replay of
notifications on opening a view. The trial records notification candidates only from accepted, new live mentions.

## Observed on December 20, 2026

Read place / unread / mentions is the shorthand used below. The results come from the assertions in the shell block.

| Event                                                                       | Result                                                           |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Ada joins, Noor posts and scout mentions Ada                                | 1 / 2 / 1                                                        |
| Both prompts close, Noor posts while the laptop sleeps                      | 1 / 3 / 1 after reopening                                        |
| Old follow delivers a frame after reopening                                 | refused                                                          |
| Ada chooses Mark read while the mini is unavailable                         | waiting, place remains 1 / 3 / 1                                 |
| Ada retries through the chosen page after scout races in a new mention      | 4 / 1 / 1                                                        |
| Other prompt stays on its older page, repeats its mark read                 | shared place stays 4                                             |
| Join reply lost, retry, then a new join by a current member                 | same membership, same place                                      |
| One of two read grants is removed                                           | live view and place survive                                      |
| Another Mark read waits, then the last grant is lost and restored           | old delivery and mark read refused                               |
| Mention during the access gap followed by another mention after restoration | only latter in live view, 9 / 1 / 1                              |
| Explicit history after restoration                                          | earlier and gap posts readable, attention unchanged              |
| Explicit leave, post during absence, rejoin                                 | new membership starts at 13, no unread                           |
| Delayed retry of original join arrives after rejoin                         | original membership returned, new membership and place untouched |
| No notification replay on reopening                                         | zero new notification candidates                                 |
| Explicit history after rejoin                                               | earlier, gap and absence posts readable, deleted post absent     |
| New mention after rejoin                                                    | 13 / 1 / 1                                                       |
| Chosen mention deleted during another wait, new mention follows             | 13 / 1 / 1 until retry, then 15 / 1 / 1                          |

The first version used the test for live room updates to decide whether Ada could open history.
It wrongly refused her after Leave even though the public room still granted read access.
The corrected version reads history under the [room's read permission](../../kalfa/fabos/GLOSSARY.md).
It checks membership separately for updates. The script runs both checks on the same history.

The inactive prompt's earlier page is still behind the read place. The racing post remains unread. A late reply to a
join is evidence of that one operation's result and does not authorize a view. A laptop that only asks whether
access is allowed now would miss the revocation and restoration. The trial catches this by reconstructing the
effective access changes from the shared stream.

A cached page alone suggests that Ada could save revision 4 while the mini is unavailable.
At that point the laptop cannot tell whether she is still a member, whether read permission held throughout
the gap, or which posts have since been deleted. The trial reports waiting and writes nothing. Retrying with
fresh evidence still saves only 4, even with the new mention at 5. A second waiting choice is refused after
loss and restoration of the last grant. Once that loss is known, another unavailable check cannot revive
the choice. The last check deletes a chosen mention while waiting. Fresh evidence excludes the deletion and
the retry advances through the original chosen page, leaving the later mention unread.

## Repeat the check

From the repo root with dependencies installed and Node 26.13.0, run the block below. It uses the
[Ledger contract](../../kalfa/ledger/src/Ledger.ts), including transactions and id-based append, paged reads and
entry lookup. Each step opens and closes the SQLite file it needs. The two files are under one temporary directory
and are removed when the program ends.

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

using dir = mkdtempDisposableSync(join(tmpdir(), "room-laptops-"));
const room = "room/land-7", personal = "private/Ada/land-7";
async function open(file, step) {
  const db = new DatabaseSync(join(dir.path, file));
  try {
    return await Effect.runPromise(Effect.gen(function* () {
      const log = yield* Ledger;
      return yield* log.transaction(step);
    }).pipe(Effect.provide(layer(fromNodeSqlite(db)))));
  } finally {
    db.close();
  }
}
const shared = step => open("shared.sqlite", step);
const laptop = step => open("laptop.sqlite", step);
function put(tx, stream, id, type, body) {
  const result = tx.append(stream, id, { type, body });
  if (Result.isFailure(result)) throw result.failure;
  return result.success;
}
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
function state(rows) {
  const grants = new Set(["direct", "team"]);
  let member;
  let access = 0;
  for (const e of rows) {
    if (e.type === "Join") member = { id: e.id, revision: e.revision };
    if (e.type === "Leave") member = undefined;
    if (e.type === "Grant") {
      const allowed = grants.size > 0;
      if (e.body.on) grants.add(e.body.name);
      else grants.delete(e.body.name);
      if (allowed !== (grants.size > 0)) access = e.revision;
    }
  }
  return { member, access, allowed: grants.size > 0 };
}
function view(rows) {
  const { member, access, allowed } = state(rows);
  if (!member || !allowed) return undefined;
  return { member: member.id, access, baseline: Math.max(member.revision, access) };
}
const current = () => shared(tx => view(read(tx, room)));
function joinRoom(id) {
  return shared(tx => {
    const prior = tx.get("requests/ada", id);
    if (Option.isSome(prior)) return prior.value.body.member;
    const active = state(read(tx, room));
    if (!active.allowed) return "refused";
    const member = active.member?.id ?? id;
    if (!active.member) put(tx, room, id, "Join", { person: "Ada", member });
    put(tx, "requests/ada", id, "Result", { member });
    return member;
  });
}
const event = (id, type, body) => shared(tx => put(tx, room, id, type, body));
const post = (id, author, mention) => event(id, "Post", { author, mention });
const grant = (id, name, on) => event(id, "Grant", { name, on });
const same = (a, b) => a && b && a.member === b.member && a.access === b.access;
function through(tx, window) {
  return Math.max(window.baseline, ...read(tx, personal)
    .filter(e => same(e.body, window)).map(e => e.body.through));
}
function readablePosts(rows) {
  const deleted = new Set(rows.filter(e => e.type === "Delete").map(e => e.body.post));
  return rows.filter(e => e.type === "Post" && !deleted.has(e.id));
}
async function history() {
  return shared(tx => {
    const rows = read(tx, room);
    return state(rows).allowed ? readablePosts(rows).map(e => e.id) : "refused";
  });
}
async function attention() {
  const { window, posts } = await shared(tx => {
    const rows = read(tx, room);
    return { window: view(rows), posts: readablePosts(rows) };
  });
  if (!window) return "outside";
  const saved = await laptop(tx => through(tx, window));
  const unread = posts.filter(e => e.revision > saved);
  return `${saved}/${unread.length}/${unread.filter(e => e.body.mention).length}`;
}
let nextFollow = 0;
const prompts = new Map();
const notifications = new Set();
function discardOldViews(window) {
  for (const [prompt, frame] of prompts) {
    if (!same(frame.window, window)) prompts.delete(prompt);
  }
}
async function begin(prompt, limit = Infinity) {
  const frame = await shared(tx => {
    const rows = read(tx, room), window = view(rows);
    assert(window);
    const visible = rows.filter(e => e.revision > window.baseline).slice(0, limit);
    return { prompt, follow: ++nextFollow, window, visible, head: tx.head(room).revision,
      end: visible.at(-1)?.revision ?? window.baseline };
  });
  discardOldViews(frame.window);
  prompts.set(prompt, frame);
  return frame;
}
async function accepts(frame) {
  const window = await current();
  discardOldViews(window);
  return prompts.get(frame.prompt)?.follow === frame.follow && same(frame.window, window);
}
const deliver = async frame => (await accepts(frame)) ? frame.visible.map(e => e.id) : "refused";
async function notify(frame, id) {
  if (!await accepts(frame)) return "refused";
  const entry = await shared(tx => Option.getOrThrow(tx.get(room, id)));
  if (entry.revision > frame.head && entry.type === "Post" && entry.body.mention) notifications.add(id);
  return [...notifications];
}
async function mark(frame, id, available = true) {
  // A locally known closed follow or lost view wins even without a connection.
  if (prompts.get(frame.prompt)?.follow !== frame.follow) return "refused";
  if (!available) return "waiting";
  const evidence = await shared(tx => {
    const rows = read(tx, room);
    return {
      window: view(rows),
      head: tx.head(room).revision,
      required: readablePosts(rows).filter(e =>
        e.revision > frame.window.baseline && e.revision <= frame.end),
    };
  });
  discardOldViews(evidence.window);
  if (!same(frame.window, evidence.window)) return "refused";
  // Check the chosen range against today's undeleted posts, not today's head.
  if (frame.end > evidence.head || !evidence.required.every(e =>
    frame.visible.some(v => v.id === e.id && v.revision === e.revision))) return "refused";
  return laptop(tx => {
    if (frame.end <= through(tx, frame.window)) return "already";
    put(tx, personal, id, "Place", { ...frame.window, through: frame.end });
    return "saved";
  });
}
function check(label, actual, expected) {
  assert.deepEqual(actual, expected);
  console.log(label, actual);
}

check("join", await joinRoom("join-A"), "join-A");
await post("ordinary", "Noor", false);
await post("mention-1", "scout", true);
check("initial", await attention(), "1/2/1");
const old = await begin("first");
await begin("second");
prompts.clear(); // close both prompts, then sleep
await post("asleep", "Noor", false);
const first = await begin("first");
const second = await begin("second", 2);
check("old follow after reopening", await deliver(old), "refused");
check("woke", await attention(), "1/3/1");
check("first page", await deliver(first), ["ordinary", "mention-1", "asleep"]);
check("second page", await deliver(second), ["ordinary", "mention-1"]);
check("no notification replay after sleep", [...notifications], []);
check("cached page alone suggests", first.end, 4);
check("mark without current evidence", await mark(first, "read-first", false), "waiting");
check("waiting did not advance", await attention(), "1/3/1");
check("waiting wrote no private entry", await laptop(tx => tx.head(personal).revision), 0);
await post("race", "scout", true);
check("fresh live mention", await notify(first, "race"), ["race"]);
check("second prompt, same live mention", await notify(second, "race"), ["race"]);
check("retry chosen mark first", await mark(first, "read-first"), "saved");
check("race remained", await attention(), "4/1/1");
check("older page mark", await mark(second, "read-second"), "already");
check("other page stayed", await deliver(second), ["ordinary", "mention-1"]);
check("lost join reply", await joinRoom("join-A"), "join-A");
check("active join", await joinRoom("join-active"), "join-A");
check("place held", await attention(), "4/1/1");
check("join repeats leave the room stream alone", await shared(tx => tx.head(room).revision), 5);

await grant("remove-direct", "direct", false);
check("alternate grant still holds", await attention(), "4/1/1");
check("existing follow still works", await deliver(first), ["ordinary", "mention-1", "asleep"]);
const delayed = await begin("first");
check("second waiting mark", await mark(delayed, "read-old", false), "waiting");
check("second wait kept place", await attention(), "4/1/1");
await grant("remove-team", "team", false);
check("all read access lost", await attention(), "outside");
check("history during loss", await history(), "refused");
check("member still joined", await shared(tx => state(read(tx, room)).member.id), "join-A");
await post("denied-gap", "Noor", true);
await grant("return-direct", "direct", true);
await post("after-restore", "scout", true);
check("retry original mark after restore", await mark(delayed, "read-old"), "refused");
check("known loss wins even without evidence", await mark(delayed, "read-old", false), "refused");
check("refused retry wrote no private entry", await laptop(tx => tx.head(personal).revision), 1);
check("old frame after restore", await deliver(delayed), "refused");
check("old notification after restore", await notify(second, "race"), "refused");
check("both old views cleared", prompts.size, 0);
const restored = await begin("first");
check("new authorized page", await deliver(restored), ["after-restore"]);
check("new attention", await attention(), "9/1/1");
check("history after restore", await history(),
  ["ordinary", "mention-1", "asleep", "race", "denied-gap", "after-restore"]);
check("reading history does not mark read", await attention(), "9/1/1");
check("no notification replay after restore", [...notifications], ["race"]);
check("old mark after new view", await mark(delayed, "read-old"), "refused");
check("new mark", await mark(restored, "read-restored"), "saved");
check("new place", await attention(), "10/0/0");

await event("leave", "Leave", { member: "join-A" });
await post("while-left", "Noor", true);
check("left", await attention(), "outside");
check("wrong gate after leave", await current() ? "allowed" : "refused", "refused");
check("history while left", await history(),
  ["ordinary", "mention-1", "asleep", "race", "denied-gap", "after-restore", "while-left"]);
check("reading while left does not join", await attention(), "outside");
check("old join replay while left", await joinRoom("join-A"), "join-A");
check("replay did not rejoin", await attention(), "outside");
check("rejoin", await joinRoom("join-B"), "join-B");
check("old mark after rejoin", await mark(restored, "old-after-rejoin"), "refused");
check("delayed original join", await joinRoom("join-A"), "join-A");
check("delayed active join", await joinRoom("join-active"), "join-A");
check("current member", (await current()).member, "join-B");
check("rejoin baseline", await attention(), "13/0/0");
const rejoined = await begin("first");
await post("after-rejoin", "scout", true);
check("fresh notification after rejoin", await notify(rejoined, "after-rejoin"), ["race", "after-rejoin"]);
check("one new mention", await attention(), "13/1/1");
await event("delete-ordinary", "Delete", { post: "ordinary" });
check("history after rejoin", await history(),
  ["mention-1", "asleep", "race", "denied-gap", "after-restore", "while-left", "after-rejoin"]);
check("history leaves new mention unread", await attention(), "13/1/1");
check("history sends no notifications", [...notifications], ["race", "after-rejoin"]);
const chosen = await begin("first");
check("wait on chosen mention", await mark(chosen, "read-after-rejoin", false), "waiting");
await event("delete-chosen", "Delete", { post: "after-rejoin" });
await post("later-mention", "Noor", true);
check("wait, deletion and later post", await attention(), "13/1/1");
check("current history excludes chosen deletion", (await history()).includes("after-rejoin"), false);
check("retry with current deletion evidence", await mark(chosen, "read-after-rejoin"), "saved");
check("newer mention stays unread", await attention(), "15/1/1");
JS
```

## Limits

This trial executes one operation at a time on two separate files, with an explicit check of the shared stream
before the local place write. A switch stands in for an unreachable mini. The test still reads the files to
report the unchanged place and actual history. It cannot show how the laptop detects a lost connection or how
a real request checks deletions, membership and uninterrupted permission. The test puts grant changes in
the sample timeline to make ordering visible.
It saves repeat join results separately. These are sample data shapes. It neither creates a transaction across hosts nor proves correctness if access changes
between that check and write, a reply is delivered out of order by a network, or a second laptop also writes a place.
The local key scopes an old place to its old membership and read window, but production still needs to enforce
authorization, invalidate old views promptly, and handle races. The sample grants and membership are fabricated,
and the follow frames, prompts, notification candidates and visibility rules are in-process objects.
The sequence filters deleted posts in history and attention. The first trial exercises unread deletion and missing pages.
This model records fresh notification candidates in a set, with no notification sender. It does not test whether
an alert sent before revocation can be withdrawn. Real permission checks, notification delivery, and recovery of
local follow ids after a process restart remain outside the test.
