---
summary: Whether a program's published declaration must say, case by case, which outputs are answers (each one matters) and which are progress (newest wins), what to do when the author says nothing, and whether an Effect program can infer the marks from its State's default, from AsyncAPI, CloudEvents, Kubernetes, OpenTelemetry, Akka, Erlang, Pure Data, Kafka, MQTT, ROS 2, GraphQL, tokio and Effect, with a trace of marks changing under saved flows.
---

# Event or level: how a declaration says which outputs must be heard

Question: a program publishes a declaration (JSON). Its outputs are unions of cases. A route on a case such as
`green` must not miss a value. A case such as `running` may be skipped. Where does that difference live, and what
happens when the author says nothing? Three candidate defaults: (A) the declaration lists the answers and has no
default, (B) an unmarked case is an answer (safe, noisy), (C) an unmarked case is progress. A fourth path: (D) infer
the list from the State's default value, as the compose test suggests.

Read on 2026-12-08. Every source below was read as raw text (spec and docs repositories, source files, an HTML page
stripped to text, one PDF through `pdftotext`). I used no summarizing fetch. The last section lists what I did not
read. A line marked "my reading" is mine, not the source's. Every new spelling is a placeholder. Earlier files in this
folder are named where this one agrees or conflicts.

## The answer

**Make the mark required, per case, at the author's door. Treat a missing mark as "answer" at the reader's door.
Never infer the mark from the State's default.** About 75% sure of the rule, 80% sure that inference must not be the
rule, 40% sure of every spelling.

- **Every case of a tagged-union output carries one word, `answer` or `progress`** (placeholders). A new case cannot be
  added without choosing. A plain output (a count, a list) has no cases to route on, so it is a level by its shape and
  needs no word.
- **The author's door refuses an unmarked case.** The TypeScript builder makes it a type error. The publish check, which
  every host language runs, makes it an error. The error lands on the one person who can fix it.
- **The reader's door never drops it.** A consumer that loads hand-written JSON with an unmarked case treats the case
  as an answer, never as progress, and warns once per declaration. Nothing is lost. The noise is one warning, not one
  per route.
- **The mark is a promise about skipping, not a fact about the value.** `progress` means "a reader may miss this one and
  nothing breaks". That is the Kubernetes rule, and it is also what a log compaction setting means in Kafka. Every
  output is still written to the stream, so a dashboard can take the newest value of anything.
- **Inference is a hint, never a rule.** Of the 9 programs in the compose test, "every case except the State's
  starting case" was right for the 5 TypeScript ones and wrong for the 4 Python ones, which have no start. All 9 have
  exactly one progress case, so the test cannot say what happens with two. A refactor that changes a default would
  silently change a published contract.

**What it costs.** This sits on top of flow-delivery's D3 (the mark in the declaration, about 100 lines, 4 agent hours).
The extra is about 4 files and 220 lines with tests: the required-mark rule in the builder and the publish check (60),
the reader fallback and its one warning (40), a builder hint that prints the guessed marks (40), three checker rules
(40), tests (40 or more). About 5 to 7 agent hours. These are estimates, sized against the numbers in
[flow-ledgercursor](flow-ledgercursor.md), not measured.

**What it does to the open decision.** Owner decision 3 ("declaration lists which cases are answers, no default": yes,
75% in [flow-language-index](flow-language-index.md)) holds, with one correction: "lists the answers" must mean "marks
every case", or an unlisted case becomes progress by omission and the rule is C in disguise. Contradiction C1 (the
compose test says list, flow-delivery P2 says unmarked is an answer) goes away: both are right, at different doors.

## Top lessons, ranked

1. **Steal: the author must choose, because the API has no unmarked form.** An OpenTelemetry instrument is made by
   `CreateCounter`, `CreateGauge` or `CreateUpDownCounter`. There is no plain "instrument", so "what if the author said
   nothing" cannot happen. The kind then fixes the default aggregation: counters and up-down counters sum, gauges keep
   the last value
   ([Metrics API](https://github.com/open-telemetry/opentelemetry-specification/blob/main/specification/metrics/api.md),
   [SDK, Default Aggregation](https://github.com/open-telemetry/opentelemetry-specification/blob/main/specification/metrics/sdk.md)).
   tokio's `watch` and `mpsc` are the same move: two constructors, no neutral one
   ([watch](https://github.com/tokio-rs/tokio/blob/master/tokio/src/sync/watch.rs),
   [mpsc](https://github.com/tokio-rs/tokio/blob/master/tokio/src/sync/mpsc/mod.rs)). Akka makes you pick
   `EventSourcedBehavior` or `DurableStateBehavior`
   ([Durable State](https://doc.akka.io/libraries/akka-core/current/typed/durable-state/persistence.html)).
2. **Steal: across message systems, "every value" is the default and "newest wins" is opt-in.** Kafka's cleanup policy
   defaults to `delete`, and `compact` is a per-topic choice that needs a key
   ([TopicConfig](https://github.com/apache/kafka/blob/trunk/clients/src/main/java/org/apache/kafka/common/config/TopicConfig.java),
   [design, Log Compaction](https://github.com/apache/kafka/blob/trunk/docs/design/design.md)). An MQTT message is not
   retained unless its RETAIN flag is 1
   ([MQTT 5.0, 3.3.1.3](https://docs.oasis-open.org/mqtt/mqtt/v5.0/os/mqtt-v5.0-os.html)). A ROS 2 topic is `volatile`
   by default, with `transient local` as the opt-in that gives a late joiner the last sample
   ([ROS 2 QoS](https://docs.ros.org/en/jazzy/Concepts/Intermediate/About-Quality-of-Service-Settings.html)).
   CloudEvents calls everything an event, a "statement of fact"
   ([spec](https://github.com/cloudevents/spec/blob/main/cloudevents/spec.md)). So at the reader's door, "answer"
   (every value) is the safe fallback and matches the whole field.
3. **Steal: the opt-in to "newest wins" asks for something in return.** Kafka compaction needs a key per record. A
   tokio `watch` channel "is created with an initial value". MQTT retain replaces per topic. A gauge must be
   non-additive, or you use an up-down counter. For us the price is: a `progress` case carries the whole level, never a
   change. OpenTelemetry says the same thing with temporality: a cumulative sum survives a lost report, a delta does not
   ([data model, Sums](https://github.com/open-telemetry/opentelemetry-specification/blob/main/specification/metrics/data-model.md)).
   `spent` is a total, not "plus 3".
4. **Steal: Kubernetes keeps two shapes for two readers.** Status conditions are levels: "the system must operate
   correctly ... regardless of how many intermediate state updates may have been missed. Edge-triggered behavior must be
   just an optimization"
   ([principles](https://github.com/kubernetes/design-proposals-archive/blob/main/architecture/principles.md)). The
   Event type is the other kind: it "should be treated as informative, best-effort, supplemental data" and has "limited
   retention"
   ([core/v1 Event](https://github.com/kubernetes/api/blob/master/core/v1/types.go)). Kubernetes made the level the main
   channel and the event the extra. Our flow is the opposite (my reading): a route is an edge, so the answer is the
   main channel and the level is the extra. Same two shapes, other default.
5. **Steal: a missing value gets a third, neutral reading, never a quiet default.** In Kubernetes, "the absence of a
   condition `status` should be interpreted the same as `Unknown`"
   ([API conventions, Typical status properties](https://github.com/kubernetes/community/blob/master/contributors/devel/sig-architecture/api-conventions.md)).
   Protobuf is the counter-example: a closed enum puts an unknown value in the unknown set and the accessor "will
   return the enum's default value"
   ([Enum behavior](https://protobuf.dev/programming-guides/enum/)), and a field without explicit presence cannot tell
   "set to zero" from "never set"
   ([field presence](https://github.com/protocolbuffers/protobuf/blob/main/docs/field_presence.md)). A mark must have
   explicit presence: "unmarked" is its own state the checker can see.
6. **Avoid: a feed of the newest value that looks like a feed of every value.** Akka's durable-state change feed only
   promises "eventually, the most recent change for each object will be emitted. In particular, multiple updates to a
   given object in quick succession are likely to be skipped"
   ([Projection, Changes from Durable State](https://doc.akka.io/libraries/akka-projection/current/durable-state.html)).
   The fix there is to store "change events" next to the state and read those, where "all individual change events are
   received by the consumer, not only the latest". That is our CI-green-then-rerun bug, and the cost is named: write
   both. Our answers stream already pays that cost.
7. **Steal: a level is a fold of events, so the stream can always serve both.** `stepper :: a -> Event a -> Behavior a`
   turns an initial value plus a stream of events into a time-varying value
   ([Push-Pull Functional Reactive Programming](http://conal.net/papers/push-pull-frp/push-pull-frp.pdf), section 2.3).
   Effect's `SubscriptionRef` is that fold: a `PubSub` with `replay: 1` and an initial value
   ([source](https://github.com/Effect-TS/effect-smol/blob/main/packages/effect/src/SubscriptionRef.ts)). Going back,
   from a level to events, loses what was skipped. So the mark cannot be "what the value is". It is "may a reader skip
   entries", and every entry stays on the stream.
8. **Avoid: finding an edge in a level by comparing neighbors.** Erlang's `gen_statem` only does a state change when
   `NextState =/= State`, and state enter calls fire on that change
   ([gen_statem](https://www.erlang.org/doc/apps/stdlib/gen_statem.html)). A second `green` in the same case is no
   change. This is the `Stream.changes` trap from [flow-delivery](flow-delivery.md) lesson 6 again. An answer must carry
   what makes it new (the push and the run), or it can only be a level.
9. **Steal: the receiver may also choose, per link.** Pure Data's hot and cold inlets are a property of the receiving
   side: the leftmost inlet acts, a cold inlet "merely stores the value for the next time"
   ([theory of operation](http://msp.ucsd.edu/Pd_documentation/2.theory.of.operation.htm)). MQTT 5 lets the subscriber
   choose, with Retain Handling, whether it gets the retained message on subscribe (section 3.8.3.1 of the MQTT spec,
   same link as lesson 2). That is the first-contact question in flow-delivery lesson 12, and the primary answer is "the
   hearer chooses". Open for us: a cold input.
10. **Avoid: leaving the interface silent and the transport to decide.** GraphQL defines the source and response
    streams and says: "There are intentionally no specifications for message acknowledgement, buffering, resend
    requests, or any other quality of service (QoS) details"
    ([spec, Subscription](https://github.com/graphql/graphql-spec/blob/main/spec/Section%206%20--%20Execution.md)).
    AsyncAPI's core says a message "can support multiple interaction patterns such as event, command, request, or
    response" and has no field for it; compaction lives in the Kafka binding and retain in the MQTT binding
    ([AsyncAPI 3.1.0](https://github.com/asyncapi/spec/blob/master/spec/asyncapi.md),
    [Kafka binding](https://github.com/asyncapi/bindings/blob/master/kafka/README.md),
    [MQTT binding](https://github.com/asyncapi/bindings/blob/master/mqtt/README.md)). Two independent authors get two
    meanings. For a language whose bar is independent authors, the mark belongs in the portable declaration.
11. **Open: a mark can be wrong, and no rule catches it.** Kubernetes warns that "once defined, the meaning of a
    Condition can not be changed arbitrarily - it becomes part of the API"
    ([API conventions](https://github.com/kubernetes/community/blob/master/contributors/devel/sig-architecture/api-conventions.md)),
    and it deprecated `phase` because "adding new enum values breaks backward compatibility". A producer that marks a
    real answer `progress` makes a quiet loss only the reader who routes it will see (trace row 5). We can show the
    marks on the card and warn on a route to a progress case. We cannot prove a mark right.

## What each source area says

### AsyncAPI

- The core spec has no event or state field. A message "may support multiple interaction patterns such as event,
  command, request, or response" ([3.1.0, Message](https://github.com/asyncapi/spec/blob/master/spec/asyncapi.md)). An
  operation has `action: send | receive`, which says who sends, not what kind of value it is.
- Message traits copy any message field except `payload` and `traits`. A trait could carry a kind, but none is defined.
- Protocol bindings hold the real semantics. Kafka: `topicConfiguration.cleanup.policy` may be `delete` and/or
  `compact`, optional. MQTT: an operation binding has `retain` (boolean, Publish side). The binding page gives no default
  for either; the protocol does (lesson 2).
- My reading: AsyncAPI shows what happens with "say nothing" at spec level. The reader guesses, and tools guess
  differently. It is the cautionary tale for lesson 10.

### CloudEvents

- Everything is an occurrence expressed as an event, and "events represent facts" while "messages convey intent"
  ([primer](https://github.com/cloudevents/spec/blob/main/cloudevents/primer.md)). A state change is one of the things
  an occurrence can be. There is no level kind.
- `source` plus `id` identify an event and consumers "MAY assume that Events with identical `source` and `id` are
  duplicates" ([spec](https://github.com/cloudevents/spec/blob/main/cloudevents/spec.md)). The optional `sequence`
  extension gives a lexicographically ordered position, "RECOMMENDED as monotonically increasing and contiguous"
  ([sequence](https://github.com/cloudevents/spec/blob/main/cloudevents/extensions/sequence.md)). That is the same tool
  as our revision: an answer carries a position, so a reader can see a gap.
- `type` is producer-defined, and an incompatible change gets a new type name. Same rule as
  [flow-types](flow-types.md) (c) 4.

### Kubernetes

- Level-based by rule: the system drives toward the latest `spec` "regardless of previous versions", and "is level-based
  rather than edge-triggered, and should assume an Open World" (API conventions, Spec and Status; Typical status
  properties).
- Conditions: `type`, `status` (True, False, Unknown), `observedGeneration`, `lastTransitionTime`, `reason`, `message`.
  `observedGeneration` is the part to steal (my reading): a level that says which input it answers can be told stale
  without a clock. Our `progress` case should say which push or run it is about, and the checker can ask for that field.
- Conditions "are observations and not, themselves, state machines". `phase`, an enum state machine, is deprecated.
- Events: "complementary to status information", with repeats accumulated "in the client, especially for frequent
  events, to reduce data volume, load on the system, and noise exposed to users" (API conventions, Events). Read next to
  lesson 4: noise control is a producer duty, which is a reason to let the producer mark noisy cases `progress`.
- Watch is level plus edge on the wire: list, then watch from the last `resourceVersion` "without missing any events",
  `410 Gone` when the history is gone, and `BOOKMARK` events that mark progress
  ([API concepts](https://github.com/kubernetes/website/blob/main/content/en/docs/reference/using-api/api-concepts.md)).
  Each watch event carries the whole object, so a missed one is repaired by the next. That is the property a
  `progress` case must have.

### OpenTelemetry metrics

- Instruments: Counter (non-negative increments), UpDownCounter (increments and decrements), Gauge ("non-additive
  value(s)"), each also in an asynchronous form that reads on demand
  ([API](https://github.com/open-telemetry/opentelemetry-specification/blob/main/specification/metrics/api.md)).
- The data model: a gauge point "represents the last-sampled event for a given time window", and "only the last value is
  reported". A sum has an aggregation temporality, delta or cumulative
  ([data model](https://github.com/open-telemetry/opentelemetry-specification/blob/main/specification/metrics/data-model.md)).
- The SDK maps kind to aggregation: Counter, UpDownCounter and their async forms to Sum, Gauge and async Gauge to Last
  Value. The author never states an aggregation. The kind is the only thing the author says.
- Lessons: a required kind (lesson 1); cumulative values survive loss (lesson 3). Not our case: OpenTelemetry has no
  "every value must be seen" kind. Every instrument is lossy by design, since a metric is a summary.

### Akka Persistence

- Two styles, chosen by class. Event sourcing stores "only the events that are persisted", state is rebuilt by replay.
  Durable state stores "the latest state" and "we don't have access to any of the history of changes"
  ([Event Sourcing](https://doc.akka.io/libraries/akka-core/current/typed/persistence.html),
  [Durable State](https://doc.akka.io/libraries/akka-core/current/typed/durable-state/persistence.html)).
- The durable-state change feed is the cautionary tale in lesson 6. The fix, "change events" stored beside the state, costs
  "the events must be stored in addition to the latest state".
- My reading: this is the field's clearest proof that "a level that readers treat as events" loses answers, and that
  the repair is to keep both.

### Erlang: gen_statem and gen_event

- `gen_statem` has one input kind. External events are `call`, `cast`, `info`; internal ones are `timeout` and
  `internal`. All are queued, none is dropped, and a state change happens only when the next state differs. State is
  separate from events. There is no mark: every input is an event and the "level" is the state variable
  ([gen_statem](https://www.erlang.org/doc/apps/stdlib/gen_statem.html)).
- `gen_event` is a manager with handlers. `notify/2` is asynchronous and calls `handle_event/2` on each installed
  handler ([gen_event](https://www.erlang.org/doc/apps/stdlib/gen_event.html)). There is no level kind either.
- Lesson: the most mature actor tooling answers "say nothing" with "every message is an event". Level is a thing you
  build in State (lesson 7).

### Pure Data, FRP, tokio, Effect

- Pd: hot inlet acts, cold inlet stores. The kind is a property of the inlet, fixed by the object class.
- FRP: behaviors (time-varying values) and events (streams of timed values) are two separate types, tied by `stepper`.
- tokio: `watch` keeps only the last value, "Each Receiver independently tracks the last value seen", and `changed()`
  "is ready when a new, unseen value is sent". `wait_for` "may skip some updates". That is the cursor and the doorbell
  of flow-delivery P1, but for a level.
- Effect: `SubscriptionRef` is a `PubSub` with `replay: 1`. The knob that turns an event channel into a level channel is
  one number.
- Lesson: when the type system carries the kind, nobody has to remember a mark. Our declaration is data, so the mark has
  to be a field the checker enforces (proposal P1).

### Kafka, MQTT, ROS 2 (retention and late joiners)

- Kafka compaction "retain[s] at least the last known value for each message key". A consumer "that stays caught-up to
  within the head of the log will see every message", and one that starts from the beginning sees "at least the final
  state of all records". So compaction only affects the tail ([design](https://github.com/apache/kafka/blob/trunk/docs/design/design.md)).
  It fits the cursor design: a `progress` entry may be compacted only past every hearer's cursor.
- A tombstone is a null payload with a key: "delete this level". Our `progress` needs no tombstone, since a process
  ending is its own `down` answer.
- MQTT: RETAIN set means the broker "MUST replace any existing retained message for this topic". Zero-byte payload
  removes it. Default flag 0 means "MUST NOT store". The subscriber's Retain Handling option decides if it gets it.
- ROS 2: History (keep last N or keep all), Durability (volatile or transient local), Reliability (best effort or
  reliable). Default: keep last 10, reliable, volatile. Named profiles exist (such as sensor data) so one word picks a
  set of policies. If profiles differ, "it is possible that they will be incompatible, preventing the delivery of messages".
  Services must be volatile, or "service servers that re-start may receive outdated requests". An answer replayed to a
  late hearer is the same danger.
- Lesson: one word per case beats a bundle of settings (ROS 2 needs profiles because it grew six knobs), and the
  hearer's choice at first contact is a separate knob (open).

### GraphQL

- A subscription is a stream where "each event ... is the result of executing the operation's root selection set for
  each new event on an underlying source stream". Nothing is said about missed events, ordering across restarts or
  initial state (quote in lesson 10). Not found: a primary spec text for live queries; I looked only in the Execution
  section and found none.
- Lesson: avoid. This is what silence looks like at scale.

## Can an Effect program infer the list from its State's default?

What the code says. `State.make` takes a `defaultValue` for every state ("The value before the first write")
(`kalfa/program/src/State.ts` on the prototype branch). So having a default carries no information, because every
state has one. Only which case the default sits in can mean something.

What the compose test measured (README finding 8,
[link](https://github.com/kamp-us/tea-fabrika/blob/umut/prototype-program-entity/kalfa/program/prototype/compose/README.md);
table in `results.md`, "Which cases are answers: three rules"):

| Rule | Programs right | Why it missed |
| --- | --- | --- |
| `listed` (author writes the list) | 9 of 9 | none |
| `start` (every case but the start case) | 5 of 9 | the 4 Python programs have no start case, so their `running`, `counting`, `counting`, `sending` became answers |
| `every` (all cases) | 0 of 9 | each program has one progress case |

My reading of what that does and does not show:

1. It shows `start` works when a host has a default. It also shows it cannot be the rule, since a rule that 4 of 9 can't
   follow fails the "maybe other host languages" bar.
2. It cannot show the hard cases, because every one of the 9 programs has exactly one progress case, and it is the
   first one. I checked `friends/a.ts`, `friends/b.ts` and `friends/c.json`. Programs with `queued` then `running`
   would put `running` in the answers list.
3. A default is a runtime fact (what the process holds before its first write). An answer list is a published contract.
   Tying one to the other means a refactor of an initial value rewrites a contract. Trace row 6 shows it.
4. What works: use the guess to write the first draft. When a case has no mark, the builder's error carries a
   ready-to-paste fix: "mark `running` progress (it is the starting case), `green` and `red` answer". The author reads
   and accepts. The published JSON always lists marks explicitly, so a reader in another language never infers
   (the compose `publish` function already prints an explicit `answers` list this way).

So the compose test's remark is true and useful, as a hint. It is not a rule.

## Proposals for our language

Every spelling is a placeholder.

### P1. A required mark on each case of a tagged-union output

```
outputs: status: { running: progress, green: answer { push, run }, red: answer { push, run, failed } }
```

In published JSON, each case document gets an annotation (placeholder: `"kind": "answer"` or `"progress"`). JSON Schema
says unknown keywords "SHOULD be treated as annotations"
([Core, 4.3.1](https://json-schema.org/draft/2020-12/json-schema-core)), so a Python validator that does not know the
word ignores it and still validates.

- Plain (non-union) outputs need no mark. Nothing can enter a case there, so no route can read them.
- The rule is per case, not a list of answers. A list of answers makes "not listed" mean progress, which is C by omission.
- The publish check and the TypeScript builder refuse a union output with an unmarked case.
- An answer must carry the field that names what it answers (flow-gates' round key) and a run field when its step can
  run again. A progress case should carry the same fields, so a stale level is visible (Kubernetes
  `observedGeneration`). The checker asks, as a warning, for progress and as an error, for answer.

**Agrees with** [flow-delivery](flow-delivery.md) P2 (per-case mark, answer routed every time, progress newest wins).
**Conflicts with** the compose test's `answers: [...]` list on the output (`published.ts`), in letter only: its "listed"
result holds when every case is in one of two sets.

### P2. The reader's door: unmarked is an answer, once

A checker that loads a declaration with an unmarked case (hand-written JSON, a host that skipped the gate) treats the
case as `answer` and says once, per declaration:

```
warning program/case-unmarked at ci 1.1, status.flaky: no mark, so it is routed as an answer
  hint: the author of ci should mark it `answer` or `progress`
```

- It is never `progress`. Reason: lessons 2 and 5, and trace row 4.
- An unmarked case that no route takes is a warning at most, never the error a marked answer gets (C16 in
  [flow-language-index](flow-language-index.md) leaves the marked case open; [flow-line-prior-art](flow-line-prior-art.md)
  lesson 1 says an unrouted answer is a compile error unless droppable). The reader can't fix the producer, so the producer's mistake must not stop the consumer.

**Agrees with** flow-delivery ("an unmarked case is an answer") for readers and **conflicts with** it for authors, who
now cannot publish an unmarked case.

### P3. Inference only as a hint

When the builder or the publish check finds an unmarked case, its message guesses: the case the State starts in is
`progress`, the other cases are `answer`. The author must write the marks. The guess never enters the published JSON on
its own. A lint `program/start-is-answer` (warning) fires when the starting case is marked `answer`, since a program
that starts in an answer is rare and probably a slip. That also guards trace row 6.

**Agrees with** the compose README finding 8 ("an Effect program can still infer the list"), narrowed to a hint.

### P4. Evolution: what adding a case or changing a mark does

These extend the table in [flow-versioning](flow-versioning.md) and the rules in [flow-types](flow-types.md) (c).

| Change | Verdict | Why |
| --- | --- | --- |
| New case, marked `progress` | fits | no route needed (already in flow-versioning) |
| New case, marked `answer`, field closed | hold | a closed answer set needs a route; same as a new closed case |
| New case, marked `answer`, field `open` | fits, warn by name | `else` takes it |
| New case, no mark, read by P2 | same as `answer`, plus `program/case-unmarked` | never silent |
| `answer` becomes `progress` | hold if routed or reachable | a route can never fire again |
| `progress` becomes `answer` | hold | an answer lands with no route |
| Starting case changes, marks unchanged | fits | the contract did not move (P3) |
| A mark is read from the life that wrote the entry | rule | an old entry keeps its old mark, as flow-versioning P4 stamps answers by life |

New in this file: the unmarked rows, the starting-case row, and the last row. The others agree with flow-versioning.

### P5. Checker rules (placeholder codes, in `@kalfa/diagnostics` shape)

- `program/case-unmarked` (error at the author's door, warning at the reader's door).
- `program/start-is-answer` (warning): the starting case is marked `answer`.
- `flow/route-on-progress` (warning, from flow-delivery P5): a route reads a `progress` case, and says "this case may be
  skipped; the route can miss values".
- `flow/progress-not-answer` (error), already in the compose checker, when a route names a progress case as an answer
  target. Keep both only if the owner wants one rule to be an error and the other a warning. My reading: one rule is
  enough, an error, with a hint that names the declaration.

### Worked trace (it must be able to break the idea)

Saved flow F: `ci.check as c { green -> m.merge, red max 2 -> b.fix }`, checked against `ci` 1.0:
`status: running (progress), green { push, run } (answer), red { push, run, failed } (answer)`. The rows compare rule A
(P1 and P2), B (unmarked is an answer) and C (unmarked is progress).

| Row | What happens | A (P1 + P2) | B | C |
| --- | --- | --- | --- | --- |
| 1 | Push `p1`. `ci` writes `running`, then `green { p1, run 1 }`, then a rerun writes `running { run 2 }` before F wakes | F reads both: routes `green`, skips `running` | same | same |
| 2 | The `green` is marked `progress` by mistake | route `green -> m.merge` errors at check: "`green` is progress in `ci`" | n/a | n/a |
| 3 | `ci` 1.1 (TypeScript author) adds `flaky { push, run }` | the builder refuses an unmarked case. Author marks it `answer`. F is held at the next restart of `c`: "new closed answer `flaky`, no route" | same, but nobody forced the author to look | `flaky` is progress, F fits |
| 4 | Same change by a Python author who forgets the mark (hand-written JSON, no gate) | reader treats `flaky` as an answer, warns once, holds F | holds F, no hint to the author | **fits, silently.** A `flaky` run never reaches F. F waits for its own timeout. No error anywhere |
| 5 | The author marks `flaky` `progress` on purpose or by slip | fits. A reader who writes `flaky -> ...` gets an error that names the declaration. A reader who never wrote it learns nothing | same | same |
| 6 | The author gives the State a new default, `queued`, a new progress case, so `running` is no longer the starting case | marks unchanged, contract unchanged | n/a | n/a. Under inference (D): `running` turns into an answer, F holds, and the cause is a refactor |
| 7 | `ci` 1.2 marks `red` `progress`, because "red is just a status now" | hold: F's route `red -> b.fix` is routed and reachable | n/a | n/a |
| 8 | Push `p1` again after a fix: `green { p1, run 2 }` arrives while `green { p1, run 1 }` is unread | both are answers, kept on the stream, and F routes each by key. If `green` were `progress`, run 1 would be skipped, which is the original bug | n/a | n/a |
| 9 | F restarts with cursor 40 and the stream holds `green { p1, 1 }` at 41, `running { 2 }` at 42 | reads 41 and 42, routes 41 once | same | same |

What the trace shows. Row 4 is the case C cannot survive: a forgotten mark on a new case is invisible, in every saved
flow, with no one told. Row 5 is the case no rule survives. Row 6 is the case that kills inference as a rule. Row 8 is
why `green` must be an answer even though it looks like a status.

### P6. Try first, before building

A cheap check that belongs before code (estimate, not run): give 10 agents the one-page declaration sheet and 3 short
program descriptions each, and count unmarked, wrongly marked and over-marked cases. The test is whether authors mark
every case `answer` to be safe, which would turn rule A into rule B. Haiku-size agents, short prompts: about $0.10 to
$0.40 in all, one hour of harness work on the compose harness. If more than 3 in 10 declarations mark every case
`answer`, add a producer-side lint that names the starting case.

## Where this agrees and conflicts

- [flow-delivery](flow-delivery.md) P2: agrees on per-case marks and on safe reading. Changes: the author must mark
  (its "unmarked is an answer" becomes the reader's door), and the checker enforces it. Its estimate for the line
  deciding instead of the program stays rejected.
- compose README finding 8 and `published.ts`: agrees on "the declaration must list", narrows the Effect inference to a
  hint, and changes "listed" to "every case marked".
- [flow-line-prior-art](flow-line-prior-art.md) lesson 1: agrees. Its "unless droppable" is the consumer-side twin of
  the producer-side `progress`: one says "I may skip", the other says "I choose to ignore".
- [flow-types](flow-types.md) (c) 3 and 2: agrees. A new closed case is breaking, and the marked kind tells which.
  Adds: marks are part of the contract and are compared.
- [flow-versioning](flow-versioning.md): agrees on all four mark rows. Adds the unmarked and starting-case rows and the
  rule that a mark belongs to the life that wrote the entry.
- [flow-budgets](flow-budgets.md): agrees. `spent` as a plain number is a level by shape; if it becomes a union case it
  is marked `progress` and carries the total.
- [flow-ledgercursor](flow-ledgercursor.md): agrees. A `progress` entry may be compacted only past every hearer's cursor
  (Kafka's rule), and the wake can skip it.
- [flow-language-index](flow-language-index.md): settles C1 (the low-stakes "unmarked case default: none" line) in favor
  of "none at the author's door, answer at the reader's door". Owner decision 3 stands with the "marks every case"
  correction.

## Open questions for the owner

1. Marks on every case, refused at publish, answer at read: yes or no? (lean yes, 75%)
2. Unmarked and unrouted at the reader's door: warning only? (lean yes, 70%)
3. Are `answer` and `progress` the right words for a person learning in 15 minutes? Candidates: `answer` and `status`,
   `event` and `level`. (lean keep, 50%; goes to the trial)
4. Should a receiving input be able to say "newest only" (a cold input, Pd), for things like a budget top-up? (lean not
   in v1, 55%)
5. Should the hearer choose at first contact (MQTT Retain Handling), or is "start at the head" fixed? (lean fixed in v1,
   60%; see flow-delivery lesson 12)

## What this cannot tell us

- Nothing here ran. No declaration was written by an agent, no checker rule was built, and the trace is a paper trace.
- All 9 compose programs have one progress case, so the inference data cannot speak about programs with two.
- Whether authors mark everything `answer` to be safe is a guess. None of the sources measures it. P6 is how to find out.
- Whether a mark can be wrong in a way a check finds (trace row 5) is open. I found no source that detects a wrong mark.
- Cost numbers are sized against earlier files, not measured.
- I did not check how the Ledger's retention would compact `progress` entries, or whether the wake can skip them
  without a read. That is in [flow-ledgercursor](flow-ledgercursor.md) territory and was not re-read in code.
- A cold input (lesson 9) is raised, not designed.

## Sources I could not read, or read only in part

- No page was read through a summarizing fetch. All were fetched as raw text and searched. HTML pages (Akka, Erlang,
  ROS 2, the MQTT spec, JSON Schema Core, Pd) were stripped by a script, so a table or code figure may be lost; I
  checked each quote against the stripped text.
- AsyncAPI: the 3.1.0 core spec, plus only the Kafka and MQTT bindings. Other bindings (AMQP, WebSockets, NATS) not read.
- MQTT 5: section 3.3.1.3 only, plus the Retain Handling lines. QoS 1 and 2 flows not read.
- Kubernetes: API conventions (status, conditions, events), principles, the `Event` type comment, API concepts (watch).
  The API versioning and deprecation policy was not read.
- OpenTelemetry: the data model (Gauge, Sum, temporality), the API (instruments) and the SDK default aggregation table.
  The Prometheus and StatsD mappings and the Views section were not read.
- Akka: the Durable State, Event Sourcing and Projection pages. The Replicated Event Sourcing page was not read.
- Erlang: the `gen_statem` overview and the `gen_event` page; I did not read the OTP design principles chapters.
- Push-Pull Functional Reactive Programming: abstract, introduction and section 2.3 as extracted text. The earlier
  functional reactive animation paper was a scanned PDF that did not extract; not read. The proofs of the push-pull paper
  were not read.
- GraphQL: the Execution section only. I found no primary text on live queries. That is absence in the places I looked,
  not proof that none exists.
- DDS (under ROS 2) was read only through the ROS 2 page, not the OMG spec. Not found: a primary page on the Effect
  cluster Entity's output retention.

## Sources

- AsyncAPI: [spec 3.1.0](https://github.com/asyncapi/spec/blob/master/spec/asyncapi.md),
  [Kafka binding](https://github.com/asyncapi/bindings/blob/master/kafka/README.md),
  [MQTT binding](https://github.com/asyncapi/bindings/blob/master/mqtt/README.md).
- CloudEvents: [spec](https://github.com/cloudevents/spec/blob/main/cloudevents/spec.md),
  [primer](https://github.com/cloudevents/spec/blob/main/cloudevents/primer.md),
  [sequence extension](https://github.com/cloudevents/spec/blob/main/cloudevents/extensions/sequence.md).
- Kubernetes: [API conventions](https://github.com/kubernetes/community/blob/master/contributors/devel/sig-architecture/api-conventions.md),
  [design principles](https://github.com/kubernetes/design-proposals-archive/blob/main/architecture/principles.md),
  [core/v1 types, Event](https://github.com/kubernetes/api/blob/master/core/v1/types.go),
  [API concepts](https://github.com/kubernetes/website/blob/main/content/en/docs/reference/using-api/api-concepts.md).
- OpenTelemetry: [data model](https://github.com/open-telemetry/opentelemetry-specification/blob/main/specification/metrics/data-model.md),
  [API](https://github.com/open-telemetry/opentelemetry-specification/blob/main/specification/metrics/api.md),
  [SDK](https://github.com/open-telemetry/opentelemetry-specification/blob/main/specification/metrics/sdk.md).
- Akka: [Event Sourcing](https://doc.akka.io/libraries/akka-core/current/typed/persistence.html),
  [Durable State](https://doc.akka.io/libraries/akka-core/current/typed/durable-state/persistence.html),
  [Projection from Durable State](https://doc.akka.io/libraries/akka-projection/current/durable-state.html).
- Erlang: [gen_statem](https://www.erlang.org/doc/apps/stdlib/gen_statem.html),
  [gen_event](https://www.erlang.org/doc/apps/stdlib/gen_event.html).
- [Pd, theory of operation](http://msp.ucsd.edu/Pd_documentation/2.theory.of.operation.htm),
  [Push-Pull Functional Reactive Programming](http://conal.net/papers/push-pull-frp/push-pull-frp.pdf).
- Kafka: [design](https://github.com/apache/kafka/blob/trunk/docs/design/design.md),
  [TopicConfig](https://github.com/apache/kafka/blob/trunk/clients/src/main/java/org/apache/kafka/common/config/TopicConfig.java).
- [MQTT 5.0](https://docs.oasis-open.org/mqtt/mqtt/v5.0/os/mqtt-v5.0-os.html),
  [ROS 2 QoS settings](https://docs.ros.org/en/jazzy/Concepts/Intermediate/About-Quality-of-Service-Settings.html).
- [GraphQL spec, Execution](https://github.com/graphql/graphql-spec/blob/main/spec/Section%206%20--%20Execution.md).
- tokio: [watch](https://github.com/tokio-rs/tokio/blob/master/tokio/src/sync/watch.rs),
  [mpsc](https://github.com/tokio-rs/tokio/blob/master/tokio/src/sync/mpsc/mod.rs).
- Effect: [SubscriptionRef](https://github.com/Effect-TS/effect-smol/blob/main/packages/effect/src/SubscriptionRef.ts).
- Protobuf: [Enum behavior](https://protobuf.dev/programming-guides/enum/),
  [field presence](https://github.com/protocolbuffers/protobuf/blob/main/docs/field_presence.md).
- [JSON Schema Core 2020-12](https://json-schema.org/draft/2020-12/json-schema-core).
- This repo and its notes: the compose
  [README](https://github.com/kamp-us/tea-fabrika/blob/umut/prototype-program-entity/kalfa/program/prototype/compose/README.md)
  and `results.md` on that branch, the settled notes on
  [3494](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431), and the files named above in this
  folder.
