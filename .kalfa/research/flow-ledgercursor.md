---
summary: Whether a flow can hear every answer of a child through one revision per child in its States, a valueless wake and a page read after it, in one confirmed step, read from the Ledger and Program code, with the cost per step in reads and writes, the busy-child case, the order across two children, how a declared input key becomes an inbox entry id and meets admission and the live-name check, sizes, and the smallest test.
---

# Cursor delivery on the Ledger, in code

Question: can a flow keep one revision per child in its States, wake on a doorbell that carries no value, read a page
after that revision and route each entry in the same confirmed step? What does it cost, what does a busy child do to it,
can a gate on two children read them in one order, and how is an inbox entry id built from an input's declared key?
This settles contradiction C6 and sizes D1 and D2 in [flow-language-index.md](flow-language-index.md).

Read on 2026-12-08. Every code claim below was read in the source files named, as plain text. Every outside page was
fetched as raw source (docs repositories, a Java config file), never through a summarizing fetch. Nothing here ran: no
test, no benchmark. A line marked "my reading" is mine. Every spelling is a placeholder. I say "wake" for the Ledger's
hint and "heard message" for the doorbell, because the Ledger's glossary lists "doorbell" and "cursor" as words to avoid
([Ledger glossary](../../kalfa/ledger/GLOSSARY.md), entries Waker and Page).

## The answer

**Yes, it works, and the Ledger and Program already hold every part but the glue. Two changes from
[flow-delivery.md](flow-delivery.md) make it cheap: put answers on their own stream, and have the child ring the parent
only for an answer.** About 85% sure it works. About 70% sure of the exact shape. About 40% either way on the sizes.

- **One revision per child in States, a page read, routes in one step: yes.** A step may read the Ledger (as a service the app gives it), send with
  tools whose answers the journal saves, and write States, all kept together when the step confirms
  ([step.ts](../../kalfa/program/src/internal/step.ts), [tool.ts](../../kalfa/program/src/internal/tool.ts), Program
  glossary "Step" and "Tool"). A crash after some sends and before the confirm reruns the step with the saved answers
  and the same keys, so nothing is sent twice.
- **A valueless wake alone is not enough on the Cloudflare runner.** The runner only serves a process that has an inbox
  entry or a due timer ([runner.ts](../../kalfa/program/src/cloudflare/internal/runner.ts) lines 293 to 330). So the
  doorbell must be a saved inbox entry, which also fits 0020 ("no second, unsaved queue",
  [0020](../decisions/0020-programs-meet-by-mail.md)). Give it an id that repeats until it is read, and rings merge.
- **A wake cannot tell progress from an answer.** The Ledger wakes a reader per stream, never per entry type, and its
  `types` filter runs after rows are read
  ([parking.ts](../../kalfa/ledger/src/cloudflare/internal/parking.ts), [provider.ts](../../kalfa/ledger/src/internal/provider.ts)
  line 206). A busy child that rings on every output makes a flow step per child step. That is the queue per step that
  [flow-patterns.md](flow-patterns.md) proposal 8 feared. The fix is a second stream that holds only answers.
- **Cost per answer, one send, with the answers stream:** about 24 rows written, about 30 rows read, 5 to 7 Ledger
  calls, about $0.000024 at $1 per million rows written. The child pays 6 of those rows. A busy child's progress
  entries cost the flow nothing.
- **Order across two children:** no Position merge from a remote read. The flow's own hearing order, which its journal
  records, is the one order. It is enough for every gate in [flow-gates.md](flow-gates.md) except "first of", which
  becomes "first heard".
- **Key to id:** `<name>:<hash of (input tag, the target's start, the key values)>`, checked at the door by the inbox
  admission, with a typed `KeyConflict` where the Ledger says `IdReused`. The start in the hash is required, or a
  restarted target silently swallows a repeated key.
- **Size:** D1 about 8 files and 670 lines with tests, 16 to 22 agent hours. The index said "about 200 lines": that
  was the flow's side only. D2 shrinks to about 40 lines and may vanish. Keyed ids (D4) about 6 files and 400 lines, 8
  to 10 hours. Together 30 to 40 hours, as flow-delivery said, but split differently.
- **Amend 0121:** yes, three words change (below). 85% sure that is right.

## Top lessons, ranked

1. **Steal: the Ledger already is the cursor machine.** A read gives entries "after a revision, oldest first, each
   once". A wait answers when a stream grows past a revision. The inbox reader and the runner already keep one number
   and wait on it ([Ledger glossary](../../kalfa/ledger/GLOSSARY.md), Read, Wait, Revision;
   [ledgerInbox.ts](../../kalfa/program/src/internal/ledgerInbox.ts) `readerOn`;
   [runner.ts](../../kalfa/program/src/cloudflare/internal/runner.ts) line 299). Kafka's position is "just a single
   integer" and "very cheap" to keep ([Kafka design](https://github.com/apache/kafka/blob/trunk/docs/design/design.md),
   Consumer Position). No new storage.
2. **Avoid: ringing on every output.** One parked wait is one row per `(reader, stream)`, and a write wakes every row
   whose stream grew past `after`. There is no type filter on a wake, and the `types` filter on a read drops rows
   after they are read ([parking.ts](../../kalfa/ledger/src/cloudflare/internal/parking.ts) lines 17 to 40;
   [provider.ts](../../kalfa/ledger/src/internal/provider.ts) line 206). So hearing the child's `outputs/<name>` rings
   on progress too. Put answers on their own stream and ring only for them.
3. **Steal: a doorbell is a saved entry whose id repeats until it is consumed.** The id
   `heard:<child>:<answer revision>` is the same for a second ring, so the Ledger keeps nothing new
   ([EntryId rule](../../kalfa/ledger/GLOSSARY.md), Entry id). A forged one is harmless: it holds no value, so it only
   causes a read. A forged value in a message would be an injected answer. This is Kubernetes' rule that edges are "just
   an optimization" and a reader must work from the level it reads
   ([principles](https://github.com/kubernetes/design-proposals-archive/blob/main/architecture/principles.md), quoted in
   [flow-delivery.md](flow-delivery.md) lesson 5), with the level being a stream.
4. **Steal: journal the window, not the bytes.** The ring names `(child, revision)`. Entries are immutable, so a step
   that runs again reads the same range and routes the same way. This costs no journal bytes, unlike a tool that saves
   a whole page (a tool's answer is kept in the Model until a later step answers,
   [machine.ts](../../kalfa/program/src/internal/machine.ts) lines 12 to 40). Kafka bounds one poll with
   `max.poll.records`, default 500 ([ConsumerConfig](https://github.com/apache/kafka/blob/trunk/clients/src/main/java/org/apache/kafka/clients/consumer/ConsumerConfig.java)).
   A window bounded by the ring's revision ends by itself, so we need no such cap.
5. **Avoid: a keyed id with no start in it.** The inbox stream belongs to a name, not to one life. A new life skips
   entries placed before its `started` fact ([ledgerInbox.ts](../../kalfa/program/src/internal/ledgerInbox.ts) lines
   208 to 221; [runner.ts](../../kalfa/program/src/cloudflare/internal/runner.ts) `floorOf`, line 336). The Ledger
   decides a repeat by id before anything else ([provider.ts](../../kalfa/ledger/src/internal/provider.ts) line 291,
   [checks.ts](../../kalfa/ledger/src/internal/checks.ts) line 356). So a restarted target gets "same id, same body":
   the Ledger keeps nothing new, and the new life never sees it. Today's `send:` ids dodge this because delivery ids
   are unique. A key built from content does not. Put the target's journal key (it holds the start id) in the hash.
6. **Steal: check the key at the door, and make a conflict typed.** `InboxAdmission` already decodes every inbox body
   against the target's inputs and finds the program from the newest `started` fact
   ([ViewAdmission.ts](../../kalfa/program/src/ViewAdmission.ts) lines 38 to 90). It can recompute the id. A repeat and
   a reuse are answered before any admission runs ([provider.ts](../../kalfa/ledger/src/internal/provider.ts) lines 521
   to 560), so a duplicate costs no quota and no facts read. Today `sendOn` turns `IdReused` into a defect
   ([ledgerInbox.ts](../../kalfa/program/src/internal/ledgerInbox.ts) line 145), which would crash a flow whose two
   reviewers send one key with two bodies. It must become a typed error.
7. **Avoid: a Position merge from two remote reads.** `Entry.position` is log wide, but a remote read has no snapshot
   and no log head. Only `Ledger.transaction` reads many streams as one
   ([Ledger.ts](../../kalfa/ledger/src/Ledger.ts) lines 61 to 79 and 100 to 130), and a runner holds the remote Ledger.
   A safe merge needs a bound under which no entry is missing, the way Flink's operator time is "the minimum of its
   input streams' event times" ([Flink, timely stream processing](https://github.com/apache/flink/blob/master/docs/content/docs/concepts/time.md)),
   and a quiet stream holds that bound still. Kafka orders only within a partition (design.md, same section as lesson
   1). Use the flow's hearing order.
8. **Steal: with edges on the writer's side, D2 mostly goes away.** The child's runner can see the outputs before and
   after a step in one wake (`life.present`, my reading;
   [process.ts](../../kalfa/program/src/internal/process.ts) line 172). It can write one entry per step that moved an
   answer field into a case. The flow then needs no previous value and no per-field diff, and "fires when it enters a
   case" (1765, 2126) holds. Only an identical re-answer is lost, and an answer that carries a fresh attempt is never
   identical. That is the checker rule `flow/answer-without-subject` from [flow-delivery.md](flow-delivery.md) P5.
9. **Avoid for now: a `gap` answer.** The Ledger has no delete, prune or retention anywhere in its source or docs
   (searched `kalfa/ledger/src`, README and docs). Kubernetes' `410 Gone` and Kafka's compaction have no twin today.
   Keep the rule on the list for the day retention lands. This downgrades [flow-delivery.md](flow-delivery.md) P4.7.
10. **Open: hearing before children exist on the runner.** On the Cloudflare runner `startChild`, `link` and `monitor`
    die with "does not run on the Cloudflare runner yet" (tickets 3344 and 3345,
    [process.ts](../../kalfa/program/src/cloudflare/internal/process.ts) lines 14 to 45). A parent's "hear" option rides
    on a start. So the first host for D1 is the memory host and `ProcessLedger`, and the runner follows ticket 3345.
11. **Open: wake cost grows with rows, not with hearing.** Every runner wake asks the Ledger about every hosted row, and
    a parked answer writes a row (`PARK`, an upsert) each time
    ([runner.ts](../../kalfa/program/src/cloudflare/internal/runner.ts) lines 436 to 470;
    [parking.ts](../../kalfa/ledger/src/cloudflare/internal/parking.ts) line 29). Child-side rings avoid one more
    parked row per hearer. Unmeasured.
12. **Open: first contact.** A child that already shows `green` when the flow meets it fires nothing, since only
    entries after the start revision are heard. Whether the flow should read the child's current level once (as
    Kubernetes lists, then watches,
    [API concepts](https://kubernetes.io/docs/reference/using-api/api-concepts/), via flow-delivery.md lesson 12) is the
    owner's call. Unchanged from flow-delivery.

## What each source area says

### Ledger: read, wait, page, position

- A read gives one stream's entries after a revision, in order. A stream read is paged; a page holds
  `min(256, max(1, floor(4,000,000 / limits.bytes)))` entries
  ([pages.ts](../../kalfa/ledger/src/internal/pages.ts) lines 13 to 28). At the default `limits.bytes` of 2,000,000
  ([Settings.ts](../../kalfa/ledger/src/Settings.ts)) a page is **2 entries**. An app that sets 15,625 bytes or less
  gets 256. A remote read is one call whose body streams every page, so a window costs one request and
  `ceil(window / page)` statements inside the object (my reading of
  [LedgerObject.ts](../../kalfa/ledger/src/cloudflare/LedgerObject.ts) lines 174 to 185 and
  [Stub.ts](../../kalfa/ledger/src/cloudflare/Stub.ts) line 219). I did not check whether a consumer that stops early
  stops the object's page reads at once.
- A wait is one row per `(reader, stream)`; a second park keeps the lower `after`. After each successful write a sweep
  joins every parked row to its stream's head and wakes the due ones, then deletes them
  ([parking.ts](../../kalfa/ledger/src/cloudflare/internal/parking.ts) lines 22 to 40, 155 to 200). A wake carries
  `{ stream, revision }` and "promises nothing" (Waker.ts). So the Ledger's own wake already is a valueless doorbell
  that merges. The runner, though, does nothing for a wake that leaves no inbox entry and no due timer.
- Revision is gapless per stream. Position is log wide and only "goes up"; I found no promise that it has no holes.
  The shared provider core gives `last + 1`
  ([provider.ts](../../kalfa/ledger/src/internal/provider.ts) line 323).
- A repeat is decided first: same id, type and body (structural equality, metadata ignored) is `Resent`; same id and
  another body is `IdReused`; both are answered before any admission or quota
  ([checks.ts](../../kalfa/ledger/src/internal/checks.ts) lines 356 to 372).
- An entry id is 1 to 255 characters of `A-Za-z0-9_.:-`, and `child` hashes a parent that does not fit
  ([EntryId.ts](../../kalfa/ledger/src/EntryId.ts)). A key made of field values must be hashed or escaped.
- There is no delete or retention. Entries are "never changed" (glossary, Entry).

### Program: inbox, steps, tools, outputs

- A send inside a step is a tool, `program.send`. Its key is `tool-<n>:<delivery id>`, and its inbox id is
  `send:<sender name in base64url>:<key>` ([Process.ts](../../kalfa/program/src/Process.ts) line 255;
  [ledgerInbox.ts](../../kalfa/program/src/internal/ledgerInbox.ts) lines 43 to 62). A step that runs again gets the
  saved answer of use `n` and checks only the tool's name, not the message (tool.ts lines 133 to 156). My reading: a
  rerun that reads a longer window still routes the same first entries first, because the stream only grows at its
  end, so use numbers line up. A rerun that reads a different start would not.
- Each save to the journal is one Ledger entry, so a step is a message save, one save per tool answer, and a confirm
  ([JournalLedger.ts](../../kalfa/program/src/JournalLedger.ts) header; [machine.ts](../../kalfa/program/src/internal/machine.ts)
  header). I did not read the store underneath, so "2 + sends" is the documented shape, not a count.
- The Cloudflare runner writes one `shown` entry per step to `outputs/<name>`, whole outputs value each time, under
  `end:<delivery id>` ([outputs.ts](../../kalfa/program/src/cloudflare/internal/outputs.ts)). A value is not an event:
  an unchanged field repeats in every entry, which is why a cursor over this stream needs a previous value to find an
  edge.
- The runner serves up to `batch` inbox entries per wake, one step each, and puts its row after each
  ([runner.ts](../../kalfa/program/src/cloudflare/internal/runner.ts) lines 213 to 232). The step rate is therefore
  one journal and one row put per inbox entry.
- The inbox belongs to a name and spans lives. A new start reads only entries after its first `started`
  ([ledgerInbox.ts](../../kalfa/program/src/internal/ledgerInbox.ts) lines 208 to 221).
- `LiveNameAdmission` folds the name's whole facts stream inside every inbox append, and reads no id or body
  ([InboxLedger.ts](../../kalfa/program/src/InboxLedger.ts) lines 51 to 90). `InboxAdmission` finds the program by the
  newest `started` and decodes the body ([ViewAdmission.ts](../../kalfa/program/src/ViewAdmission.ts)). Neither reads
  the id today. The app's quota is another admission and is not in this repo.
- `started` facts already carry `parent` and `journal`
  ([facts.ts](../../kalfa/program/src/internal/facts.ts) line 13, ledgerFacts.ts): a child can find who hears it, and a
  sender can find the target's start.

### Cloudflare billing, as the code's cost model

- Rows written: $1.00 per million; rows read: $0.001 per million; each RPC call to an object is a request at $0.15 per
  million; each `setAlarm` and each delete is a row written
  ([Durable Objects pricing](https://github.com/cloudflare/cloudflare-docs/blob/production/src/content/partials/durable-objects/durable-objects-pricing.mdx)).
- Those rates "match D1", and D1 adds a row written for each index on an insert
  ([D1 pricing, note 6](https://github.com/cloudflare/cloudflare-docs/blob/production/src/content/partials/workers/d1-pricing.mdx)).
  `ledger_entries` has two unique indexes beside its integer key
  ([SqliteLedger.ts](../../kalfa/ledger/src/SqliteLedger.ts) lines 148 to 159), so my reading is **3 rows written per
  entry**. Not measured.

### Streaming systems, only where they bear on this

- Kafka gives order inside a partition and one integer per partition as the reader's state; Flink takes the minimum
  across inputs for merged time. Both links above. Kubernetes writes that its system "is level-based rather than
  edge-triggered" ([API conventions](https://github.com/kubernetes/community/blob/master/contributors/devel/sig-architecture/api-conventions.md)).
  Delivery theory (Stripe, Restate, Temporal, Akka) stays as read in [flow-delivery.md](flow-delivery.md); I did not
  read those pages again.

## Proposals for our language

Placeholders throughout. Each says where it agrees or conflicts with an earlier file.

### P1. The answers stream (writer side)

- Beside `outputs/<name>`, the child's runner keeps `answers/<name>` (placeholder). In the wake that appends a step's
  `shown` entry, it also appends one `answered` entry when the step moved an answer-marked field into a case. The id is
  `ans:<delivery id>`. The body lists each moved field with its case and value.
- It finds the move from the outputs value before and after the step (`life.present`), so it reads nothing extra.
- Marks come from decision 3 (answer or progress per case). A program with no answer case writes none.
- Revision of this stream is the "answer revision". It is D2's number: a route fires once per answer revision.
- Cost to the child: one more entry (3 rows) per answer. Nothing per progress step.

**Agrees with** [flow-delivery.md](flow-delivery.md) P2 (marks, answer versus progress). **Conflicts with** its P1 in
one place: the cursor reads `answers/<child>`, not `outputs/<child>`. **Resolves** [flow-patterns.md](flow-patterns.md)
proposal 8's worry: the queue is one entry per answer, never one per step.

### P2. The heard message (placeholder `Heard`), a keyed input

- After the answer entry is kept, the child's runner appends `Heard { child, revision }` to each hearer's inbox. The
  hearer is the `parent` in its own `started` fact when the start asked to be heard (placeholder `hear: true` on
  `Process.startChild`).
- `Heard` declares its key as `[child, revision]`, so its id comes from the same builder as every keyed input (P4).
  A second ring is a `Resent`. A crash after the answer and before the ring is caught up at boot, as
  [outputs.ts](../../kalfa/program/src/cloudflare/internal/outputs.ts) `catchUp` does for outputs: resend the ring for
  the last answer. A resend is free.
- The flow lists `Heard` among its inputs (like `Process.Down`). A forged one costs one empty read.
- Backstop: on the runner's `recheck`, a flow row could ask `wait(answers/<child>, heardRevision)` and ring itself, for a
  child runner that died between the answer and the ring. About 40 lines. Optional.

**Agrees with** [flow-delivery.md](flow-delivery.md) P1 ("a doorbell, no value, rings merge") in spirit. **Differs**: the
ring is pushed by the child's runner and keyed by the answer revision, so it never needs a parked row per hearer.
A ring per answer is not a merge, but answers are rare and each one needs a flow step anyway.

### P3. The flow's step, and its memory

```
heard: { [child]: revision }                       // States, one number per child, 0 at first contact
step(Heard{child, revision}):
  from = heard[child]
  if revision <= from: return                      // stale ring, a no-op
  entries = read(answers/child, after from) up to revision   // fixed end, so it ends
  for e in entries, in order:
    moves = route(flow, memory, child, e)          // pure function; rounds and gates live in memory
    for m in moves: send(target, message, keyed)   // tools, keyed by route and answer revision
  heard[child] = revision                          // written with the sends: one confirmed step
```

- The window is bounded by the ring's `revision`, not the stream's head. A crash and rerun reads the same range. Later
  answers have their own ring.
- A step handles one child. The inbox is first in, first out, so two children interleave by ring order.
- Memory in States per child is one number. Round memory ([flow-gates.md](flow-gates.md)) lives beside it.
- First contact: `heard[child]` is the child's answers head at the time the flow takes it (one head read).

**Agrees with** [flow-gates.md](flow-gates.md): the gate keeps "newest answer per step per round", a fold over what the
flow heard, and the late rule is unchanged. **Agrees with** [effect-workflow.md](effect-workflow.md) answer (b) and
choreography's lean to one log per run: the flow's journal holds every window, so it is the one record.

### P4. Declared key to inbox entry id

```
id = child("keyed", base64url(sha256(canonical JSON of [input tag, target start, key values])))
```

- **Target start** is the `journal` key of the newest `started` fact: `<name>#<start id>`, "the same across a supervised
  child's restarts and new each time the name is started" (Program glossary, Journal key). A sender already reads the
  facts before it appends ([ledgerInbox.ts](../../kalfa/program/src/internal/ledgerInbox.ts) lines 105 to 125), so
  no extra read.
- **Canonical JSON** is RFC 8785, as D33 uses for digests. About 47 characters, inside the 255 limit and the
  character set. The readable form stays in the body.
- **Where it is checked:** `InboxAdmission` recomputes the id from the body and the newest `started` and refuses a
  mismatch (`key_mismatch`). A sender that forgets the key is refused, not silently duplicated. Views that send a
  press for a keyed input must use the same helper.
- **What the Ledger does with it, in the order `enter` runs** ([provider.ts](../../kalfa/ledger/src/internal/provider.ts)
  lines 521 to 560): same id, same body: `Resent`, before any admission, no quota, nothing kept. Same id, other body:
  `IdReused`, also before any admission, now surfaced as typed `KeyConflict` on `Process.send` (the tool's error list
  gains it, beside `NoProcess`). New id: `LiveNameAdmission` (name live or owed), `InboxAdmission` (body fits, key
  fits), the app's quota, then kept.
- **Volatile data** (a webhook's delivery id, a timestamp) goes in metadata slots: metadata "takes no part in telling a
  resend apart" ([Ledger glossary](../../kalfa/ledger/GLOSSARY.md), Metadata). Otherwise two honest deliveries differ
  in body and refuse.
- **A key with no start is a trap** (lesson 5). With it, the dedupe horizon is one start, which answers the open
  question "does the key need the start id when a name restarts" in [effect-workflow.md](effect-workflow.md) and
  [flow-delivery.md](flow-delivery.md) P3: yes.

**Agrees with** both on "the input author declares the key" and "same key, other body: refuse". **Conflicts with**
flow-delivery P3's line "the guard lives as long as the inbox stream": it lives as long as one start.

### P5. Staging, so the language can be tried early

- **Stage 1, cheaper, worse at scale.** No answers stream. The child rings on every `shown` entry; the flow reads
  `outputs/<child>` after its number and finds edges by comparing each entry to the last. About 300 lines, 8 hours.
  Cost: a flow step per child step. Use for the first-contact trial.
- **Stage 2.** Add P1. The flow's reading code does not change; only the stream name and the missing diff.
- **Stage 3.** Backstop ring, runner host after ticket 3345.

### P6. The smallest test that shows no answer is lost

A model test over `MemoryLedger` ([MemoryLedger.ts](../../kalfa/ledger/src/MemoryLedger.ts)) and no runner. Placeholder
file `kalfa/program/src/Hear.test.ts`, about 120 lines for the cases and 60 for the property.

1. Child appends `green{p1, 1}` (answers revision 1) and rings; appends a long run of `running` to `outputs/ci`; then
   appends `red{p1, 2}` (revision 2) and rings, all before the flow reads. Today's rule (newest wins, read the head)
   sees only `red`. Expect the flow to route `green` then `red`, in order, each once.
2. Crash the flow's step after its send and before its States write. Run again. Expect the same keyed id, `Resent`, and
   the inbox entry count unchanged.
3. Ring twice for one answer revision. Expect one inbox entry.
4. Send `merge{p1}` twice from two revisions with key `[push]`: one kept. With a body that differs: `KeyConflict`.
5. Restart the target (a new `started` fact), send the same key: kept, and the new life reads it. Remove the start from
   the hash: the test must fail. That is the trap in lesson 5, caught.
6. Property: for any order of child appends, rings, flow steps and one crash, the routed answers equal the answers in
   revision order, with no loss and no repeat. The repo's tests already draw scripts with `Arbitrary` (see
   [JournalLedger.life.test.ts](../../kalfa/program/src/JournalLedger.life.test.ts)).

About 3 agent hours. It is the CI-green-then-rerun trace of [flow-delivery.md](flow-delivery.md), made to run.

### P7. The change to 0121

In [0121](../decisions/0121-flow-replaces-the-runtime-pipe.md), "the newest replaces one not yet taken" becomes: what a
parent hears is the child's answers, in order, each once; only the wake merges. In Consequences, "a piped value is the
writer's current state, not an event" becomes: an answer is an event, and progress is still a level. The goals hold: the
child never waits and nothing queues in the parent's inbox beyond one valueless entry per answer. 3507's letter changes.
1765 and 2126 do not.

## A trace that tries to break it

Flow `f` hears `ci` (answers stream, `Heard` keyed `[child, revision]`) and `rev`. Route `ci.green -> m.merge`, keyed
`[push]`. `heard = { ci: 0, rev: 0 }`. Target `m` runs as start `m#s1`.

| Step | What happens | Result |
| --- | --- | --- |
| 1 | `ci` answers `green{p1,1}`: `shown` rev 7, `answers/ci` rev 1, then ring `heard:ci:1` | One answer entry and one ring. |
| 2 | A rerun: `ci` writes 1,000 `running` entries to `outputs/ci`, then `red{p1,2}` as answers rev 2, ring `heard:ci:2` | The 1,000 entries wake nobody and are never read. Today's rule would show the flow only the newest value. |
| 3 | `f` wakes with two rings in its inbox. Step A: window (0,1] has `green`; send `merge{p1}` as `keyed(m#s1,[p1])`; `heard.ci = 1`. Step B: window (1,2] has `red`; `heard.ci = 2` | Both answers routed once, in order. About 24 rows written for step A. |
| 4 | Crash after A's send, before the confirm | The saved send answer is returned, or, if it was not saved, the send repeats: same id, same body, `Resent`. One merge. |
| 5 | `ci`'s runner crashes after the answer and before the ring, boots, resends the ring | Same id: `Resent`. A late duplicate of a ring already read: `revision <= heard`, no-op. |
| 6 | `green{p1,3}` arrives (rerun passed); the route sends `merge{p1}` again | Same key, same body: `Resent`, no second merge. If the body held `attempt` and the key did not: `KeyConflict` to the flow, as the reserved `error`. |
| 7 | Awkward: `m` stops and restarts as start `m#s2`; `f` sends `merge{p1}` for the next round | New hash, kept, read by the new life. Without the start in the hash it is `Resent`, the new life skips it as older mail, and the flow waits for ever. |
| 8 | Awkward: `rev` answers `approved` at position 205 and `ci` answers `green` at position 200, but `rev`'s ring is appended first | `f` hears `rev` first. `all of` gates do not care. `first of (ci, rev)` picks `rev`. The journal records it. Documented, not fixed. |
| 9 | Awkward: a program marks a chatty field as an answer, 10,000 moves between wakes | 10,000 rings and 10,000 steps. The checker cannot know a field's rate. A per-program rate cap is not designed. |

What the trace shows: the cursor and the key are separate defenses (cursor for no loss, key for once). Row 7 is the case
a toy example hides. Row 9 is where the design is still weak.

## Cost per answer, and per busy child

Counted from the code, one answer, one send (`k = 1`), answers stream on, runner host. Rows written use 3 per entry
(lesson on billing above). Not measured.

| Where | Writes (rows) | Reads |
| --- | --- | --- |
| Child: `answers/` entry | 3 | none extra |
| Child: ring (admissions read the hearer's facts) | 3 | facts, a few rows |
| Flow: journal message, 1 tool answer, confirm | 9 | its journal at boot, existing |
| Flow: window read | 0 | 1 request, up to window rows |
| Flow: the send (target's facts read, inbox append) | 3 | facts, a few rows |
| Flow: its own `shown` entry | 3 | none |
| Runner: row put, two alarm sets | about 3 | none |
| **Total** | **about 24 (about $0.000024)** | **about 30 rows, 5 to 7 calls** |

A busy child, 1,000 progress entries between two answers:

- With the answers stream: 0 extra writes and 0 extra reads for the flow. The child pays its own `shown` entries, as
  today.
- Without it (stage 1): up to 1,000 rings and as many flow steps, about 12 rows written each, so the flow costs about as
  much as the child. A flow slower than the child merges some of that, since a ring whose number is passed is a no-op,
  but a no-op is still a journal write.
- Reading a window of `n` entries at the default page of 2 is `n / 2` statements inside one request. Rows read cost
  $0.001 per million, so even 1,000 is negligible. The time it takes is unmeasured.
- A flow with `c` heard children and answers stream: no parked row per child. Without child-side rings, one parked row
  and one `PARK` upsert per child per wake, and the sweep joins more rows after every write in the Ledger object.

## Size, in files, lines and agent hours

Estimates, sized against `outputs.ts` (124 lines), `ledgerInbox.ts` (288) and `runner.ts` (544). Not built.

| Piece | Files | Lines with tests | Agent hours |
| --- | --- | --- | --- |
| D1, stage 1: ring, flow window, flow memory | `ledgerInbox.ts`, `runner.ts`, `hosted.ts`, a new `Hear.ts` in `@kalfa/flow`, 2 tests | 300 | 8 |
| D1, stage 2: answers stream | `outputs.ts`, `streams.ts`, `view.ts`, 1 test | 170 | 5 |
| D1, hear option on a start, memory host | `Process.ts`, `registry.ts`, 1 test | 150 | 5 |
| D1, backstop and boot catch-up | `runner.ts`, 1 test | 80 | 3 |
| **D1 total** | **about 8 to 10** | **about 700** | **about 20** |
| D2: edge and stale rule, `flow/answer-without-subject` | checker and `Hear.ts` | 40 | 2 |
| D3: answer marks in the declaration | `Program.ts`, `parts.ts`, types test | 100 | 4 |
| D4: input `key`, builder, door check, `KeyConflict`, memory dedupe | `Program.ts`, `ledgerInbox.ts`, `ViewAdmission.ts`, `Process.ts`, `registry.ts`, tests | 400 | 9 |
| 0121 note, two glossary words | 3 | 40 | 1 |

D1 depends on ticket 3345 for the runner host. Most of D3 and D4 land inside the Entity-shaped `Program` rewrite that
the settled notes already ticket; the rows above count only what hearing adds.

## Where this agrees and conflicts

- [flow-delivery.md](flow-delivery.md): agrees on cursor, "effectively once", declared key, same key and other body
  refuses. Changes: ring pushed by the child and keyed; cursor over an answers stream; start in the key; `gap`
  deferred; D2 shrinks.
- [flow-patterns.md](flow-patterns.md) proposal 8 ("costs a queue per step", 55%): with the answers stream the queue is
  per answer, so the lean rises. It stays a queue per step in stage 1.
- [effect-workflow.md](effect-workflow.md): answer (b) holds; its open question on the start id is answered.
- [flow-gates.md](flow-gates.md): round memory fits States; late answers dropped unchanged; "first of" is first heard.
- [flow-language-index.md](flow-language-index.md): settles C6 for the cursor with a correction (answers stream); sets
  C13 as one number per child in States, one journal per run; moves decision 1 from "about 200 lines" to about 700 with
  tests. Decision 2 may be dropped if the checker rule holds.

## What this cannot tell us

- **Nothing ran.** No test, benchmark or billing check. The 24 rows and 30 reads come from reading code and pricing
  pages. The journal's entry count per step is the documented shape ("each save is one entry"), not a count from the
  store ([@demlik/tea](../../kalfa/program/package.json) was not read).
- **Index rows.** That three rows are billed per entry rests on D1's note 6 and the Durable Objects page saying its rates
  match D1. I did not find a Durable Objects page that says it for SQLite storage in so many words.
- **Early stop of a remote read.** Whether taking `n` entries stops the object's page reads was not checked.
- **Concurrent wakes.** A runner serves wakes under one lock; a child's runner on another object ringing a parent's
  inbox while the parent's wake runs was reasoned about, not tested.
- **A step's use numbers under a longer rerun window.** My reading is that they line up because the stream only grows at
  its end. A test (P6 case 2, with a longer second window) would settle it.
- **Memory host.** `Process.layerMemory` has no output stream, so stage 2 needs an in-memory answers log (not sized
  beyond 60 lines).
- **Position.** I found no promise that positions have no holes; I did not look at the Durable Object provider's
  allocation, only the SQLite core's `last + 1`.
- **Who may write `answers/<name>`.** No admission I read restricts it. Today's `outputs/` has the same gap. Security
  is for [flow-security.md](flow-security.md).
- **A person's step.** Whether a person's reply door (hitl) uses the same ring: not looked at.

## Sources I could not read, or read only partly

- None through a summarizing fetch. Every outside page was fetched as raw source with `curl` and read for the cited
  lines only: Kafka `design.md` and `ConsumerConfig.java`, Flink `time.md`, Kubernetes `api-conventions.md`, and the
  Cloudflare docs sources for Durable Objects and D1 pricing.
- Not re-read this round, and cited only through [flow-delivery.md](flow-delivery.md): Stripe, Restate, Temporal, Akka,
  Erlang, the Dataflow paper, the Kubernetes API concepts and principles pages (the two links above are as that file
  gave them).
- Not read: `@demlik/tea`'s store, the Cloudflare Durable Object lifecycle pages, `ProcessLedger`'s remaining 130 lines,
  `internal/registry.ts` beyond monitors and send, the app's quota admission (not in this repo), and the `fabrika/` and
  `frozen/` code, which this question does not touch.
