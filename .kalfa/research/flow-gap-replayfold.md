---
summary: Does folding the flow's pure step function over a run's recorded outside inputs reproduce every recorded move (gates, rounds, timers, a cap, a migrate), what do Temporal, Restate, DBOS and Azure show a person when they replay, scrub or fork, and can replay and fork ship in v1.
---

# Does the fold reproduce every move, and what do engines show a person?

Question (q11, gap read): replay, fork, `why` and the live graph all rest on "a fold of the pure step function over the
record" (flow-provenance.md P3 and P4, flow-agents.md P4). That was graded D and never run on a flow with gates, rounds,
timers or a cap. Does it hold, what does the record need to carry, and is the fold an audit tool or part of boot (the
0004 tension)? Read and run on 2026-12-08. No model ran, so the cost is $0.00. Every spelling is a placeholder.

## The answer

**Yes, ship `replay` and `fork` in v1, as audit tools. Do not make the fold part of boot.** Moderate certainty (70%).
The harness result is a small run of my own (grade B); the engine facts are official docs and code (grades B and D).
No grade A to C source disagrees with the first item, but no second independent one backs it either, so not high.

1. **The fold reproduced every recorded move, with a catch.** The prototype has no runner step function (checked:
   `fabsh/run.ts` only feeds lines to the checker). I wrote a 107-line reference one from the research rules and ran it
   on flow data the prototype's own checker compiled. Over 2,005 recorded histories (38,650 entries: fix rounds, late
   answers, repeats, held gates, timers, a stale timer, a cap hit, a migrate), the same runner had **0 mismatches and
   0 false drifts**, but only because the comparison looks at the move, not the whole entry (item 3).
2. **A forged older runner is caught.** Nine runner bugs (a forged "older version" each) were all caught: five
   hand-made histories (60 entries) caught 9 of 9, and 2,000 random ones caught 9 of 9, the first random catch within 13
   histories. Three harmless refactors (send order, key order, a renamed memory field) were flagged 0 times.
3. **How you compare decides the false drifts.** Comparing the whole recorded entry flagged 2,005 of 2,005 histories
   on the same runner (clock stamp, ids and pid cannot be recomputed). Comparing sends in order flagged 1,001 of 2,005
   on a harmless reorder. Comparing a projection (outcome, route, uses, sends as a set) flagged 0.
4. **Fork must copy and continue; it cannot fold the rest of the old record.** After a changed answer, 80 to 89% of
   the later recorded inputs answered sends the new run never made. Temporal's reset and DBOS's fork also copy a prefix
   and run on from there. A cut must fall between hearings: 0 of 18,938 cuts there misfolded, 1,249 of 1,249 cuts
   inside one hearing did.
5. **The views do not need the step function.** The live graph state (route uses, current round, waits, end) read from
   the entries alone matched the fold at all 22,436 hearing boundaries (by construction: the entry carries those fields).
   Only the drift check and fork call the step function. That makes the views safe across runner upgrades.
6. **Audit tool, not boot.** A changed runner can leave its memory different long before any move differs: in 195, 102
   and 451 histories (three of the bugs) the memory had diverged and no move had yet, so a move-only check cannot vouch
   for a memory built by folding. Keep States as boot (0004: boot installs state "without replaying anything").
   Engines that boot by replay (Temporal, Azure) pay with code-version rules; our record-first hub avoids that.
7. **What the record must carry** is the table under P4: per entry the name, case, declared fields (the round key), the
   delivery key it answers, and for a migrate the target hash; per move the outcome, route and `uses`; at the start the
   flow hash and the runner version with its behavior flags. `pid`, `kind` and `due` were not needed by the fold.

**What it costs.** About 100 lines for `replay` over a fold that exists, 60 more for `fork`, 120 lines of laws plus 5
golden histories (about 60 entries), 5 to 7 agent hours. Sized by my scratch code, not by a build.

## Evidence

Grades: A formal, B source or a run, C controlled study, D official docs, E practitioner report. Stance: steal, avoid, open.

| Claim | Source | Grade | Stance |
| --- | --- | --- | --- |
| Replay re-runs the code, compares each emitted command with the event at that place, and a mismatch is a non-determinism error | [Temporal, Workflow Definition](https://docs.temporal.io/workflow-definition) | D | steal |
| Temporal's matcher compares command type and ids (activity id, type name, timer id), not arguments or results | [sdk-go `matchReplayWithHistory`, `isCommandMatchEvent`](https://github.com/temporalio/sdk-go/blob/312663cbbe/internal/internal_task_handlers.go) | B | avoid (we compare content) |
| Replay does not compare activity arguments, results or options; changing them is safe for running executions | [Temporal, Workflow Definition](https://docs.temporal.io/workflow-definition) | D | open |
| The Web UI shows history as Timeline, All, Compact, JSON; JSON can be downloaded and imported; import "does not ... replay the Workflow code" | [Temporal, Web UI](https://docs.temporal.io/web-ui) | D | steal |
| Replay is a test and CI tool: fetch recent histories, replay, "Fail CI if any error is encountered" | [Temporal, Go testing suite](https://docs.temporal.io/develop/go/best-practices/testing-suite), [TypeScript](https://docs.temporal.io/develop/typescript/best-practices/testing-suite) | D | steal |
| The debug replayer pauses a runner at each workflow task and "isn't meant for production" | [sdk-typescript `debug-replayer/index.ts`](https://github.com/temporalio/sdk-typescript/blob/c37d382364/packages/worker/src/debug-replayer/index.ts) | B | steal (scrub per hearing) |
| Reset copies history up to a reset point at a workflow task boundary, continues live, may re-apply signals | [Temporal, Events and Event History](https://docs.temporal.io/workflow-execution/event), [CLI `workflow reset`](https://docs.temporal.io/cli/workflow#reset) | D | steal |
| SDK behavior changes are gated by flags recorded in each history; a flag already in history stays on | [sdk-go `internal_flags.go`](https://github.com/temporalio/sdk-go/blob/312663cbbe/internal/internal_flags.go) | B | steal |
| The TypeScript SDK keeps recorded histories from older SDK versions and replays them in tests | [sdk-typescript `history_files/`](https://github.com/temporalio/sdk-typescript/tree/c37d382364/packages/test/history_files), [`test-replay.ts`](https://github.com/temporalio/sdk-typescript/blob/c37d382364/packages/test/src/test-replay.ts) | B | steal (golden histories) |
| A journal mismatch is error RT0016: the code changed without a new deployment version, or the handler is non-deterministic | [Restate, errors](https://docs.restate.dev/references/errors) | D | steal |
| Journal entries print through CLI and SQL (`sys_journal`: index, type, completed, entry JSON); kept only for active invocations unless retention is set | [Restate, introspection](https://docs.restate.dev/operate/introspection), [SQL tables](https://docs.restate.dev/references/sql-introspection) | D | steal |
| Each invocation is pinned to the deployment that started it; deployments should be immutable while invocations are in flight | [Restate, versioning](https://docs.restate.dev/operate/versioning), SQL tables | D | steal |
| DBOS fork copies inputs and steps up to a chosen step, runs from there under a new id, can target a new app version; the UI forks from a step in the trace timeline | [DBOS, workflow management](https://docs.dbos.dev/python/tutorials/workflow-management) | D | steal |
| DBOS rewind re-runs a finished workflow from a step with the same id, replaying earlier recorded outputs | same page | D | open |
| DBOS raises `DBOSStepNondeterminismError` when one execution recorded different results for the same step | [DBOS, workflow tutorial](https://docs.dbos.dev/python/tutorials/workflow-tutorial) | D | steal |
| Azure re-runs the orchestrator from the start against its history; use `CurrentUtcDateTime`, never `DateTime.UtcNow` | [Durable orchestrations](https://learn.microsoft.com/azure/durable-task/common/durable-task-orchestrations), [code constraints](https://learn.microsoft.com/azure/durable-task/common/durable-task-code-constraints) | D | steal |
| Azure rewind works only on `Failed` instances and does not support instances that use durable timers; restart makes a new instance from old history | [Instance management](https://learn.microsoft.com/azure/durable-task/common/durable-task-instance-management) | D | avoid, open |
| Azure ties an instance to one version for good and says to keep old version code paths unchanged | [Orchestration versioning](https://learn.microsoft.com/azure/durable-task/common/durable-orchestration-versioning) | D | steal |
| Event sourcing offers complete rebuild, temporal query and event replay; a gateway must know replay mode so outside calls are not repeated | [Event Sourcing, an overview article](https://martinfowler.com/eaaDev/EventSourcing.html) | E | steal |
| Snapshots every N events; never update an event, add a compensating one; version events or upcast on read | [Azure Architecture Center, Event Sourcing pattern](https://learn.microsoft.com/azure/architecture/patterns/event-sourcing) | D | steal |
| Old events are promoted to the latest shape on read by event adapters; if a snapshot cannot load, recovery may replay all events, but not when events were deleted | [Pekko, schema evolution](https://github.com/apache/pekko/blob/d7e421a2d0/docs/src/main/paradox/persistence-schema-evolution.md), [snapshots](https://github.com/apache/pekko/blob/d7e421a2d0/docs/src/main/paradox/typed/persistence-snapshot.md) | D | steal |
| Upcasting runs on every read while old rows exist; rewriting stored events lets you drop it; a rename is a breaking change | [Marten, events versioning](https://github.com/JasperFx/marten/blob/def6550775/docs/events/versioning.md) | D | open |
| Same runner, 38,650 entries: 0 mismatches under the projection; 100% of histories flagged under whole-entry comparison | scratch run below | B | steal the projection |
| Nine forged runner versions all caught; three harmless refactors flagged 0 times | scratch run below | B | steal |
| 80 to 89% of forks leave later recorded inputs with no send to answer | scratch run below | B | steal fork as copy and continue |

## What I ran

A scratch folder outside the repo, not kept: 107 lines for the step function, 157 for the recorder and replayer, about 250
for the experiments. Flow data came from the prototype's own `compile` on two lines (the settled `build | review |
ci | ask` line, and the two-reviewer AND split and join line). The prototype's data has no timeout spelling, so I
added `wait` and `on.timeout` to the ask step by hand (placeholder). It has no count gate (`2 of`), so P3's `2 of`
rows are not reproduced; the AND join stands in.

The runner follows the rules in the research: a push opens a round and closes the old one; an answer naming a closed
round is `late`; the same step, case and key twice is `repeat`; a cap hit is `capped`, the flow hears its own `limit`
(unrouted), then the run ends; a timer's instant is minted by the host and recorded as its own entry (`armed`); a
migrate switches flow data and carries route counts. The recorder is the hub loop: each outside input becomes an entry
holding what was heard and the move; flow-made entries (`limit`, `ended`) follow it. Replay folds the runner over the
entries that came from outside and compares each move with the record.

Histories: 5 hand-made (fix round, late answer, repeat and cap hit; timer first then a late answer; AND join with held,
late and repeat; a stale timer after an answer; a migrate then a cap) and 2,000 random (answers in random order, slow
ones, duplicates, stale timers, a migrate). Random outcomes: 24,189 routed, 4,485 repeat, 3,289 held, 3,245 late, 858
armed, 485 migrated, 323 capped. The whole matrix runs in about 13 seconds (mostly a memory copy per step).

| Forged runner (a bug an older version might have had) | Hand-made caught (of 5) | Random caught (of 1,000) | Memory differed, no move yet | Mean entries late |
| --- | --- | --- | --- | --- |
| M1 no repeat rule | 2 | 739 (settled line), 852 (two reviewers) | 0 | 0 |
| M2 no late rule | 3 | 168, 697 | 0 | 0 |
| M3 cap off by one | 2 | 323, none (no cap) | 0 | 0 |
| M4 cap counted per round, not per route | 2 | 558 | 195 | 4.3 (max 25) |
| M5 a new push never closes the old round | 4 | 820, 880 | 0 | 1.2 (max 6) |
| M6 cap hit raises `limit` but the run goes on | 2 | 323 | 0 | 0 |
| M7 timeout fires although the person answered | 1 | 209 | 0 | 0 |
| M8 migrate resets route counts | 1 | 146 | 102 | 4.0 (max 19) |
| M9 join counts across rounds | 1 | 548 (two reviewers) | 451 | 9.5 (max 32) |
| B1 to B3 harmless (send order, key order, memory field renamed) | 0 | 0 | 0 | none |

Reading it:

- **Each bug needs its own golden history.** M7 is caught only by the stale-timer history, M8 only by the migrate one,
  M9 only by the join one. A golden set without a timer, a migrate and a join misses three of nine. This is flow-
  versioning.md P8, now with a count. I wrote the hand-made histories knowing the bugs, so the 9 of 9 is an upper
  bound. The random run is the fair number, and it also gets 9 of 9.
- **Moves and memory catch different bugs.** A per-entry memory digest in the record caught the three memory-only bugs
  earlier (about 4 to 9.5 entries) and in more histories (M4 755 against 560, M8 249 against 147, M9 1,000 against 549). It
  missed 78 histories of M7 and 46 of M1 that the moves caught (a second firing of a timer that was already fired
  leaves memory unchanged). And it flagged the harmless renamed memory field in 2,005 of 2,005 histories unless the
  digest is of a declared, normalized shape. So: moves always, a digest only of declared memory, and only if the owner wants it.
- **Which move fields matter.** `outcome`, `route` and `uses` together caught everything (6,281 of 6,281 catches).
  `outcome` and `route` alone caught 95.1%, missing 42% of M4 and 50% of M8 (the cap counts). `sent` alone caught 91.2%.
  `gate`, `raised` and `opens` added nothing for these nine, but they are what a person reads, so keep them.
- **Which inputs matter.** Dropping the name, the case or the declared fields breaks the fold. Dropping the
  `delivery` key it answers breaks 169 histories (the ones with timers). Dropping a migrate's target hash makes the
  fold refuse ("migrate names a flow we do not hold", 486 histories). Not needed: `pid`, the kind, and `due` (my step
  function never reads `due`; a rule that does, like time left at a send, would need it). The child's own `rev` broke
  1,593 histories only because my `repeat` entry names it as `firstHeard`. It should name an entry id.
- **A clock read.** An old runner that read the clock, recorded at one time and replayed at another, was flagged once
  at a shifted clock and 0 times at the same instant: a false drift that depends on when you replay. With a clock that
  throws on a read (flow-timers.md, D146), the same runner fails every replay with `ClockRead`, naming the read.
- **Snapshots.** Memory saved by one runner and loaded by one with a renamed memory field crashed in 227 of 400
  cases; an upcaster fixed all 400; folding from the record needed nothing (0 mismatches for the rename).
- **Speed.** The 7,501-entry run folded in 29 ms in place (about 4 microseconds an entry) and in 6,696 ms with a
  deep copy per step. 50 scrub positions, each refolded from zero, took 715 ms. Memory grows with the run (180 KB:
  2,499 closed rounds, 7,500 counted keys), so a long run needs the checker's bound on entries (provenance P8).

## Per source

### Temporal

The closest match and the only one with a replayer, a history viewer, a reset and per-history version flags. A person
sees **the recorded history**, not a replay: the Web UI's views read events, and its import "does not ... replay the
Workflow code". Replay is a developer tool (SDK replayer in tests, a debugger plugin that stops at each workflow
task), with a CI recipe: replay a sample of recent histories and fail on any error. The check is looser than ours. The
Go matcher compares command type and ids, and the docs say arguments and results are not compared. Ours compares the
move's content (outcome, route, counts), which is what caught M4 and M8. Reset copies history to a task boundary and
continues live, which is our `fork`. The part we lack today is **SDK flags**: a behavior change is gated by a flag
that is written into the history the first time it is used, and replays honor flags found there. That is a better
shape than one version string, because a runner release can change one rule without orphaning every old run.

### Restate

A journal is shown as a table (index, type, completed, entry JSON) through CLI, SQL and the UI. It is kept only while
an invocation is active unless a retention time is set, so "show me last week's finished run" needs a retention choice.
Each invocation is pinned to the deployment that started it, and RT0016 names the two causes of a mismatch (code
changed without a new version, or non-determinism). I found no replay or fork command in the docs I read or in the
admin API page list (`cancel`, `delete`, `kill`, `purge`, `purge-journal`). Not read: the journal protocol, the UI.

### DBOS

Fork is the most person-shaped: click a step in the trace timeline, get a new run that copies inputs and steps up to
there and runs on, optionally on a new application version (used to patch a run that failed on a bug). Rewind does the
same under the old id for a finished run. Both re-run from the chosen step with earlier outputs replayed from the
record. A mismatch is a runtime error when one execution recorded different results for one step. I found no current
page for DBOS time travel (only old screenshots in the docs repo), so I cannot say what it shows.

### Azure Durable Functions and the Durable Task framework

Replay is the engine: the orchestrator re-runs from the top against its history on every wake. The docs are the
clearest on the clock rule and on version pinning (an instance keeps one version; keep old code paths unchanged).
Two limits matter here: rewind works only on `Failed` instances, and **does not support instances that use durable
timers**. Our fold handled timers once the host's instant was a recorded entry, but a rewind-like repair of a run that
waits on a person is where Azure gave up, so the stale-timer and late-answer histories must stay in the golden set.

### Event sourcing (an overview article, the Azure Architecture Center, Pekko, Marten)

These rebuild state from facts. The facts are immutable, old shapes are promoted on read (upcasting, event adapters),
snapshots are an optimization taken every N events, and an unreadable snapshot may fall back to replay unless events
were deleted. They fold a simple apply, not a decision. Ours folds a decision (the step function), which is why a
runner change can alter old moves, and why the engines that do this (Temporal, Azure) need versioning rules. The
overview article adds that outside calls need a gateway that knows it is in replay; our step function returns sends and never makes
them, so the fold has no outside effect to guard. An unread alternative: record the decided move and rebuild memory by
applying it without deciding again (apply-only), immune to decision bugs but blind to them. Untested.

## What this means for our language

Every spelling is a placeholder. "Agrees" and "changes" name the earlier file.

**P1. Views read the record; two tools call the step function.** The live graph, scrub, timeline and `why` read entries
(uses, round, gate, waits, end), no step function, so they survive a runner upgrade. `fabsh replay <run>` and `fabsh
fork <run> --at <entry> --answer ...` are the only callers. *Agrees with* provenance P4; *changes* its "live graph is
a fold to the head" to "a read of the head".

**P2. `fabsh replay`.** Folds the runner over the entries from outside, compares projections, and reports the first
difference as one diagnostic `flow/replay-drift` with a `record` place (stream and entry id), field name, recorded and
computed value. `--all` keeps counting with the runner's own memory (what I did). It never runs a step and never sends.
It prints the runner version the run was recorded under next to the one folding it, so a person can tell "your code
changed" from "the run is odd". *Agrees with* provenance P4, versioning lesson 11.

**P3. `fabsh fork`.** Copy entries up to a hearing boundary, feed one changed answer, continue live. It refuses a cut
inside a hearing (a hearing is the outside entry plus the flow-made entries after it). It prints the later recorded
inputs it did not carry over (about 4 to 8 on average here) so a person sees why. Never fold the old tail. *Agrees with*
agents P4, Temporal reset, DBOS fork; *adds* the orphan count and the boundary rule. Arming the host's timers again in
the new run needs a decision (open: Azure's rewind refuses timers).

**P4. What the record carries.** Placeholder field names.

| Where | Field | Why (evidence) |
| --- | --- | --- |
| `started` | flow hash, args, runner version, behavior flags used | hard pin; Temporal SDK flags; Azure and Restate pin a version per run |
| outside entry | step name, case, declared fields (round key included) | the fold cannot run without them (2,005 of 2,005 break) |
| outside entry | `delivery`: the send key this answers | timers and stale answers (169 histories break without it) |
| outside entry | child's `rev`, `pid` | audit only; no move reads them; `firstHeard` names an entry id |
| `armed` entry | the instant the host minted, and its delivery key | the fold never reads a clock; a timer is an input |
| `migrated` entry | target flow hash, carried and dropped routes | refuse to fold without it; counts depend on the carry rule |
| every move | `outcome`, `route`, `uses {n, max}` | the smallest set that caught all nine bugs |
| every move | `sent` (as a set), `gate`, `raised`, `opens`, `reason` | what people read; redundant for detection |
| flow-made entry | `from.kind: flow` and the entry it follows | the hearing boundary for scrub and fork |

*Agrees with* provenance P1 and P2; *changes* `firstHeard` and the child's `rev` (above); `sent.result` stays out of
the body (cutstep lesson 4).

**P5. Compare the move, not the entry.** The drift check projects outcome, route, uses, sends as a set, then compares
canonical JSON. Never the whole entry, never send order. Put this in the spec as a rule with a case.
*Agrees with* flow-spec.md's run cases being the step function and nothing else.

**P6. Runner version and golden histories.** Record the runner version and the behavior flags a run used (placeholder
`started.runner`, `started.flags`). Keep one golden history per behavior (the five above, 60 entries) and replay them in
CI on every runner change; a changed move is a version bump or a flag, never a quiet fix. Add a golden history each
time a bug slips past. Keep one recorded by each released runner, as Temporal's TypeScript SDK does.
*Agrees with* versioning P8 (80%) and gives it a count: three of nine bugs need a timer, a migrate or a join history.

**P7. The fold's clock dies on a read.** Pass the fold an environment whose `now` throws, and make every timer a
recorded entry. A rule that reads a clock then fails the same way on every replay, naming the read. *Agrees with*
timers D146. No Azure-style `isReplaying` flag is needed, since the fold makes no outside call.

**P8. No snapshots in v1.** The record lives as long as the run, and a fold of thousands of entries takes milliseconds
in place. Do not deep-copy memory per step (230 times slower here). A snapshot is a cache of a runner's own memory
shape, and it crashed on a rename; if one ever ships, keep the optional-snapshot rule (fall back to the record).

**P9. Audit, not boot (the 0004 tension).** 0004 says boot "installs without replaying anything", and
effect-workflow.md lesson 5 says avoid replay. Both stand: this fold holds no state, makes no call and runs on request.
The conflict would come only if boot used the fold, because memory can differ before a move does (answer item 6 and the
bug table). So States stays the boot path (settled lean, Dec 80, with C63 still open). **Owner calls:** (a) is the fold
audit-only, as here? (b) add a digest of declared memory to each entry? My lean on (b) is no for v1, 60%: it catches
the memory-only bugs up to 9 entries sooner, but moves already catch them within a few entries in the cases that
matter, and a digest of runner internals flags every refactor.

**Where this agrees and conflicts.** No settled ruling is overruled. It touches C63 (record against States), which stays
the owner's call, and adds one small change to provenance P2 (`firstHeard`).

## What this cannot tell us

- **The step function is mine, not the runner.** The prototype has none, so "0 mismatches" shows that the harness, the
  record shape and the comparison are consistent, not that the real runner (Effect, Schema decoding, the Ledger) will
  be deterministic. Real risks (a `Map` order, a decoder default, an id built from a clock) are untested.
- **The bugs and the hand-made histories come from me.** The nine bugs are plausible, not sampled from real releases,
  and the hand-made set was written with them in mind. The random run is the fair number. Bugs I did not think of are
  not counted.
- **The model is small.** One settled line and one two-reviewer line. No count gate (`2 of`), family, withdraw, money,
  `down`, nested scripts or a person step with escalation beyond one hop. Timers are a placeholder entry design (the
  host's instant as its own entry), not the cut-tested one in flow-timers.md (open C83).
- **Fork's later inputs.** I counted orphans by "does a send exist for this step", a looser test than matching delivery
  keys. The 80 to 89% could move a few points.
- **What people do with these views.** No source gave usage or a measured user study (no grade C). I cannot say whether
  a person reads the timeline, the replay or the graph more.
- **The digest and apply-only ideas** were tested in part (the digest) or not at all (apply-only).
- **Speed** is one laptop, one run shape, a loop with no cap (the settled line's `c.red -> b.fix` has none), used only
  to make a long run.

### Read in part, or not read

No summarizing fetch tool was used. Files came as raw text from GitHub (`gh api`, or `curl` with HTML stripped by a
script) and were searched, then read around the hits. None was read front to back.

- Read around the hits: Temporal Workflow Definition, Events, Web UI, CLI `workflow reset`, Go and TypeScript testing
  docs; `sdk-go` `internal_task_handlers.go` (the matcher) and `internal_flags.go`; `sdk-typescript` `debug-replayer`;
  Restate introspection, versioning, errors (RT0016), SQL tables; DBOS workflow management and tutorial; Azure
  orchestrations, code constraints, instance management, orchestration versioning; Pekko schema evolution and snapshot
  pages; Marten versioning; the Event Sourcing overview article and the Azure Architecture Center pattern (HTML stripped).
- Not read: Temporal's Event History walkthrough (the page was a short stub), patching and worker versioning pages,
  protobuf messages; Restate's journal protocol and UI; DBOS time travel (no current page found) and the Conductor
  dashboard; Azure's Durable Task Scheduler dashboard; the overview article's Retroactive Event page; EventStoreDB and Axon docs; any
  book on event versioning (one is linked from Marten's page).
- Not checked: whether Temporal's reset page in the CLI docs and the Events page agree on every valid reset point.
- Earlier files used without rereading their sources: flow-provenance.md, flow-cutstep.md, flow-versioning.md,
  flow-agents.md, flow-timers.md, effect-workflow.md and the index.
