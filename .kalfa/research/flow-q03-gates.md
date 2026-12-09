---
summary: "q03 review: the line needs rounds plus one closed gate family (all of, N of, first of), keyed fan-out families and an opt-in withdraw; late answers are recorded, never routed; a failure end waits for all members so the end never depends on arrival order."
---

# q03: join, count, fan-out, race and cancel, and their rules for rounds and late answers

Written 2026-12-08 as one answer of a systematic review. It reads the gap file flow-gap-racelate.md whole and the
files the map names. Every spelling below is a placeholder. Files of ours are named by file name; they sit next to
this one.

## Question

Which join, count, fan-out, race and cancel constructs should the line have, and what are their semantics for rounds
and late answers?

## Answer

1. **Rounds come first, under every construct.** A split opens a round keyed by a field of the answer that fired it
   (the push). A new key closes the old round. An answer that names a closed round is late. Certainty: high.
2. **One closed gate family does join, count and race.** `all of`, `N of (...)` and `first of`. The settled AND join
   (`a & b ->` on the left) stays, and it means `all of` over the same round. A gate counts one answer per member per
   round, decides once, and saves the decision so a restart or replay never picks again. Certainty: moderate.
3. **A count gate has three ends: `met`, `unmet`, `broke`.** `met` and `unmet` decide as soon as the votes settle it.
   `broke` (a step failed, not a no vote) waits until every member has a final answer. Our run over 426 arrival orders
   shows this makes the end depend only on the final answers, never on their order. Certainty: moderate.
4. **A race is `first of`: the first non-failure answer in the order the flow heard it wins.** It ends `broke` only if
   every racer failed. Losers keep running unless the gate says `stop open`, and their later answers are recorded as
   late. Certainty: moderate.
5. **Fan-out is a family step named by key.** Its set is fixed when the split fires. It is read only through a gate. An
   empty list answers `empty`; a list over a ceiling answers `limit`. Nothing joins the family while it runs.
   Certainty: moderate.
6. **Cancel is a request, never a promise.** `stop open` (opt-in) asks open work in a closed round to stop. When the
   flow ends, it stops every step it started (shutdown, then kill). It monitors steps, never links. No automatic undo.
   Certainty: moderate.
7. **Late has two reasons and one outcome.** `late (round)` reads no clock. `late (due)` compares the answer's Ledger
   stamp with the `due` minted once, and only at the moment the flow would record a timeout. Either way the answer is
   recorded and never routed, and it is not an error. Certainty: moderate for the round reason, low for the due reason.

Overall certainty: **moderate.** Rounds and late-drop are high (Raft text, the workflow patterns page and two of our
runs agree, all checked). The rest rests on one A to C source each, or on our own runs, plus open conflicts below.

## Evidence

| # | Claim | Source | Grade | File | Stance |
|---|---|---|---|---|---|
| 1 | Count only current-term answers; reject a stale term. A round key plus "late dropped" makes a quorum safe. | [Raft paper, 5.1 and 5.4.2](https://raft.github.io/raft.pdf) | A | flow-gates.md | steal |
| 2 | A complex gateway counts but only activates; if the count never holds it "MAY cause a deadlock". So a count gate must answer both ways. | [BPMN 2.0.2, 13.4.5](https://www.omg.org/spec/BPMN/2.0.2/PDF) | A | flow-gates.md | avoid |
| 3 | Race is deferred choice: "the first to complete causes all other branches to be withdrawn"; multi-instance count is fixed once at start. | [BPMN 2.0.2, 13.4.4 and 13.3.7](https://www.omg.org/spec/BPMN/2.0.2/PDF) | A | flow-gates.md | steal |
| 4 | Cancel covers active work, compensation covers finished work only. | [BPMN 2.0.2, 13.5.5](https://www.omg.org/spec/BPMN/2.0.2/PDF); [Sagas](https://www.cs.princeton.edu/techreports/1987/070.pdf) | A | flow-branchfail.md | steal |
| 5 | One counting gate is the family: n=1 discriminator, n=m sync, 1<n<m partial join; safe only in a structured context; it "resets when all active incoming branches have been enabled". | [Workflow Patterns WCP-30](http://www.workflowpatterns.com/patterns/control/new/wcp30.php) | D | flow-gates.md | steal |
| 6 | A plain merge after an AND split is a multi-merge: two "changes" fire the fix twice; MAF's fan-in pairs answers across pushes. | [agent-framework _edge_runner.py](https://github.com/microsoft/agent-framework/blob/main/python/packages/core/agent_framework/_workflows/_edge_runner.py) | B | flow-agents.md | avoid |
| 7 | With no round key, a stale push-1 approval plus a fresh push-2 approval starts CI on a push one reviewer never saw. | Our small model run (52 to 174 states), flow-patterns.md | B | flow-patterns.md | steal |
| 8 | A two-end gate sends a reviewer outage to the builder as review notes (3 pushes, 2 fix rounds wasted); a third end `broke` fixes it. | Our gate-state enumeration and hand trace | B | flow-branchfail.md | steal |
| 9 | A fast gate's end flips by arrival order (broke vs unmet). | Our run over gates up to 4 members | B | flow-branchfail.md | open |
| 10 | Deciding `met` and `unmet` at once but `broke` only after every member answered removes every flip: 15 of the final-answer sets flip under a fast gate, 0 under this rule; the cost is waiting 1.5 more answers on average in 129 of 426 orders, only on the failure path. | This review's run (gates m=1..4, all n, answers yes/no/fail, every order; script in scratch, not kept) | B | flow-q03-gates.md | steal |
| 11 | `raceAll` "keeps waiting until one effect succeeds or every effect has failed", interrupts losers, waits for their finalizers; `raceAllFirst` takes the first settled. | effect 4.2.1 `src/Effect.ts` ([Effect.ts](https://github.com/Effect-TS/effect/blob/effect@4.2.1/packages/effect/src/Effect.ts)) | B | flow-gates.md, flow-branchfail.md | steal |
| 12 | A durable race saves its winner under a name; a restart returns the saved result. | effect `DurableDeferred.ts` L424-455, `WorkflowEngine.ts` | B | effect-workflow.md | steal |
| 13 | Restate decides a race by journal order, one notification at a time; once decided "the Future is immutable"; losers are not interrupted. | [sdk-shared-core async_results_state.rs](https://github.com/restatedev/sdk-shared-core/blob/b0db3a820be41e5a263207d2d0fd45b2634c9b78/src/vm/async_results_state.rs#L168-L296) | B | flow-gap-racelate.md | steal |
| 14 | Azure keeps a loser's later result in history and will not complete the run while a lost timer is open; "cancel any created durable timers". | [durabletask TaskOrchestrationExecutor.cs](https://github.com/Azure/durabletask/blob/23756797ad72f4c69523de0dd4f79ec5369b0b1f/src/DurableTask.Core/TaskOrchestrationExecutor.cs#L177-L179); [Durable timers](https://learn.microsoft.com/en-us/azure/azure-functions/durable/durable-functions-timers) | B | flow-gap-racelate.md | steal |
| 15 | Inngest judges "in time" by the handler's clock now (`pause.Expires.Before(e.now())`), so a queued early answer is dropped after a stall. | [inngest executor.go](https://github.com/inngest/inngest/blob/e0e0547fba2cb27abfe649cff7be81053b3446ae/pkg/execution/executor/executor.go#L3123-L3126) | B | flow-gap-racelate.md | avoid |
| 16 | Temporal core puts signals before timers in one activation, a rule by kind, not by stamp. | [sdk-rust workflow_activation.proto](https://github.com/temporalio/sdk-rust/blob/6098d2fd8fc6384ec7a7d07baaeb529730f26a63/crates/protos/protos/local/temporal/sdk/core/workflow_activation/workflow_activation.proto#L29-L56) | B | flow-gap-racelate.md | open |
| 17 | A cancelled child "may complete ... before the cancellation is delivered"; four cancel types make "don't wait", "wait for the request" and "wait for the finish" three promises. | [sdk-typescript interfaces.ts](https://github.com/temporalio/sdk-typescript/blob/main/packages/workflow/src/interfaces.ts) | B | flow-branchfail.md | steal |
| 18 | Monitors are one-way and deliver a down message; links are two-way. | [Erlang processes](https://www.erlang.org/doc/system/ref_man_processes.html) | D | flow-gates.md | steal |
| 19 | A failure threshold decided as items finish, timeout counts as failure, and children may keep running after the decision. | [Step Functions Distributed Map](https://docs.aws.amazon.com/step-functions/latest/dg/state-map-distributed.html) | D | flow-gates.md | steal |
| 20 | A small closed menu of joiners decides when a scope is done; no subtask outlives its scope. | [JEP 505](https://openjdk.org/jeps/505) | D | flow-gates.md | steal |
| 21 | Dynamic instances: name by key, fix the set at start, fail loudly over a ceiling, show an empty list as its own outcome; adding instances while running is unsupported by all seven standards rated. | [Argo expansion.go](https://github.com/argoproj/argo-workflows/blob/main/workflow/controller/dag/expansion.go) plus Airflow, GitHub, Camunda docs | B | flow-gates.md | steal |
| 22 | Family checks: widths {0, 1, m, m+1+a} plus limit show every behavior in a toy model; the fixed 1, 2, 3 set misses the late answer after `met` for N >= 3. | Our toy-model run; [Tight Cutoffs for Guarded Protocols](https://arxiv.org/abs/1505.03273) | B | flow-familycutoff.md | steal |
| 23 | Models wrote family and race lines right 23 of 23 and the count gate 19 of 23 from one example each, once the sheet said a gate takes its members' other answers. | Our pilot (12 runs, models only, about $0.50) | B | flow-pilot.md | steal |
| 24 | People misread "and" as "then" (43%) or as "same moment" (55% of 60 adults). | [Pane, Ratanamahatana and Myers 2000](http://alumni.cs.ucr.edu/~ratana/PaneRatanamahatanaMyers00.pdf); [Huang and Cakmak 2015](https://hcrlab.cs.washington.edu/assets/pdfs/2015/huang2015ubicomp.pdf) | C | flow-usability.md | open |
| 25 | A count outvotes an objection; Gerrit blocks on the minimum vote and GitHub requires the person who asked for changes. | [Gerrit submit requirements](https://gerrit-review.googlesource.com/Documentation/config-submit-requirements.html) | D | flow-gates.md | open |

## What we verified

Three claims the answer rests on most, each checked against its primary source in this review.

- **Raft rejects stale terms and never counts old-term entries (row 1). Held.** Downloaded raft.pdf and extracted the
  text. Section 5.1: "If a server receives a request with a stale term number, it rejects the request." Section 5.4.2:
  "Raft never commits log entries from previous terms by counting replicas. Only log entries from the leader's current
  term are committed by counting replicas." Source: [raft.pdf](https://raft.github.io/raft.pdf).
- **A failure does not win `raceAll`, and losers are interrupted (row 11). Held.** Read the installed effect 4.2.1
  `src/Effect.ts`: "Early failures do not finish the race; `raceAll` keeps waiting until one effect succeeds or every
  effect has failed. If one succeeds, any still-running contenders are interrupted." Also: "The returned effect
  completes only after the interrupted participants have finished, including their finalizers", and `raceAllFirst`
  takes "the first settled result". One note the files did not stress: "Waiting for fiber cleanup does not ensure
  external work stops." That backs "cancel is a request".
- **Withdraw is a request, not a promise (row 17). Held.** Read `packages/workflow/src/interfaces.ts` on main of the
  Temporal TypeScript SDK. TRY_CANCEL: "the Child may complete (either successfully or uncessfully) before the
  cancellation is delivered, resulting in a situation where the Parent workflow thinks its child was cancelled, but the
  child actually completed successfully." The four types ABANDON, TRY_CANCEL, WAIT_CANCELLATION_REQUESTED and
  WAIT_CANCELLATION_COMPLETED are all there.
- **Extra check, the partial join (row 5). Held, with one addition.** The WCP-30 page says the join fires at n of m,
  needs "a single Parallel Split ... earlier" that it merges, and "resets when all active incoming branches have been
  enabled". So even the textbook partial join decides fast but closes only after every branch is in. That supports
  rule 3 below.

No claim failed, so nothing was marked "corrected in review".

## Conflicts

**Resolved.**

- **Reserved answers count as `unmet` (flow-gates.md) or as a third end `broke` (flow-branchfail.md).** Take `broke`.
  The branchfail trace shows folding them wastes three pushes and two fix rounds, and its enumeration gives one outcome
  per state. flow-gates.md predates it.
- **`first of`: any case wins (flow-gates.md), a failure never wins (flow-branchfail.md), first heard
  (flow-ledgercursor.md).** All three fit in one rule: the first non-failure answer, in the flow's own hearing order,
  wins; `broke` only when every racer failed. Effect's `raceAll` (checked) and the four durable engines (Restate,
  Azure, Temporal, Inngest) all decide by one saved order, not by sender clocks.
- **The merge law that a gate must not depend on arrival order (flow-algebra.md P9) against the order flip
  (flow-branchfail.md lesson 9).** Both stand once `broke` waits for every member while `met` and `unmet` stay fast.
  Our run (row 10) found 15 flipping final-answer sets under the fast gate and 0 under this rule. The reason is simple:
  `met` (enough yes) and `unmet` (too many no) can only grow, so deciding them early agrees with the final answers;
  `broke` is the only end a later answer can overturn. No `wait` knob is needed. This is our own idea; no outside source
  states it, though WCP-30's "resets when all ... have been enabled" is close.
- **Family checks at 1, 2, 3 keys (flow-patterns.md P5) against the cutoff formula (flow-familycutoff.md).** Take the
  formula; the later run shows the fixed set misses the late answer after `met` for N >= 3.
- **What `met` carries: a record keyed by step (flow-gates.md) or shared fields plus `answers` (flow-tryout2.md).**
  Both: the round key and any field all counted answers share, plus `answers` keyed by member name. A keyed record is
  the order-free merge flow-algebra.md P7 asks for.
- **"Late" with no clock (flow-gates.md) against stamp before `due` (flow-timers.md P4).** Keep both as two reasons.
  The gap read found no engine that checks a stamp against a deadline, and three of four can let an answer sent before
  the deadline lose after an outage (Inngest plainly, Azure Storage by reading, Restate and Temporal when the sender
  could not reach the server). Restrict the stamp check to one place: just before the flow would record a timeout.

**Open.**

- **Settled ruling: `&` on the left is the AND join** (settled notes on
  [issue 3494](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431)). flow-namedkeys.md and the
  earlier answer want every join to be a named gate and `&` to only split. That would overrule a ruling, so this review
  does not. It keeps `a & b ->` as the AND join and defines it as `all of (a, b)` in the same round. Whether such a join
  must also carry an `as` name is for the owner.
- **Settled ruling 3507: a newer output replaces one the flow has not taken.** Both "count each member's answer per
  round" and the due drain need every answer, not only the newest. The settled notes list "should a flow hear every
  output value" as an open question, so this is not yet a conflict, but rule 7 depends on it. See owner decision 2.
- **A `withdraw` input in a program's declaration** sits close to the ruling that programs know nothing of flows. Owner
  decision 1.
- **Flow data spelling** (`to` as an array, top-level `rounds`, `$owner`, `step.input` keys, `joins` in the ABNF).
  Left to the spec; none of it changes the semantics here.
- **Page 1 or page 2 for gates** (flow-usability.md against flow-pilot.md). The pilot is models only; the gap on how
  people read gates (gatelearn) was not done. Open.
- **A veto beside a count, and gates over gates** (CODEOWNERS). Nothing in the evidence builds a veto into a flat gate.
  Owner decision 3.

## Rules for @kalfa/flow

Every spelling is a placeholder.

1. **Round key on a split that can fire again.** `pushed by push -> r1.check & r2.check`. A split on a cycle with no
   key is a compile error (`flow/split-needs-a-round-key`). Every answer a gate or route reads in that round must carry
   the key and its type must fit. Certainty: high.
2. **Late answers are recorded, never routed, never errors.** The trace says `late (round): r2 approved 9a07c1, round
   closed by 4f1c2e`. An answer after its gate decided is late the same way. Certainty: high.
3. **Gate family, closed menu.** `all of (...)`, `N of (...)`, `first of (...)`. N is a number the checker reads, not an
   expression. A gate counts one answer per member per round (the first; a rerun's second answer is refused, as the
   runner already does). It decides once and the decision is saved in flow memory. `a & b ->` on the left is
   `all of (a, b)`, per the settled ruling. Certainty: moderate.
4. **Three ends with one timing rule.** `met` when enough members gave the counted case; `unmet` when too many gave
   another case for `met` to be possible; both decide at once. `broke` only after every member has a final answer
   (an answer, `down`, or a timeout) and neither of the others holds. Hint when `broke` is unrouted; lint when `broke`
   and `unmet` go to the same input. Certainty: moderate.
5. **A gate takes its members' other answers.** A member's case the gate does not count is the gate's to read, so the
   checker does not report it as unrouted. The sheet says so in one sentence. Certainty: moderate (pilot only).
6. **Race.** `first of (ci, rev)` takes the first non-failure answer in the order the flow heard it, and the journal
   names the winner. `met` carries the winner's name and answer. `broke` when all failed. Certainty: moderate.
7. **Deadline beside a gate.** A gate or wait with a timeout uses a `due` minted once. Before recording a timeout, the
   flow hears every answer whose Ledger stamp is at or before `due`; a tie goes to the answer. Never compare the flow's
   clock now to `due` to judge an answer. When an answer wins, cancel the timer. Certainty: low (no engine does the
   stamp check; it depends on owner decision 2).
8. **Fan-out family.** `review --by owner as r[owner]` gets one member per key. The set is fixed when the split fires;
   no member joins while it runs. Members are read only through a gate. Empty list answers `empty`; over the ceiling
   answers `limit`. The checker tries widths {0, 1, m, m+1+a} plus `limit`, where m is the largest N and a is 1 when an
   `all of` gate is present. Certainty: moderate.
9. **Cancel.** `stop open` on a gate or round is opt-in and sends a withdraw request to open work in the closed round.
   The trace shows open work after a decision until it ends. Answers after a withdraw are still recorded as late. When
   the flow ends, it stops every step it started: shutdown, then kill. It monitors, never links. No automatic undo; an
   undo is a routed step. Certainty: moderate.
10. **Structured only.** A gate merges the arms of one earlier split. A gate over members from two different splits is
    a compile error in v1. Certainty: moderate (WCP-30's context rule; no run of ours).

## Decisions only the owner can make

1. **May a program declare a standard `withdraw` input that any flow may send?** Recommend yes, as an optional input
   named in @kalfa/program, not in @kalfa/flow. Why: steps are long-lived processes serving many rounds, so stopping the
   whole process to drop one round's work kills good work too. Cost: one shared input name, and programs learn that a
   request can be withdrawn (they still learn nothing of flows). How sure: 60%.
2. **Should a flow hear every output value of a step, not only the newest (the open question after 3507)?** Recommend
   yes. Why: per-round counting and the due rule both need every answer; with newest only, a CI `green` can be replaced
   by `running` before the flow reads it. Cost: a queue or a cursor on the Ledger output stream per route. How sure:
   70%.
3. **Leave a veto (one member's no blocks whatever the count) out of v1?** Recommend yes. Why: no system we read puts a
   veto inside a flat count; Gerrit and GitHub build it as a second rule, and a line can already route `changes` from
   one named reviewer straight to the fix. Cost: a team that wants "2 approvals and no objection" writes two routes.
   How sure: 65%.

## What would change this answer

- A person trial (5 people, first contact) where `N of` or `first of` is misread more than "and" already is. That would
  move gates to page 2 or change the words, not the semantics.
- A real run of the lazy `broke` rule in which a member never answers and no timeout is set: the gate would wait for
  ever. If that is common, `broke` needs a default timeout.
- The owner keeping 3507 newest-only. Then rule 7 shrinks to "drain the newest answer per step", and rule 3 counts the
  newest, which reopens the pairing bug in row 7 for steps that answer twice in a round.
- A source that does check an answer's stamp against a deadline, or one that shows the stamp rule failing under clock
  skew between Ledgers.
- The owner answering the `&` question: if every join must be named, rule 3's sugar goes away, with no change in
  meaning.

## Limits

- The lazy `broke` result is our own enumeration over gates up to 4 members, three answer kinds, and no restarts or
  timeouts in the model. The script was in scratch and not kept. Larger gates follow from the argument (two ends only
  grow), not from a run.
- Most behavior claims for durable engines are code reads, not runs. Azure's ordering after an outage is a reading of
  the Azure Storage backend only.
- No person has tried any gate. The pilot is 12 model runs. The two human studies (row 24) are about the word "and" on
  paper or in a survey, not about our line.
- The BPMN quotes were re-checked in earlier files, not in this review. This review checked Raft, Effect, Temporal and
  WCP-30 itself.
- The settled rulings were read as they stand today; a later ruling could change the `&` and 3507 items.
- The gap reads on closed join menus (joinmenu) and on how people read gates (gatelearn) were not done.
- Nothing here covers hardware or PLC gates.
