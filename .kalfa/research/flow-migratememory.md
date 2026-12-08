---
summary: When the owner sends `migrate` from flow data h1 to h2, what gives a route, a gate, a round or a family instance its identity across the edit, which run memory carries over (cap uses, open rounds, open asks, gate counts, timers), and when the migrate must be refused, read from Camunda 7 and 8 process instance migration, Temporal versioning, reset and update options, Erlang/OTP code_change and appup, XState persisted snapshots (stable and the next line), Kubernetes CRD conversion and Flink savepoints, with a recommendation for decision 64 and contradiction C47.
---

# Carrying a live run's memory onto edited flow data

Read on 2026-12-08. Sources are raw repository files and raw HTML pages with the tags stripped. No summarizing fetch
was used to read a source. One web search located the Camunda REST page, and I then read the page itself. Every
spelling of ours below is a placeholder. Earlier files are named by file name. Nothing here ran.

## Answer first

**Ship `migrate` in v1, but only the narrow kind: the run keeps its own history, and everything else is refused with a
list.** Lean yes, 60%. The earlier lean was no, 55% (flow-language-index.md, decision 64). This file flips it for one
reason: a held run (flow-versioning.md) has no cure but killing it, and a kill burns the caps, the grant and every live
step. It also gives the narrow kind a check that no source has, because only our flow is a pure fold over a recorded
answers log.

What the sources say, in five lines:

1. **Identity is a name the author gave, never a position and never a generated number.** Flink says generated ids
   "are sensitive to program changes". Camunda maps by element id and type. Temporal matches an activity by type and
   id. XState finds a state by its key path. Our `as` names are the ids.
2. **Carry only what has an identity on both sides. Everything open is carried, dropped by name, or refused.** Camunda 8
   says "All active elements require a mapping". Flink fails by default on state it cannot place.
3. **A migrate is one all-or-nothing step that fires nothing and recreates nothing.** Camunda 8: "all active elements
   or nothing". XState's hot swap returns false and leaves the actor unchanged. OTP rolls back on `{error, Reason}`.
   No re-asks, no restarted timers, no new sends.
4. **Validation of the model is not validation of the run.** Camunda 8 says its migration "doesn't detect" a situation
   the run could never reach by itself. We can do better: derive the memory from the log under h2 and compare.
5. **The cure for an edit that rewrites history is a new run, not a bigger migrate.** Temporal's answer is a reset to an
   earlier event. Ours is `fork` (flow-agents.md P4), with `--rewrite` left for v2.

**What to do, in four lines:**

- **Carry by identity:** step by name, program and args; route by source case and target; round by opening route and key
  field; gate by name and cases; family instance by family and key; ask by step and key hash.
- **Refuse** a changed live step, a removed step with open work, any gate roster edit while a round of that gate is
  open, a decision that would flip, a changed round key, a shrunk family, a stale base hash, and any difference
  between carried and derived memory.
- **Record** the explicit pairs (renames, drops) in the `migrated` fact, so a replay never infers identity again.
- **Defer to v2:** history rewrites, restarting a live step as part of the migrate, behavior-based pairing.

**Cost.** On top of the 150 lines flow-versioning.md P5 already sizes for the three facts: carry about 220 lines,
refusals about 230, report about 120, replay cross-check about 100. That is about 670 lines of code and about 450 of
tests, in 6 to 8 files, 20 to 28 agent hours. A read-only `--check` alone (same code, no apply) is about 450 lines and
10 to 14 hours. Not shipping it costs nothing now and leaves "stop the run and start again" as the only cure.

**How sure.** 75% on the identity table. 70% on refusing roster edits mid-round. 60% on shipping the narrow kind in v1.
50% on the replay cross-check (my idea, no source does it, and it may be too strict). 55% on storing pairs and not the
carried memory in the fact.

## Ranked lessons

Ranked by how much each changes decision 64. Tags: steal, avoid, open.

### 1. steal: identity is a stable name the author chose

Flink's savepoint holds "a map of `Operator ID -> State`". Without a set `uid` the ids "are generated automatically",
they "depend on the structure of your program and are sensitive to program changes", and reordering stateful operators
then "would result in you not being able to restore"
([savepoints](https://github.com/apache/flink/blob/master/docs/content/docs/ops/state/savepoints.md)). Temporal shows the
same trap from the other side: replay compares each new command with the event "in the same location within the
sequence", so reordering a timer and an activity is a non-determinism error
([workflow definition](https://github.com/temporalio/documentation/blob/main/docs/encyclopedia/workflow/workflow-definition.mdx)).
Position is identity there, and it is why code edits are so narrow. Our rule "everything is named and nothing goes by
position" (settled) already picks the safe side. Identity must be read from the normal form (decision 59), where route
and send order carry no meaning.

### 2. steal: the cheap default is "same id, same type, same scope", and anything else is a written pair

Camunda 7 generates instructions for "equal activities": the same type, the same id, and the same parent scope. The
rest is a hand-written `mapActivities`
([guide](https://docs.camunda.org/manual/7.21/user-guide/process-engine/process-instance-migration/)). Camunda 8 adds
"You cannot map an element to an element of a different type"
([migration](https://github.com/camunda/camunda-docs/blob/main/docs/components/concepts/process-instance-migration.md)).
Ours: a step is the same step when name, full program name and literal args are the same. A different program or a
different arg is a different step. A rename is a pair, and the graph op `rename` (flow-interactive.md P4) already makes
one.

### 3. steal: all or nothing, and a refusal leaves the run alone

Camunda 8: "The migration runs in a transactional manner, meaning that it is migrating all active elements or
nothing", and a refused migration returns "a rejection message that explains the reason" while the instance "remains in
its current state". XState's hot swap, built for dev reloads, returns `false` "leaving the actor unchanged" on five
named conditions (a missing state, an unresolvable child, a pending timer that points at a restarted child, a rejecting
validator, and more)
([hotSwap.ts](https://github.com/statelyai/xstate/blob/54002ab609ef27c15fa4cdd57303266bf51b5e10/packages/core/src/hotSwap.ts)).
OTP: a `code_change` that returns `{error,Reason}` makes "the ongoing upgrade fail and roll back"
([gen_server](https://github.com/erlang/otp/blob/master/lib/stdlib/src/gen_server.erl)). One hub step, one reply.

### 4. steal: open work with no mapping is refused, not cancelled

Camunda 7 cancels an unmapped activity "before any migration instruction is applied", and runs its end listeners
(guide, Operational Semantics). Camunda 8 went the other way: "All active elements require a mapping" and "The number of
active elements cannot be changed", with cancel plus add left to a separate modification call. Flink restore "will
therefore fail" on state for a deleted operator unless you pass `--allowNonRestoredState`, and warns that misuse "could
result in significant issues with the correctness". Take Camunda 8 and Flink: refuse by default, and drop only what
the owner names.

### 5. steal: a migrate fires nothing and recreates nothing

Camunda 8: "We do not recreate jobs, reevaluate expressions, and reapply input mappings", and a migrated user task
"remains assigned to the same user". Camunda 7 keeps a timer's old trigger unless `updateEventTrigger` is set, and an
updated trigger "does not take into account that a certain amount of time has already elapsed". XState restore "runs no
transitions and re-executes no actions", and a timer resumes "toward the original deadline"
([persistence](https://github.com/statelyai/xstate/blob/54002ab609ef27c15fa4cdd57303266bf51b5e10/docs/persistence.md)).
OTP's `gen_statem` calls a state change made by `code_change` "a state rename and not a state change", so no enter
call runs ([gen_statem](https://github.com/erlang/otp/blob/master/lib/stdlib/src/gen_statem.erl)). So: an open ask is
not re-asked, a deadline stays an absolute time, a cursor does not move, and no route fires because of the migrate.

### 6. steal the idea, invent the use: check the carried memory against the log

Camunda 7 lists "Aspects Not Covered by Validation": the engine "can only validate that the process model can be
migrated" (guide). Camunda 8 ends with "Use at your own risk": mapping the open task to an earlier one leaves the run
"stuck on the parallel gateway", and "The process instance doesn't detect these situations". Temporal does check
behavior: the commands a new build emits are compared with the recorded history on replay. Our flow is a pure function
over recorded answers (settled, decision 6), so we can compute what h2 would believe from the log and compare it with
what we carry. Tag: invent, 50%. See P4.

### 7. steal: the carry is a function of the pair, and a pair is checked at both ends

OTP's `code_change(OldVsn | {down, Vsn}, State, Extra)` is written per version pair, and a downgrade is the same call
with `{down, Vsn}` ([appup cookbook](https://github.com/erlang/otp/blob/master/system/doc/design_principles/appup_cookbook.md)).
XState's `machineVersions().migrateSnapshot` takes one migration per source version, an exact one before a `'*'`, and
validates the result against the target's schema; no match is an error
([machineVersions.ts](https://github.com/statelyai/xstate/blob/54002ab609ef27c15fa4cdd57303266bf51b5e10/packages/core/src/machineVersions.ts)).
Kubernetes conversion may not change `name`, `UID` or `namespace`, and "should not be used to enforce validation
constraints" ([CRD versions](https://github.com/kubernetes/website/blob/main/content/en/docs/tasks/extend-kubernetes/custom-resources/custom-resource-definition-versioning.md)).
Ours: the language owns one carry function (the memory has a fixed shape), the owner supplies only pairs, and the same
function runs both ways, so a rollback to h1 is a migrate.

### 8. steal: stamp what the run is on, and refuse a stale base

Camunda's plan names the source and target definition ids. XState v6 stamps `machine: { id, version }` in every
persisted snapshot and has an explicit `unversioned` entry for old data. A migrate names `from` and `to` hashes, and a
run that is no longer on `from` refuses. A resend of the same message is a no-op, not an error (P10).

### 9. steal: small steps, at a wait state

Camunda 8: "Often it's safer to migrate in multiple smaller steps", and the run "must be in a wait state". OTP: change
code "in as small steps as possible" (per flow-versioning.md lesson 8). Temporal moves a pinned run at a
Continue-As-New boundary "without requiring patching". Our hub step is always a wait state. The boundary that matters
is the round: gate rosters change only when no round of that gate is open.

### 10. avoid: dropping memory without saying so

XState v5's `restoreSnapshot` skips a child whose source it cannot find, and skips history references it cannot
resolve, with a dev-only warning
([StateMachine.ts](https://github.com/statelyai/xstate/blob/main/packages/core/src/StateMachine.ts)). Its docs list
"Incompatible state" as a caveat with no check
([persistence](https://github.com/statelyai/docs/blob/main/content/docs/persistence.mdx)). The next line validates and
reports `InvalidSnapshotError`. Kubernetes' `None` strategy "is unlikely to lead to good results if the schemas differ".
Ours: the report lists every memory item as carried, new, dropped by pair, or refused. A silent drop is a bug.

### 11. steal the split, open the spelling: change a cap and reset a cap are two acts

Temporal's `update-options` changes a running activity's retry policy and leaves the count alone. `reset` sets the
attempt count back to 1, keeps heartbeat details, and "Reset doesn't restart the Schedule-To-Close Timeout"
([update-options](https://github.com/temporalio/documentation/blob/main/docs/encyclopedia/activities/activity-operations/update-options.mdx),
[reset](https://github.com/temporalio/documentation/blob/main/docs/encyclopedia/activities/activity-operations/reset.mdx)).
Ours: a migrate carries uses and takes the new `max` from h2. A reset of uses is a separate act. Open: whether v1 has
one.

### 12. open: edits that rewrite history

Camunda 8 supports "Correct mistakes in a process instance" and sends the rest to modification or cancel plus "run a
process segment". Temporal's Reset-with-Move goes back to an earlier event and moves to new code, and warns it is "Not
idempotent". XState docs prefer event sourcing as "less prone to incompatible state". For us the history-rewriting edits
are: raise a cap after it was hit, change a route that already fired. In v1 these are refused and `fork` is the road.
Open: how much of that is the common case. If it is most of it, the narrow migrate is not worth shipping.

## Per source area

**Camunda 7.** A migration plan is a list of instructions, source activity to target activity, built by hand or by
`mapEqualActivities`. A plan is validated twice: at creation (same type, one to one, "Hierarchy Preservation") and at
execution against the live instance ("Completeness": every leaf activity instance needs an instruction)
([guide](https://docs.camunda.org/manual/7.21/user-guide/process-engine/process-instance-migration/)). Reports come back
as lists: instruction reports with `failures`, and per-instance reports with "general failures" such as non-migrated
jobs ([validate](https://docs.camunda.org/manual/7.18/reference/rest/migration/validate-migration-plan/),
[report](https://docs.camunda.org/javadoc/camunda-bpm-platform/7.20/org/camunda/bpm/engine/migration/MigratingProcessInstanceValidationReport.html)).
What carries: activity, task and variable instances. A multi-instance activity keeps its state: "two instances out of
five being active" stays so, and that is our family. Parallel and inclusive gateways carry their waiting tokens if the
target has "at least the same number of incoming sequence flows". What does not: a timer's trigger resets only on
request.

**Camunda 8.** Same shape, stricter. Every active element needs a mapping, the number of active elements cannot change,
the run must be in a wait state, and the whole migration is transactional. A joining gateway needs three
instructions: the active element, the gateway, and the taken sequence flow
(that is gate memory carried by member). Migration goes older to newer, newer to older, or to another definition. The
page ends with a warning that a migration can create a state "not reachable by the regular execution" and is not
detected.

**Temporal.** The flow is code, so identity is the position in the command sequence plus activity type and id.
"Replay matches a scheduled Activity by its Activity Type and Activity ID", and an already scheduled activity "uses the
arguments and options recorded when it was scheduled". That is the same rule as ours for an open ask: the live thing
keeps what it started with. Moves are explicit acts: `update-options` with a versioning override moves a pinned run;
Reset-with-Move resets the history to an event and applies the override atomically
([recover pinned workflows](https://github.com/temporalio/documentation/blob/main/docs/production-deployment/worker-deployments/recover-pinned-workflows.mdx),
[roll out and pin](https://github.com/temporalio/documentation/blob/main/docs/production-deployment/worker-deployments/worker-versioning/roll-out-and-pin.mdx)).
A reset "creates a new Workflow Execution ... The Event History is copied from the original execution up to and
including the reset point" ([event](https://github.com/temporalio/documentation/blob/main/docs/encyclopedia/workflow/workflow-execution/event.mdx)).
Continue-As-New carries "your latest relevant state" as typed arguments the author chose
([continue-as-new](https://github.com/temporalio/documentation/blob/main/docs/encyclopedia/workflow/workflow-execution/continue-as-new.mdx)).
The recover runbook is cautious: it says to repeat only the idempotent commands, and run the non-idempotent reset
"exactly once per affected batch".

**Erlang/OTP.** State is one term and the new code's author writes the conversion. The release handler suspends the
processes that use the module, calls `code_change`, and resumes them ("synchronized code replacement"). `Extra` is the
operator's argument. The old and the new version are both named in the call, up or down. A failed conversion rolls
back. There is no identity problem because the process is the identity; the cost is that the author must write the
function per pair, which is why the cookbook says to keep steps small
([release handling](https://github.com/erlang/otp/blob/master/system/doc/design_principles/release_handling.md),
[appup](https://github.com/erlang/otp/blob/master/lib/sasl/doc/references/appup.md)).

**XState.** Identity is the state key path. In the stable line `getStateNodes` throws when a key no longer exists, but
children with no resolvable source and unresolvable history references are skipped without an error. The `next` line adds
three things: a stamp `machine: { id, version }` on every snapshot, `validatePersistedSnapshot` (unknown state, bad
child, bad timer all become `InvalidSnapshotError`), and `machineVersions().migrateSnapshot` with one handler per source
version. `hotSwapActorLogic` is the closest thing to our migrate: it keeps a child running when its logic is the same
object, restarts the others, and refuses when "context or a pending timer references a child that would restart". It
says an active atomic state "may have gained substates whose initial states are now active too", which is the added
member problem in another dress. `persistedSnapshotValidation.ts` in the same commit turns an unknown state, a bad
child and a bad timer into one `InvalidSnapshotError`
([source](https://github.com/statelyai/xstate/blob/54002ab609ef27c15fa4cdd57303266bf51b5e10/packages/core/src/persistedSnapshotValidation.ts)).
Read the `next` files as a design in progress, not a release.

**Kubernetes.** Conversion is a function of the pair, the star shape goes through one internal form (so each version needs one
conversion in and one out), and the change rules say it "must be possible to round-trip your change ... with no loss
of information" ([API changes](https://github.com/kubernetes/community/blob/master/contributors/devel/sig-architecture/api_changes.md)).
Stored objects are "never converted automatically" and `storedVersions` lists every version that was ever stored.
Conversion that fails returns `Failed` with a message and "can disrupt read and write access". For us the lesson is the
round trip: carry h1 to h2 and back must give the same memory for every identity both sides share.

**Flink (added, not in the brief).** Operator ids are the identity, state for a new operator "will be initialized
without any state", state for a removed one fails the restore unless allowed. It is the cleanest statement of the
carry, new, drop, refuse split.

## Which memory carries, by kind

Memory kinds come from flow-gates.md, flow-ledgercursor.md P3, flow-hitl.md, flow-budgets.md and flow-programlife.md.
"Same" means the identity matches on both sides of the pair.

| Memory | Identity | Same: carries | New in h2 | Gone in h2 | Refuse when |
| --- | --- | --- | --- | --- | --- |
| Step life | step name, full program name, literal args | the life, untouched | starts at first send | open work: refuse. None: life ends by policy, not by migrate | args or program differ on a live life |
| Heard cursor | the step's name (follows a rename pair) | the number | first contact (head at the time) | dropped with the step | step has an unheard answer h2 cannot route |
| Route uses (cap) | source step and case, target step and input | the count; the cap value comes from h2 | zero | dropped, listed | never (a lowered cap below uses is a warning, the route is spent) |
| Round | opening route, key field | open keys, order, current | none until it opens | open round: refuse | key field or its type changes |
| Round member | step name | sent, answered, newest answer | not asked in an open round | open round: refuse | roster edit while a round of that gate is open |
| Gate memory | gate name, its case, member names | newest answer per member per round, `decided` | empty | dropped with the gate | N or cases change so an open round would now decide |
| Family instance | family name, key value | the life and its answers | started on first send | stays up until a drop | ceiling below live instances, or family to plain step |
| Open ask | step, hash of the input key | the ask, its deadline, its asker | none | refuse (needs a named drop) | the key shape changes |
| Deadlines, timers | the ask or round they belong to | the absolute time | set when the thing starts | go with the thing | never |
| Spent money, meters | step name (follows a rename pair) | spent never resets | zero | refuse if unspent share is live | never (flow-budgets.md owns the rest) |
| Late-answer filter | round key | the keys already closed | none | none | never |
| Pin table | step, full name, digest | the table | first start | dropped with the step | `needs` grew (flow-versioning.md P7) |

Two rows need a reason. The roster row: a round that opened with members r1 and r2 cannot be satisfied by r3, who was
never asked. Freezing the roster would let the gate answer `met` on two reviewers while h2 reads "all of three", which
is a weaker check than the text says. Asking r3 now would break "a migrate fires nothing". So v1 refuses and the owner
waits for the round to close. The money row: a spent counter that resets on a rename is a budget escape (flow-budgets.md
makes the share belong to the step name).

## Trace: a rename, an added reviewer, a raised cap and a changed reviewer, in one go and then in steps

Flow h1 (placeholder spelling, one step per row, the real grammar is not frozen):

```
build --ticket 7 as b { pushed by push -> r1.check & r2.check }
review --by @scout as r1
review --by @mira as r2
all of (r1, r2).approved as q { met -> c.check, unmet max 2 -> b.fix }
ci as c { red max 2 -> b.fix }
```

| # | When | What happens | Memory after, only what changed |
| --- | --- | --- | --- |
| 0 | 09:00 | Run starts on h1. Only `b` starts. | lives {b}; heard {b:0}; uses q.unmet to b.fix 0/2, c.red to b.fix 0/2 |
| 1 | 09:40 | `b` answers `pushed {p1}`. Round p1 opens, `r1` and `r2` start and are asked. | heard {b:1}; round p1 {r1 sent, r2 sent} |
| 2 | 10:05 | `r1` answers `changes {p1}`. The gate cannot be met, so it answers `unmet`. `b` gets `fix`. | uses q.unmet 1/2; round p1 decided unmet |
| 3 | 10:30 | `b` answers `pushed {p2}`. Round p2 opens, p1 is closed by the newer key. | round p2 {r1 sent, r2 sent}; heard {b:2} |
| 4 | 10:40 | `r2` answers `approved {p2}`. | gate q p2 newest {r2: approved} |
| 5 | 10:59 | `r1` answers `changes {p2}`. It is in the answers stream, and the hub has not heard it yet. | nothing yet |
| 6 | 11:00 | Owner sends `migrate` with four edits, no pairs: rename `b` to `build`; raise `unmet` to `max 3`; add `r3` to the gate; change `r1` to `--by @alex`. | **refused, run unchanged.** Four lines in the report, below. |
| 7 | 11:02 | Owner sends again with `rename b=build`, keeps `@scout`, no `r3`, cap `max 3`. Check passes. Replay of the log under h2 gives the same uses (1), the same round p2, the same cursor. Fact `migrated {h1 to h2, pairs [b=build], at 14}`. | uses q.unmet to build.fix 1/3; heard {build:2}; round p2 unchanged |
| 8 | 11:03 | The hub hears row 5. It routes under h2: gate unmet, use 2 of 3, `build` gets `fix`. | uses 2/3 |
| 9 | 11:21 | The hub restarts. Replay uses h1 before position 14, h2 after, and the pair from the fact. | same memory. No second migrate, no second send |
| 10 | 12:30 | Round p3 has closed `met`. Owner migrates again to add `r3`. No open round of `q`: carries. `r3` is new with no memory and is asked from p4. | `migrated {h2 to h3, pairs []}` |
| 11 | 12:31 | The same message arrives again (a retry). Same key. Success, no second fact. A different migrate from h2 arrives too. | refused as stale: the run is on h3 |
| 12 | Day 2 | `q.unmet` is spent (3 of 3). A `limit` route (in h3) asked a person, who has not answered. Owner raises the cap to 4 and migrates. | **refused: history differs.** Under h2 the third `red` would have gone to `b.fix`, the log says `limit`. |

The row 6 report (placeholder codes under `migrate/`, in `@kalfa/diagnostics` shape, one per mistake):

```
error migrate/open-work-unmapped: step b is gone from h2, its life is up, round push is open and 2 routes read it
  hint: rename b=build   (or drop b, which stops it and is a separate message)
error migrate/gate-roster-open: gate q gains r3 while round p2 of q is open (r1 sent, r2 approved)
  hint: wait for round p2 to close, then migrate again
error migrate/step-changed: r1 has --by @scout in the run and --by @alex in h2, and its ask for p2 is open
  hint: migrate after the ask is answered, or send a restart of r1 as its own message
ok    q.unmet to b.fix: cap 2 to 3, uses 1 carried
info  unheard answer r1.changes {p2} will route to q.unmet under h2
```

Where the design is tested. Row 6 shows the all-or-nothing rule: the one fine edit (the cap) waits for the owner to
fix the other three. That is the Camunda 8 rule and it is annoying. Row 8 shows why the check must look at the answers
stream, not only at memory: an unheard answer will be routed by h2, so h2 must have a route for it. Row 9 is the
restart a toy example hides: the fact has to carry the pairs, or a newer checker could pair differently on replay. Row
11 is the repeat and the race. Row 12 is the break: the most wanted edit is refused. If that edit is the common one, the
narrow migrate is not enough (lesson 12).

Not traced: a migrate while a `--hold` is running on a held step (flow-versioning.md row 9 says the hold ends). I think
the rule is the same: the migrate applies the repin, then the owed send goes out under its old key. That is a send, so
it conflicts with "fires nothing" unless a held send counts as already owed. I say it does, 60%.

## Proposals for our language

Every spelling is a placeholder. Each says where it agrees or conflicts with an earlier file.

**P1. Identity is read from the normal form, by name.** The table above. Step: name, full program name, literal args
(family: name and key shape). Route: source step, source case, target step, target input. Round: opening route and key
field. Gate: name, case, member set. Ask: step and key hash. *Agrees with* flow-versioning.md P5 ("by route id (source
case to target input)") and refines it: the route id there omits the two step identities, so a changed target would
share an id with the old one. *Agrees with* D59, flow-parsing.md P10 and flow-algebra.md L12: with a sorted form,
identity cannot depend on route order. Cost about 120 lines. Sure: 75%.

**P2. `migrate` is one hub message, applied in one step.** Body: `from`, `to`, `pairs` (renames), `drops`. The hub
reads the current memory, the unheard answers and the pin table, runs the checks, and either applies the carry and
appends `migrated`, or replies with the refusal list and appends nothing. It sends no new message, starts and stops
nothing, and moves no cursor. *Agrees with* flow-versioning.md P5 and flow-choreography.md L1 (one inbox, one writer).
*Narrows* flow-versioning.md trace row 9, which has the hold end and a send go out: the held send is already owed
(P8). Cost about 150 lines of hub code beyond P5's 150. Sure: 70%.

**P3. The refusal list.** One code per mistake, in the diagnostics shape (code, severity, message, place, hint). The
place is a path in flow data (so a line from an agent has one) plus the span when text exists. Codes (placeholders):
`migrate/not-live`, `migrate/stale-base`, `migrate/h2-fails-check`, `migrate/step-changed`,
`migrate/open-work-unmapped`, `migrate/gate-roster-open`, `migrate/gate-decision-changes`,
`migrate/round-key-changed`, `migrate/family-shrinks`, `migrate/unheard-answer-unrouted`, `migrate/needs-grew`,
`migrate/language-version`, `migrate/history-differs`. All errors are listed in one reply, not the first one only
(Camunda's reports list every failure). Warnings: `migrate/cap-lowered`, `migrate/cap-reset-by-new-route`,
`migrate/route-dead`. C44 (`fabsh/` or `flow/` prefix) is still open; I use `migrate/` as a stand-in. Cost about 230
lines. Sure: 70%.

**P4. Replay cross-check.** After the identity pairing, fold h2 over the run's recorded answers from the start (the same
fold as `replay`, flow-agents.md P4; no step runs) and compare, for every identity that exists on both sides: route
uses, round state, gate memory, decided cases. A difference is `migrate/history-differs` and names the first answer
where the two disagree, by log position. Identities new in h2 are skipped. This catches wrong pairings (a renamed route
left unpaired shows h2 believing it was used twice while we carry zero), a lowered or raised cap that changes an old
decision, and a gate edit that flips an old decision. It is Temporal's replay check pointed at our data. *Needs* decision
6 (the flow is a pure function; settled lean 80%) and the answers log kept for the run's life. *Conflicts with nothing,
extends* flow-agents.md P4. It may be too strict: it refuses every edit that changes how an old answer routed, even a
long closed round. A weaker form compares only open memory. Open. Cost about 100 lines. Sure: 50%.

**P5. Pairs are explicit, and the log stores them.** Renames and drops come from the graph ops (flow-interactive.md P4
`rename`, `removeStep`, `removeRoute`) or from flags. v1 never infers a pair. The refusal hint may suggest one when a
removed and an added step share program and args. The `migrated` fact holds `from`, `to`, the pairs and the drops, and
replay applies them with the language's carry function. *Agrees with* flow-versioning.md P5 (three facts). Open, 55%:
store the carried memory instead. That is robust to a carry bug fix, and it is bigger and hides the rule. Golden
histories (flow-versioning.md P8) cover the first choice. Cost about 60 lines.

**P6. A report with a table, and `--check` as the same function without the apply.** The reply lists every memory item
as carried, new, dropped or refused (lesson 10). `--check` returns it and appends nothing. It is also what an agent
reads to know what to edit. *Agrees with* flow-interactive.md P5 (a read-only graph first) and flow-enduser.md (honest
end line: it says what was proved, assumed and left). Cost about 120 lines. Sure: 80%.

**P7. v1 scope.** In: every edit that keeps the run's history explained by the log under h2, including adding a
route, a case route, a step, a family or a later part of the flow, and changing a cap not yet hit. Out, with a named
refusal and a road: restart a live step (send it as its own message), rewrite history (`fork`, a new run), infer pairs,
change a gate roster in an open round (wait), reset uses. *Conflicts with* index decision 64's lean (no, 55%): this
file leans yes, 60%. *Agrees with* flow-agents.md P4: `fork` is the fallback.

**P8. A held send is owed and goes out under its own key.** When the migrate ends a hold, the message the hold was
keeping is delivered once, keyed as before (flow-ledgercursor.md P4, flow-delivery.md). It is not a new send, and a
resend answers `Resent`. *Agrees with* flow-versioning.md row 9. Sure: 60%.

**P9. Cursors move only by pair.** The heard cursor is keyed by step name. A rename pair moves the number. A step with
no pair starts at first contact (head at the time, flow-ledgercursor.md P3). Without the pair the old step is
"gone" and refused. This protects against both wrong ends: cursor zero would route every old answer again, and
first contact would skip the unheard ones. Sure: 80%.

**P10. Idempotent and compare-and-swap.** The message key is a hash of `from`, `to`, pairs and drops. The same key again
returns success and appends nothing. A message whose `from` is not the run's current flow hash is `migrate/stale-base`.
*Agrees with* flow-delivery.md (keyed inputs) and flow-versioning.md P5 (the pin changes only by a logged fact). Cost
about 40 lines. Sure: 80%.

## Recommendation for decision 64 and contradiction C47

**Decision 64 (migrate in v1?):** Yes, the narrow kind (P7), 60%. Why: Dec 57 gives a run a held state, and a held run
whose flow lacks a route for a new case can only be fixed by editing the flow. Without migrate the cure is to stop and
start a new run, which loses the grant, the caps and every live step. Cost: about 1,100 lines with tests and 20 to 28
agent hours, and a failure mode the other options lack: a wrong carry corrupts counts quietly. P4 is the guard and is
only 50% sure. If the owner wants the smaller bet: ship `--check` and `fork`, no apply, 10 to 14 hours, 40%. Do not
ship the wide kind (renames by inference, history rewrite, restart inside migrate): Camunda 8 ships it with a "use at
your own risk" page.

**C47 (editing a live run):** the lean is "one migrate, atomic, narrow, with the pairs in the log". Both earlier files
(flow-versioning.md P5, flow-agents.md P1 and P4) are kept; the changes are the identity table, the refusal list and the
cross-check.

## What this cannot tell us

- **No source has our shape.** Camunda moves tokens in a drawn graph, Temporal replays code, OTP converts one term,
  XState restores one machine, Kubernetes converts one object, Flink restores keyed operator state. None carries gate
  counts and rounds between flows written by independent authors. The identity table and the refusal list are my merge.
- **The cross-check (P4) has no source.** Temporal's replay is the nearest and it works on code. Whether it refuses too
  much is unmeasured. I did not build it.
- **How often the wanted edit is history-changing.** Row 12 may be the common case. No source gives a rate. A trial on
  real stalled runs would.
- **Unnamed steps.** The settled notes say one name is one process and `as` names a new one, but do not say what a step
  without `as` is called. If the default name comes from the program, adding a second step of the same program forces an
  `as` on the first, which is an unplanned rename. Open, needs the owner.
- **What becomes of a removed step's life.** The table says "ends by policy". I did not read the takeover and restart
  laws (index C51), so I do not know if a dropped step can be stopped cleanly mid-ask.
- **Costs are guesses** sized against flow-versioning.md and flow-types.md, not built.
- **Open questions left:** whether a refused migrate is logged as a fact (I say no, reply only, 55%); whether
  `--expect <report hash>` should bind an apply to a checked report; whether a cap lowered below its uses is a warning
  or a refusal (I say warning, 60%); whether v1 has a separate `reset` of uses (lean no).

### Sources read, and sources not read or read only in part

Read in full as raw text: Camunda 7 process instance migration guide (HTML, tags stripped); Camunda 8 process instance
migration page (repository source, the supported elements table skimmed); Temporal workflow definition (determinism
sections), recover pinned workflows, roll out and pin (moving a pinned workflow), upgrade on Continue-As-New, activity
reset and update options pages (repository sources); OTP appup cookbook (Changing Internal State), release handling
(synchronized replacement), appup reference (suspend and resume parts); XState `restoreSnapshot` and `getStateNodes` in
the stable line, and `hotSwap.ts`, `machineVersions.ts`, `persistedSnapshotValidation.ts`, `persistedSnapshotFormat.ts`,
`machineVersion.types.ts` and the persistence docs in the `next` line at one commit; Kubernetes CRD versioning page;
Flink savepoints page.

Read in part: Camunda 7 REST validate and execute pages (7.18, the request and result fields, not every example) and the
instance validation report Javadoc (summary only); Temporal event page (the Reset section); Kubernetes API changes
(the compatibility rules and the round-trip test, not the whole 1,500 lines); `gen_server.erl` and `gen_statem.erl`
(the `code_change` callbacks and their docs only); XState `Actor`/`createActor` internals (not read, only the restore
path through `StateMachine.ts`).

Not read: Camunda 8 migrate REST and gRPC error code tables and the Operate UI guide; Camunda 7 Cockpit; Temporal's
patching page (taken from flow-versioning.md), the Java, Python and other SDK pages, the CLI reference for
`workflow reset`, and what `--reapply-exclude` does to signals in detail beyond the runbook; OTP `relup`,
`release_handler` and `sys:change_code` reference pages; XState `durable` and `persist` source and the v5-to-v6
migration guide; the Kubernetes Storage Version Migration page and webhook failure policy; Flink state schema
evolution and operator state redistribution pages. The XState `next` branch is a moving target: I cite one commit and
treat it as design evidence, not a promise. No page was read through a summarizing fetch.
