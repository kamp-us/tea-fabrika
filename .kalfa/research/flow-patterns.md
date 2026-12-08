---
summary: What the workflow patterns (all 43 control-flow patterns, plus the data, resource and exception patterns), workflow net soundness and its decision procedures, YAWL, and lightweight model checking (Alloy, TLA+, Petri net tools) tell the flow language: which patterns the line already expresses, which need syntax, which to refuse, and which soundness checks fabsh should run before a flow starts, at what cost.
---

# Workflow patterns and soundness for the flow language

Question: which of the known workflow patterns does the flow line express, which need new syntax, which should we
refuse, and what should `fabsh/check` prove before a flow starts (every run can end, no dead route, bounded cycles, no
multi-merge)? The bar is the one set on
[issue 3494](https://github.com/kamp-us/tea-fabrika/issues/3494): type safe, excellent errors, learnable in 15 minutes by
a person and from one prompt by an agent. **Every spelling below is a placeholder.** The shapes are the proposal.

## The answer in short

**Patterns.** The Workflow Patterns Initiative lists 43 control-flow patterns. Sorted against our line:

- **12 the line says today:** sequence, parallel split, synchronization, exclusive choice, simple merge (only when its
  inputs cannot be live together), arbitrary cycles, structured loop, deferred choice, persistent trigger, cancel case,
  explicit termination, and "n copies known at design time".
- **15 need what [flow-gates.md](flow-gates.md) already proposes** (rounds, the counting gate, families, withdraw). No new
  syntax from this note.
- **13 we should refuse,** each with a reason and an error that says what to write instead. The big ones: the OR-join
  that looks at the whole diagram (WCP-38), implicit termination (WCP-11), multi-merge (WCP-8) and blocking joins.
- **3 stay open:** recursion, a count decided by a run-time condition, and a critical section (a lock across steps).

**Soundness.** "Sound" means three plain things: every run can still finish, nothing is left running at the end, and no
part of the flow is dead. The theory says this is hard in general (EXPSPACE-complete) and undecidable once you add
cancellation. Neither bites us. A flow here is a finite machine, because every cycle must carry a cap, so the check is
plain exhaustive search with no theory attached. Run three tiers before the flow starts:

0. **Per route** (already planned in [flow-types.md](flow-types.md)): names, types, every answer routed.
1. **Graph pass** (milliseconds, no search): dead route, step with no path to an end, cycle with no cap, a branch of one
   AND split merged without memory, a gate not fed by one split. Each error names one route.
2. **Exhaustive search with a budget:** run the runner's own step function over every answer a step may give. It finds
   stalls, double sends, stale answers mixed into a decision, and inboxes that grow. A failure prints the shortest
   run that causes it.

**A small check.** A throwaway model of the running example (build, two reviewers, CI, `max 2` fix rounds) has 52
to 174 states. It found the multi-merge bug and a worse one flow-gates.md did not trace: with no round key, a stale
approval from push 1 plus a fresh approval of push 2 starts CI on a push one reviewer never saw ([A small run](#a-small-run)).
Search cost grows with the width of an AND split (232,240 states and 1.4 s for six reviewers), and barely with the cap.

**What it costs.** About 900 to 1,100 lines with tests and 20 to 28 agent hours, on top of the 45 to 60 hours in
flow-gates.md. Tier 1 is about 250 lines, tier 2 about 350, the trace in a diagnostic about 100, the rest tests.

**How sure.** About 80% on "structured": only matching splits and gates can be written. About 75% on the three tiers.
About 65% on the budget numbers (one hand-built model on one machine). About 55% on "hear every answer" (below).

---

## Ranked lessons

1. **steal: make the unsound shapes unwritable.** Every partial join in the patterns is defined "in a structured
   context": one split earlier, and the join merges all its branches
   ([WCP-30](http://www.workflowpatterns.com/patterns/control/new/wcp30.php)). Woflan calls a net
   "well-structured" when its split and join pairs leave no AND/OR mismatch (no "handles"), and for such nets soundness
   can be decided in polynomial time
   ([Diagnosing Workflow Processes using Woflan](https://www.vdaalst.com/publications/p110.pdf), section 4.4, side
   remark). I did not prove that our structured shape lands in that class; it is the intent.
   Changes: `&` only splits, every join is a gate fed by one split (flow-gates.md already leans this way, about 70%).
2. **steal: a cheap AND/OR mismatch pass.** Woflan reports two shapes before any search: "two parallel flows initiated
   by an AND-split should not be joined by an OR-join. Two alternative flows created via an OR-split should not be
   synchronized by an AND-join" ([Woflan](https://www.vdaalst.com/publications/p110.pdf), section 5.2.4). The first is
   exactly flow-gates.md's multi-merge bug. The linter that ships with bpmn.io has the same rule, `fake-join`: elements
   "do not synchronize their incoming flows"
   ([rule](https://github.com/bpmn-io/bpmnlint/blob/main/docs/rules/fake-join.md)). Changes: one tier 1 rule,
   `flow/merge-after-split`.
3. **steal: soundness as three plain questions, and caps in place of fairness.** Soundness is option to complete,
   proper completion and no dead transitions
   ([Soundness of Workflow Nets](https://www.vdaalst.com/publications/p628.pdf), Definition 5.1). "Option to complete"
   only becomes "will complete" under a fairness assumption, "reasonable ... since all choices are made ... by
   applications, humans or external actors". A cap on every cycle makes a run end without that assumption, provided
   hitting the cap is itself a routed answer and every started step eventually answers (the run-time `timeout`).
   Changes: `flow/cycle-has-no-cap`, and every cap answer must be routed.
4. **steal: exhaustive search over a finite model, with the shortest failing run as the message.** For plain nets all
   eight soundness variants are decidable, and they become undecidable with reset arcs (cancellation) or inhibitor arcs
   (priorities); "if the state space is finite, the reachability graph can be constructed and seven notions of soundness
   can be checked" ([Soundness of Workflow Nets](https://www.vdaalst.com/publications/p628.pdf), sections 6.11, 7.1).
   The general problem is EXPSPACE-complete
   ([The complexity of soundness in workflow nets](https://arxiv.org/pdf/2201.05588)). Our cancellation (`stop open`,
   ending a flow) is a reset, and our caps are counters, so we are outside the polynomial classes and inside the finite
   case. Changes: tier 2 is a breadth-first search, not a theorem prover.
5. **avoid: the OR-join that looks at the whole diagram, and implicit termination.** WCP-38 fires when "it is not
   possible that any branch that has not yet been enabled will be enabled at any future time", and its own page warns it
   "potentially involves a state space analysis"
   ([WCP-38](http://www.workflowpatterns.com/patterns/control/new/wcp38.php)). In the Initiative's evaluation of seven
   standards, none supports it
   ([evaluations](http://www.workflowpatterns.com/evaluations/standard/index.php)), and the BPMN linter has
   `no-inclusive-gateway` because the semantics "make it hard to follow the token flow"
   ([rule](https://github.com/bpmn-io/bpmnlint/blob/main/docs/rules/no-inclusive-gateway.md)). Implicit termination
   (WCP-11, "no remaining work items ... and the process instance is not in deadlock") hides stalls. Changes: refuse
   both; the family and its gate give the structured version, which knows its count at the split (WCP-37).
6. **steal: explicit ends, and every step on a path to one.** Explicit Termination (WCP-43) has one context rule: "every
   task in a process must be on a path fro[m] a designated start node to a designated end node"
   ([WCP-43](http://www.workflowpatterns.com/patterns/control/new/wcp43.php)). That is the "no dead route" check in one
   sentence. Changes: tier 1 reachability both ways; `done` and `stopped` stay the only ends.
7. **steal (from a weakness): check the runner's own step function, not a copy.** The cloud team that used TLA+ would like
   "to verify that the executable code correctly implements the high-level specification" but is "not aware of any such
   tools" for systems that large ([Use of Formal Methods at Amazon Web Services](https://lamport.azurewebsites.net/tla/formal-methods-amazon.pdf)). Our
   runner is one plain function from (flow, memory, heard answer) to a move (the working notes on 3494). Search over
   that function has no second meaning to drift from. Changes: tier 2 imports the runner's function; it never gets its
   own interpreter.
8. **open: small scope for families, large scope for depth.** The small scope hypothesis is the bet that most bugs
   show up in small instances, so check at 2 or 3 instances. An Alloy talk asks "are small scopes enough?", answers "yes,
   but two caveats", and the second is "trace length must be set higher"
   ([ICSE 2017 slides](https://people.csail.mit.edu/dnj/talks/icse17/icse17-builds.pdf)). The AWS paper reports a bug
   whose shortest trace had 35 steps. Changes: check a family at 1, 2 and 3 keys plus `empty` and `limit`,
   but keep real caps; never shrink a cap to make the search fit.
9. **steal: three data-flow checks.** The data-flow anti-patterns name the errors that control-flow soundness misses:
   missing data, lost data ("overwritten without having been read first") and inconsistent data ("some other task ... is
   writing to this data ... in parallel")
   ([Data-Flow Anti-Patterns](https://www.vdaalst.com/publications/p514.pdf)). They map to a route that lacks a field
   (flow-types.md), an answer replaced before the flow heard it (the 3507 ruling), and two branches writing one input.
   Changes: tier 2 reports the last two. This leans toward the flow hearing every answer (open item 1 below).
10. **steal: the five exception types as a checklist for reserved ends.** Work item failure, deadline expiry, resource
    unavailability, external trigger and constraint violation
    ([Exception Handling Patterns](http://www.workflowpatterns.com/documentation/documents/BPM-06-04.pdf), section 3.1).
    Ours: `down`/`error`, `timeout`, `limit`, a stop request, and a cap hit. One gap: the paper's handling actions include
    force-complete and force-fail by a person. We have no way for an operator to say "treat r2 as approved".
11. **avoid: blocking joins, transient triggers, a join that keeps extra arrivals by count, and "add instances while
    running".** Blocking variants (WCP-28, 31) make a new round wait on old stragglers; rounds make the wait
    unnecessary. A transient trigger is "lost if not acted on immediately" (WCP-23); our inboxes keep messages
    (WCP-24). WCP-33 keeps extra arrivals "for future firings" and counts them; a round key matches by name, not count.
    WCP-15 (instances added while running) is rated unsupported by all seven standards the Initiative evaluated.
12. **open: "not the same person" and "one at a time".** The resource patterns include Separation of Duties ("work
    items corresponding to the latter task cannot be executed by resources that completed work items corresponding to
    the former", [WRP-5](http://www.workflowpatterns.com/patterns/resource/creation/wrp5.php)) and the control-flow
    Critical Section (WCP-39). Reviewer is not builder is a real rule for us. A tier 1 check can see it only when both
    `--by` values are literals.

---

## Source areas

### 1. The 43 control-flow patterns, sorted

Read from the pattern pages, over HTTP since HTTPS fails with a TLS name error
([index](http://www.workflowpatterns.com/patterns/control/index.php)). Group names follow the index. The revised
report behind them, "Workflow Control-Flow Patterns: A Revised View" (BPM-06-22), was not opened.

**Says today (12).**

- WCP-1 Sequence, WCP-2 Parallel Split (`&` on the right).
- WCP-3 Synchronization: today's `&` join. Its page warns of deadlock "where one of the incoming branches fails to
  deliver a thread of control". It becomes `all of (...)` with `unmet` (flow-gates.md).
- WCP-4 Exclusive Choice: a step answers one case. The choice is made by the step, never by a guard on data. Tier 0
  must prove every case is routed (Step Functions finds the gap only at run time, as `States.NoChoiceMatched`,
  [spec](https://states-language.net/spec.html)).
- WCP-5 Simple Merge: allowed only if its inputs cannot be live together, which is "the place ... is safe and can never
  contain more than one token" ([WCP-5](http://www.workflowpatterns.com/patterns/control/basic/wcp5.php)). After an AND
  split it is not true. The checker must prove it (tier 1 for the structure, tier 2 for the rest).
- WCP-10 Arbitrary Cycles, WCP-21 Structured Loop: the fix round. Allowed only with a cap.
- WCP-13 many copies known at design time: name each step (`r1`, `r2`).
- WCP-16 Deferred Choice: "no explicit choice but rather a race ... branches other than the one selected are
  withdrawn". Every answer from a step is one. `first of` is the explicit form.
- WCP-20 Cancel Case: `stopped`, which ends every step the flow started.
- WCP-24 Persistent Trigger: the inbox.
- WCP-43 Explicit Termination: `done` and `stopped`.

**Needs flow-gates.md's additions (15), no new syntax from here.**

- WCP-6 Multi-Choice and WCP-7 Structured Synchronizing Merge: send to a list chosen at run time (family), join over the
  keys sent (`all of (r[*])`). The count is stored at the split, so this is WCP-37, the local variant, and needs no
  diagram-wide look.
- WCP-9 Structured Discriminator: `1 of`. WCP-29 Cancelling Discriminator: `1 of ... stop open`.
- WCP-30 Structured Partial Join: `N of`. WCP-32 Cancelling Partial Join: `N of ... stop open`.
- WCP-14 many copies known at run time: family. WCP-34 and WCP-35 partial joins over a family: `N of (r[*])`, with
  `stop open` for 35. WCP-26 Cancel MI Activity and WCP-27 Complete MI Activity: `stop open` on the family gate.
- WCP-19 Cancel Task and WCP-25 Cancel Region: `stop open`, where the region is the round's open work.
- WCP-33 Generalised AND-join: its keyed form is the round.
- WCP-37 Local Synchronizing Merge: a gate fed by one split.

**Refuse (13), each with an error that says what to write instead.**

- WCP-8 Multi-Merge: the accident in flow-gates.md. BPMN's XOR join is a multi-merge (rated "+, Supported by XOR-join
  gateway" in the [BPMN evaluation](http://www.workflowpatterns.com/evaluations/standard/bpmn.php)), which is why the
  line's XOR reading is a trap. Error: `flow/merge-after-split`.
- WCP-11 Implicit Termination: stalls hide in it. Replaced by explicit ends plus a run-time `stalled` end (proposal 4).
- WCP-12 Multiple Instances without Synchronization: breaks "no child outlives the flow". Start a separate flow instead.
- WCP-15 Multiple Instances without Run-Time Knowledge: unsupported by all seven standards evaluated.
- WCP-17 Interleaved Parallel Routing, WCP-40 Interleaved Routing: how many run at once is the host's job (flow-gates.md).
- WCP-18 Milestone: a test "rather than a trigger". The round rule gives "only while this push is current".
- WCP-23 Transient Trigger: lost if nobody is waiting. All our messages are kept.
- WCP-28 and WCP-31 Blocking Discriminator and Partial Join: rounds replace "wait for the reset".
- WCP-38 General Synchronizing Merge: lesson 5.
- WCP-41 Thread Merge and WCP-42 Thread Split: they count threads inside one branch. Our unit is a step, not a thread.

**Open (3).** WCP-22 Recursion (a script that starts itself; allow only with a depth cap, else
`flow/recursion-needs-cap`; all seven standards lack it). WCP-36 Dynamic Partial Join for Multiple Instances (a
completion condition is an expression, and a count must stay a number, per flow-gates.md). WCP-39 Critical Section
(a lock across steps, such as one merge at a time; may belong to the host).

### 2. Data, resource and exception patterns

- **Data patterns** ([index](http://www.workflowpatterns.com/patterns/data/index.php)): four groups, visibility,
  interaction, transfer, and data-based routing. Our flows have two data scopes: args (case data, `$ticket`) and answers
  (task to task). Block, scope and folder data are refused. Transfer is always "by value": an answer is an immutable copy
  (flow-types.md). "Data transformation, input and output" is the route's field map or an adapter program. "Task
  precondition, data existence" is tier 0's typing. "Data-based routing" and "data-based task trigger" would be guards on
  field values; refuse in v1, and let a program turn a value into a case.
- **Resource patterns** ([index](http://www.workflowpatterns.com/patterns/resource/index.php)): 43 patterns in creation,
  push, pull, detour, auto-start, visibility and multiple-resource groups. The ones that touch the flow itself:
  Role-Based and Capability-Based Distribution (`@scout`, `@reviewers`, already in the line), Deferred Distribution
  (`--by $owner`), Retain Familiar ([WRP-7](http://www.workflowpatterns.com/patterns/resource/creation/wrp7.php): the same
  resource as the earlier item; our family keeps a reviewer across fix rounds), Separation of Duties (lesson 12), and
  Escalation and Skipping (the operator override, lesson 10). Queueing, offer and allocation are the host's.
- **Exception patterns** ([report BPM-06-04](http://www.workflowpatterns.com/documentation/documents/BPM-06-04.pdf)):
  five exception types, handling at item level (about 15 actions: continue, suspend, restart, reallocate, force-fail,
  force-complete and others) and at case level (continue, remove current case, remove all cases), and three recovery
  actions: "no action", rollback, compensate. We cover: restart (a route back to the same step, capped), remove current
  case (`stopped`), no action, and compensate (a route to an undo input, no automatic reverse order, agreeing with
  flow-gates.md). We lack force-fail and force-complete by a person.

### 3. Soundness: what is known

- **Definition and the net it lives in.** A workflow net is a Petri net (places hold tokens, transitions move them) with
  one start place and one end place. Sound = option to complete, proper completion (end marked means nothing else is),
  no dead transitions. For plain nets, sound if and only if the net with the end joined back to the start is "live and
  bounded" ([Soundness of Workflow Nets](https://www.vdaalst.com/publications/p628.pdf), Lemma 5.1).
- **Eight variants** exist (classical, weak, k-, up-to-k-, generalized, relaxed, lazy, easy), all decidable for plain
  nets and nearly all undecidable once reset or inhibitor arcs are added (same paper, section 6.11). Cancellation is a
  reset arc. The paper's practical advice: for models in that zone, "many errors can be discovered" with structural
  rules and reductions even when the general question has no answer.
- **Complexity.** Classical and k-soundness are EXPSPACE-complete; generalized soundness is PSPACE-complete
  ([The complexity of soundness in workflow nets](https://arxiv.org/pdf/2201.05588)). For free-choice nets (two
  transitions that share an input share all of their inputs) soundness is decidable in polynomial time
  ([Woflan](https://www.vdaalst.com/publications/p110.pdf), section 4.3). Our gates are not free-choice: a 2 of 3 gate is
  three transitions that share inputs without sharing all of them. That is why this note does not lean on the polynomial result.
- **Tools.** Woflan runs a ladder of cheap checks before the expensive ones (thread-of-control cover, confusions and
  mismatches, invariant covers, then dead and non-live tasks; its step list is in the paper's contents). A tool listing
  says WoPeD calls Woflan for its soundness check (not opened). The ladder is the shape of our tiers. Reduction rules shrink a net "without changing" soundness and make the leftover errors easier to see
  ([Soundness of Workflow Nets](https://www.vdaalst.com/publications/p628.pdf), 7.3).
- **A field study.** More than 2,000 process models from practice were checked, and "at least 10 percent" were not sound
  (same paper, section 7). People write unsound flows at a steady rate; a check at start is not a luxury.

### 4. YAWL

YAWL is a workflow language built from the patterns: AND, XOR and OR splits and joins, multiple-instance tasks, composite
tasks, and cancellation regions. Verification of YAWL is hard because cancellation regions and OR-joins "make the
semantics non-local", and with both "we cannot even decide whether the desired final state is reachable"
([Verifying Workflows with Cancellation Regions and OR-joins](https://www.vdaalst.com/publications/p365.pdf)). The
paper's way out is a check that is "correct (errors reported are really errors), but not necessarily complete". Two
lessons for us.

- **steal: cancellation is a region of work, and the task that cancels "cannot tell whether something is actually
  cancelled".** Our `stop open` has the same property: the flow sends a withdraw and does not wait. Say so in the error
  text, so nobody reads `stop open` as "now stopped".
- **steal the direction of the promise.** YAWL's check never raises a false alarm and may miss errors. Ours is the other
  way around: because a step may answer any declared case at any time, tier 2 can report a run the real program would
  never produce (a false alarm), but it never misses one. Both are honest if the message says which. See proposal 6.

### 5. Lightweight model checking

- **Alloy and the small scope hypothesis.** Alloy checks a model inside bounds on set sizes and, since Alloy 6, on
  "the time horizon" (default 10 steps); "analyses proceed as in Alloy by bounding signatures"
  ([Alloy 6](https://alloytools.org/alloy6.html), read through a summarizing fetch). My reading: a
  bounded search can show a bug, never prove there is none past its bounds. The talk linked in lesson 8 puts the evidence at "yes, but two caveats", and one is trace length. The AWS
  paper adds that Alloy "is not expressive enough for many of our use cases" and chose TLA+. We need neither: our
  model is a small fixed machine, not a relational model.
- **TLA+ and TLC.** TLC "exhaustively checks the desired correctness properties across all of the possible execution
  traces" ([Use of Formal Methods at Amazon Web Services](https://lamport.azurewebsites.net/tla/formal-methods-amazon.pdf)).
  The same paper reports "subtle bugs that we are sure we would not have found by other means", one needing 35 steps. A
  conference paper uses TLA+ for the workflows of a web application and checks deadlock and reachability
  ([Specifying and Model Checking Workflows of Single Page Applications with TLA+](https://arxiv.org/pdf/2005.05627)).
  The lesson from both: a finished run looks like a deadlock to a model checker unless you say which states are ends.
  Our tier 2 gets that for free from `done` and `stopped`.
- **Actor model checkers.** P ([p-org.github.io/P](https://p-org.github.io/P/whatisP)) and Stateright
  ([docs.rs](https://docs.rs/crate/stateright/latest)) model "communicating state machines" with inboxes, which is what
  a program with inputs is. Not opened beyond their front pages. They are the place to send a flow that outgrows tier 2.
- **Verdict.** Do not adopt a model checker for v1. Write tier 2 as a short search that reuses the runner. Keep an export
  of flow data to a P or TLA+ model as a later door, for authors who want properties of their own.

### 6. Linters that ship today

- bpmn.io's [bpmnlint](https://github.com/bpmn-io/bpmnlint/tree/main/docs/rules) has rules for `no-disconnected`,
  `no-implicit-split`, `no-gateway-join-fork`, `fake-join`, `superfluous-gateway`, `no-implicit-end`,
  `end-event-required`, `no-inclusive-gateway` and `no-complex-gateway`. The ones read are local graph checks, and
  none of the rule names is a deadlock search.
- Amazon States Language requires every state to have a type and a `Next` that "MUST exactly and case-sensitively
  match the name of another state", and I found no reachability rule
  ([spec](https://states-language.net/spec.html), read through a summarizing fetch, so a rule may have been missed).
- LangGraph's compile step "checks that the graph has an entry point" and that edges name real nodes; an unreachable node
  "compiles without a warning", and a loop is limited only by a run-time recursion limit that raises an error
  ([graph API](https://docs.langchain.com/oss/python/langgraph/graph-api), summarizing fetch).
- So the proven linters stop at tier 1, and the agent frameworks at tier 0. Tier 2 is where we would be ahead, and the
  next section says it is cheap enough to try.

### A small run

A throwaway script (about 90 lines, not kept) models the running example as a finite machine: build `b`, K reviewers,
CI `c`, and a cap of 2 fix rounds. One step at a time takes the first message in its inbox and answers with any case;
the flow routes the answer at once. It explores every reachable state, then checks: can every state reach an end,
does any route never fire, and does any state show a hazard. Four variants:

- **A:** no round key, `&` join, two plain routes into `b.fix`.
- **B:** round key (stale answers dropped), `&` join, two plain routes into `b.fix`.
- **C:** round key, one gate `all of (r1, r2).approved` with `met` and `unmet`.
- **D:** B with the two `changes` routes removed.

| variant | reviewers | states | hazards found |
| --- | --- | --- | --- |
| A | 2 | 174 | two `fix` messages for one push; the join fires on mixed pushes |
| B | 2 | 70 | two `fix` messages for one push |
| C | 2 | 52 | none |
| D | 2 | 34 | 15 states that cannot reach an end (a stall), 9 of them true deadlocks |

Shortest traces the search printed (push numbers renamed):

```
multi-merge (A and B): b pushes (push 1); r1 says changes; r2 says changes -> b.fix gets two messages for push 1
mixed join (A only):   b pushes (push 1); r1 approves; r2 says changes; b fixes and pushes (push 2);
                       r2 approves push 2 -> the join fires on r1's approval of push 1 and r2's of push 2
```

The second is worse than the multi-merge: CI starts on a push one reviewer never saw. A round key removes it (B). A gate
removes both (C). A side effect of the multi-merge in B: in my model the cap counts uses of `b.fix`, so one push with
two `changes` burns the whole fix budget and stops the flow early. (If each route has its own cap, as `max` on a route
suggests, the effect is smaller but the two fix messages remain.)

Growth, with the cap at 2 (states, time on one laptop, Node):

| reviewers | 2 | 3 | 4 | 5 | 6 |
| --- | --- | --- | --- | --- | --- |
| C states | 52 | 274 | 2,044 | 19,714 | 232,240 (1.4 s) |
| A states | 174 | 1,515 | 10,289 | 61,629 | past 2,000,000 at cap 4 |

The cap barely matters: at four reviewers, caps 2, 3 and 4 give 2,044, 2,725 and 3,406 states (linear). Width matters
a lot. So the budget should count states, and the real fix for wide splits is to treat family instances as
interchangeable (one search per scope of 1, 2 and 3 keys, lesson 8). The model has no timers, no payloads and no
withdraw, and it was written by hand for this one flow, so it shows the shape of the cost, not a guarantee.

---

## Proposals

Placeholders: every code, every keyword and every message text. Agreement and conflict with earlier files are marked.

**1. Three tiers, run when a flow is compiled or handed over as data.** Results are cached by the hash of the flow data
plus the declaration hashes it was checked against (agrees with the pinning in flow-types.md). Tier 0 is flow-types.md's
and is not repeated.

| tier | check | code (placeholder) | cost |
| --- | --- | --- | --- |
| 1 | route that can never fire | `flow/route-never-fires` | linear in routes |
| 1 | step with no path to an end | `flow/step-cannot-reach-end` | linear |
| 1 | cycle with no capped route (find strongly connected parts, test each) | `flow/cycle-has-no-cap` | linear |
| 1 | two routes into one input from branches of one AND split | `flow/merge-after-split` | quadratic in routes |
| 1 | a gate whose members come from different splits | `flow/gate-without-split` (flow-gates.md) | linear |
| 1 | a capped route or run cap whose hit is not routed | `flow/cap-answer-unrouted` | linear |
| 2 | a run that cannot end | `flow/run-can-stall` | search |
| 2 | two messages for one input in one round | `flow/two-messages-one-round` | search |
| 2 | a stale answer used in a decision | `flow/stale-answer-used` | search |
| 2 | an inbox over its bound (default 1 per round) | `flow/inbox-grows` | search |
| 2 | the search hit its budget | `flow/check-incomplete` (info) | none |

*Agrees with:* flow-types.md ("soundness as a compile check"), flow-line-prior-art.md section 7.4 (every state reachable,
every state a path to an end, `moves: 20`), flow-gates.md (rounds, gates, `flow/gate-without-split`).
*Extends:* adds the cap rule and the search tier.

**2. Every cycle needs a cap, and a cap hit is a routed answer.** `b.fix max 2` is the spelling already on the line.
Add a per-run cap for anything the line cannot see (placeholder `moves 20` from flow-line-prior-art.md). Hitting either
gives a reserved answer, `limit`, which a route may take or which ends the flow `stopped` with the reason.
*Agrees with* flow-line-prior-art.md and the 3494 working notes ("hitting a cap is an answer a route can take").

**3. Merge rule.** Two routes into one input are fine only if they cannot be live together, which tier 1 decides by
asking whether their sources sit on different branches of one AND split. If they do, the error says: "r1.changes and
r2.changes both reach b.fix, and both reviewers are live on one push. Count them in a gate and route its `unmet`."
*Agrees with and widens* flow-gates.md's `flow/route-beside-gate`, which fired only beside a gate.

**4. A run-time end, `stalled`.** If no step has work, no timer or person is pending, and no end was reached, the flow
ends with `stalled` and the list of steps each waiting for what. This replaces BPMN's silent "no token left". It is a
reserved answer next to `down`, `timeout`, `limit` and `error` (flow-types.md), not a new idea. Cost: about 60 lines in
the runner. It is the safety net for what tier 2 cannot prove (budget hit, or a step that never answers).

**5. Tier 2 as a search over the runner's own function.** Input: flow data, memory, and for each step the declared
answer cases. Move: one step answers with any case, the flow function routes it. Stop: an end, or a repeated state.
Budget: placeholder 250,000 states or 3 seconds, whichever comes first; at the budget the report is `flow/check-incomplete`
with the count explored, never silence and never an error. Families: search at 1, 2 and 3 keys plus `empty` and `limit`.
Counterexample: the shortest run, rendered as a numbered list of "who answered what".
*Open with the working notes:* it needs the flow function to be pure and its memory serializable, which the notes lean
toward and 3494 has not ruled.

**6. Tell the author what the check does not know.** A step may answer any case after any message, so tier 2 can show a
run the real program never gives. A finding says "if r1 answers `changes` twice in a row" and names the assumption. Open:
an optional per-input list of replies in the program's declaration (placeholder `replies: ["approved", "changes"]`)
would tighten it. *Conflicts mildly with* flow-types.md, which keeps declarations to cases and avoids behavior types, and
with the independent-author bar: more to publish. Default is the loose check; the tighter one is opt-in.

**7. A diagnostic can carry a trace.** `@kalfa/diagnostics` needs one more field: an ordered list of notes (the run), next
to flow-types.md's secondary places and hint safety flag. About 100 lines. Without it the tier 2 message is a paragraph.

**8. Hear every answer.** The checker cannot promise "no answer lost" if the flow sees only the newest output (3507's
ruling in the 3494 notes). Data-flow anti-pattern "lost data" says an overwrite before a read "normally indicates a real
flaw". Lean: the flow reads the output stream with every change (the Ledger), not only the newest. About 55%: it costs
a queue per step and an answer to "what if the flow is busy". *Conflicts with* the 3507 ruling as the notes quote it.

**9. Open: operator override.** A person may answer for a step ("treat r2 as approved", "r2 failed"), logged and limited
to the step's declared cases, so a forced answer never makes a sound flow unsound. From force-complete and force-fail in
the exception patterns. Not designed here; flow-gates.md has no equivalent.

**10. Not proposed.** User-written properties (`never (...)`), a Petri net export, and automatic compensation. All three
add something to learn, and the 15-minute bar says wait for a flow that needs them.

---

## What this cannot tell us

- **How often a real flow hits tier 2's limits.** One hand-built model on one flow says cost is exponential in the width
  of an AND split and near-linear in caps. A real runner function, with timers, round memory and families, may differ by
  a large factor. The first real test is to wire tier 2 to the runner and run 20 real flows.
- **Whether false alarms (lesson 4, proposal 6) annoy people more than missed errors.** No source measures it for a
  language like ours. Trace a handful of alarms with agents and people before the wording is final.
- **Whether `stalled` and "tier 2 passed" together are enough.** The run-time end catches what search cannot, but a step
  that waits for a person forever is not a stall to the flow. Needs a `timeout` policy per person step (flow-types.md).
- **Whether families are interchangeable.** Searching at 1 to 3 keys assumes no instance behaves differently by key.
  Reviewers with different args may. Not tested.
- **Cost numbers.** The line counts (900 to 1,100) are sized against the fabsh prototype checker (about 330 lines) as in
  the earlier notes, not built.
- **Absence is not proof.** "No standard supports WCP-15 or WCP-38" means none of the seven the Initiative evaluated,
  on versions I did not record. Newer BPMN or Step Functions may differ.

## Sources not read, or read only in part

- **Read in full or in the sections cited, from raw text:** all 43 control-flow pattern pages (HTML over HTTP, the
  Description, Context and Issues sections), the standards evaluation page, the data, resource and exception index
  pages, the exception report BPM-06-04 (sections 3.1 to 3.4 and the figures' text), Soundness of Workflow Nets
  (introduction, sections 5, 6.11, 7 and 8), Diagnosing Workflow Processes using Woflan (sections 4.3, 4.4 and 5.2.4),
  Verifying Workflows with Cancellation Regions and OR-joins (introduction, abstract and tool section only), Data-Flow
  Anti-Patterns (the nine anti-pattern descriptions, not the formal logic), The complexity of soundness in workflow nets
  (abstract and introduction), the AWS formal methods paper (sections on method, Alloy comparison and results, not the
  appendix tables), the Alloy talk (the small scope slides), bpmnlint's rule pages named above, and the TLA+
  workflow paper (introduction and the deadlock section).
- **Read through a summarizing fetch, so short quotes may differ in small words:** the Amazon States Language spec (the
  first 100,000 characters and a later slice), the Alloy 6 page, bpmnlint's front page, LangGraph's graph API page.
- **Known only from search summaries, not opened:** the P language and Stateright docs, the 2026 paper on reachability
  in sound acyclic free-choice nets, the claim that soundness is coNP-complete for safe acyclic nets, and the claim that
  WoPeD calls Woflan. None is relied on above except to name the tools.
- **Not read at all:** the revised control-flow patterns report (BPM-06-22), the original soundness papers from 1997 and
  1998 (the 2011 paper and Woflan paper restate them), the paper that fixes the small scope hypothesis with numbers, the
  Alloy book, the TLA+ book, the BPMN-to-Petri-net mapping paper, the structured workflow papers (so "structured" here
  is the Initiative's wording, not a theorem I checked), the YAWL language paper itself (only its verification paper),
  and the 2025 paper on soundness of reset nets.
- **Not fetched:** one course-hosted copy of a 1998 soundness paper failed its certificate check, so a claim from it
  in flow-line-prior-art.md was not re-read here. The pattern-support table for BPMN 2.0 and Step Functions was not
  checked; the standards page predates both.
- **Run:** only the small script above. No workflow engine, Petri net tool or model checker was run.
- **Earlier files:** flow-gates.md, flow-types.md and flow-line-prior-art.md were read for their answers, proposals and the
  sections cited. effect-workflow.md was read only down to its headings, so no claim here depends on its detail.
