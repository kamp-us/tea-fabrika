---
summary: How a route should hear a long-lived step's answers (every value, a cursor into its output stream, or newest wins plus edges), how a repeated message is guarded, and what the runtime must promise, from Kafka, Flink, the Dataflow paper, Stripe, outbox and inbox patterns, Erlang, Lustre, Pure Data, Kubernetes, Temporal, Restate, Cloudflare and Akka, with a trace of the CI-green-then-rerun bug.
---

# Delivery between long-lived processes: every value, repeats, and what the runtime promises

Question ([3494](https://github.com/kamp-us/tea-fabrika/issues/3494)): a flow hears a child's outputs, and today the
newest value replaces one the parent has not taken yet
([0121](../decisions/0121-flow-replaces-the-runtime-pipe.md)). So a route can miss an answer: CI goes green, a rerun
starts before the flow reads it, and the flow only hears `running`. Also the same push delivered twice ran the tests
twice. What should the delivery rule for routes be, how is a repeat guarded, and what must the runtime promise?

Read on 2026-12-08. Most pages were read as raw source text (docs repos, papers as PDF text, specs), not through a
summarizing fetch. The last section lists what was not. A line marked "my reading" is mine, not the source's. Every
spelling below is a placeholder. The earlier files in this folder are named where this one agrees or conflicts.

## The answer

**Hear every answer through a cursor into the child's output stream. Let newest wins be only the doorbell. Guard a
repeat with a key the input declares. Promise "effectively once", never "exactly once".** About 80% sure of the rule,
about 60% sure of the spellings.

- **Every value.** The Ledger already keeps a child's outputs as an ordered stream, one entry per step, each with a
  gapless revision (`kalfa/program/GLOSSARY.md`, Output stream; `kalfa/ledger/GLOSSARY.md`, Revision). A flow keeps one
  number per child in its own States: the last revision it has routed. Kafka's consumer position, Kubernetes' list then
  watch, and Temporal's stream offsets all work this way.
- **Newest wins stays, but only for the wake.** The child never waits and nothing queues in the parent's inbox. The
  message that wakes the flow carries no value. It says "look past your cursor". Two wakes may merge into one. This
  keeps 0121's goal and drops only the data loss.
- **Two kinds of output case.** An `answer` is routed every time and carries the key of what it answers (a push). A
  `progress` is a level: newest wins, never missed in a way that matters. Kubernetes, the Dataflow paper and Pure Data
  all draw this same line. An unmarked case is an answer, so nothing is lost by forgetting a mark.
- **A repeat is guarded where it lands.** An input declares which fields make two messages one (Effect's
  `primaryKey`, Stripe's key, Restate's key). The inbox entry id is built from the tag and that key. The same key and
  body keeps nothing new. The same key and another body is refused. The guard lasts as long as the inbox stream does.
- **Effectively once.** Delivery is at least once. A confirmed step never runs twice. A keyed send and a keyed tool use
  make the repeat harmless. The cursor and the sends it causes move in one step, so a crash between them replays the
  same keys.

**What it costs.** About 9 to 11 files and 800 to 1,000 lines with tests, 30 to 40 agent hours. Pieces: the input key
and the case mark in the Program declaration (about 150 lines), the inbox id builder (60), the parent's hear option
with cursor and wake (200), the flow runner's cursor and route-once memory (200, shared with the round memory in
[flow-gates](flow-gates.md)), four checker rules (120), tests (300 or more). These are estimates sized against the
numbers in flow-gates, not measured.

**How sure.** 85% on a declared key on the input. 80% on cursor plus doorbell. 75% on "effectively once" as the only
promise. 60% on marking cases in the program rather than in the line. 30% on every spelling.

## Top lessons, ranked

1. **Steal: a log, a cursor, and a doorbell that promises nothing.** A consumer's position in a log is "just a single
   integer", it is cheap to keep, and a consumer "can deliberately rewind"
   ([Kafka design, Consumer Position](https://github.com/apache/kafka/blob/trunk/docs/design/design.md)). Kubernetes
   lets a client list, then watch from the last `resourceVersion` "without missing any events"
   ([API concepts](https://kubernetes.io/docs/reference/using-api/api-concepts/)). Our Ledger already reads "after a
   revision, oldest first, each once" and has a hint that "promises nothing" (`kalfa/ledger/GLOSSARY.md`). No new
   storage is needed.
2. **Steal: say "effectively once", and say what is once.** Flink: exactly once "does *not* mean that every event will
   be processed exactly once"; it means every event affects the managed state once, and end to end needs "replayable"
   sources and "transactional (or idempotent)" sinks
   ([Flink, fault tolerance](https://github.com/apache/flink/blob/master/docs/content/docs/learn-flink/fault_tolerance.md)).
   Kafka warns that "sometimes" exactly-once claims are "misleading"
   ([Kafka design, Message Delivery Semantics](https://github.com/apache/kafka/blob/trunk/docs/design/design.md)). Akka
   calls the safe case "effectively-once" and calls the crash case "at-least-once"
   ([Akka reliable delivery](https://doc.akka.io/libraries/akka-core/current/typed/reliable-delivery.html)).
3. **Steal: the input declares its key.** Stripe saves the first result "including 500 errors" for a key
   ([Stripe, idempotent requests](https://docs.stripe.com/api/idempotent_requests)). Restate dedups on an
   `idempotency-key`, and a duplicate "will get the same response as the first request, or will latch on" to the
   running one ([Restate, invocations](https://github.com/restatedev/documentation/blob/main/docs/concepts/invocations.mdx)).
   Temporal tells you to put your own key in a signal and dedup in the workflow
   ([Temporal, handling messages](https://github.com/temporalio/documentation/blob/main/docs/encyclopedia/workflow-message-passing/handling-messages.mdx)).
   Effect's `primaryKey` is the same idea per message type ([effect-workflow](effect-workflow.md), lesson 1).
4. **Steal: move the cursor and the effect together.** Kafka stores the consumer's offset "in the same place as its
   output" because "many of the output systems ... will not support a two-phase commit". Read, process, then save the
   position gives at-least-once; save first gives at-most-once
   ([Kafka design](https://github.com/apache/kafka/blob/trunk/docs/design/design.md)). Our confirmed step is that
   place: the cursor is a State, the sends are keyed, a crash reruns the step with the same keys.
5. **Steal: two kinds of value, a level and an answer.** Kubernetes: "the system must operate correctly ... regardless
   of how many intermediate state updates may have been missed. Edge-triggered behavior must be just an optimization"
   ([principles](https://github.com/kubernetes/design-proposals-archive/blob/main/architecture/principles.md)). The
   Dataflow paper names the other end: in discarding mode "later results bear no relation to previous results" and the
   consumer expects "values ... to be independent"; accumulating mode suits a consumer that overwrites
   ([Dataflow Model, section 2.3](https://www.vldb.org/pvldb/vol8/p1792-Akidau.pdf)). Pure Data's cold inlet "merely
   stores the value", the last one wins ([Pd theory of operation](http://msp.ucsd.edu/Pd_documentation/2.theory.of.operation.htm)).
   Money spent is a level. A verdict is an answer.
6. **Avoid: finding an edge by sampling a level.** Lustre's `edge = false -> (b and not pre(b))` is right because the
   language samples at every instant ([Halbwachs et al.](https://homepage.cs.uiowa.edu/~tinelli/classes/181/Fall20/Papers/Halb91.pdf)).
   An async reader that samples misses a pulse between two looks: green, then running. Detect the edge in the log, by
   revision. Also avoid dropping equal neighbors: `Stream.changes` drops a second `green` with the same fields, so an
   answer must carry what makes it new, and the revision is that.
7. **Steal: same key with another body is a refusal.** Stripe "errors if they're not the same to prevent accidental
   misuse". NATS looks at the id only: "we only consult the message ID not the body"
   ([NATS model deep dive](https://github.com/nats-io/nats.docs/blob/master/using-nats/jetstream/model_deep_dive.md)).
   Our Ledger already refuses the same id with another body (`kalfa/ledger/GLOSSARY.md`, Entry id). A silent ignore
   hides a bug in the key.
8. **Avoid: a dedup window that expires.** Stripe prunes keys after "at least 24 hours". NATS defaults to a "2 minutes"
   window. Temporal prunes publisher state after 15 minutes, and a retry after that "is treated as a fresh publish,
   producing a duplicate" ([Temporal, Workflow Streams](https://github.com/temporalio/documentation/blob/main/docs/encyclopedia/workflow-message-passing/workflow-streams.mdx)).
   The inbox stream is kept while the name lives, so the key can live as long, with no clock to tune.
9. **Avoid: selective receive on the inbox.** Erlang's `receive` takes "the first message from the start of the
   message queue that matches" and leaves "all other messages ... unchanged"; it is "O(N)" in the messages ahead of the
   match ([Erlang expressions](https://www.erlang.org/doc/system/expressions.html)). A gate that waits for one round
   would leave the rest to pile up. Read in order, keep gate memory in States, drop late answers by key.
10. **Steal: never skip silently.** Kubernetes answers `410 Gone` when the history is gone and tells the client to
    list again ([API concepts](https://kubernetes.io/docs/reference/using-api/api-concepts/)). Temporal's stream
    "silently" advances a subscriber whose offset was truncated. A flow that jumps over answers is the bug we are
    fixing, so a lost range is a named answer, `gap`, that a route can take.
11. **Steal: drain before you close.** Temporal does not drop a signal that arrives while the workflow closes: it
    rejects the closing task and runs the signal first. Erlang promises order only between one sender and one
    destination; a `down` and an output travel different ways here (my reading), so the flow must read the child's
    output to its head before it acts on `down`.
12. **Open: first contact.** Kubernetes lists current state, then watches from there, and `sendInitialEvents` can
    replay the state as events. When a flow meets an already running child (`already_started`), does an answer that
    sits before the cursor start fire a route? Leaning: no, and the trace shows it.

## What each source area says

### Kafka and consumer offsets

- Delivery has two halves: publishing is durable, consuming is a position
  ([design](https://github.com/apache/kafka/blob/trunk/docs/design/design.md)).
- The idempotent producer gets a producer id and one sequence number per partition. A lower number is "a duplicate
  error, which can be ignored". A higher number "indicates that some messages have been lost, and is fatal"
  ([KIP-98](https://cwiki.apache.org/confluence/display/KAFKA/KIP-98+-+Exactly+Once+Delivery+and+Transactional+Messaging)).
  This is a per-sender counter, so duplicates and gaps are told apart for free.
- Limit: "we can only guarantee idempotent production within a single producer session" (same page). The fix there is a
  stable transactional id. Ours is a stable key from the content, not from the sender.
- Log compaction keeps "at least the last known value for each message key" and old offsets stay valid
  ([design, Log Compaction](https://github.com/apache/kafka/blob/trunk/docs/design/design.md)). This is "newest wins"
  with a log under it: a level can be compacted, an answer cannot.
- What it cannot give us: the transaction across partitions, since one flow step writes to one stream.

### Flink and the Dataflow model

- Flink rewinds a replayable source to a checkpoint, so an event is processed again but affects state once (quote in
  lesson 2). Records in a cycle need a logged copy: the paper keeps "a minimal record log on cyclic dataflows"
  ([Lightweight Asynchronous Snapshots](https://arxiv.org/abs/1506.08603)). Our fix round is a cycle, and the output
  stream is that log.
- The same paper says exactly once needs duplicates ignored downstream, "mark records with sequence numbers from the
  sources" so a node "can discard records with sequence numbers less than what they have processed already". That is a
  revision and a cursor.
- The Dataflow paper separates what is computed from when it is emitted. Triggers can fire many times for one window
  and refinement modes (discarding, accumulating, accumulating and retracting) say how panes relate
  ([Dataflow Model](https://www.vldb.org/pvldb/vol8/p1792-Akidau.pdf)). A rerun is a second pane for the same push.
  Our `answer` is a discarding pane. A gate that keeps "newest per step" is accumulating.

### Idempotency keys

- Stripe: the client makes the key ("up to 255 characters"), the server saves "the status code and body of the first
  request", retries "return the saved response", and a different body errors. A request that fails validation is not
  saved, so it can be retried.
- Restate and NATS do the same on their own terms. Cloudflare Durable Objects send a retry "with the same request
  identity", and the object "rejects the retry" if it saw the first, so "a method never runs twice because of a
  retry" ([Cloudflare, automatic retries](https://developers.cloudflare.com/durable-objects/best-practices/automatic-retries/)).
- GitHub puts a delivery id on every webhook and a redelivery "will be the same as in the original delivery"
  ([GitHub, webhook best practices](https://docs.github.com/en/webhooks/using-webhooks/best-practices-for-using-webhooks)).
  That key is right at the edge. It is wrong inside: two paths to one push (a webhook and a poll) carry two ids. The
  commit id is the key that means "the same push".
- The end-to-end paper explains why: duplicates "look like different messages to the communication system, so it
  cannot suppress them; suppression must be accomplished by the application itself"
  ([End-to-End Arguments](https://web.mit.edu/Saltzer/www/publications/endtoend/endtoend.pdf)). So the key belongs to
  the input's author, who knows what "same" means.

### Outbox and inbox

- The outbox stores the message in the same transaction as the state change, and a relay sends it later. The relay
  "might publish a message more than once", so the consumer "must be idempotent" and may track "the IDs of the messages
  that it has already processed"
  ([Transactional outbox](https://microservices.io/patterns/data/transactional-outbox.html)). The consumer side records
  processed ids in a table keyed by subscriber and message id, and a failed insert means a duplicate
  ([Idempotent consumer](https://microservices.io/patterns/communication-style/idempotent-consumer.html)).
- Our child's output stream is the outbox: it is written with the step. The Ledger's entry-id rule is the processed-id
  table: same id and body keeps nothing new. We need no new table. I found no primary page that names an "inbox
  pattern" apart from the idempotent consumer, so I treat them as one.

### Erlang mailboxes

- One ordering promise only: "if A sends a signal S1 to B, and later sends signal S2 to B, S1 is guaranteed not to
  arrive after S2. Note that S1 may or may not have been lost" ([Erlang, processes](https://www.erlang.org/doc/system/ref_man_processes.html)).
  Time to arrive is "unspecified but positive". Program's Send is stronger (it is on the Ledger) and keeps the same
  per-sender order.
- Selective receive scans the queue; the efficiency guide says it is "very expensive for processes with long message
  queues" and has a trick for a reference made just before the wait
  ([efficiency guide](https://www.erlang.org/doc/system/eff_guide_processes.html)). Unmatched messages stay. Our flow
  would be that process with long queues, so it takes everything in order.

### Level versus edge: Lustre, Pure Data, Kubernetes

- Lustre separates the held level (`current`) from the event (`edge`). Pure Data separates hot (acts) from cold
  (stores, newest wins). Kubernetes says be level-based and treat edges as "just an optimization". Three fields, one
  lesson: a level can be sampled and a missed sample is harmless, an event cannot.
- The Kubernetes rule explains the bug. Our routes are edges (enter `green`) on top of a level transport (newest wins).
  Either make the route level based (react to the state now) or make the transport carry the edges. A verdict starts a
  merge, which is not a thing to redo from "the state now", so we carry the edges.
- `Stream.changes` over a level stream is the same trap in code (lesson 6).

### Temporal, Restate, Cloudflare and Akka

- Temporal: signals are processed in order received. The server dedups client retries by request id. Signal dedup
  across runs is the workflow's job. Updates dedup by Update ID, but "per Workflow run"
  ([handling messages](https://github.com/temporalio/documentation/blob/main/docs/encyclopedia/workflow-message-passing/handling-messages.mdx)).
  Its Workflow Streams are the closest match to our design: an "offset-addressed" log, each batch keyed
  `(publisher_id, sequence)` and landing "at most once", subscribers keep their own offset, and "Subscribers that
  handle an item and crash before persisting their next offset reprocess that item"
  ([Workflow Streams](https://github.com/temporalio/documentation/blob/main/docs/encyclopedia/workflow-message-passing/workflow-streams.mdx)).
  It also surfaces events of failed activity attempts, so a consumer sees output of attempts that did not count.
  Our reading: an `answer` must name its attempt.
- Restate: a virtual object runs handlers one at a time per key, with state "atomically committed with the handler
  execution" ([services](https://github.com/restatedev/documentation/blob/main/docs/concepts/services.mdx)). That is our
  confirmed step. Its awakeable gives the first completion to the waiter, as in [effect-workflow](effect-workflow.md).
- Cloudflare, our runner's home: an alarm has "guaranteed at-least-once execution" with "up to 6 retries", and "In rare
  cases, alarms may fire more than once", so handlers must be idempotent
  ([alarms](https://developers.cloudflare.com/durable-objects/api/alarms/),
  [rules](https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/)). Output gates
  "hold outgoing network messages ... until pending storage writes complete", so no one hears "ok" about unsaved data.
  A wake can therefore run twice and must find its work already confirmed.
- Akka: its producer controller numbers messages and the consumer confirms each. Without a crash that is "without loss
  or duplicates"; with a durable queue and a crash it is "at-least-once"
  ([reliable delivery](https://doc.akka.io/libraries/akka-core/current/typed/reliable-delivery.html)).

## Proposals for our language

### P1. The delivery rule for routes (placeholder spelling: none, it is runtime)

- A parent that asks to hear a child's outputs (0121's start option) gets a **cursor** for that child, a revision of
  the child's output stream, kept in the parent's States.
- The child's runner appends each output as it does today (`outputs/<name>`, id `end:<delivery id>`). It then rings a
  **doorbell**: one message to the parent, no value, newest wins, so rings merge. The child never waits.
- On a ring the parent's step reads a page after the cursor, routes each entry in order, and saves the new cursor in
  the same confirmed step. A route fires once per `(route, revision)`. That memory is part of the round memory in
  flow-gates.
- The cursor starts at the stream head when the flow first takes the child. Open: the first contact case (lesson 12).
- Reserved answers join the same order. The runtime's `down` is acted on only after the child's stream is read to the
  head it had when the child ended.

**Agrees with** [flow-line-prior-art](flow-line-prior-art.md), lesson 3 ("routes fire on new answers, not on re-read
values; a move fires once per number and is journaled"), and uses the revision as that number. **Agrees with**
[flow-gates](flow-gates.md): its gate keeps "newest answer per step per round", which is a fold over this stream, and
its late rule needs no change. **Conflicts with** the letter of 0121 ("the newest replaces one not yet taken", "a piped
value is the writer's current state, not an event"). The goals hold (the child never waits, nothing queues in the
parent's inbox), but a value that drives a move is now an event. That needs the owner's ruling, and a short note in
0121's Consequences.

It also settles the flow-gates bug, where two `changes` routes after an AND split are a multi-merge. With newest wins one
reviewer's notes were lost. With every value both arrive, so the bug is visible instead of hidden. flow-gates'
remedy (a gate that carries all notes in one message) is still needed.

### P2. Mark each output case as an answer or progress (placeholder)

```
outputs: status: { running: progress, green: answer { push, run }, red: answer { push, run, failed } }
```

- An `answer` is routed every time. It must carry the field that says what it is about (flow-gates' round key) and,
  for a step that can run again, an attempt or run field. The checker enforces both.
- A `progress` is newest wins. A route on it is a checker warning (`flow/route-on-progress`, placeholder), since the
  route can miss values.
- An unmarked case is an answer. This answers the open question in 3494, "which output cases are answers a route must
  handle, and which are progress": the program marks them, and a route that ignores an answer is the existing
  exhaustiveness error, unless the answer is marked droppable (flow-line-prior-art, lesson 1).
- Retention can follow the mark: a level may be compacted to its last value per key, an answer is kept.

**Conflicts with** nothing written; it extends the declaration in the Entity-shaped `Program.make`. Sure about 60%: the
line deciding instead of the program is the other path, and it fails the "independent authors" bar, since a route
author cannot know what a step's author meant.

### P3. The repeat guard (placeholder: `key` on an input)

```
inputs: check: { fields: { push, attempt }, key: [push, attempt] }
```

- The input names its key fields. The inbox entry id is `<tag>:<hash of key fields>` under the receiver's name, so
  two senders, a redelivered webhook and a restarted flow all land on one entry.
- Same key and same body: keep nothing new, answer as the first time (the Ledger's rule today). Same key and another
  body: refuse with a typed `key_conflict`, shown to the sender and in the trace.
- The guard lives as long as the inbox stream. No clock, no window.
- Three keys, each at its own door. At the edge, a connector keys on the source's own id (a webhook's delivery id). At
  the input, the author keys on what "the same" means (the commit id, plus the attempt when a rerun is meant). For a
  send the flow makes, the flow builds the key from its run, the route and the source revision, so a restart resends
  the same key and a deliberate rerun is a new revision and a new key.
- No key declared: the id stays what it is today (sender step and use number). That protects only against the same step
  running again. The checker says so (P5).

**Agrees with** [effect-workflow](effect-workflow.md), lesson 1 (a declared key on an input), and answers its open
question: refuse on a different body, like the Ledger and Stripe, rather than keep the first and ignore it like Effect.
Its other open part, whether the key needs the start id when a name restarts, stays open.

### P4. What the runtime must promise

Each line says what is already true and what is new. Wording is placeholder.

1. **A send that returned is saved.** The ack waits for the write (Cloudflare's output gate). True today on the Ledger.
2. **The same entry id and body is kept once.** True today (`kalfa/ledger/GLOSSARY.md`, Entry id).
3. **One sender's messages to one name arrive in order.** True today (Program's Send). Across senders there is one
   order, the Ledger's, fixed once written (Temporal's stream says the same). No one controls it.
4. **A confirmed step never runs twice,** and a step cut off runs again with the same delivery id. True today.
5. **A tool use carries a key that is the same on every run.** True today. Outside work must honor the key or be
   idempotent: Flink's "transactional (or idempotent)" sink.
6. **A parent hears every answer of a child, once in its States.** New: P1.
7. **A lost range is an answer, never a silent skip.** New: reserved `gap` beside `down`, `timeout`, `error`, `limit`
   from [flow-types](flow-types.md).
8. **A wake promises nothing.** True for the Ledger hint, new for the doorbell. The flow must read, not trust.
9. **Nothing is called exactly once.** Delivery is at least once and effects are made once by keys. A key-less
   effect can repeat after a crash, and the docs say so.

### P5. Checker rules (placeholder codes, in `@kalfa/diagnostics` shape: code, severity, message, place, hint)

- `flow/repeat-unkeyed` (warning): a route can fire twice for one subject (it sits on a cycle, or its source step can
  run again) and the target input has no key. Hint: "add a key to `m.merge`, such as `[push]`".
- `flow/answer-without-subject` (error): an `answer` case has no field the flow can use as a round or subject key.
- `flow/route-on-progress` (warning): a route reads a `progress` case.
- `flow/key-not-in-route` (error): the route's field map does not fill every field of the target's key.

### Worked trace (it must be able to break the idea)

Line: `b.pushed -> c.check`, `c.green -> m.merge`, `c.red -> b.fix`. `check` keys on `[push, attempt]`, `merge` keys on
`[push]`, `green` is an answer carrying `{ push, attempt }`, `running` is progress. The flow's cursor on `c` is 40.

| Step | What happens | Result |
| --- | --- | --- |
| 1 | The webhook for push `p1` arrives twice, same delivery id (a GitHub redelivery) | Connector keys on the delivery id: one `pushed`. Even if it did not, `check` keys on `[p1, 1]`: one run. |
| 2 | `c` finishes attempt 1, appends revision 41: `green{p1, 1}` | Doorbell rings. |
| 3 | A rerun is sent: `check{p1, 2}`, a new key. `c` runs, appends 42: `running{2}` before the flow woke | Rings merge into one. Today's newest wins would show the flow only 42. |
| 4 | Flow wakes at cursor 40. Reads 41 and 42. 41 is `green`: route fires, sends `merge{p1}` as entry `merge:p1`. 42 is progress: no route. Cursor 42 | One confirmed step. Nothing missed. |
| 5 | Crash before the step is confirmed | Next life reruns the step from cursor 40. The send has the same id and body: the Ledger keeps nothing new. |
| 6 | Attempt 2 ends: 43 `green{p1, 2}`. Route fires again | `merge{p1}` has the same key and body: no second merge. If `merge` had no key it would run twice, and the checker already warned (`flow/repeat-unkeyed`). |
| 7 | Awkward: the route also maps `attempt` into `merge`'s body | Same key `p1`, another body: refused `key_conflict`. The fix is the field map, which the checker's full map makes visible. |
| 8 | Awkward: an operator truncates `c`'s stream to revision 50 while the flow's cursor is 42 | Flow hears `gap` (a reserved answer) and a route can take it. It never jumps ahead quietly. |
| 9 | Awkward: attempt 1's `green` is stale because a newer push arrived | Delivery does not judge this. The round rule in flow-gates does: an answer naming a closed round is late. |

What the trace shows: the two defenses are separate. The cursor makes sure no answer is lost. The key makes sure an
effect happens once. Row 6 is the case that breaks "just dedup the message": the second `green` is a real new answer.

### Open questions for the owner

- Rule on the letter of 0121: a parent hears an answer through a cursor and a doorbell, not "newest replaces". Yes or
  no? (Needs a ruling, since it changes a decision.)
- Do the program's output cases carry the `answer` or `progress` mark, or does the line say it?
- Same key and another body: refuse (leaning) or keep the first?
- Does the key need the start id when a name restarts?
- First contact with a running child: fire the answers already on its stream, or only newer ones?

## What this cannot tell us

- Nothing here ran. No run, no benchmark, no test of the Ledger with a keyed inbox id. The trace is a paper trace.
- Whether the Ledger can read two children's streams in one global order (its Position) for a gate that waits on two
  children was not checked. The trace uses one child.
- A busy child with many `progress` entries makes the flow read and skip them. I did not size that cost. Compaction by
  mark and a wake only for answers are ideas, not checked.
- The input key and the cursor interact with the Ledger's admission, quotas and live-name check. Not read in code.
- Which fields make "the same push" is the input author's call. No source can say it for us.
- I did not read Kafka's transaction coordinator, Flink's two-phase-commit sink, Temporal's server dedup tables or
  Restate's journal format. I describe their documented behavior only.

## Sources read through a summarizing fetch, or not read whole

- The Kafka documentation page, the KIP-98 text and Flink's stable docs page were first fetched through a tool that
  summarizes. I then read raw source or the page text for every claim above: Kafka's `design.md`, the KIP-98 page text,
  and Flink's `fault_tolerance.md`. No claim rests on a summary.
- The Dataflow Model paper, the Flink snapshot paper, the end-to-end paper and the Lustre paper were read as extracted
  PDF text. I read the parts on triggers and refinement modes, duplicates and sequence numbers, duplicate suppression,
  and the `EDGE` node. I did not read the proofs or the evaluation sections.
- The Erlang pages were read as stripped page text, only the signal, receive and efficiency sections.
- Kubernetes: API concepts (watch and `410 Gone`), the principles page and the API conventions were read for the
  cited parts only.
- Temporal and Restate: the docs repository sources named above, not every SDK page. Restate's exactly-once framing
  beyond idempotency keys and virtual objects was not read.
- Cloudflare: the alarms, automatic retries and rules pages, not the input gate source.
- Not found: a primary "inbox pattern" page distinct from the idempotent consumer, and a primary page on SQS FIFO
  deduplication (the AWS source path I tried returned 404, so SQS is left out).

## Sources

- Kafka: [design](https://github.com/apache/kafka/blob/trunk/docs/design/design.md) (Consumer Position, Message
  Delivery Semantics, Log Compaction),
  [KIP-98](https://cwiki.apache.org/confluence/display/KAFKA/KIP-98+-+Exactly+Once+Delivery+and+Transactional+Messaging).
- Flink: [fault tolerance](https://github.com/apache/flink/blob/master/docs/content/docs/learn-flink/fault_tolerance.md),
  [Lightweight Asynchronous Snapshots for Distributed Dataflows](https://arxiv.org/abs/1506.08603).
- [The Dataflow Model](https://www.vldb.org/pvldb/vol8/p1792-Akidau.pdf).
- [Stripe, idempotent requests](https://docs.stripe.com/api/idempotent_requests).
- [End-to-End Arguments in System Design](https://web.mit.edu/Saltzer/www/publications/endtoend/endtoend.pdf).
- [Transactional outbox](https://microservices.io/patterns/data/transactional-outbox.html),
  [Idempotent consumer](https://microservices.io/patterns/communication-style/idempotent-consumer.html).
- Erlang: [processes and signals](https://www.erlang.org/doc/system/ref_man_processes.html),
  [expressions (receive)](https://www.erlang.org/doc/system/expressions.html),
  [efficiency guide, processes](https://www.erlang.org/doc/system/eff_guide_processes.html).
- [Lustre, the synchronous dataflow programming language](https://homepage.cs.uiowa.edu/~tinelli/classes/181/Fall20/Papers/Halb91.pdf),
  [Pd theory of operation](http://msp.ucsd.edu/Pd_documentation/2.theory.of.operation.htm).
- Kubernetes: [API concepts](https://kubernetes.io/docs/reference/using-api/api-concepts/),
  [principles](https://github.com/kubernetes/design-proposals-archive/blob/main/architecture/principles.md),
  [API conventions](https://github.com/kubernetes/community/blob/master/contributors/devel/sig-architecture/api-conventions.md).
- Temporal docs sources: [handling messages](https://github.com/temporalio/documentation/blob/main/docs/encyclopedia/workflow-message-passing/handling-messages.mdx),
  [Workflow Streams](https://github.com/temporalio/documentation/blob/main/docs/encyclopedia/workflow-message-passing/workflow-streams.mdx),
  [signal with start](https://github.com/temporalio/documentation/blob/main/docs/design-patterns/signal-with-start.mdx).
- Restate docs sources: [invocations](https://github.com/restatedev/documentation/blob/main/docs/concepts/invocations.mdx),
  [services](https://github.com/restatedev/documentation/blob/main/docs/concepts/services.mdx).
- Cloudflare: [alarms](https://developers.cloudflare.com/durable-objects/api/alarms/),
  [automatic retries](https://developers.cloudflare.com/durable-objects/best-practices/automatic-retries/),
  [rules of Durable Objects](https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/).
- [Akka, reliable delivery](https://doc.akka.io/libraries/akka-core/current/typed/reliable-delivery.html).
- [NATS JetStream model deep dive](https://github.com/nats-io/nats.docs/blob/master/using-nats/jetstream/model_deep_dive.md).
- [GitHub, best practices for using webhooks](https://docs.github.com/en/webhooks/using-webhooks/best-practices-for-using-webhooks).
- This repo: [`kalfa/program/GLOSSARY.md`](../../kalfa/program/GLOSSARY.md),
  [`kalfa/ledger/GLOSSARY.md`](../../kalfa/ledger/GLOSSARY.md),
  [0121](../decisions/0121-flow-replaces-the-runtime-pipe.md), and the settled notes on
  [3494](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431). Earlier files in this folder:
  [effect-workflow](effect-workflow.md), [flow-gates](flow-gates.md), [flow-line-prior-art](flow-line-prior-art.md),
  [flow-types](flow-types.md).
