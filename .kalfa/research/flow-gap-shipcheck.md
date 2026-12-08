---
summary: Which of tier 1's four properties (every answer routed, capped cycles, no dead route, no multi-merge) do shipping workflow engines prove at deploy time, with what error text and at what cost, and does any engine ship a "path to an end" or "every case routed" check.
---

# What shipping engines prove at deploy time

Written 2026-12-08. Every spelling for our language is a placeholder. Gap read for question q04.

## Answer first

**No engine I read ships "every case routed" or "every step has a path to an end".** Not one of them checks that a
step's possible answers all have a route. Not one checks that each step can reach an end. How sure: **high for the
systems I read** (spec text, source code and docs agree for Amazon States Language and Zeebe), **moderate for "no
shipping engine"**, because that is a negative claim and I read the validators, not every file.

What they do prove at deploy time is small and local:

- **Names resolve.** A `Next` target, a dependency or a task reference that points at nothing is an error in every
  engine read (ASL, Argo, Conductor).
- **There is an end.** ASL, a community ASL validator and bpmnlint require *at least one* terminal state or end event.
  That is weaker than "every step reaches one".
- **No cycle at all.** Airflow and Argo DAGs reject any cycle, with a plain depth-first walk.
- **A loop must wait.** Zeebe is the only engine that allows cycles and looks inside them. It rejects a cycle only when
  nothing in it waits for a worker, a person or a timer. It does not ask for a cap.
- **A join must join.** bpmnlint's `fake-join` flags an element with more than one incoming flow. Conductor checks that a
  fork has its join, but at run time.

**An unmatched case is a run-time error in the two engines that have one.** ASL throws `States.NoChoiceMatched`.
Zeebe raises a `CONDITION_ERROR` incident ("Expected at least one condition to evaluate to true, or to have a default
flow"). Both teams know the hole is there. Both left it to run time. Both have a `Default` or default flow that is
optional.

**Cost.** Every shipped check is a graph walk, not a state search. The one that enumerates paths, Zeebe's, ran into
exponential time on a wide process and was fixed by remembering visited nodes (a practitioner report says over 10
seconds per record). Lesson: tier 1 may be this simple, and it must visit each node once.

**Code flows have no static pass.** Temporal and Restate refuse a mismatch only when a run is replayed
(`TMPRL1100`, `RT0016`), never at start. A flow written as data can be checked before it runs. That is our edge, and
no shipping engine shows how to do it for the four properties.

Conflicts with the settled rulings on 3494: none found.

## Properties against systems

"None" means I found no check in the files named in the section for that system. "Run time" means the engine detects it
only while a run is going.

| Property | ASL / Step Functions | Argo DAG | Airflow | Zeebe / Camunda 8 | Conductor | bpmnlint (BPMN) | Temporal / Restate |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Every answer routed | none; `Default` optional; run time `States.NoChoiceMatched` | none (no answers, only task status) | none | none; a guard or default per flow only; run time `CONDITION_ERROR` | none; `defaultCase` optional | none | n/a (code) |
| Cycles capped | none; loops allowed; run time: execution fails at 25,000 history events | n/a, cycles refused | n/a, cycles refused | none; only a cycle with no wait is refused | none; `DO_WHILE` needs a condition, no count | none | n/a |
| No dead route (unreachable step) | none in the spec or the API list | undefined dependency only; a task with no dependency is a root, so none is orphaned | none | none beyond "at least one start event" | undefined task reference only | `no-disconnected` (no in and no out flow, local) | n/a |
| No multi-merge | block structure for `Parallel` branches (spec rule) | `depends` is explicit and runs a task once | n/a | none found | fork needs a join, checked at run time | `fake-join` (any element with more than one incoming flow) | n/a |
| Path to an end | at least one terminal state (`MISSING_END_STATE`) | n/a | n/a | at least one start event; end events have no outgoing flow | none | `end-event-required` (one per scope) | n/a |
| Cycle itself | allowed | refused | refused | refused only when straight-through | `DO_WHILE` allowed | none | n/a |
| Replay or code mismatch | n/a | n/a | n/a | n/a | n/a | n/a | at replay only |

## The checks that exist: text, kind and cost

Kind is "graph" for a walk over nodes and edges, "local" for a test on one element, "search" for a walk over run states.
No shipped check below is a search.

| Check | Error text (verbatim) | Kind | Cost seen |
| --- | --- | --- | --- |
| ASL `MISSING_END_STATE` | "The workflow does not have a terminal state." | local count | API limits: definition at most 1,048,576 characters, at most 100 diagnostics per call |
| ASL `MISSING_TRANSITION_TARGET` | "The value of "Next" field doesn't match a known state name." | local | same |
| ASL `DUPLICATE_STATE_NAME` | "The same state name appears more than once." | local | same |
| Argo cycle | `templates.%s.tasks dependency cycle detected: %s->%s` | graph, depth first with a visited set | not measured; by my reading each node is expanded once |
| Argo missing dependency | `templates.%s.tasks.%s dependency '%s' not defined` | local | not measured |
| Argo data without an edge | `missing dependency '%s' for parameter '%s'` | graph (ancestors) | not measured |
| Airflow cycle | `Cycle detected in Dag: {dag_id}. Faulty task: {faulty_task_id}` (`AirflowDagCycleException`) | graph, iterative depth first | not measured; a code comment says iterative because of Python's stack limit |
| Zeebe straight-through loop | `Processes are not allowed to contain a straight-through processing loop: a > b > c` | graph, depth first with backtracking | over 10 s per record on a wide process before the visited set (see Zeebe) |
| Zeebe exclusive gateway | `Must have a condition or be default flow` | local | none |
| Zeebe process | `Must have at least one start event` | local | none |
| Conductor duplicate reference | `taskReferenceName: %s should be unique across tasks for a given workflowDefinition: %s` | local | none |
| Conductor undefined reference | `taskReferenceName: %s for given task: %s input value: %s of input parameter: %s is not defined in workflow definition.` | graph (names) | none |
| bpmnlint `fake-join` | "Incoming flows do not join" | local | none |
| bpmnlint `no-disconnected` | "Element is not connected" | local | none |
| bpmnlint `end-event-required` | "Process is missing end event" | local | none |

Run-time cousins, for contrast:

| Check | Error text | When |
| --- | --- | --- |
| ASL no match | `States.NoChoiceMatched` (an error name, no deploy diagnostic) | run time |
| Zeebe no match | "Expected at least one condition to evaluate to true, or to have a default flow" | run time, as an incident |
| Conductor fork without join | "Fork task definition is not followed by a join task.  Check the blueprint" | run time, ends the workflow |
| Temporal | `TMPRL1100` "Non-determinism detected during workflow replay" | replay |
| Restate | `RT0016` "Journal mismatch detected when replaying the invocation" | replay |

## Evidence

| Claim | Source | Grade | Stance |
| --- | --- | --- | --- |
| A terminal state is `End: true`, `Succeed` or `Fail`; every non-terminal state except Choice needs `Next`, which must match another state's name; no rule says every state is reachable or reaches an end | [Amazon States Language spec](https://states-language.net/spec.html) | A | open (confirms flow-patterns section 6, now read in full text, not through a summary) |
| A Choice `Default` is optional; with no match and no default the interpreter throws `States.NoChoiceMatched` | [Amazon States Language spec](https://states-language.net/spec.html) | A | steal the idea of failing, avoid leaving it to run time |
| A Parallel branch's states must not target a state outside the branch | [Amazon States Language spec](https://states-language.net/spec.html) | A | steal (structure rules out a stray merge) |
| The validate API returns `OK` or `FAIL` plus diagnostics with `code`, `message`, `severity`, `location`; callers should rely on the result only, because codes and wording may change | [ValidateStateMachineDefinition](https://docs.aws.amazon.com/step-functions/latest/apireference/API_ValidateStateMachineDefinition.html) | D | steal the shape, avoid the "do not rely on codes" promise |
| The full error list is 15 codes and the warning list 3; the only graph codes are `MISSING_END_STATE`, `MISSING_TRANSITION_TARGET` and `DUPLICATE_STATE_NAME`; none says unreachable or no path to an end | [ValidateStateMachineDefinitionDiagnostic](https://docs.aws.amazon.com/step-functions/latest/apireference/API_ValidateStateMachineDefinitionDiagnostic.html) | D | open |
| A Standard execution fails at 25,000 history events; this is the only bound on a loop | [Step Functions quotas](https://docs.aws.amazon.com/step-functions/latest/dg/service-quotas.html) | D | steal as a run-wide backstop |
| A community ASL validator has checks for missing terminal state (at least one per machine), missing transition target, duplicate names and branch escape; no check or code for unreachable states | [asl-validator source](https://github.com/ChristopheBougere/asl-validator/tree/49c1aaf00d/src/checks) | B | open |
| Argo rejects a DAG dependency cycle and an undefined dependency at validation, with the quoted text | [argo-workflows validate.go](https://github.com/argoproj/argo-workflows/blob/f0cea270dd/workflow/validate/validate.go) | B | steal |
| Argo requires a referenced parameter or artifact's task to be an ancestor | same file | B | steal (a read needs an edge) |
| Airflow raises `AirflowDagCycleException` naming one faulty task when a DAG is added to the bag, using an iterative three-state depth-first search | [dag.py](https://github.com/apache/airflow/blob/9fe8f5c5b3/task-sdk/src/airflow/sdk/definitions/dag.py), [cycle.py](https://github.com/apache/airflow/blob/9fe8f5c5b3/shared/dagnode/src/airflow_shared/dagnode/cycle.py) | B | steal the algorithm, avoid the one-task message |
| Zeebe rejects a cycle that has no wait point and allows other cycles | [StraightThroughProcessingLoopValidator.java](https://github.com/camunda/camunda/blob/6b33db7600/zeebe/engine/src/main/java/io/camunda/zeebe/engine/processing/deployment/model/validation/StraightThroughProcessingLoopValidator.java) | B | steal the loop path in the message |
| That check once ran over 10 s per record because the depth-first search backtracked without a visited set; the source now carries a comment about it | [camunda issue 53120](https://github.com/camunda/camunda/issues/53120) | E | steal the lesson |
| Zeebe requires every flow out of an exclusive gateway with more than one flow to have a condition or be the default; it does not require a default | [SequenceFlowValidator.java](https://github.com/camunda/camunda/blob/6b33db7600/zeebe/bpmn-model/src/main/java/io/camunda/zeebe/model/bpmn/validation/zeebe/SequenceFlowValidator.java) | B | open |
| Zeebe's no-match case is a run-time incident | [ExclusiveGatewayProcessor.java](https://github.com/camunda/camunda/blob/6b33db7600/zeebe/engine/src/main/java/io/camunda/zeebe/engine/processing/bpmn/gateway/ExclusiveGatewayProcessor.java) | B | avoid |
| Zeebe requires at least one start event; end events may have no outgoing flow | [ProcessValidator.java](https://github.com/camunda/camunda/blob/6b33db7600/zeebe/bpmn-model/src/main/java/io/camunda/zeebe/model/bpmn/validation/zeebe/ProcessValidator.java), [EndEventValidator.java](https://github.com/camunda/camunda/blob/6b33db7600/zeebe/bpmn-model/src/main/java/io/camunda/zeebe/model/bpmn/validation/zeebe/EndEventValidator.java) | B | open |
| Conductor checks unique task references, references that resolve, required fields per task type, and at least one switch case; a fork's join is checked only when the fork is mapped at run time | [conductor validation files](https://github.com/conductor-oss/conductor/tree/bd3d42cb60/core/src/main/java/com/netflix/conductor/validations), [ForkJoinTaskMapper.java](https://github.com/conductor-oss/conductor/blob/bd3d42cb60/core/src/main/java/com/netflix/conductor/core/execution/mapper/ForkJoinTaskMapper.java) | B | avoid (run-time join check) |
| bpmnlint `fake-join` flags any activity or event with more than one incoming flow, whatever feeds it; `no-disconnected` and `end-event-required` are local | [bpmnlint rules](https://github.com/bpmn-io/bpmnlint/tree/bbebb52d86/rules) | B | steal the idea, avoid the width (false alarms) |
| Temporal detects non-determinism when a history is replayed; an SDK detects a runaway workflow task after about 1 or 2 seconds | [Temporal rules TMPRL1100 and TMPRL1101](https://github.com/temporalio/rules/tree/a7896eff4b/rules) | D | avoid as a model for us (code cannot be walked) |
| Restate reports a journal mismatch at replay, and refuses a new deployment that drops services or handlers of the old one (`META0016`) | [Restate error codes](https://docs.restate.dev/references/errors) | D | open (the superset rule fits flow versions) |

## Sources, one short section each

### Amazon States Language and Step Functions

I stripped the HTML of the spec and the API pages myself and searched them with keyword windows: terminal, reachable,
unreachable, cycle, loop, `Default`, `NoChoiceMatched`, `StartAt`, `States.ALL`. No sentence asks for reachability or a
path to an end. The spec says an interpreter runs until it reaches a terminal state "or a runtime error occurs", so a
state with no way out is legal. The API page is the only shipped diagnostics list in this read. It is a list of
names, with a promise that it may change. Its example output shows location as `/States/<StateName>/<FieldName>`.

### Argo Workflows

`verifyNoCycles` walks each task's dependencies, keeps a `visited` map and reports the path it was on when it met a name
again. It stops at the first cycle. The same function reports an undefined dependency and a parameter read from a task
that is not an ancestor. Steps templates are sequential, so only DAG templates need the walk. I did not read the rest
of the 1,700-line file past the DAG part.

### Airflow

`detect_cycle` is an iterative depth first search with three marks (new, in progress, done). It returns one node id.
`bag_dag` calls it when a DAG file is loaded, so the check runs at parse time, before any run. Cyclic task groups are
only a deprecation warning today, with a comment that Airflow 3.5 will raise.

### Camunda and Zeebe

Deployment runs two validator sets: design-time model checks (dozens of small validators) and runtime checks. I read
five design-time validators, the list that registers them, and the loop validator. All design-time ones are local. The loop validator is the only
whole-graph check. Its comment says a loop of only gateways is not rejected, and that it starts the search only from
element types that can spin. The no-match case for an exclusive gateway is a run-time incident.

### Conductor

I read `conductor-oss/conductor` (the open source continuation), not Orkes' hosted product. Validation is a set of
bean constraints on the workflow definition and per-task-type rules. A `DO_WHILE` needs a loop condition and a list to
loop over, with no count. A switch's `defaultCase` is a list that defaults to empty. A fork's join is looked up when the
fork starts, and a missing one ends the workflow.

### bpmnlint

A BPMN linter used by a modeler, not an engine. Rules are local. `fake-join` is the nearest thing to a multi-merge check
in this read. Its doc says "mutually exclusive paths do not need to be synchronized", but the code I read reports every
activity or event with more than one incoming flow and does not look upstream for a split. I did not run it.

### Temporal and Restate

Code defines the flow, so there is nothing to walk at start. Temporal's rules file names the determinism error and
says it fires "during workflow replay", for example after a worker crash or a cache eviction. Restate's `RT0016` is the
same idea. Restate does check a new deployment against the old one at registration (`META0016`: all earlier services
and handlers must still be there). Neither can prove a property of the flow without running it.

## What this means for our language

All names below are placeholders.

1. **Keep tier 1 as a plain graph pass, and visit each step once.** Zeebe's backtracking walk is the one counterexample
   in this read. Memoize per step, as Argo and Airflow do. No shipped check needed a search, so a tier 1 of about
   250 lines (flow-patterns.md) is in line with what ships.
2. **Two of the four checks have no prior art in any engine: "every answer routed" and "path to an end".** We cannot
   copy message text. The message audit in flow-tryout2.md shows the risk: the unrouted-answer warning (W1, W2) named
   the place and the cause and carried no fix. Write it with a route to paste. `flow/unrouted-answer` and
   `flow/step-cannot-reach-end` stay as the working names from flow-patterns.md.
3. **Our cap rule is stricter than every engine.** The others forbid cycles (Airflow, Argo) or allow uncapped ones (ASL,
   Conductor, Zeebe). ASL's only bound is a run-wide history limit. That supports `b.fix max 2` per route plus a
   run-wide backstop (placeholder `moves 20`), as in flow-patterns.md proposal 2.
4. **Show the cycle as a path.** Zeebe prints `a > b > c`. Airflow names one task. Argo prints `a->b`. For `flow/cycle-has-no-cap`
   print the whole loop with the route that lacks the cap.
5. **Merge rule: stay narrower than `fake-join`.** Flagging every element with two incoming flows would fire on every
   plain exclusive merge. Our rule in flow-patterns.md proposal 3 (two routes into one input from branches of one AND
   split) is the sharper one. ASL's block rule for Parallel is a second way to get there: forbid the jump by structure.
   Conductor's run-time join check is the model to avoid.
6. **Report every error, not the first.** Argo, Airflow and Zeebe stop at the first. ASL returns a list. Our diagnostics
   already do a list, one route per error.
7. **Stable codes.** AWS tells callers not to rely on codes. Our bar is "excellent error handling" and the checker
   reports through `@kalfa/diagnostics`, so a code is a promise. This is a choice for us, with no engine to copy.
   Mark it as an open question below.
8. **Versions.** Restate's rule (a new deployment keeps every old handler) is the only shipped deploy-time check across
   versions. It fits flow-versioning.md's soft pin of a declaration. Not proposed here, only noted.
9. **A flow is not code.** Temporal and Restate pay for code flows with replay-time errors. Flow data gets a pass
   before the first step. Say so in the language's pitch, since no engine in this read can.

**For the owner, open:** should an unrouted answer be an error or a warning by default? Zeebe and ASL both settle it at
run time, so there is no precedent either way.

## What this cannot tell us

- A negative claim ("no engine ships X") cannot be proven. I read the validators named above, at the commits linked,
  not every file of any engine.
- I read sources at the head of their main branches on 2026-12-08, not at released versions. A release may differ.
- I ran nothing. I tried to run Airflow's cycle function to time it, and the permission system blocked running
  downloaded code, so I stopped. All cost numbers are from reading or from a report, none from our own timing. Argo and
  Airflow cost is by reading only.
- The only measured cost is the Zeebe report. Its issue text says part of its analysis is machine written. The ">10 s"
  comes from the reporter's metrics and I did not check it. The source comment confirms the cause and the fix.
- Camunda 8 has many more validators than the five I read. Camunda 7 (Platform), the Camunda docs and the modeler's
  own checks were not read.
- Conductor: only the open source fork. Orkes' hosted validators are not public.
- Step Functions: only the API and its docs. The console's Workflow Studio may check more. The API says its list may grow.
- The community ASL validator has a test file named `invalid-unreachable-state.json`. I found no check or error code for
  reachability in its source and did not run it, so I cannot say why that file fails.
- Argo steps templates, `depends` evaluation and recursion were not read.
- Temporal's workflow-definition docs page and Restate's SDK docs were not read, only the rules repo and the error page.
  Neither can say anything about a static pass over a code flow, and I assert only that none ships.
- Pages were fetched as raw text or HTML and stripped by a local script. No summarizing fetch was used. The ASL spec was
  searched by keyword windows, not read line by line.
- Not read, as told: hardware and PLC gates.
- I did not check whether any engine outside this list (Google Cloud Workflows, Azure Logic Apps, Prefect, Dagster,
  Kestra) ships a path-to-end check. Any one could, and would change the headline.
