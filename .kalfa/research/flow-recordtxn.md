---
summary: Whether the flow's hub step can append a `heard` entry to the run record and commit its States change in one Ledger transaction (no, not on the Ledger as built), what write order and repair keep the two from drifting after a crash (write the record entry first, inside the step, under an id built from the delivery id, and let Program's rerun finish the step), which one is the truth, and what D106 and D108 fold over.
---

# One record entry and one States change: can they commit together?

Question: can one hub step append a `heard` entry to the run record stream and commit its States change (last case per
step, route uses, rounds) in one Ledger transaction? If yes, which is the truth and which is a cache? If no, what
order and what repair keep them from drifting after a crash? This settles C63, decides Dec 72 and D107, and says what
D106 and D108 fold over, in [flow-language-index.md](flow-language-index.md).

Read on 2026-12-08, at commit `8ebecbdc0`. Code was read as plain text. The Cloudflare pages and the Kafka page were
fetched as raw Markdown with `curl`; the outbox page was fetched as HTML and stripped by a script. No summarizing
fetch tool was used. **One thing ran:** three throwaway scripts against the memory Ledger (the probe table below).
No paid model ran, so the cost was $0.00. Every spelling in the proposals is a placeholder. Earlier files are named by
file name.

## The answer first

**No, not in one transaction, and we do not need one. Write the record entry first, inside the step, under an id built
from the step's delivery id. Let Program's own rerun finish the step. The record is the truth about what was heard
and decided. States is the hub's working copy of that fold, kept so a restart does not have to fold.**

1. **One transaction across the journal and the record is not reachable.** States are saved as the engine's
   `step_ok` record, one Ledger entry on `journal/<key>`, through `RemoteLedger.append` with an expected revision. That
   adapter refuses to write more than one record at once. `Ledger.transaction` exists only on the in-process
   `Ledger`, its step is a plain synchronous function that may not run an Effect or a tool, and on Cloudflare a
   Durable Object's storage is private to that object, so the runner and the Ledger object are two stores.
   Decision 0090 already says "a Ledger transaction is a synchronous step that cannot cross a call between objects".
   I checked each part (lessons 1 and 2) and ran the in-process half (probe table).
2. **The order that replaces it:** inside the hub's step, after its sends, append the `heard` entry (id
   `heard:<delivery id>`, body a pure function of the message and the memory before it). The step then confirms and
   States change with it. A cut at any point reruns the step, and the same append is a resend that returns the first
   answer. Result: every confirmed step has its entry, and the record is ahead of States by at most the one step that
   was cut. A rerun closes that gap before the next message is read. No catch-up code is needed.
3. **Which is truth:** the record, for history, `why`, replay and the migrate check. States is a cache of the fold,
   and still the only thing the next step reads. That keeps the settled lean's real benefit ("a restart cannot fire a
   route twice") because a confirmed step never reruns and sends are keyed. It flips only the question "who wins when
   they disagree": the record wins, and the hub stops with a diagnostic instead of guessing.
4. **D106 and D108 fold over the record, not over the answers streams.** The record is the only place that holds the
   order the hub really heard things in, and it holds hearings that are in no answers stream (timers, a person, host
   facts, the flow's own `limit`). The answers streams stay as the source to cross-check each copied entry against.
5. **Cost.** About 360 lines in 4 files with tests, and 8 to 12 agent hours, mostly the crash-window tests. This is
   on top of the 1,300 lines in [flow-provenance.md](flow-provenance.md). Sized by analogy; nothing here measured it.
6. **How sure.** 90% that a same-transaction write is not available on the shipped shape. 75% that record-first plus
   rerun keeps the two from drifting (the logic is sound and the Ledger part ran, but I did not run a cut Program
   step). 65% that the record, not States, should win a disagreement. 70% on yes to Dec 72, up from 65%.
   Spellings 30%.

## What ran

Three throwaway scripts, run with Node's type stripping against `MemoryLedger` from `@kalfa/ledger/memory`. They were
not added to the repo. The memory Ledger shares its decision core with the other providers
([provider.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/ledger/src/internal/provider.ts)), but I did
not run the SQLite or Cloudflare laws.

| # | What I did | What happened | What it tells us |
| --- | --- | --- | --- |
| P1a | `transaction`: append to `journal/hub` and `runs/r1`, then throw | both streams empty | in-process, two streams roll back together |
| P1b | same two appends, return normally | both kept, at positions 1 and 2 | and commit together |
| P2a | two plain appends, "crash" between them | journal has the entry, record has none | what a remote hub gets: no pair |
| P2b | the rerun sends both again, same ids and bodies | both answer revision 1, nothing new kept | a rerun repairs the gap by itself |
| P2c | same id and body, new metadata | revision 1, a resend | the trace stamp cannot break a resend |
| P2d | same id, body gained an `at` field | `IdReused` | a clock in the body breaks a rerun |
| P3 | admission that appends `runs/r1` when a `step_ok` is kept | one append to the journal put both entries in | an admission is an atomic route (Ledger object only) |
| P3b | a second admission refuses after the mirror appended | `AdmissionRefused`, record empty | the mirrored entry rolls back too |
| P4 | append with expected revision 0, same id again | both answer revision 1, even after the head moved to 2 | the resend check answers before the head check |
| P4b | same id, other body, stale expected revision | `IdReused` | a changed move on rerun is loud |

The code agrees with P4: the core says "A resend, a reused id and a moved head answer before any admission"
([provider.ts, `enter`](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/ledger/src/internal/provider.ts)).

## Ranked lessons

### 1. avoid: planning on a transaction across the journal and the record

Three facts, each in code or docs.

- The journal adapter writes one record per call, as one entry, with the expected revision the engine names, and it
  throws if handed more: "wrote more than one record at once"
  ([internal/ledger.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/internal/ledger.ts)).
  `JournalLedger` "asks only for the `RemoteLedger`, so it runs no transaction"
  ([JournalLedger.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/JournalLedger.ts)).
- The transaction's step "is synchronous: it reads and appends through the handle and returns, and it never waits, so
  it answers no Promise and no Effect"
  ([Ledger glossary](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/ledger/GLOSSARY.md), Step). A hub
  step runs tools and Effects, so the hub step itself can never be the transaction. At most, the final save could be.
- A Durable Object's attached storage "is private to its unique instance and cannot be accessed by other objects"
  ([What are Durable Objects](https://developers.cloudflare.com/durable-objects/concepts/what-are-durable-objects/)),
  and `transactionSync` runs a synchronous callback on one object's SQLite
  ([storage API](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/)). The Ledger object keeps
  the log in its own SQLite and "answers other objects only with data"
  ([Ledger glossary](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/ledger/GLOSSARY.md), Ledger object;
  [decision 0076](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/.kalfa/decisions/0076-a-far-read-is-a-remote-ledger-over-the-signed-in-connection.md)).

A same-process app (fabsh on a laptop with the SQLite or memory Ledger) could do it, but only by changing the
engine's journal port, which this repo does not own, and the answer would differ between laptop and Cloudflare.
That is the wrong kind of difference for a language that must "compose across independent authors".

### 2. steal: one conditional append is the only atomic part we get, and the resend check protects reruns

Decision 0090 chose "one conditional append over the call between objects" and named the doubt: "one expected
revision guards one stream. If Program's takeover must see two streams at once, one revision does not cover both"
([0090](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/.kalfa/decisions/0090-a-program-on-cloudflare-reads-decides-and-appends-with-an-expected-revision.md)).
This is that doubt, hit again by the record. Do not reopen 0090. Use what it gives: an expected revision on the record
stream is a single-writer fence, and because a resend answers before the head check (P4), a rerun of a step whose
entry was already kept is never refused for a stale revision.

### 3. steal: write the idempotent side first, commit the state last, and let the rerun repair

The transactional outbox exists because "sending a message in the middle of a transaction is not reliable", so it
stores the message with the state change and relays later; the relay "might publish a message more than once", so
the consumer "must be idempotent"
([Transactional outbox](https://microservices.io/patterns/data/transactional-outbox.html)). We cannot store the entry
with the state change (lesson 1). We can flip it. The Ledger already makes a repeat append harmless ("the same id and
the same body again keeps nothing new and gets the same answer", Ledger glossary, Entry id). A tool's answer "is kept
on the journal before the Effect ends", and a step run again "gets those answers back, in the same order"
([Tool.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/Tool.ts)). A "confirmed step never
runs again", and a cut one "runs again" ([Program glossary](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/GLOSSARY.md),
Confirmed step). So the order "sends, then record entry, then confirm" has one bad window (record kept, States not),
and the rerun closes it. [flow-ledgercursor.md](flow-ledgercursor.md) already relies on the same pattern for sends.

### 4. steal: the log is the truth and the working store is a restorable cache

Kafka Streams keeps "a replicated changelog Kafka topic" for each state store, and "guarantees to restore their
associated state stores to the content before the failure by replaying the corresponding changelog topics"
([Kafka Streams architecture](https://github.com/apache/kafka/blob/trunk/docs/streams/architecture.md)). The outbox page
lists "Event sourcing" as the alternative solution. Our States are already a fold of the hub's journal (the machine's
Model is `states`, `answers`, `timers`, `inbox`, saved in the log:
[machine.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/internal/machine.ts)). The new
record is a second, public, typed log of the same facts. Two logs of one thing need a winner, and the one written
first and read by every viewer should win.

### 5. avoid: building the record on the output stream

The output stream looks like a record: one `shown` entry per step, id `end:<delivery id>`, written after confirm
([outputs.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/cloudflare/internal/outputs.ts)).
Three reasons not to. (a) After a cut, `catchUp` writes "one `shown` of the Model as it stands" for the whole gap, so
two timer steps lost together become one entry holding the present Model, not each step's. That breaks "one `heard`
per hearing". (b) The value is a function of the Model after the step, not the move. (c) Only the Cloudflare runner
writes it; a local `fabsh` run has no writer. Keep `outputs/` for the live view of the hub (what
[flow-interactive.md](flow-interactive.md) wants) and write the record separately.

### 6. steal: a changed move on rerun is a free drift alarm, so the body must hold no clock and no random

Same id with a different body is refused (`IdReused`, P2d). If the code that computes the move changes between a cut
and its rerun, the append fails loudly instead of recording two stories. This is Temporal's non-determinism check
([Workflow Definition](https://docs.temporal.io/workflow-definition#deterministic-constraints), as in
[flow-provenance.md](flow-provenance.md) lesson 5), arriving for free at the one moment it matters. The cost is a rule:
no `at`, no random id, no "now" in the body. The Ledger stamps its own time on the entry, and the trace stamp is
metadata, which "takes no part in telling a resend apart" (P2c).

### 7. steal: keep a pointer to the last folded entry in States and check it at boot

States holds `recorded: { id, rev }`, the last entry its fold includes. At a hub's first step after a start, read the
record from `rev`: nothing past it, or exactly one entry whose id is the rerun step's own, is healthy. Anything else is
drift. This is O(1) and uses only a read. It is the same cursor idea as
[flow-ledgercursor.md](flow-ledgercursor.md) lesson 1 (one revision in States), pointed at our own stream.

### 8. steal: the record, not the answers streams, is what replay and the migrate check fold over

[flow-ledgercursor.md](flow-ledgercursor.md) says there is no Position merge from a remote read and that "the flow's
own hearing order, which its journal records, is the one order". An answers stream per child gives the order inside one
child only. Two answers from two children appear in position order, which can differ from the order the hub heard
them. A `timeout`, an operator input, a host `down` and the flow's own `limit` are in no answers stream. The record is
one writer's list in hearing order. So D108's replay folds the record, and D106's history check folds the record.
Answers streams are the cross-check: for each `heard`, read the entry named by `from.delivery` and compare the copied
fields. Entries are immutable, so the check is stable.

### 9. open: the admission mirror is the one truly atomic route, and it is a bad fit

An admission "runs inside the append" and "what the rule appends commits with the entry" (P3, P3b;
[LedgerAdmission.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/ledger/src/LedgerAdmission.ts)). On
Cloudflare it would run in the Ledger object, so it could mirror each hub `step_ok` into the record atomically. It
loses on four counts. It puts flow code in the Ledger object, which 0076 keeps program-free ("a fault there still takes
both down"). It must read the engine's private record shapes. It cannot compute a move, so the body would have to ride
inside a State and be copied out. And its appends run no admission, so the mirror cannot be checked. Keep it as the
fallback only if the crash tests for lesson 3 fail.

### 10. avoid: a record entry for a step whose move is not a pure function

Programlife's rule is "a step's answer exists only once it is confirmed" ([flow-programlife.md](flow-programlife.md) P5),
because an agent step can answer differently on rerun, so an early write could flip. The hub is the opposite: its
move is a pure function of the message and the memory (settled lean, 80%), so an early write cannot flip, and if it
does the Ledger says so (lesson 6). The rule stays right for children's answers and wrong to copy to the hub's own
record. Say so in the rule's text, or someone will "fix" the order.

### 11. open: how to write `started` and `ended`, and the many-timers case

I did not find whether `init` may use a tool (`tool <name> was used outside a step` is the guard in
[tool.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/internal/tool.ts); I did not trace
whether init counts). If not, `started` is the hub's first step (a `start` input). `ended` is the last step's own
entry (the flow hears its `limit`, routes nothing, and the same step appends `ended`). Several due timers run as several
steps in one `fireDue`; with record-first, each has its own entry, so the merge in lesson 5 cannot happen.

## A trace that tries to break it

Placeholder flow from [flow-provenance.md](flow-provenance.md) P3: `build ... { pushed by push -> r1.check & r2.check }`
and a `2 of (r1, r2).approved` gate with `unmet -> b.fix max 2`. Hearing #4 is `b.pushed p2`. In it the hub does
three tool uses (send `r1.check p2`, send `r2.check p2`, append `heard:d4`) and writes States (round p2 opened, p1
closed, `routes[0]` uses 2). `d4` is the delivery id. The States pointer `recorded` moves from `d3` to `d4`.

| Cut at | Journal | Record | World | Next life |
| --- | --- | --- | --- | --- |
| X0 before any tool | `d4` message only | up to `d3` | nothing sent | reruns `d4` from the top |
| X1 after send 1 | tool answer 1 | up to `d3` | `r1.check p2` sent | rerun: use 1 answer saved, use 2 sends once, entry appended |
| X2 after the append, before confirm | tool answers 1 to 3 | up to `d4` | both sent | rerun: all three answers saved, append is a resend, confirm. Record was one ahead until here |
| X2 again, the rerun is cut too | same | same | same | the same rerun again. Same ids, nothing new each time |
| X3 after confirm | confirmed | up to `d4` | both sent | nothing to repair. Hearing #5 starts |
| X4 after the append and a runner upgrade changed the move | answers 1 to 3 | up to `d4` (old body) | both sent | rerun computes a new body: `IdReused` on `heard:d4`, the life ends, the policy decides, and the person sees `flow/record-drift` (placeholder) |
| X5 two copies, the old one slow (takeover) | newer open owns it | up to `d4` | both sent | old copy's append is a resend (same body) or `RevisionConflict` on a new id; its next save is `TakenOver` |

What this does not cover: a cut inside the Ledger's own append (the Ledger answers it, `StorageFailed` or
`Unreachable`, and the step fails and reruns), and a hub whose record write fails for good (it stalls, and that is
right, since a hub that cannot record must not act).

The awkward cases in the table are X2 twice (the same thing happening again), X4 (an update that changes a move) and
X5 (a restart that is really two lives). The idea held on all three. It did not hold on one case I first expected to
work: a hub that wrote the record after confirm would lose per-hearing entries after a multi-timer cut (lesson 5), so
the order matters and "after confirm with catch-up" is out.

## Which is the truth, in one table

| Question | Answer |
| --- | --- |
| What does a viewer, `why`, replay, `fork` and the migrate check read? | the record |
| What does the next hub step read for memory? | States (route uses, rounds, last case) |
| Can States be ahead of the record? | no: the entry is appended before the step confirms |
| Can the record be ahead of States? | by one entry, between the append and the confirm; a rerun closes it |
| They disagree by more than that | the record wins; the hub stops and says `flow/record-drift` (placeholder) with both ids |
| How is it repaired? | never by editing the record. `fork` the run: fold the record into fresh States in a new process |
| What stops a route firing twice after a restart? | a confirmed step never reruns, a cut step reruns with saved answers, sends are keyed from the delivery id |

## Per source area

### Ledger code at `8ebecbdc0`

The Ledger has `append(stream, id, entry, { expectedRevision })` with a resend rule, and `transaction` on the full
`Ledger` only. A step's handle has `read`, `get`, `head` and `append`; its append has no expected revision, and a
step reads `head` and throws if it needs one. The remote ledger has no transaction by decision
([0076](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/.kalfa/decisions/0076-a-far-read-is-a-remote-ledger-over-the-signed-in-connection.md)).
Admissions get the same handle and may append ("charges"); their appends skip admissions. The SQLite provider runs a
transaction as one SQLite transaction and the Cloudflare one as `transactionSync`
([SqliteLedger.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/ledger/src/SqliteLedger.ts),
[storage.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/ledger/src/cloudflare/internal/storage.ts)).
The transaction laws are in the package's tests; I did not run them.

### Program code

States live in the machine's Model; each step's writes are one `step_ok` record with a `writes` map, folded at confirm
(`folded` in machine.ts). Tool answers are kept under the step's delivery id until a later step answers. The runner
appends each step's end to `outputs/<name>` before the next step and puts a row with the cursor, and its
`catchUp` writes one `shown` for the gap
([runner.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/cloudflare/internal/runner.ts)).
That is a "write after confirm, repair at boot" design that already works for outputs, and the lesson is where it
falls short for a record (lesson 5). The facts streams (`processes/<name>`) are the same pattern: written beside the
journal, never in one transaction with it.

### Cloudflare Durable Object storage

Each storage method is atomic; writes with no `await` between them "will automatically be combined and submitted
atomically"; `transactionSync` rolls back if its callback throws and "must complete synchronously"
([storage API](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/)). The rules page says the
same about coalescing for SQL writes
([Rules of Durable Objects](https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/)).
All of it ends at the object's edge. There is no page I found that offers a transaction across two objects. I take that
from the "private to its unique instance" line, which is a reading, not a quote about transactions.

### Outbox, changelog and event sourcing

The outbox page says what to do when there is no transaction across store and broker, and names event sourcing as the
alternative. Kafka Streams is the closest working example of "log is truth, local store is a cache restored from it".
Neither deals with a writer that can rerun the same step; ours does, and that is what makes record-first safe.

## Proposals for our language

Every spelling is a placeholder. "Agrees" and "conflicts" name the earlier file.

### P1. The hub writes its record entry last in the step, as an idempotent append

After the step's sends, one tool use appends `heard` to `runs/<run id>` under id `heard:<delivery id>`, with
`expectedRevision` = the revision States holds in `recorded` (a second single-writer fence; a rerun is a resend, so it
is never refused for a stale one). The body is a pure function of the message and the memory before it: no `at`, no
random, no process id of the hub itself. The step then ends and States write at confirm. The hub's steps declare no
typed error, so a step cannot end "dropped" after the append. About 60 lines plus tests. *Agrees with*
[flow-provenance.md](flow-provenance.md) P1 and P2 (one `heard` per hearing, id from what was heard); *conflicts with*
its "the flow can write both in the same Ledger transaction" (55%), which this settles as no, and with its
"written ... on a stream a view can read" only in order, not in content.

### P2. States holds the working memory and one pointer

States: `memory` (last case per step, route uses, rounds, gate counts) and `recorded: { id, rev }`, the last record
entry the memory includes. Both change in the same step. About 20 lines. *Agrees with* the settled lean "memory is
States". *Changes* C63: States is the cache and the record is the truth, but the next step still reads States.

### P3. A one-read check at the hub's first step after a start

Read the record after `recorded.rev`. Healthy: nothing, or one entry whose id equals the delivery id of the step now
running. Otherwise raise `flow/record-drift` (placeholder code) through `@kalfa/diagnostics`, with the two ids as the
place, and stop the hub. About 60 lines plus tests. *Agrees with* [flow-versioning.md](flow-versioning.md) (a pinned
function; drift is an error, never a guess).

### P4. D106 and D108 fold the record

D108 (replay drift) folds the record's outside inputs in revision order and compares each computed move with the
recorded one; its place is a record entry (stream and revision), the same new kind of place as in
[flow-provenance.md](flow-provenance.md) P4. D106 (the history check before `migrate`) folds the same record. Because
`migrate` is itself a hub input, a cut step has been rerun before it runs, so at that moment States equals the fold
exactly, and the full form needs no "modulo one entry" rule. Cross-check each copied answer against its answers
stream entry in the full form only. About 40 lines on top of the folds that D106 and D108 already cost. *Agrees with*
[flow-migratememory.md](flow-migratememory.md) P4 and [flow-agents.md](flow-agents.md) P4; *refines* P4's "the run's
recorded answers" to "the run's record".

### P5. Crash-window tests, one per row of the trace

Cut at X0, X1, X2 (twice), X3, X4 and X5, using the package's existing recovery and takeover test supports
([recovery.test.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/internal/recovery.test.ts),
Takeover.test-support.ts). Assert: record has exactly one entry per confirmed step, no step sends twice, and X4 ends
with the drift diagnostic. About 200 lines. This is where the 75% will move.

### P6. Say the rule in one place

Write down two rules next to the child rule: "a child's answer exists only once its step is confirmed"
([flow-programlife.md](flow-programlife.md) P5) and "the hub's record entry exists before its step confirms, because
the hub's move is pure and the Ledger refuses a different body". Without both, the second looks like a bug. About 10
lines in a pattern doc.

### P7. Fallbacks, in order

If P5's tests fail: first, a hub that appends the record entry as a deferred step of its own (a `Record` input sent to
itself) so the two are separate confirmed steps with a repair loop. Second, the admission mirror (lesson 9). Third,
an in-process Ledger transaction through a changed journal port, only if fabsh ever needs it alone. I would not start
with any of them.

### Where this agrees and conflicts

| File | Agrees | Conflicts or changes |
| --- | --- | --- |
| flow-provenance.md | one record, one `heard` per hearing, id from what was heard, restart appends nothing new | the 55% same-transaction line becomes no; the order is record-first, States at confirm |
| flow-programlife.md | a confirmed step never reruns; first write wins | its "write after confirm" is right for children and wrong for the hub's record (lesson 10) |
| flow-ledgercursor.md | the hub's own hearing order is the one order; one revision in States | the same idea, now also pointed at the record |
| flow-migratememory.md | memory derived from a log, history check before apply (D106) | fold the record, not "recorded answers" |
| flow-delivery.md | outbox with idempotent consumer; keyed ids | the outbox is flipped: idempotent write first, state last |
| flow-versioning.md | hard pin by hash, drift is an error | a rerun after a code change is a free drift alarm (lesson 6) |
| flow-budgets.md | bound on sends | the same bound caps record entries (provenance P8) |
| flow-agents.md, flow-interactive.md | replay and `fork` are folds; read-only graph first | `fork` is the repair for drift |

## Updates for the index

- **C63:** settle as "the record is the truth, States is the cache, the next step reads States". The condition in the
  index ("only if the entry can be written in the same Ledger transaction") fails, and a different mechanism meets the
  same goal. 65%.
- **Dec 72:** yes, 70% (was 65%). Add: written first in the step, id `heard:<delivery id>`.
- **D107:** keep, with P1's id, order and body rule. 70%.
- **D106 and D108:** fold the record. D106 stays 50% (the strictness question is not touched here). D108 75%.
- **Topic `recordtxn`:** done.

## What this cannot tell us

- Nothing ran on a real Program or on Cloudflare. The probe used the memory Ledger only. A cut Program step with a
  real record append is the test in P5, and the 75% rests on it.
- I read the engine only through its adapter. Whether the engine ever writes two records for one step, or reorders the
  tool answers and the step's end, comes from Program's glossary and `machine.ts`, not from the engine's source.
- I did not run the SQLite or Cloudflare Ledger laws, so "the resend check answers first" is shown on memory and read
  in the shared core, not run on the other two.
- Whether a tool use inside `init` is allowed (lesson 11).
- How many extra rows this costs. By count it is one record entry and one saved tool answer per hearing, about 2 of
  roughly 24 rows an answer already costs ([flow-ledgercursor.md](flow-ledgercursor.md)), so under 10%. That is my
  count, not a measurement. A plain append in the step, with no tool, saves the second row and gives up the tool's
  typed errors and test fake. Open.
- Whether the record should copy the answer's fields or point at the answers stream by id and digest. The copy makes a
  record exportable and `why` self-contained ([flow-provenance.md](flow-provenance.md) lesson 12); the pointer is
  smaller and keeps one copy of the truth. I left the copy.
- Whether a hub stopped by a person mid-step (one cut that never reruns) leaves a record entry for a step that States
  never confirmed. By this design it does, and it is honest (the sends happened). `ended` follows. A viewer should
  show it. Not tested.

## Sources not read, or read only in part

No summarizing fetch tool was used.

- Read whole: [Ledger.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/ledger/src/Ledger.ts),
  [LedgerAdmission.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/ledger/src/LedgerAdmission.ts),
  [MemoryLedger.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/ledger/src/MemoryLedger.ts),
  [JournalLedger.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/JournalLedger.ts),
  [Journal.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/Journal.ts),
  [internal/ledger.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/internal/ledger.ts),
  [internal/journal.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/internal/journal.ts),
  [machine.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/internal/machine.ts), both
  glossaries, decisions 0076, 0090 and 0112.
- Read in part: `internal/provider.ts` (the `place` and `enter` functions and their comments, not the whole file);
  `SqliteLedger.ts` and `cloudflare/LedgerObject.ts` (headers and the transaction lines); `process.ts` and `runner.ts`
  (the parts that write outputs); `outputs.ts` (head and `write`, and the first lines of `catchUp`); `Tool.ts` (the
  top comment); `State.ts`. Not read: `step.ts`, `tool.ts` beyond the guard line, and the engine's source (`@demlik/tea`).
- The Ledger transaction laws (`transactions.test-support.ts`) were skimmed, not run.
- Cloudflare: the SQLite storage API page, the access-storage page, the "what are Durable Objects" page and the Rules
  page were read as raw Markdown, by search for the transaction and atomic lines and a few sections around them, not
  front to back. The in-memory state page was fetched and not read. The page on error handling and retries was not
  fetched.
- Kafka Streams architecture: read the state-store and changelog paragraphs only. The outbox page: whole, as stripped
  text. Not re-read: Restate's services page and Temporal's event pages, which this file uses only through
  [flow-delivery.md](flow-delivery.md) and [flow-provenance.md](flow-provenance.md). Not read: EventStoreDB's own docs
  (decision 0090 cites them), Kafka's transaction coordinator, and any source on two-phase commit.
