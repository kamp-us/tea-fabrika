---
summary: Which properties the flow checker should prove before a flow starts (every answer routed, every cycle capped, no dead route, no multi-merge, every run can end) and what each costs; review answer to q04 with three sources re-checked and a small run of the four graph checks.
---

# q04: what the checker proves before a flow starts

Written 2026-12-08 for the systematic review. Every code, keyword and message below is a placeholder.

## Question

Which properties should the checker prove before a flow starts (every run can end, no dead route, bounded cycles, every
answer routed, no multi-merge), and what does each cost?

## Answer

Prove four things in tier 1, from flow data alone, before any step starts. Each is a plain graph pass:

1. **Every answer routed**, including each cap's and each gate's reserved answers. One pass over steps. No shipping
   engine has this check, and 22 of 42 model-written lines failed it.
2. **Every cycle crosses a capped route.** Delete the capped routes; what is left must have no cycle. This is exact by
   definition. The weaker "each loop group holds some cap" rule missed a real loop in this review's run.
3. **No dead route.** Walk forward from the start and backward from `done` and `stopped`. Every step must be on both walks.
4. **No multi-merge.** Two routes into one plain input whose sources sit on different branches of one AND split are
   refused. The branch walk stops at a gate and at the split's own step.

Cost, measured in this review: checks 1 to 3 took 0.05 ms on a 10-step flow and 36 ms on 10,000 steps. Check 4 grows
faster, 0.04 ms at 10 steps and 220 ms at 1,000. Real flows have tens of steps, so tier 1 runs in well under a
millisecond. All four fit in about 220 lines of throwaway Python with a test flow.

"Every run can end" is not a graph fact. Tier 2 (a bounded search over the runner's own step function) is where it is
checked, and its cost grows fast with split width (52 states for two reviewers, 232,240 for six, in one hand model).
Promise only "every run ends `done`, `stopped` or `stalled`". Capped cycles do not bound a run on their own: a step may
re-enter a case with no new message, so a run-wide cap is still needed.

**Certainty: moderate.** The tier 1 set is high: soundness theory (grade A), Woflan (A) and our runs (B) agree, and I
re-checked all three sources. The tier 2 cost and the multi-merge rule's false alarm rate rest on toy runs only.

## Evidence

| Claim | Source | Grade | File | Stance |
| --- | --- | --- | --- | --- |
| Soundness is three things: option to complete, proper completion, no dead transitions | [Soundness of Workflow Nets](https://www.vdaalst.com/publications/p628.pdf), Def. 5.1 | A | flow-patterns.md | steal |
| Soundness is decidable for plain workflow nets and undecidable once reset arcs (cancellation) are added | same paper, Theorem 6.1 | A | flow-patterns.md | steal |
| Of more than 2,000 process models from practice, at least 10 percent had errors (a study the paper cites) | same paper, sections 1 and 7 | C | flow-patterns.md | steal |
| Classical soundness is EXPSPACE-complete, generalised soundness PSPACE-complete | [The complexity of soundness in workflow nets](https://arxiv.org/abs/2201.05588) | A | flow-patterns.md | avoid |
| Every task must be on a path from a designated start to a designated end | [WCP-43 Explicit Termination](http://www.workflowpatterns.com/patterns/control/new/wcp43.php) | D | flow-patterns.md | steal |
| A multi-merge passes on each enablement of each incoming branch, with no synchronization | [WCP-8 Multi-Merge](http://www.workflowpatterns.com/patterns/control/advanced_branching/wcp8.php) | D | flow-gates.md | avoid |
| An AND-split should not be joined by an OR-join; soundness of a well-structured net is decidable in polynomial time | [Diagnosing Workflow Processes using Woflan](https://www.vdaalst.com/publications/p110.pdf), 4.4 and 5.2.4 | A | flow-patterns.md | steal |
| With cancellation regions and OR-joins, reaching the final state cannot be decided; the tool settles for "errors reported are real" | [Verifying Workflows with Cancellation Regions and OR-joins](https://www.vdaalst.com/publications/p365.pdf) | A | flow-patterns.md | steal |
| ASL requires a terminal state and a `Next` that names a state; no reachability rule; an unmatched Choice fails at run time (`States.NoChoiceMatched`) | [Amazon States Language](https://states-language.net/spec.html) | A | flow-gap-shipcheck.md | steal / avoid |
| The validate API lists 15 error codes; the only graph codes are missing end, missing target and duplicate name | [ValidateStateMachineDefinitionDiagnostic](https://docs.aws.amazon.com/step-functions/latest/apireference/API_ValidateStateMachineDefinitionDiagnostic.html) | D | flow-gap-shipcheck.md | open |
| Zeebe refuses only a cycle with no wait in it, asks for no cap, and leaves an unmatched gateway to a run-time incident | [Zeebe validators](https://github.com/camunda/camunda/blob/6b33db7600/zeebe/engine/src/main/java/io/camunda/zeebe/engine/processing/deployment/model/validation/StraightThroughProcessingLoopValidator.java) | B | flow-gap-shipcheck.md | avoid |
| Zeebe's loop check backtracked without a visited set and took over 10 s per record on a wide process | [camunda issue 53120](https://github.com/camunda/camunda/issues/53120) | E | flow-gap-shipcheck.md | steal the lesson |
| Argo refuses a DAG cycle and an undefined dependency with a depth-first walk | [argo-workflows validate.go](https://github.com/argoproj/argo-workflows/blob/f0cea270dd/workflow/validate/validate.go) | B | flow-gap-shipcheck.md | steal |
| Airflow refuses a cycle at parse time with an iterative three-mark depth-first search and names one task | [Airflow cycle.py](https://github.com/apache/airflow/blob/9fe8f5c5b3/shared/dagnode/src/airflow_shared/dagnode/cycle.py) | B | flow-gap-shipcheck.md | steal |
| Conductor checks a fork's join only at run time, and a missing join ends the workflow | [Conductor ForkJoinTaskMapper.java](https://github.com/conductor-oss/conductor/blob/bd3d42cb60/core/src/main/java/com/netflix/conductor/core/execution/mapper/ForkJoinTaskMapper.java) | B | flow-gap-shipcheck.md | avoid |
| bpmnlint `fake-join` flags any element with two incoming flows, without looking for a split | [bpmnlint rules](https://github.com/bpmn-io/bpmnlint/tree/bbebb52d86/rules) | B | flow-gap-shipcheck.md | avoid the width |
| LangGraph compiles an unreachable node without a warning; loops stop only at a run-time limit | [LangGraph graph API](https://docs.langchain.com/oss/python/langgraph/graph-api) | D | flow-patterns.md | avoid |
| Choreography deadlock proofs assume code ends and messages arrive; the authors say these usually do not hold | [Choral](https://arxiv.org/abs/2005.09520) | A | flow-choreography.md | steal |
| Hand model of the running example: 52 to 174 states for two reviewers, 232,240 states in 1.4 s for six; caps grow it about linearly | flow-patterns.md "A small run" | B | flow-patterns.md | steal |
| Sorting family members by state cuts 7 reviewers from 84,062 states to 544 (toy, not on the real runner) | flow-familycutoff.md "What I measured" | B | flow-familycutoff.md | steal |
| Published cutoff theorems do not cover an "at least N" count gate | [Tight Cutoffs for Guarded Protocols with Fairness](https://arxiv.org/abs/1505.03273) | A | flow-familycutoff.md | avoid |
| Free data-dependent routing with unbounded queues makes bounded memory undecidable; a bound per arc is the way out | [Token Flow Model](https://ptolemy.berkeley.edu/publications/papers/93/tokenFlowICASSP93/tokenFlowICASSP93.pdf) | A | flow-algebra.md | steal |
| A derived "sends at most N" bound was exact on one toy only after adding "a step sends no more than its messages" | flow-budgets.md "Two small runs" | B | flow-budgets.md | open |
| 22 of 42 model-written lines left an answer unrouted; a multi-merge and a made-up field passed today's checker silently | flow-tryout2.md replay and message audit | B | flow-tryout2.md | steal / avoid |
| This review's run: the strong cycle rule finds the second way back, the weak rule misses it; tier 1 timings above | this file, "What we verified" | B | flow-q04-static-checks.md | steal |

## What we verified

The three claims the answer rests on most, each checked against the primary text (PDFs fetched and converted to text,
pattern pages fetched as raw HTML). All three held.

1. **Soundness is three requirements, and cancellation makes it undecidable.** Held. Definition 5.1 of
   [Soundness of Workflow Nets](https://www.vdaalst.com/publications/p628.pdf) lists option to complete and proper
   completion, and the introduction adds "no dead transitions". Theorem 6.1 reads "Soundness is undecidable for WF-nets
   with reset arcs", and the text before it says a net without reset or inhibitor arcs is decidable through liveness and
   boundedness. One small note: the "at least 10 percent of more than 2,000 models" figure is a study the paper cites
   ([MNA07] in its references), not the paper's own count. The intro says "more than 10 percent", section 7 "at least
   10 percent". The claim stands.
2. **Every task on a path from start to end.** Held. The [WCP-43](http://www.workflowpatterns.com/patterns/control/new/wcp43.php)
   page says "every task in a process must be on a path fro a designated start node to a designated end node" (the typo
   is on the page). The page also says most systems that support the pattern do not enforce a single end node.
3. **AND-split joined by an OR-join is the cheap mismatch, and well-structured nets are polynomial.** Held.
   [Woflan](https://www.vdaalst.com/publications/p110.pdf) section 5.2.4: "two parallel flows initiated by an AND-split
   should not be joined by an OR-join. Two alternative flows created via an OR-split should not be synchronized by an
   AND-join." Section 4.4, side remark: "for a given well-structured WF net, it can be decided in polynomial time whether
   or not it is sound." The paper also says a net that is not well-structured can still be sound, so a mismatch is a
   warning sign in Woflan, not a proof of an error.

No correction was needed in any source file.

**A small run, added in this review.** A throwaway Python script (216 lines, not kept) codes the four tier 1 checks over
toy flow data: the running example (build `b`, an AND split to reviewers `r1` and `r2`, CI `c`, `b.fix max 2`) and
synthetic chains of 10 to 10,000 steps with three answers each, a capped back route each, and a split every tenth step.

- **Cycle rule.** With `c.red -> b.fix2` and no cap (flow-algebra.md trace case 3), the strong rule reports the loop
  `b -> r1 -> c -> b`. The weak rule ("each strongly connected part holds some capped route") reports nothing. So
  flow-algebra.md P3 holds, now on a run and not only a hand trace. The strong rule is also exact by definition: a cycle
  with no capped route exists if and only if the graph with capped routes removed has a cycle.
- **Multi-merge rule.** With no gate it reports four pairs, among them `r1` and `r2` both reaching `c.check` (CI starts
  twice) and `r1.changes` and `c.red` both reaching `b.fix`. Both are real: CI can start on `r1`'s approval while `r2`
  still asks for changes. With a gate on `c.check`, only the true multi-merge remains, `r1.changes` and `r2.changes`
  into `b.fix`. The branch walk must stop at gates, or a gated flow still raises alarms.
- **Timing** (one laptop, Python 3, single run each):

| steps | route targets | unrouted, cycle, dead (ms) | multi-merge (ms) |
| --- | --- | --- | --- |
| 10 | 31 | 0.05 | 0.04 |
| 100 | 310 | 0.35 | 2.25 |
| 1,000 | 3,100 | 3.22 | 222 |
| 10,000 | 31,000 | 35.5 | skipped |

## Conflicts

- **Cycle-cap check (flow-patterns.md proposal 1 against flow-algebra.md P3). Resolved for P3.** It is exact by
  definition and the run shows the weaker rule missing a loop.
- **Run bound (flow-agents.md D17 and flow-line-prior-art.md keep a written run cap; flow-budgets.md P5 derives one).
  Leans to a written run cap, owner's call.** The derived bound needs "a step sends no more than its messages". The
  settled route meaning is that a route fires when an output enters a case. A CI step that goes `red`, `running`, `red`
  fires `red` twice for one message. Then even a flow with no cycle can send without end (`c.red -> notify`). Caps on
  cycles cannot stop that, and only a run-wide cap can. "One cap per run" is open in the 3494 notes, so this goes to the
  owner (decision 1 below).
- **Overlapping rounds: tier 1 on a once-unrolled graph (flow-choreography.md P5) or tier 2 search (flow-patterns.md).
  Partly resolved.** The run shows tier 1 catches the multi-merge shape. The mixed join (a stale approval of push 1 with
  a fresh one of push 2) depends on round memory, so it stays in tier 2.
- **Family widths for tier 2 (fixed 1, 2, 3 keys against a width from the gates). Open, leaning to the formula.**
  flow-familycutoff.md shows the fixed list misses a late answer after `met` for "3 of" and up. Neither was run on the
  real runner.
- **Tier 2 size (flow-algebra.md P6 against flow-familycutoff.md P5). Open.** The models differ, so only ratios compare.
- **Cap answers: one `limit` or `limit`, `timeout` and `over` (index C48). Gate ends: `unmet` or a third end `broke`.
  Not load-bearing here.** Tier 1's rule is the same for any list: every reserved answer of a cap or gate must be routed.
- **Unrouted-answer severity (flow-tryout3.md and index D14 lean error; flow-pilot.md could not tell them apart).
  Open, owner's call** (decision 2). No engine is a precedent either way: ASL and Zeebe leave it to run time.
- **Who takes a gate member's other answers (index C80). Open, owner's call** (decision 3). It decides whether "a
  route beside a gate on a member's answer" is a tier 1 error.
- **Hear every answer (flow-patterns.md proposal 8 against the 3507 ruling quoted in the 3494 notes). Open.** Not
  proposed here. The "no answer lost" check in tier 2 can only be promised for answers the flow hears.
- **What `stalled` means (flow-patterns.md proposal 4 against flow-enduser.md P5, index C85). Open.** It matters for
  the promise in the answer but not for tier 1.
- **Recursion (flow-patterns.md allows it with a depth cap; flow-algebra.md P4 refuses it). Open.** A script that calls
  itself is a cycle in the script call graph, and the same "delete capped edges, rest acyclic" rule covers either choice.
- **Minor.** flow-patterns.md section 3 says "classical and k-soundness" are EXPSPACE-complete; the cited abstract
  names classical and structural soundness. Not re-checked by this review, left as the map found it.

## Rules for @kalfa/flow

Every spelling is a placeholder.

1. **`flow/unrouted-answer`: every declared case of every step, and every reserved answer of each cap and gate, has a
   route.** Linear. The message names the step, the case and a route to paste. Certainty: high that the check is needed
   (B replay, no engine has it). The severity is open (decision 2).
2. **`flow/uncapped-cycle`: delete every capped route; the rest must have no cycle.** Linear, one iterative depth-first
   walk that visits each step once (the Zeebe report shows what backtracking costs). Print the whole loop, as
   `b > r1 > c > b`, and name the route that lacks a cap. Certainty: high.
3. **`flow/route-never-fires` and `flow/step-cannot-reach-end`: a walk forward from the start and a walk backward from
   `done` and `stopped`.** Linear. It is the graph form of "no dead transitions" and "option to complete". It is needed
   but not enough, since a gate may still wait forever, so tier 2 must still look. Certainty: high.
4. **`flow/merge-after-split`: two routes into one plain input whose sources sit on different branches of one AND
   split.** The branch walk stops at gates and at the split's own step. Quadratic in routes, under a millisecond at real
   sizes. Narrower than bpmnlint's `fake-join`, which flags every two-input element. Certainty: moderate, tested on
   three variants of one flow, with false alarms not measured.
5. **Report every finding in one pass, not the first.** Argo, Airflow and Zeebe stop at the first. Certainty: moderate
   (a design choice backed by the existing `@kalfa/diagnostics` list shape, not by a study).
6. **Do not decide soundness in general.** It is EXPSPACE-complete, and undecidable with cancellation, which `stop
   open` is. Tier 1 proves the four graph facts. Tier 2 searches a finite model under a budget, with three verdicts:
   proved, refuted with the shortest run, or over budget (`flow/check-incomplete`, never silent). Certainty: high for
   the split, low for tier 2's cost on real flows.
7. **Promise "every run ends `done`, `stopped` or `stalled`", never "deadlock free".** This needs a run-wide cap,
   because capped cycles cannot bound a step that re-enters a case by itself. Certainty: moderate. It touches the open
   "one cap per run" item in the 3494 notes and does not overrule any settled ruling.
8. **Tier 2 says which way it errs.** A step may answer any declared case at any time, so tier 2 can report a run the
   real program never gives, but never misses one. The message says so. Certainty: moderate (YAWL paper as the
   opposite case, A; our search model, B).

Costs in code, all estimates except the timings above: tier 1 about 250 lines, tier 2 about 350, a run trace in a
diagnostic about 100, the rest tests, 900 to 1,100 lines and 20 to 28 agent hours in all (flow-patterns.md, not built).

## Decisions only the owner can make

1. **Should every flow carry a run-wide cap (placeholder `moves 20`) that the checker requires?** Yes. Why: a route
   fires each time an output enters a case, so one message can cause many sends, and cycle caps do not bound that. Cost:
   one more word to learn, and a cap hit must be routed. How sure: 75%.
2. **Should an unrouted answer stop a flow from starting, for agents too?** Yes, with a route to paste in the hint.
   Why: 22 of 42 model lines missed one and nothing catches it later. Against: the pilot saw more false "cannot"
   answers under error (4 of 11 against 2 of 12, p = 0.37), a lead only. How sure: 60%.
3. **Does a gate take all of its members' answers, so a route beside it on a member's answer is refused?** Yes. Why:
   it keeps tier 1's merge rule simple and matches Woflan's "an AND split joined by one join". Against: the sheet reads
   the other way (index C80). How sure: 65%.

## What would change this answer

- A shipping engine with a "path to an end" or "every case routed" check, from the engines not read (Google Cloud
  Workflows, Azure Logic Apps, Prefect, Dagster, Kestra). It would give us messages to copy.
- Tier 2 wired to the real runner and run on 20 real flows. If common flows blow the 250,000-state budget even after
  family sorting, tier 2 shrinks to an opt-in check and `stalled` carries more weight.
- A program declaration that says "one answer per message". Then a derived send bound would be sound and the run cap
  could be computed, not written.
- A count of false alarms from the multi-merge rule on real flows. Many would push it from error to warning.
- A trial showing hard errors cause agents to give up on right lines. That would change decision 2.

## Limits

- The tier 1 run is a throwaway script on one hand-written flow and synthetic chains, timed once each on one laptop in
  Python. TypeScript in the real checker will differ by a constant factor.
- The multi-merge rule was tested on three variants of one flow. Its false alarm rate on real flows is unknown, and
  loops back into a split can blur which branch a step belongs to.
- Tier 2 cost numbers come from two earlier toy models, not rerun here and not on the real runner.
- Line counts and agent hours are estimates from earlier files, not built.
- "No engine has the check" is a negative claim from the validators read in flow-gap-shipcheck.md, not every file.
- The termination argument (capped cycles plus one answer per message bound a run) is my own reasoning, not a checked
  theorem. The counterexample (a step that re-enters a case) is from the settled route meaning, not from a run.
- Not read, as told: hardware and PLC gates.
