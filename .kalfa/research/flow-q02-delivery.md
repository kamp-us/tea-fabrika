---
summary: What the runtime promises when it carries answers along routes. Every answer through a cursor, newest-wins only for progress and the valueless wake, at-least-once delivery with effectively-once effects, and a key declared by the input's author that guards for one start of the target.
---

# q02: delivering answers along routes

## Question

What must the runtime promise about delivering answers along routes? Every value or newest only, cursors versus edges,
repeats and keys, at-least-once versus effectively-once?

Read on 2026-12-08. This file pulls together [flow-delivery.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-delivery.md), [flow-ledgercursor.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-ledgercursor.md),
[flow-gap-dedupscope.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-gap-dedupscope.md), [flow-outputkinds.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-outputkinds.md),
[effect-workflow.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/effect-workflow.md), [flow-programlife.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-programlife.md), [flow-cutstep.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-cutstep.md)
and the files named in the conflicts. Nothing here overrules a settled ruling on
[3494](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431). Every spelling is a placeholder.

## Answer

1. **Every answer, newest only for progress.** A flow hears each child's answers through a cursor: one revision per
   child, kept in the flow's States, read forward in the same confirmed step that routes them. Newest-wins stays only
   for progress cases and for the wake, which carries no value.
2. **Answers on their own stream, one saved ring per answer.** The child's runner writes answers to a stream of their
   own and rings the parent with a saved inbox entry whose id repeats until read. Ringing on every output costs a flow
   step per child step.
3. **Marks.** The author marks each output case answer or progress. An unmarked case reads as an answer.
4. **At-least-once delivery, effectively-once effects. Never promise exactly-once.** A confirmed step never reruns.
   The input's author declares which fields make two messages one. Same key and same body is a quiet resend. Same key
   and another body is a typed refusal.
5. **The key guards for one start of the target.** The runtime adds the target's start to the entry id. A supervised
   restart keeps the start. A deliberate rerun must change a key field (an attempt), not lean on a clock.
6. **Cross-child order is the flow's hearing order.** "First of" means "first heard".

**Certainty: moderate.** Parts 4 and 5 are high on their own: two independent B sources agree (the Effect cluster
source and our Ledger code), the load-bearing code was re-read here, and runs back them (52 cut cases, and the
`MemoryLedger` run in the dedupscope gap). Parts 1 and 2 rest on two A sources (Lustre, MQTT 5.0) plus D docs and code
reading, but no cursor ever ran, and part 1 changes the letter of a settled ruling, so the whole answer is moderate.

## Evidence

Grades follow the brief: A formal or standard, B code read or a run, C controlled study, D official docs, E practitioner.

| Claim | Source | Grade | File | Stance |
| --- | --- | --- | --- | --- |
| Exactly-once means each event affects managed state once, not that each is processed once. End to end needs a replayable source and a transactional or idempotent sink | [Flink, Fault Tolerance via State Snapshots](https://github.com/apache/flink/blob/master/docs/content/docs/learn-flink/fault_tolerance.md) | D | flow-delivery.md | steal |
| A position is one cheap integer. Store it "in the same place as its output". Many exactly-once claims "are misleading". Compaction keeps the last value per key, so a caught-up reader sees all | [Kafka design doc](https://github.com/apache/kafka/blob/trunk/docs/design/design.md) | D | flow-delivery.md, flow-outputkinds.md | steal |
| A per-sender sequence tells a repeat from a loss, inside one producer session | [KIP-98](https://cwiki.apache.org/confluence/display/KAFKA/KIP-98+-+Exactly+Once+Delivery+and+Transactional+Messaging) | D | flow-delivery.md | steal |
| A controller must work "regardless of how many intermediate state updates may have been missed". A level may be skipped, an event may not | [Kubernetes design principles](https://github.com/kubernetes/design-proposals-archive/blob/main/architecture/principles.md) | D | flow-delivery.md | steal |
| Watch from the last resourceVersion; when history is gone, 410 Gone forces a relist. A lost range is loud | [Kubernetes API concepts](https://kubernetes.io/docs/reference/using-api/api-concepts/) | D | flow-delivery.md | steal |
| Triggers fire many panes per window; discarding versus accumulating modes say how panes relate | [The Dataflow Model, VLDB 2015](https://www.vldb.org/pvldb/vol8/p1792-Akidau.pdf) | D | flow-delivery.md | steal |
| An edge is found by sampling every instant. A reader that samples misses a pulse between looks | [Lustre, synchronous dataflow language](https://homepage.cs.uiowa.edu/~tinelli/classes/181/Fall20/Papers/Halb91.pdf) | A | flow-delivery.md | avoid |
| Retain is opt-in, a retained message replaces the last per topic, and the subscriber picks first contact | [MQTT 5.0, 3.3.1.3 and 3.8.3.1](https://docs.oasis-open.org/mqtt/mqtt/v5.0/os/mqtt-v5.0-os.html) | A | flow-outputkinds.md | open |
| Same source and id may be treated as a repeat; a sequence extension shows a gap | [CloudEvents spec](https://github.com/cloudevents/spec/blob/main/cloudevents/spec.md) | A | flow-outputkinds.md | steal |
| Cyclic dataflow needs a logged copy for exactly-once snapshots; repeats drop by source sequence | [Lightweight Asynchronous Snapshots](https://arxiv.org/abs/1506.08603) | A | flow-delivery.md | steal |
| Offset log, (publisher, sequence) lands at most once, a crash reprocesses; but truncation silently advances and a retry after 15 minutes duplicates | [Temporal, Workflow Streams](https://github.com/temporalio/documentation/blob/main/docs/encyclopedia/workflow-message-passing/workflow-streams.mdx) | D | flow-delivery.md, flow-gap-dedupscope.md | steal |
| First result kept, errors too; same key with other parameters is an error; keys pruned after 24 hours | [Stripe, Idempotent requests](https://docs.stripe.com/api/idempotent_requests) | D | flow-delivery.md | steal |
| A time window fails at its edge: a resend past it is new (SQS 5 minutes, JetStream 2 minutes default), body never compared | [SQS SendMessage](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/APIReference/API_SendMessage.html), [NATS stream.go](https://github.com/nats-io/nats-server/blob/main/server/stream.go) | D, B | flow-gap-dedupscope.md | avoid |
| Alarms are at-least-once and "may fire more than once" | [Cloudflare Durable Objects, Alarms](https://developers.cloudflare.com/durable-objects/api/alarms/) | D | flow-delivery.md | steal |
| A change feed of latest state skips quick updates; store events beside state | [Akka Projection, Durable State](https://doc.akka.io/libraries/akka-projection/current/durable-state.html) | D | flow-outputkinds.md | steal |
| Repeats are hidden from the network; suppression is the application's job | [End-to-End Arguments in System Design](https://web.mit.edu/Saltzer/www/publications/endtoend/endtoend.pdf) | D | flow-delivery.md | steal |
| A message runs twice unless its type declares a key; a key makes the second save Duplicate; the first body wins | [Effect 4.2.1 cluster and rpc source](https://github.com/Effect-TS/effect/tree/effect@4.2.1/packages/effect/src/cluster) | B | effect-workflow.md | steal |
| Same id, type and equal body is Resent; another body is IdReused; both answered before any admission. No delete or retention | [kalfa/ledger checks.ts and provider.ts](https://github.com/kamp-us/tea-fabrika/blob/main/kalfa/ledger/src/internal/checks.ts) | B | flow-ledgercursor.md | steal |
| The runner serves a process only for an inbox entry or due timer; a wake is per stream, not per type | [kalfa/program cloudflare runner.ts](https://github.com/kamp-us/tea-fabrika/blob/main/kalfa/program/src/cloudflare/internal/runner.ts) | B | flow-ledgercursor.md | steal |
| A new life skips inbox entries at or before its started fact | [kalfa/program ledgerInbox.ts](https://github.com/kamp-us/tea-fabrika/blob/main/kalfa/program/src/internal/ledgerInbox.ts) | B | flow-ledgercursor.md | avoid |
| Run: a keyed id without the start, sent after a restart, heard 0 of 1; with the start, heard 1. A supervised restart keeps one start. A rerun without an attempt field is swallowed | MemoryLedger run in [flow-gap-dedupscope.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-gap-dedupscope.md) | B | flow-gap-dedupscope.md | steal |
| A rerun that answers differently is refused; first answer wins; outputs.ts drops the second silently | Probe P3, [outputs.ts at 8ebecbdc0](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/cloudflare/internal/outputs.ts) | B | flow-programlife.md | steal |
| The down message reaches the watcher before the exited fact; read answers to the head before acting | Probe P2, [facts.ts at 8ebecbdc0](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/internal/facts.ts) | B | flow-programlife.md | steal |
| 52 crash cuts plus 3 repeated cuts stayed consistent with heard appended before sends | cutstep tryout, [Program glossary at 8ebecbdc0](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/GLOSSARY.md) | B | flow-cutstep.md | steal |
| Author-listed marks right for 9 of 9 programs; "all cases" 0 of 9; only one progress case each | [Composition test](https://github.com/kamp-us/tea-fabrika/blob/umut/prototype-program-entity/kalfa/program/prototype/compose/README.md) | B | flow-outputkinds.md | steal |

## What we verified

The three claims the answer leans on most, each re-read in its primary source for this review.

| Claim | Held? | Source and what I saw |
| --- | --- | --- |
| The Ledger answers a repeat first: same id, same type, equal body is `Resent`; another body is `IdReused`; this happens before any admission | Held | [checks.ts](https://github.com/kamp-us/tea-fabrika/blob/main/kalfa/ledger/src/internal/checks.ts) `decide` compares type and `Equal.equals` on the parsed body. [provider.ts](https://github.com/kamp-us/tea-fabrika/blob/main/kalfa/ledger/src/internal/provider.ts) `enter` calls `decideOn` and returns on `Resent` before `Admissions.run` |
| A new life of a name skips inbox entries placed at or before its started fact, so a key without the start is swallowed | Held | [ledgerInbox.ts](https://github.com/kamp-us/tea-fabrika/blob/main/kalfa/program/src/internal/ledgerInbox.ts) `scan` filters `entry.position <= first`. The gap file's run showed heard 0 of 1 |
| Exactly-once means effect on state, not processing; end to end needs a replayable source and an idempotent or transactional sink; a consumer stores its offset with its output | Held | [Flink fault_tolerance.md](https://github.com/apache/flink/blob/master/docs/content/docs/learn-flink/fault_tolerance.md) "Exactly Once Guarantees" and "Exactly Once End-to-end". [Kafka design.md](https://github.com/apache/kafka/blob/trunk/docs/design/design.md) "same place as its output" and "misleading". Note: "effectively once" is our word; Flink says "exactly once" with that narrow meaning |

Also re-read in passing: the Kubernetes principle "regardless of how many intermediate state updates may have been
missed" (held). No correction was needed in any file.

## Conflicts

Resolved:

- **Doorbell: outputs stream with a valueless ring, or an answers stream with a saved ring per answer.**
  [flow-delivery.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-delivery.md) P1 against [flow-ledgercursor.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-ledgercursor.md) P1 and P2. Resolved for
  ledgercursor: runner.ts serves a process only for a saved inbox entry, and a wake cannot filter by type (code read,
  B). About 80% sure.
- **How long a key guards.** flow-delivery.md P3 ("as long as the inbox stream") against flow-ledgercursor.md P4 ("one
  start"). Resolved for one start by the gap run: a longer guard only loses messages, since the new life cannot read
  the old entry. About 75% sure.
- **A gate keeps the newest answer per round, yet a second answer is refused.** [flow-gates.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-gates.md) against
  [flow-programlife.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-programlife.md) P5. Different layers: a rerun under the same delivery id is refused and
  first wins; a new delivery in the same round is a new answer the gate may replace. The gate file should say so.
- **Order across two children.** No conflict in letter. The flow's hearing order is the one order, so "first of" is
  "first heard". [flow-choreography.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-choreography.md) and [flow-branchfail.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-branchfail.md) should use
  that wording.

Open:

- **Ruling conflict (owner).** Hearing every answer changes the letter of 0121 and the 3507 ruling ("the newest
  replaces one not yet taken"). The 3494 notes list "should a flow hear every output value" as open but 3507 as ruled.
  Not overruled here. Rulings 1765 and 2126 are kept by the writer-side design.
- **Which key builds the id for a flow's own send and a deliberate rerun.** The gap file leans to "author's key fields
  plus start, and an `attempt` key field filled from the route's count" (65%), over a reserved `--again` counter.
  flow-delivery.md P3's (run, route, revision) key moves into the body. [flow-versioning.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-versioning.md)'s
  `flaky` route is the test case, and the run shows it is swallowed today.
- **A lost range (`gap`).** flow-delivery.md P4.7 wants a reserved answer; the Ledger has no delete or retention, so
  flow-ledgercursor.md parks it. Parked, not ruled.
- **Sent results in the heard entry.** [flow-provenance.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-provenance.md) P2 against flow-cutstep.md P1. Lean
  cutstep (intended sends only), 85%.
- **Drain answers stamped before a timeout's due.** [flow-timers.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-timers.md) P4 against flow-gates.md and
  flow-budgets.md. Lean timers, 65%, with no outside precedent.

## Rules for @kalfa/flow

Every spelling below is a placeholder.

1. **A route hears every answer of its source, in the source's order.** Through a cursor (`revision` per child, in
   States). Certainty moderate. Conflicts with the letter of 0121 and 3507; needs the owner.
2. **Progress cases and the wake are newest-wins.** A progress entry may merge or be compacted only past every
   hearer's cursor. Certainty moderate.
3. **Each output case is marked `answer` or `progress` by its author; unmarked reads as `answer`.** Certainty moderate
   (9 of 9 in the composition test, but each program had one progress case).
4. **The runtime promises at-least-once delivery and effectively-once effects, and never says exactly-once.** Certainty
   high.
5. **A confirmed step never reruns; a step that reruns before confirm reuses its saved tool answers and keys.**
   Certainty high (52 cut cases).
6. **An input may declare `key: [field, ...]`. Same key, same body: quiet resend. Same key, other body: a typed
   `KeyConflict` naming the input, the key and the fields that differ, not a defect.** Certainty high on the behavior,
   moderate on the error shape. Default with no key stays "runs twice", as the 3494 notes record.
7. **The entry id is `keyed:<hash of [input tag, target start, key values]>`; the runtime adds the start, the author
   never types it.** Certainty moderate to high (run on `MemoryLedger`, not on Cloudflare).
8. **A deliberate rerun changes a key field (`attempt`).** Checker warning `flow/rerun-swallowed` when a cycle feeds a
   keyed input and no key field can change between rounds. Certainty moderate (65% on `attempt` over `--again`).
9. **Before acting on a child's exit, read its answers to the head.** Certainty high (probe P2).
10. **Order across children is the flow's hearing order; "first of" means "first heard".** Certainty moderate.
11. **A lost range must be loud, never skipped silently.** The word (`gap`) is parked while the Ledger keeps
    everything. Certainty moderate (Kubernetes 410 against Temporal's silent advance, both D).

## Decisions only the owner can make

1. **Should a flow hear every answer of a child, not only the newest, even though 0121 and 3507 say "the newest
   replaces"?** Recommend yes. Why: newest-only loses the CI-green-then-rerun case (Akka's change-feed note, Lustre's
   sampling result), and progress keeps newest-wins, so 1765 and 2126 still hold. Cost: an answers stream and about 24
   rows written per answer, paper numbers. About 75% sure.
2. **Should repeat dropping be opt-in per input, by a key the input's author declares, with no key meaning "runs
   twice"?** Recommend yes. Why: only the author knows what "same" means (end-to-end argument, Effect's `primaryKey`),
   and a sender-made key cannot let two flows converge on one merge. Cost: the author must remember the key, and a
   checker can only warn on cycles. About 70% sure.
3. **Should the same key with another body be a typed, routable refusal rather than "first wins, silently"?** Recommend
   yes. Why: silent drift hid a changed body in the cutstep tryout, and Stripe and Step Functions refuse too. Cost: most
   engines are silent, so the error must be very clear, and the trap's second form becomes a visible failure. About 75%
   sure.

## What would change this answer

- A run of the cursor on the Cloudflare runner where the CI-green-then-rerun case loses an answer, or where cost per
  answer is far above 24 rows.
- A chatty answer field that forces thousands of flow steps with no limit place (the `chattyrate` gap is unread).
- First-contact evidence (the `firstcontact` gap) showing a flow must replay answers older than its cursor start.
- The owner ruling that 3507 stands as written. Then rule 1 becomes "every answer only when marked", or drops.
- The Ledger growing retention or delete. Then `gap` must be named, and the one-start horizon needs a second look.

## Limits

- No cursor, answers stream or ring ever ran. Costs are paper numbers.
- The key and horizon runs were on `MemoryLedger` with a hand-built id, six tests, no runner and no clock.
- Most outside sources are D. The A sources (Lustre, MQTT, CloudEvents, the snapshot paper) back the shape, not our
  code. The snapshot paper's proofs were not read.
- The Dataflow Model and the end-to-end paper are graded D as the map graded them; a reader may grade them higher.
- No source is a controlled study (C). Whether a person learns `key:` and `attempt` in 15 minutes is untested.
- First contact with a running child and the rate limit for chatty answers are open, so the promise says nothing about
  them yet.
- Not used: flow-hardware.md, as asked.
