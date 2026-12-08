---
summary: What OpenTelemetry traces, W3C PROV, OpenLineage, Temporal's event history, Step Functions and CI run pages teach about one record of a flow run that a live graph, a timeline and a replay can all read, what every run must record to be explained and replayed, and how a round, a late answer and a cap hit appear in it.
---

# Traces and provenance: one record of a flow run

Question: what single record of a run can the live graph, a timeline and a replay all read? What must every run write
down so it can be explained and replayed later? How do a round, a late answer and a cap hit show up in it?

Read on 2026-12-08. Every source below was fetched as raw text (`curl`, then a small script to strip HTML), never
through a summarizing fetch tool. No model ran, so the cost was $0.00. Nothing here was run. Every spelling in the
proposals is a placeholder. Earlier files are named by file name; the running index is
[flow-language-index.md](flow-language-index.md).

## The answer first

**Keep one append-only record per run, made of points in time. Derive every view from it: spans, graph, timeline,
replay.** Do not store spans as the truth. Five parts:

1. **The record is a Ledger stream with four entry types: `started`, `heard`, `migrated`, `ended`.** `heard` is the
   workhorse: one entry per thing the flow hears (a step's answer, a timer, a person, a host fact), holding what it
   heard and the move it made. Every hearing gets exactly one entry, even when nothing happened. That is how "why did
   nothing happen" always has an answer.
2. **Each `heard` entry has a closed outcome:** `routed`, `held`, `late`, `repeat`, `capped`, `unrouted`. Each outcome
   carries only its own fields, so a `late` entry without a closing entry is not writable. A round is a field on the
   entry that opens or closes it. A late answer is an entry, not silence. A cap hit is a `capped` entry plus the flow
   hearing its own `limit` answer.
3. **Replay is a fold with a check.** Fold the flow's pure function over the recorded outside inputs, then compare
   each computed move with the recorded one. The first difference is an error that names the entry. This is Temporal's
   non-determinism check on data, and no step runs.
4. **Spans come from the record, not the other way round.** The live trace already exists (Telemetry stamps every
   Ledger entry with the writer's span). Add only the long-lived container spans (run, round) with ids derived from
   the run, so they can be written at the end with their true start time.
5. **Standard viewers first.** Emit Chrome trace JSON (Perfetto opens it) as the first timeline. Do not build a
   timeline UI, a PROV exporter or an OpenLineage emitter in v1.

**Cost.** About 1,300 lines in about 12 files, and 35 to 40 agent hours, on top of earlier files (replay's fold,
`why`, rounds). Parts: schema and types 150 lines, runner writes the entry 120, graph and timeline folds 250,
replay drift check 80 (the fold is flow-agents.md P4's 200), OpenTelemetry containers 200, Chrome JSON 120,
CloudEvents shape 40, recorded-run fixtures 300. Sized by analogy with earlier files, not measured.

**How sure.** 80% on "points are the truth, spans are derived". 70% on one `heard` entry holding input and move. 65%
on a closed outcome list of this size. 60% on container spans written late with derived ids. 55% that the entry can
be written in the same Ledger transaction as the flow's memory (I read the glossaries, not the runner). 30% on every
spelling.

## Ranked lessons

### 1. steal: record points in time, and treat spans and traces as views

Temporal's Event History is "an append-only log of Events"; the service maps each command to an event and replays from
it ([Events and Event History](https://docs.temporal.io/workflow-execution/event)). OpenTelemetry says the same of
traces: "a trace is therefore not a single object exported by the instrumentation; it is a view constructed from the
received spans", and an unfinished operation just means more spans may come
([data model](https://github.com/open-telemetry/opentelemetry-specification/blob/v1.63.0/specification/trace/data-model.md)).
A span reaches an exporter only after it ends (`OnEnd` "is called after a span is ended",
[SDK](https://github.com/open-telemetry/opentelemetry-specification/blob/v1.63.0/specification/trace/sdk.md)). A run
that lasts days cannot be watched live as one open span. Spans also drop to sampling; a record must not.
OpenTelemetry's own log events are the better fit for points: they carry an `EventName`, a timestamp and the trace and
span ids ([logs data model](https://github.com/open-telemetry/opentelemetry-specification/blob/v1.63.0/specification/logs/data-model.md)),
and the plan is to deprecate the Span Event API in their favor
([OTEP 4430](https://github.com/open-telemetry/opentelemetry-specification/blob/main/oteps/4430-span-event-api-deprecation-plan.md)).

### 2. steal: one history, several views

Step Functions shows one execution as a Graph view, a Table view and an Events table, and picking a step in one picks
it in the others ([view execution details](https://docs.aws.amazon.com/step-functions/latest/dg/concepts-view-execution-details.html)).
Temporal's History tab offers Timeline, All, Compact (a logical grouping of Activities, Signals and Timers) and JSON,
and lets you download and re-import the JSON ([Web UI](https://docs.temporal.io/web-ui)). Dagger's terminal view "is
essentially a live-streaming OpenTelemetry trace visualizer", the same data its cloud page shows
([visualization, v0.16 docs](https://github.com/dagger/dagger/blob/main/docs/versioned_docs/version-0.16/features/visualization.mdx)).
Three unrelated systems landed on this. The graph, the timeline and replay are three folds of one record.

### 3. steal: every entry names the earlier entries it follows from, by id

Temporal events point back with ids: `scheduled_event_id`, `started_event_id`, `workflow_task_completed_event_id`
([Events reference](https://docs.temporal.io/references/events)). Step Functions events carry `previousEventId`
([HistoryEvent](https://docs.aws.amazon.com/step-functions/latest/apireference/API_HistoryEvent.html)). PROV has the
same idea as `wasInformedBy` (an activity depends on another through something the first generated and the second used,
[Communication](https://www.w3.org/TR/prov-dm/#concept-communication)). OpenTelemetry says parent-child gives "direct
causality" and a link "can represent multiple causes"
([data model, Links](https://github.com/open-telemetry/opentelemetry-specification/blob/v1.63.0/specification/trace/data-model.md)).
An AND join or a count gate has several causes, so a list of cause ids is the shape. Order by the Ledger revision,
never by clock: the data model warns that "Clock skew between processes can make a remote child appear to start before
its parent".

### 4. steal: store the decision with its condition, its filled-in values and its result

GitHub logs a job's `if` as three lines: `Evaluating` (the written condition), `Expanded` (the values filled in) and
`Result`
([job condition logs](https://github.com/github/docs/blob/main/content/actions/how-tos/monitor-workflows/view-job-condition-logs.md)).
That is the "why did it run, why did it not" answer, written when it happened. A route is the same: the route text, the
answer's fields, the count, the outcome. flow-enduser.md P5 already wants `why` and `why-not`; this says to store the
reason, not only recompute it.

### 5. steal: replay by folding, compare every move, and make derived ids replay-safe

Temporal re-runs the workflow code and compares each command with the event in the same place; a mismatch is a
"non-deterministic error" ([Workflow Definition](https://docs.temporal.io/workflow-definition#deterministic-constraints)).
Its OpenTelemetry plugin had to fix two things for replay: a random span id would differ on each replay, so it derives
span ids from the workflow, and it skips spans during replay so none repeat
([Go OpenTelemetry docs](https://github.com/temporalio/documentation/blob/main/docs/develop/go/integrations/opentelemetry-v2.mdx)).
OpenTelemetry allows this: the SDK "MUST provide a mechanism for customizing the way IDs are generated", and a span may
start with an explicit past timestamp
([SDK ID generators](https://github.com/open-telemetry/opentelemetry-specification/blob/v1.63.0/specification/trace/sdk.md),
[API, span creation](https://github.com/open-telemetry/opentelemetry-specification/blob/v1.63.0/specification/trace/api.md)).
Our flow is data, so replay needs no code branch; it needs recorded inputs and a drift check
(flow-versioning.md lesson 11).

### 6. steal: a small closed list of run states, accumulative, with a terminal end

OpenLineage has six run states (`START`, `RUNNING`, `COMPLETE`, `ABORT`, `FAIL`, `OTHER`); events "are accumulative",
and a terminal one "means no other events related to this run will be emitted"
([run cycle](https://github.com/OpenLineage/docs/blob/main/docs/spec/run-cycle.md)). GitHub keeps `status` (the phase)
apart from `conclusion` (the outcome: `success`, `failure`, `neutral`, `cancelled`, `skipped`, `timed_out`,
`action_required`) and numbers each re-run as `run_attempt`
([REST schema](https://github.com/github/rest-api-description/blob/main/descriptions/api.github.com/api.github.com.json)).
Ours: three run ends already (`done`, `stopped`, `stalled`); after `ended` the record takes nothing more.

### 7. steal: a parent run and a root run, for a script that calls a script

OpenLineage's `ParentRunFacet` carries the parent run and a `root` run
([ParentRunFacet](https://github.com/OpenLineage/OpenLineage/blob/main/spec/facets/ParentRunFacet.json)), and its docs
list what that answers: "why did the job run? who scheduled it? why did it run after the other one finished?"
([job hierarchy](https://github.com/OpenLineage/docs/blob/main/docs/spec/job-hierarchy.md)). Temporal's started event
holds `parent_workflow_execution` and `parent_initiated_event_id`. OpenTelemetry's agent conventions say workflows
defined by the application "SHOULD be reported even when nested"
([agent spans](https://github.com/open-telemetry/semantic-conventions-genai/blob/398396e1b3244aeb1792a29eb64fef25b5339acb/docs/gen-ai/gen-ai-agent-spans.md)).
A script is a program, so it has a parent run and a root run, and the parent link points at an entry, not only a run.

### 8. steal: let each author add a named block that readers may ignore

An OpenLineage facet is an atomic block "identified by its name"; custom ones must carry a project prefix, a
`_producer` and a `_schemaURL`, so independent authors never collide
([spec](https://github.com/OpenLineage/OpenLineage/blob/main/spec/OpenLineage.md),
[BaseFacet](https://github.com/OpenLineage/OpenLineage/blob/main/spec/OpenLineage.json)). CloudEvents does the same
with extension attributes ([spec](https://github.com/cloudevents/spec/blob/main/cloudevents/spec.md)). This is the
answer for three friends with no shared package: a program publishes extra facts in its own block, and the record
copies it without reading it. Do not copy "same name replaces the old one"; our record only appends.

### 9. avoid: one growing object that holds the whole run, and an unbounded history

Argo keeps every node's status in the workflow object, which hits Kubernetes' 1 MB limit, so it compresses and then
offloads to SQL ([offloading](https://github.com/argoproj/argo-workflows/blob/main/docs/offloading-large-workflows.md)).
Temporal caps a history at 51,200 events or 50 MB ([limits](https://docs.temporal.io/cloud/limits)); Step Functions at
25,000 events (same page as lesson 2). Keep entries small and fold on read. Our edge, by my reasoning and no source:
every cycle is capped and there is no recursion, so the checker can state an upper bound on entries before the run
starts (the sends bound of flow-budgets.md P1 and D87, times two plus two). Neither system can.

### 10. avoid: marking a handled outcome as an error

OpenTelemetry span status has three values (`Unset`, `Ok`, `Error`) and `Ok` beats `Error`. Its guidance: leave status
unset when an exception was handled, and set an attribute instead; the worked example catches
`ResourceAlreadyExistsException`, does not set `Error` and records `already_exists`
([recording errors](https://github.com/open-telemetry/semantic-conventions/blob/v1.45.0/docs/general/recording-errors.md),
[API, Set Status](https://github.com/open-telemetry/opentelemetry-specification/blob/v1.63.0/specification/trace/api.md)).
A late answer, a held gate, a repeat and a cap hit that a route handles are normal moves. Only a run that ends
`stopped` by an unrouted `limit` or `over`, or `stalled`, is an error end. Otherwise every dashboard goes red on a
healthy fix round.

### 11. open: one trace per run, or one per round

OpenTelemetry lets a system "start a new trace at a trust or lifecycle boundary" and link the new root back
([data model, Trace boundaries](https://github.com/open-telemetry/opentelemetry-specification/blob/v1.63.0/specification/trace/data-model.md)).
A fix round that waits two days is such a boundary. One trace per run reads better; one per round (linked) is kinder to
viewers. I found no primary source on how trace stores treat a multi-day trace. Lean one per run, 60%, and a trial.

### 12. open: how much of an answer's content goes into the record and the exports

OpenTelemetry's GenAI conventions make tool arguments and results `Opt-In` and offer `*_ref` attributes that name where
the content lives ([execute tool](https://github.com/open-telemetry/semantic-conventions-genai/blob/398396e1b3244aeb1792a29eb64fef25b5339acb/docs/gen-ai/execute-tool.md),
[registry](https://github.com/open-telemetry/semantic-conventions-genai/blob/398396e1b3244aeb1792a29eb64fef25b5339acb/docs/registry/attributes/gen-ai.md)).
Temporal warns that baggage the plugin copies "can be persisted in Workflow Event History" (same Go page as lesson 5).
Declared fields are small and typed, so the record keeps them; free text, logs and diffs stay on the step's own stream
and the record holds a reference. Where the line sits for a secret field is open.

## Per source area

Short, since the lessons carry the evidence. What each source adds that the lessons did not say.

### OpenTelemetry (spec 1.63.0, semantic conventions 1.45.0, GenAI conventions at a pinned commit)

Spans have one parent and any number of links; a link does not decide which trace a span belongs to and may point into
another trace. Messaging conventions say to link a consumer to the message's creation context by default and to parent
only for one message, "NOT RECOMMENDED" inside another span
([messaging spans](https://github.com/open-telemetry/semantic-conventions/blob/v1.45.0/docs/messaging/messaging-spans.md);
[otel-trace-across-log.md](otel-trace-across-log.md) read the same page at 1.45.0). The GenAI conventions moved to their
own repository. They define `invoke_workflow` ("when the application defines the control flow") and `invoke_agent`
(when a model drives it), both `INTERNAL`, plus `execute_tool` and `plan`, all marked Development. Environment
variables are now a stable carrier for trace context, which is how a host hands a trace to a child in another language
([env carriers](https://github.com/open-telemetry/opentelemetry-specification/blob/v1.63.0/specification/context/env-carriers.md)).
W3C Trace Context Level 2 is a draft; it asks for random trace ids and a `random` flag, and the `traceparent` "MUST NOT
contain any personally identifiable information" ([Trace Context Level 2](https://www.w3.org/TR/trace-context-2/)).

### W3C PROV and OpenLineage

PROV-DM (a 2013 Recommendation) has Entity, Activity and Agent, and relations `used`, `wasGeneratedBy`,
`wasInformedBy`, `wasAssociatedWith`, `wasInvalidatedBy`. A [Plan](https://www.w3.org/TR/prov-dm/#concept-plan) is "an
entity that represents a set of actions or steps intended by one or more agents".
[Invalidation](https://www.w3.org/TR/prov-dm/#concept-invalidation) is instantaneous and "any generation or usage of an
entity precedes its invalidation". Fit for us: the flow data hash is the Plan, the flow program and each `@name` are
Agents, each `heard` is an Activity that `used` an answer, and a closed round invalidates its key. A good checklist of
what a record must hold, and a poor thing to ship: nothing in our stack reads it. Use its words for what `cause` means.
OpenLineage's `JobDependenciesRunFacet` records why a job ran with `sequence_trigger_rule` (`FINISH_TO_START`...) and
`status_trigger_rule` (`EXECUTE_ON_SUCCESS`...) ([facet](https://github.com/OpenLineage/OpenLineage/blob/main/spec/facets/JobDependenciesRunFacet.json)):
a route written as data. Its dataset half does not apply to us.

### Temporal and Step Functions

Temporal is the closest match. Event ids start at 1; each event has a time, a type and typed attributes; end events
point at their start events. A reset "creates a new Workflow Execution", copies history up to the reset point and may
carry signals along ([event page](https://docs.temporal.io/workflow-execution/event)). That is our `fork`.
`MarkerRecorded` stores what a replay needs from an act that cannot repeat. Ours has none: every outside input is a
recorded `heard`. Its one history holds about 40 event types ([Web UI](https://docs.temporal.io/web-ui)); ours holds
four, because each step's own journal holds the rest. Step Functions chains events by `previousEventId` and draws its
Graph view from the history: a graph needs only states, edges and a status per state.

### CI run pages (GitHub Actions, Argo, Dagger)

GitHub draws "each job" with "lines between jobs" in real time
([visualization graph](https://github.com/github/docs/blob/main/content/actions/how-tos/monitor-workflows/use-the-visualization-graph.md)).
A re-run keeps the old attempt: "jobs that aren't included keep their outputs from the previous attempt"
([re-run](https://github.com/github/docs/blob/main/content/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs.md)).
Our fix rounds are not attempts of one job: a round has a key and its own answers, and the old round stays visible.
Dagger hides internal spans by default and shows more at `-v`, `-vv`, `-vvv`: a visibility tier.

### Chrome trace JSON, Perfetto and CloudEvents

Chrome trace JSON is a plain array of events with `ph`, `ts`, `pid`, `tid`, `name`, `args`. Phases that matter: `X` (a
bar with `dur`), `i` (a tick), `b`/`e` (async slices with an `id`, nestable), `C` (a counter series), `s`/`t`/`f` (arrows
between slices) ([Trace Event Format](https://docs.google.com/document/d/1CvAClvFfyA5R-PhYUmn5OOQtYMH4h6I0nSsKchNAySU/preview)).
Perfetto opens it and draws the arrows
([other formats](https://github.com/google/perfetto/blob/main/docs/getting-started/other-formats.md)). It fits
AGENTS.md's "standard tools first". CloudEvents has `id`, `source`, `type`, `time`, `subject` and extensions. `source`
plus `id` must be unique and a re-sent event "MAY have the same `id`": the Ledger's same-id rule
([ledger glossary](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/ledger/GLOSSARY.md)). Its
[distributed tracing extension](https://github.com/cloudevents/spec/blob/main/cloudevents/extensions/distributed-tracing.md)
adds `traceparent`, and the [sequence extension](https://github.com/cloudevents/spec/blob/main/cloudevents/extensions/sequence.md)
a string that sorts. A bridge shape for host languages, not the stored shape.

## What today's repo already gives us

All at commit `8ebecbdc0`. The Ledger keeps entries with an id, a revision (place in the stream, no gaps) and a
position (place in the log), and a context stamps its own metadata slot onto every entry
([ledger glossary](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/ledger/GLOSSARY.md)). Telemetry's trace
stamp holds the trace id, the writer's span id and the sampled flag, and "a reader of an entry links to the writer's
span by default" ([telemetry glossary](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/telemetry/GLOSSARY.md)).
Program writes, per process, a journal stream, a facts stream and an output stream whose `shown` entries list "the
delivery ids it answers" ([program glossary](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/GLOSSARY.md)).
So the answer side of causality exists: an answer names the delivery (the flow's send key) it answers. Attribute names
follow Telemetry's rule: the standard name if one exists, else `kalfa.<package>.*`.

## Proposals for our language

Every spelling is a placeholder. "Agrees" and "conflicts" name the earlier file.

### P1. The run record: one stream, four entry types, one writer

Stream `runs/<run id>` (placeholder), written only by the flow program (one coordinator,
flow-choreography.md). Entry types: `started`, `heard`, `migrated`, `ended`. Every entry has the Ledger's id,
revision and trace stamp, plus `at` and `cause` (ids of earlier entries in this record). The entry id is built from what
was heard (step, revision), so a hub restart that hears the same answer again appends the same id and the same body,
and the Ledger keeps nothing new. This is the key rule in flow-delivery.md applied to the record
(agrees with delivery's "the flow builds the key from its run, the route and the source revision").

`started` holds what a replay and an explanation both need, and no more:

| Field | Why |
| --- | --- |
| `flow` (hash of flow data), `flowText` (hash, optional) | hard pin; the data is kept by hash while any run uses it (flow-versioning.md) |
| `runner` (version of the step function) | a runner release that changes a recorded move is a version bump (flow-versioning.md P11) |
| `args` (values; a secret-format field by digest) | replay and "what was this asked to do" |
| `declarations` (program name to digest) | soft pin: which declaration typed each route |
| `grant` (digest and tier per need) | authority minted once at start (flow-hostgrant.md D103); explains, does not replay |
| `by` (`@name`) | the person or agent that started it; set by the host from the channel, never from a message field (flow-hostgrant.md P6) |
| `parent`, `root` (run id and entry id) | lesson 7: a script called by a script |

`ended` holds the end (`done`, `stopped`, `stalled`), the reason (the unrouted reserved answer, or the list a
stalled run waits on), the counts of what was handled (flow-enduser.md P5's end line), and `open`: sends that had no
answer yet. `migrated` holds the old and new flow hash and who asked (flow-versioning.md D82).

### P2. One `heard` entry per hearing, a tagged outcome

`heard` has `from` (`{ kind: step | clock | operator | host | flow, name, pid, rev, delivery }`), `case`, `fields`,
and `names` and `current` (the round key the answer names, and the round the flow was in). `from` is set by the flow
from the channel the message came in on. Stamp by pid (flow-programlife.md P8). Then exactly one outcome, each with
only its own fields, so an invalid entry cannot be written:

| Outcome | Means | Fields it must carry |
| --- | --- | --- |
| `routed` | one or more routes fired | `route` (path into flow data), `sent`, `uses`, `round`, `raised` if a gate or cap spoke |
| `held` | a gate waits | `gate` (`have`, `need`, who counted) |
| `late` | the answer names a closed round | `names`, `current`, `closedBy` (entry id) |
| `repeat` | same step and same key already counted | `firstHeard` (entry id) |
| `capped` | the route's `max` is used up | `route`, `uses`, `raised: limit { route, uses, max }` |
| `unrouted` | no route for this case | nothing; the next entry is `ended` |

`sent` lists `{ step, input, key, result }` with `result` one of `sent`, `resent`, `not_started` (what the send returned).
The `fields` are the declared answer fields (lesson 12). A progress case is not routed, so it is not a `heard`: it
stays on the step's output stream and a view joins it by revision (agrees with flow-outputkinds.md).
Reserved answers the flow makes itself (`limit`, a gate's `unmet`, and the flow-budgets.md `over`) are `heard`
entries with `from.kind: flow`, `cause` = the entry that raised them. A `timeout` is `from.kind: clock`, with `after`
and `due`. A `down` or `broke` is `from.kind: host`, with the facts revision it was decided from
(agrees with flow-programlife.md D93: decide from the durable facts, not from the doorbell).

Why one entry and not a `heard` plus a `moved`: the move is a pure function of the heard thing and the flow's memory,
so they belong together, and the flow can write both in the same Ledger transaction as its memory change. Why a closed
outcome list: it is the same list `why-not` needs (flow-enduser.md P5 lists `not-entered`, `repeat`, `late`, `cap`,
`gate-unmet`, `withdrawn`). Mine keeps `repeat` and `late`, renames `cap` to `capped`, and folds `gate-unmet` into
`held`. `not-entered` is an absence, so it is read from no entry. `withdrawn` stays (flow-gates.md P4); add it when
withdraw lands.

### P3. A traced example that tries to break it

Placeholder flow, three routes (`routes[0]` to `routes[2]`):

```text
build --ticket 7 as b { pushed by push -> r1.check & r2.check }            // routes[0]
2 of (r1, r2).approved as q { met -> done, unmet -> b.fix max 2 }          // routes[1], routes[2]
```

| # | Heard | Outcome | Round (current) | Route uses | Sent |
| --- | --- | --- | --- | --- | --- |
| 1 | `started` ticket 7 | | | | b.started |
| 2 | b.pushed p1 | routed `[0]` | p1 opened | | r1.check p1, r2.check p1 |
| 3 | r1.changes p1 | routed, raised q.unmet | p1 | `[2]` 1 of 2 | b.fix p1 |
| 4 | b.pushed p2 | routed `[0]` | p2 opened, p1 closed | | r1.check p2, r2.check p2 |
| 5 | r2.approved p1 (slow) | late: names p1, current p2, closed by #4 | p2 | | nothing |
| 6 | r1.approved p2 | held, q 1 of 2 | p2 | | nothing |
| 7 | r1.approved p2, new rev after r1 restarted | repeat of #6 | p2 | | nothing |
| 8 | r2.changes p2 | routed, raised q.unmet | p2 | `[2]` 2 of 2 | b.fix p2 |
| 9 | b.pushed p3 | routed `[0]` | p3 opened, p2 closed | | r1.check p3, r2.check p3 |
| 10 | r1.changes p3 | capped, raised limit `{ [2], 2, 2 }` | p3 | `[2]` 2 of 2 | nothing |
| 11 | flow hears `limit` | unrouted | p3 | | nothing |
| 12 | `ended` stopped (limit on `[2]`) | | | | open: r2.check p3 |

The awkward rows, and what each protects:

- **Row 5.** Without a `late` entry the answer vanishes and nobody can say whether r2 ever looked at p1. With it, the
  graph greys r2's bar for p1 and the timeline shows a tick after round p1 closed.
- **Row 7.** r1 restarted and answered again with a new revision. If the gate counted it, q would see two approvals,
  say `met` and end `done` with one reviewer. A replay under a runner that lost the `repeat` rule fails at entry 7:
  recorded `repeat`, computed `routed (met)`.
- **Rows 10 and 11.** One cap hit is two entries: the answer that hit the cap, and the flow hearing its own `limit`.
  The `limit` has no route, so the next entry ends the run (flow-budgets.md P1: an unrouted one "stops the flow and
  names the step"). Without the second entry, "stopped" has no cause in the record.
- **Row 12.** r2 may still answer p3 after the end. The record is closed; that answer lives on r2's stream only, and
  `open` says it may exist. Not traced: a hub restart between rows 3 and 4 (same id, same body, nothing appended) and a
  `migrated` entry between 8 and 9 (replay switches flow data there).

Two entries in full, as data (placeholder field names; the id is `heard:<step>:<its revision>`):

```json
{ "type": "heard", "id": "heard:r2:1", "revision": 5, "cause": ["heard:b:3"],
  "from": { "kind": "step", "name": "r2", "pid": 41, "rev": 1, "delivery": ["send:r7:0:p1:r2"] },
  "case": "approved", "fields": { "push": "p1" }, "names": "p1", "current": "p2",
  "outcome": "late", "closedBy": "heard:b:4" }
{ "type": "heard", "id": "heard:r1:3", "revision": 10, "cause": ["heard:b:9"],
  "from": { "kind": "step", "name": "r1", "pid": 38, "rev": 3, "delivery": ["send:r7:0:p3:r1"] },
  "case": "changes", "fields": { "push": "p3" }, "names": "p3", "current": "p3",
  "outcome": "capped", "route": "/routes/2", "uses": { "n": 2, "max": 2 },
  "raised": { "case": "limit", "route": "/routes/2", "uses": 2, "max": 2 } }
```

### P4. How each view reads the record

- **Live graph (fold to the head).** Per step: `waiting` if a send has no answer, else the last heard case, or `ended`
  from a `down` entry. Per route: `uses` and `max`. Per gate: `have` of `need`. Per round: open or closed. The last
  entry's `route` path lights one edge. Scrubbing to revision N is the same fold stopped at N. Agrees with
  flow-interactive.md (read-only graph first; spans carry a flow-data path).
- **Timeline.** A work bar per send, from the `heard` that sent it to the `heard` whose `delivery` names its key. A
  round bar from `round.opened` to `round.closed`. Ticks for `late`, `repeat`, `held`. A `capped` entry is a marker on
  the route's lane. Meter readings (budget spent) are a counter series.
- **Replay and fork.** Fold the pinned flow function over the entries whose `from.kind` is `step`, `clock`, `operator` or
  `host`, in revision order, switching flow data at each `migrated`. Entries from the flow itself are computed and
  checked, not fed in. Compare outcome, route, gate counts, `uses`, `sent` keys and `raised`. First difference gives
  one diagnostic, code `flow/replay-drift` (placeholder), with a new kind of place: a record entry (stream and
  revision). The settled notes already ask for a new place kind for a typed line, so this is the same ask.
  `fork <run> --at 8 --answer ...` copies entries up to 8 and folds with the changed answer, like Temporal's reset
  (agrees with flow-agents.md P4; adds what must be recorded for it to work).
- **`why` and `why-not`.** Print the stored entry as three lines, in GitHub's shape:

```text
heard   r1.changes { push: p3 }                      // the values filled in
route   routes[2]  q.unmet -> b.fix max 2            // the written condition
result  capped: used 2 of 2, raised limit            // what happened
```

### P5. Spans: stamp now, derive the long-lived containers

The flow program's own handler spans already exist in real time (Telemetry traces every step), and each entry's trace
stamp points at one. Add to that span only attributes: `kalfa.flow.run`, `.round`, `.outcome`, `.route`, `.uses`,
`.max` (placeholders). What does not exist in real time is the run span and the round span: they have no live owner
and last days. Write them at the end (round at close, run at `ended`) with an explicit start time, and give them
ids derived by hash from the run and the round key, so the handler spans can name them as parent before they exist
(Effect's `Tracer.externalSpan` takes a bare trace id and span id, per
[otel-trace-across-log.md](otel-trace-across-log.md)). The derived ids make a second export of the same run produce the
same spans, which is Temporal's replay-safe fix.

| Record | Span | Kind | Parent | Links | Status |
| --- | --- | --- | --- | --- | --- |
| run | `invoke_workflow <flow>` | INTERNAL | the calling run's step span, if any | | unset on `done`; `Error` with `error.type` on `stopped` and `stalled` |
| round | `round <key>` | INTERNAL | run | | unset |
| send | `send <step>.<input>` | PRODUCER | round | | `error.type` only when `not_started` |
| `heard` | `process <step>.<case>` | CONSUMER | round named by the answer, else run | the answer's writer span; for a gate, every answer it counted; for `late`, the closing entry | unset, always |

Parent says where it belongs; link says what caused it. That follows the messaging page: link to the creation context,
parent only for the ambient span. A late answer, a repeat and a capped route stay unset, by lesson 10. One trace id per
run, minted at `started` (lesson 11 is the open part). Do not make our own copies of the steps' work spans; the steps
write their own and link to the send span through the stamp.

### P6. Chrome trace JSON as the first timeline

`runs export --format chrome` (placeholder): `pid` is the run, `tid` a lane per step plus lanes `rounds` and `routes`.
Work bars are `X`, rounds are `b`/`e` with the key as `id`, `late`, `repeat`, `held` and `capped` are `i`, send to
answer is `s`/`f`, and `uses` and meters are `C`. About 120 lines, no UI, no conflict with any file. It is the cheapest
way to see whether a timeline reads at all; build our own only if people use it a lot.

### P7. A `facets` block per entry for other authors, and a CloudEvents shape

A program may add `{ "<prefix>": { ... } }` blocks to the answers it writes. The record copies a block whole and never
reads it, and the checker never routes on it (flow-security.md: text never selects a route). Each block carries a
producer and a schema URL, as in OpenLineage. One function turns an entry into a CloudEvent (`id`, `source` = run,
`type` = entry type, `subject` = step, `time`, `traceparent` from the stamp, `sequence` = revision), 40 lines, so a
Python or Go friend reads a record with a tool they know. Agrees with flow-ecosystem.md (publish JSON, read JSON). 55%.

### P8. A size bound printed with the check

The checker already derives a bound on sends (flow-budgets.md D87). Print it as "at most N record entries" in the same
output. A run that reaches the bound and still has live steps is a defect, not a limit. This is my idea; no source does it.
65%.

### Where this agrees and conflicts

| File | Agrees | Conflicts or changes |
| --- | --- | --- |
| flow-agents.md P4 | replay is a fold; fork is a fold with one answer changed | adds the drift check and the list of what must be recorded |
| flow-enduser.md P5 | `why`, `why-not`, honest end line | stores the outcome instead of only recomputing it; list of reasons differs (above) |
| flow-gates.md | late answers dropped and logged; rounds keyed by push | says "written to its journal and the trace"; here it is a `heard` entry on a stream a view can read, since Program's journal is for confirmed steps |
| flow-programlife.md | stamp by pid; decide from facts (D93); a dropped second answer leaves a trace line (D96) | that trace line is on the step's side (a log event on its output span); the flow never heard it, so no entry here |
| flow-budgets.md | `limit`, `timeout`, `over` payloads | records `uses` and meter readings on the entry; "at least" overshoot shows as `spent` above `cap` |
| flow-versioning.md | hard pin by hash, `migrated`, replay fixtures | needs the flow data kept by hash as long as any record names it |
| flow-hostgrant.md | grant at start; `from` set by the host | records the grant digest, not the token |
| flow-delivery.md, flow-choreography.md | cursor per child; key from run, route, revision; one coordinator | the record exists because there is one writer |
| flow-interactive.md, flow-outputkinds.md | spans carry a flow-data path; progress is not routed | `route` is that path (JSON Pointer); progress is not copied into the record |
| otel-trace-across-log.md | link by default; stamp holds trace id, span id, sampled | derived container spans are the only new spans |

## What this cannot tell us

- Nothing was run. No entry was written, no span exported, no Perfetto file opened. Sizes, lines and hours are guesses
  sized against earlier files.
- Whether the flow can append the entry in the same Ledger transaction as its memory change. I read the glossaries for
  Ledger, Telemetry and Program, not the runner or the States code.
- Whether Effect's tracer can write a span late with an explicit start time. OpenTelemetry's API allows it; I did not
  check Effect 4's tracer for it. If it cannot, the containers go out through the OpenTelemetry SDK directly.
- How trace stores handle a trace that lasts days. I found no primary source. Lesson 11 stays open.
- Whether a person reads the timeline or the graph well. The learnability trial is still unrun (index, answer 8).
- Whether the closed outcome list is complete. Two awkward cases not traced: a withdrawn round, and a step answering
  after `ended`. The outcome list may need `withdrawn` and the record may need an `after-end` marker.
- Whether a secret can appear in a declared field. The rule for secret formats (digest only) is a guess.
- The GenAI conventions are in Development and moved repositories; `invoke_workflow` may be renamed.

## Sources not read, or read only in part

No source was read through a summarizing fetch. HTML pages were stripped by a script. The Trace Event Format document
was read as a plain-text export of its Google Doc.

- Not read: the OTLP protobuf; Jaeger, Tempo and other trace stores (so no limit on trace length is claimed); PROV-O
  (fetched, not read), PROV-N and PROV-JSON; Temporal's protobuf messages and its reset CLI page (the URL was gone);
  Restate's journal; Buildkite, GitLab and Jenkins run pages.
- Read in part: PROV-DM and PROV-CONSTRAINTS (searched for the relations used here, not read whole); OpenLineage (object
  model, run cycle, job hierarchy and four facet schemas); Temporal's events reference (lifecycle, activity, signal,
  marker, continue-as-new); Step Functions (history event fields and the console views page, not every event type); the
  GenAI conventions (agent spans, execute tool, registry; not A2A or MCP); W3C Trace Context Level 2 (a Candidate
  Recommendation Draft of 28 March 2024; Level 1 only through [otel-trace-across-log.md](otel-trace-across-log.md));
  Argo (the node fields and the offloading page); the Dagger page is for version 0.16, not the current docs.
- Used only to find file paths: GitHub's code search.
- Earlier files used without rereading their sources: otel-trace-across-log.md (Effect's `externalSpan`; I spot-checked
  its 1.45.0 messaging claims) and the flow-*.md files named above.
