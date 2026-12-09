---
summary: "q10: a person becomes a typed step as an ordinary `ask` program with a closed answer list, a reply only the asked person can send, one stated end that answers the reserved `timeout`, reminders as progress, and escalation, delegation and absence kept inside the asked party; moderate certainty."
---

# q10. A person as a typed step

Systematic review answer, written 2026-12-08. Built on [flow-hitl.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-hitl.md), [flow-timers.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-timers.md),
the two gap reads [flow-gap-racetimeout.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-gap-racetimeout.md) and [flow-gap-restpatterns.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-gap-restpatterns.md),
and the files the map names. **Every spelling here is a placeholder.** The settled rulings in the
[working notes on 3494](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431) were read first; none
is overruled.

## Question

How does a person become a typed step: questions, typed answers, deadlines, reminders, escalation and absence?

## Answer

1. A person is an ordinary program, the stock `ask`. Its one inbox has two cases: `question`, which a route sends, and
   `reply`, which only the asked person (or a delegate) can send. No route may target `reply`.
2. The answers are a closed list in the declaration (`yes`, `no`). "No" is an answer a route takes, not a failure. The
   runtime stamps `about`, `by` and `at`; the person cannot type them.
3. Every ask has one stated end. Missing it, the ask gets `timeout`, a reserved answer that never means yes. The end is an
   absolute point minted once through Program's durable timer.
4. A reminder is progress with no clock of its own, capped. It never wakes the flow and never escalates.
5. Escalation, delegation and absence live inside the asked party: `--then @backup --after 1d` adds a backup, the first
   reply wins and the other page closes. A ladder is a chain of actors. Escalation written as a route is refused, because
   it makes two routes into one join.
6. When a round dies, its open asks close and the person is told. A late reply is kept in the record, refused to the
   person with the reason, and routes nothing. An empty audience ends at once with `error { kind: nobody }`.

**Certainty: moderate.** The core (closed outcomes, a fail-closed end, a reminder that is not an escalation) has two
independent spec sources, WS-HumanTask with WS-BPEL4People and BPMN (grade A), checked by me against the text, plus our
own runs (B). It would be high, but the parts around it (escalation inside the party, the reply-versus-timeout race,
reminder numbers, absence) rest on one hand trace, docs (D) and guesses. No person has been tested.

## Evidence

Grades: A spec or formal text, B source read or our run, C controlled study, D official docs, E practitioner report.

| # | Claim | Source | Grade | File | Stance |
| --- | --- | --- | --- | --- | --- |
| 1 | A task declares `possibleOutcomes`; a client may show them as a dropdown or buttons | [WS-HumanTask 1.1, 4.4](https://docs.oasis-open.org/bpel4people/ws-humantask-1.1-spec-cs-01.html) | A | flow-hitl.md | steal |
| 2 | A User Task has no typed outcome; a later gateway tests a variable, so choice and route can drift apart | [BPMN 2.0.2, 10.3.4](https://www.omg.org/spec/BPMN/2.0.2/PDF) | A | flow-hitl.md | avoid |
| 3 | On a deadline "the state of the task is not changed"; escalation notifies or reassigns; all deadlines are deleted at a final state; many deadlines allowed | [WS-HumanTask 1.1, 4.9](https://docs.oasis-open.org/bpel4people/ws-humantask-1.1-spec-cs-01.html) | A | flow-hitl.md, flow-gap-restpatterns.md | steal |
| 4 | A boundary timer or escalation is interrupting or non-interrupting; escalation is non-critical | [BPMN 2.0.2, 10.5, Table 10.90](https://www.omg.org/spec/BPMN/2.0.2/PDF) | A | flow-hitl.md | steal |
| 5 | A task with no potential owners stays in Created, with no deadline running | [WS-HumanTask 1.1, 4.10.1](https://docs.oasis-open.org/bpel4people/ws-humantask-1.1-spec-cs-01.html) | A | flow-hitl.md | avoid |
| 6 | Delegation limits live in the task (`potentialDelegatees`); delegate gives rights with the work | [WS-HumanTask 1.1, 3.1, 4.10.3](https://docs.oasis-open.org/bpel4people/ws-humantask-1.1-spec-cs-01.html) | A | flow-hitl.md | steal limits, avoid rights |
| 7 | Notifications have no deadlines, so a reminder cannot escalate | [WS-HumanTask 1.1, 6](https://docs.oasis-open.org/bpel4people/ws-humantask-1.1-spec-cs-01.html) | A | flow-gap-restpatterns.md | steal |
| 8 | Expiry sets the task to Exited, no user action runs, `taskExpired` is thrown; default expiry is infinity; a response for a terminated people activity is ignored | [WS-BPEL4People 1.1, 4.7, 4.8](https://docs.oasis-open.org/bpel4people/bpel4people-1.1-spec-cs-01.html) | A | flow-gap-restpatterns.md | steal end, avoid default |
| 9 | Second approval excludes the first approval's actual owner | [WS-BPEL4People 1.1, appendix D.1](https://docs.oasis-open.org/bpel4people/bpel4people-1.1-spec-cs-01.html) | A | flow-gap-restpatterns.md | steal |
| 10 | Delegation is the person's act, escalation the system's; separation of duties is per case, not only the last instance | [Workflow Resource Patterns 5, 27, 28, 29](http://www.workflowpatterns.com/patterns/resource/index.php) | A | flow-gap-restpatterns.md | steal |
| 11 | Program fires every due timer (`at <= now`) after boot and after each event, before the next message | [process.ts](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/internal/process.ts#L487-L560), [timers.ts](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/internal/timers.ts#L124-L125) | B | flow-timers.md, flow-gap-racetimeout.md | steal for Program, avoid for a flow |
| 12 | Program's timer is an absolute point minted once, and its `Timeout` carries the point it was set for | [timers.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/internal/timers.ts) | B | flow-timers.md | steal |
| 13 | A Ledger entry carries `arrivedAt`, the Ledger's own clock; `sentAt` is the writer's | [Entry.ts](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/ledger/src/Entry.ts#L58-L68) | B | flow-gap-racetimeout.md | steal |
| 14 | In one activation, signals and updates are applied before timer fires | [sdk-core workflow_activation.proto](https://github.com/temporalio/sdk-core/blob/HEAD/crates/protos/protos/local/temporal/sdk/core/workflow_activation/workflow_activation.proto) | B | flow-gap-racetimeout.md | steal |
| 15 | Restate's `orTimeout` tries the awaited promise before the sleep; Azure's worker resolves a race in history order; neither ranks timers first | [Restate promises.ts](https://github.com/restatedev/sdk-typescript/blob/main/packages/libs/restate-sdk/src/promises.ts), [durabletask-python worker.py](https://github.com/microsoft/durabletask-python/blob/main/durabletask/worker.py) | B | flow-gap-racetimeout.md | steal |
| 16 | Separation of duties removes everyone who completed the named task in the case and rebuilds from the log; a person who hands work back goes on an ignore list; expiry silently skips or force-completes | [YAWL SeparationOfDuties.java](https://github.com/yawlfoundation/yawl/blob/616fa7ecd54388dd5aedf1d804406dccaa6cf302/src/org/yawlfoundation/yawl/resourcing/constraints/SeparationOfDuties.java#L61), [YWorkItemTimer.java](https://github.com/yawlfoundation/yawl/blob/616fa7ecd54388dd5aedf1d804406dccaa6cf302/src/org/yawlfoundation/yawl/engine/time/YWorkItemTimer.java#L116) | B | flow-gap-restpatterns.md | steal SoD, avoid silent expiry |
| 17 | Delegate keeps the owner, who completes; no "excluded" identity link exists | [Flowable DelegateTaskCmd](https://github.com/flowable/flowable-engine/blob/9d05b6fef9263bc1815b23dcbad100f4a3666957/modules/flowable-engine/src/main/java/org/flowable/engine/impl/cmd/DelegateTaskCmd.java), [IdentityLinkType](https://github.com/flowable/flowable-engine/blob/9d05b6fef9263bc1815b23dcbad100f4a3666957/modules/flowable-identitylink-service-api/src/main/java/org/flowable/identitylink/api/IdentityLinkType.java) | B | flow-gap-restpatterns.md | open |
| 18 | Escalation as a route (`timeout -> second ask`) puts two routes into one join, the multi-merge the checker refuses | our gates prototype checker (rule D6) and the hand trace in flow-hitl.md | B | flow-hitl.md, flow-gates.md | steal |
| 19 | Models wrote `ask` with a deadline and a person-in-gate line right 12 of 12, and routed `timeout` 6 of 6 when the sheet named it; models only | [flow-tryout.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-tryout.md), [flow-pilot.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-pilot.md) | B | flow-tryout.md, flow-pilot.md | steal |
| 20 | Counting distinct `by` keeps "can N still be reached" exact with wide audiences and only late (never wrong) with narrow ones; `distinctvoters` counts distinct accounts across labels | our run in flow-gap-restpatterns.md; [Gerrit submit requirements](https://gerrit-review.googlesource.com/Documentation/config-submit-requirements.html) | B, D | flow-gap-restpatterns.md | steal |
| 21 | A late sender is told (`TaskTimedOut`); a bad reply can be refused before it is recorded (Update validators), a Signal cannot | [Step Functions SendTaskSuccess](https://docs.aws.amazon.com/step-functions/latest/apireference/API_SendTaskSuccess.html), [Temporal message passing](https://docs.temporal.io/develop/typescript/message-passing) | D | flow-hitl.md | steal |
| 22 | Levels are ordered, first paged at once, 30 minute default, up to 20 levels, repeat up to nine times; an empty level is skipped; the person is resolved when the level fires | [PagerDuty escalation policy basics](https://support.pagerduty.com/main/docs/escalation-policy-basics) | D | flow-hitl.md, flow-gap-restpatterns.md | steal levels, avoid repeat |
| 23 | Products treat "no" and silence as failure (GitHub, CodePipeline, Jenkins) or drop an uncaught escalation (Camunda); a wait has no end by default; ceilings are 7 days, 30 days, one year | [GitHub review deployments](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/review-deployments), [CodePipeline approvals](https://docs.aws.amazon.com/codepipeline/latest/userguide/approvals.html), [Camunda escalation events](https://docs.camunda.io/docs/components/modeler/bpmn/escalation-events/), [Durable Functions external events](https://learn.microsoft.com/en-us/azure/azure-functions/durable/durable-functions-external-events) | D | flow-hitl.md | avoid |
| 24 | A Busy team member is skipped; if all are busy the review stays with the team | [GitHub team code review settings](https://docs.github.com/en/organizations/organizing-members-into-teams/managing-code-review-settings-for-your-team) | D | flow-hitl.md | open |
| 25 | Elicitation has accept, decline and cancel, so "I said no" and "I did not decide" differ | [MCP elicitation (draft)](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/specification/draft/client/elicitation.mdx) | D | flow-hitl.md | open |

No grade C source exists for this question. No controlled study of reminders, deadlines or approval flows was read.

## What we verified

I picked the three claims the answer leans on hardest and read each in its primary source on 2026-12-08.

| Claim | Held? | Source and what it says |
| --- | --- | --- |
| A task's outcomes are a declared list (4.4), and a deadline's escalation leaves the task's state unchanged, with all deadlines deleted at a final state (4.9) | Held | [WS-HumanTask 1.1](https://docs.oasis-open.org/bpel4people/ws-humantask-1.1-spec-cs-01.html), downloaded and turned to text. 4.4: "The `<possibleOutcomes>` element provides a way for a task to define which values are usable for the outcome value", and a client "might choose to show this as a dropdown list". 4.9: "If the timeout occurs a set of actions is performed as the response. The state of the task is not changed", and "When the task reaches a final state (Completed, Failed, Error, Exited, Obsolete) all deadlines are deleted". The map's open note on the 4.4 dropdown line is now checked. |
| Expiry is a fail-closed end, not a yes, and a reply after the end is ignored | Held | [WS-BPEL4People 1.1](https://docs.oasis-open.org/bpel4people/bpel4people-1.1-spec-cs-01.html), 4.7 and 4.8: the processor "MUST change the task state to Exited. Additional user-defined actions MUST NOT be performed. The default value is infinity"; "the standard fault b4p:taskExpired is thrown"; "A response for a terminated people activity MUST be ignored". The last sentence was not in the earlier files and backs the late-reply rule. |
| Program fires due timers before the next waiting message, so a reply that came in before `due` can lose to the timeout after downtime | Held | [process.ts at 0a441d288](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/internal/process.ts#L487-L560): `fireDue` runs after boot and after each event ("the timers that fell due while the process was down, before any new message"); [timers.ts line 125](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/internal/timers.ts#L124-L125): due is `timer.at <= now`. Read in the local checkout. |

Also checked, as a side claim: [Entry.ts](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/ledger/src/Entry.ts#L58-L68)
says "`arrivedAt` is the Ledger's own clock". Held. No claim failed, so no file was corrected.

## Conflicts

**Resolved.**

- **Who picks a person's cases** (flow-agents.md P3 against flow-hitl.md P1). Resolved for flow-hitl: cases come from the
  declaration alone. Why: the settled ruling says the declaration stands alone, so fabsh can check a line without the
  handlers. A case list that depends on the route list breaks that. `timeout` needs no default case; it is reserved.
- **Two-stage deadline: a `late` answer or `--then/--after`** (flow-agents.md P9 against flow-hitl.md P4, P5). Resolved for
  `--then/--after`. Why: it is BPMN's non-interrupting escalation (row 4), it keeps the reserved list closed (index: none
  added in r15), and WS-HumanTask's escalation also leaves the task's state alone (row 3).
- **Time zone or offset** (flow-hitl.md P4 against flow-timers.md P1, index C82). Resolved for timers: `--until` takes an
  instant with `Z` or an offset, never a zone name. Why: a deadline is one point in time, and an offset names it with no
  daylight-saving rules. The "time zone" wording came from Camunda's due dates, which inform and end nothing.
- **Is a run waiting on a person `stalled`** (flow-patterns.md against flow-enduser.md P5, index C85). Resolved for patterns:
  a pending ask is not stalled. The end-user line should say "waiting on @scout, 2 days", not "stalled". Why: an ask has
  its own stated end, so it cannot wait for ever, and a person's slowness must not count toward switching a flow off
  (flow-autooff.md lesson 9, row 23's counter-examples). 75%.
- **How the runner knows a step is a person's** (flow-autooff.md lesson 9, index D156). Resolved if the owner takes the
  reply door (decision 1 below): a step whose program has a reply case is a person step. Otherwise open.

**Open.**

- **What "late" means** (flow-gates.md "a closed round, no clock" against flow-timers.md P4, index C87). Lean from
  flow-gap-racetimeout.md: both rules hold. The round key says which round an answer belongs to; a timeout closes its round
  at `due`, and the Ledger's `arrivedAt` against `due` says if an answer got there first. 70%. No engine was run on a tie.
- **A default ceiling or a required end** (flow-hitl.md P4's 30 day default against index lesson 18 and flow-budgets.md "a
  missing bound is refused"). Owner decision 2.
- **The drain needs every output, not only the newest.** The rule in rule 6 below reads the step's answers in order. The
  ruling from 3507, listed in the settled notes under "Found in the records", says a newer output replaces one the parent
  has not taken, and the notes leave "hear every output" open. This is a conflict to list, not to overrule. If the owner
  keeps newest-only, rule 6 cannot be built as written.
- **`door: person` as a second sender class.** The settled notes leave open "are all inputs equal, with Permissions keeping
  the runtime's own messages out of reach". Owner decision 1. No settled ruling is contradicted.
- **One inbox or two inputs.** flow-hitl.md P1 draws `question` and `reply` as two inputs. The settled notes lean to one
  input whose type is a union of cases. The rules below treat them as two cases of one inbox, with the sender rule on the
  `reply` case. Not a conflict with a ruling; only a spelling.
- **"I did not decide."** Whether `ask` gets a third case for decline or "none of these" (row 25). flow-gap-restpatterns.md
  instead makes decline an act inside the ask (it moves to the next level), keeping the answer list closed. 55%.

## Rules for @kalfa/flow

All spellings are placeholders. Certainty uses the review's rules.

1. **A person is a program, the stock `ask`.** `ask --who @lead as q { yes -> ..., no -> ..., timeout -> ... }`. No
   "person" type: a program is a person step because its `reply` case can only come from the asked actor. Moderate
   (one A source, WS-HumanTask, plus our tryout runs; the door itself is an owner call).
2. **Answers are closed and declared.** `ask` answers `yes` and `no` from its declaration alone, never from the line.
   "No" is routed like any answer. No literal `--options` list for now (index lean: no, 60%). Fields on a case are
   flat (string, number, boolean, enum), so a client can draw the form. High for the closed list (WS-HumanTask 4.4
   checked, BPMN's open variable as the counter-example, both A, and the settled "declaration stands alone").
3. **The runtime stamps `about`, `by`, `at`.** The reply takes only the case and form fields. `by` is the sender of the
   reply, compared as the stamped identity, never one a person typed. Moderate (D sources agree: GitHub stale approvals,
   Step Functions tokens, Gerrit's "can be forged" warning).
4. **Every ask ends, and silence is never yes.** `--within <length>` or `--until <instant with Z or offset>` (index
   D148). Past it, the ask answers the reserved `timeout`. An unrouted `timeout` stops the flow and names the step.
   `timeout -> m.go` is allowed but the checker warns (`flow/silence-is-yes`). High (WS-BPEL4People 4.8 checked, A; YAWL's
   silent skip as a B counter-example; Azure and Step Functions D agree). Whether the end may be left out is decision 2.
5. **Mint the end once.** The ask arms Program's durable timer at an absolute point; a step start gets the time left,
   floored at zero, never the instant. Moderate (our Program source, B; gRPC and Restate docs, D).
6. **An answer that came in time beats a timeout heard late.** Before the flow records a step's `timeout`, it hears that
   step's answers whose Ledger `arrivedAt` is at or before `due`, in record order, up to the first that closes the wait.
   A tie goes to the answer. Do not change Program's timers-first law (law T3); this lives in the flow's handler.
   Moderate on the rule (Temporal, Restate and Azure source agree record order decides, B; the server side is docs only),
   low on the tie (60%). Depends on the open "hear every output" question.
7. **A reminder is progress.** `--remind 12h` nudges the person and shows as `waiting { reminders }`. It has no clock of its
   own, never wakes the flow and never escalates. Capped (placeholder 3). Moderate on the shape (WS-HumanTask 6, A;
   PagerDuty, D). Low on every number: 12h, 3, 1d and 30 days are product defaults, not measured.
8. **Escalation lives in the asked party.** `--then @backup --after 1d` adds the backup; the first reply wins and the other
   page closes with "answered by @backup". More levels: `@backup` is an actor with its own `--then`, so a ladder is a
   chain of named actors, never repeated pairs by position. The checker refuses a level that starts at or after the end
   (`flow/ladder-level-after-ceiling`). No repeat loop. The ladder is fixed when the ask starts; each level's person is
   resolved when the level fires. A route from `timeout` to a second asker into the same join is the multi-merge error,
   with a hint to use `--then`. Moderate (BPMN 10.5 and WS-HumanTask 4.9, A; our checker rule, B; the "inside the party"
   choice itself rests on one hand trace, 60%).
9. **Delegation is the person's act inside the step.** The question, key and end do not change. The delegate must already
   hold the rights the question needs, checked at the reply against `by`. The stock `ask` allows nobody until the flow
   author says so. Moderate (WS-HumanTask 4.10.3 and the patterns catalog, A, for "inside the task"; our rights rule goes
   against WS-HumanTask's "rights come with the work", and YAWL's unchecked delegate, B, is why).
10. **Absence, in v1.** No "skip if away": nobody has checked what Transport's presence exposes or how stale it gets. A
    person gone for good meets the end and `timeout`. An operator may answer through the same door with the step's rights,
    stamped `by` the operator. An empty audience (everyone excluded or unknown) ends at once with `error { kind: nobody }`,
    never a silent wait. Moderate on the empty-audience rule (WS-HumanTask 4.10.1 as the A counter-example, YAWL's loud
    admin queue, B). Low on leaving away-skip out (no data either way).
11. **A dead round closes its asks; a late reply is told.** When a round cannot succeed (a gate's `unmet`, a lost race, a
    stop), the runner closes that round's open asks and the page says why. A reply to a closed ask is kept in the record,
    refused to the person with the reason (placeholder `flow/answer-after-due`), and routes nothing. Moderate
    (WS-BPEL4People "MUST be ignored" and WS-HumanTask Obsolete, A, one family; Step Functions `TaskTimedOut`, D).
12. **Different people.** For steps in a line, the question takes `except: [b.by]`, and the scope (this round or the whole
    run) is said on purpose. For a count gate, `distinct` counts each `by` once per round. Programs know nothing of flows
    (settled), so this lives in the question field and the gate, never in the person program. Low (WS-BPEL4People D.1, A,
    for the line case; Gerrit docs, D, and one small run, B, for the gate).
13. **A person's timeout does not count toward switching a flow off.** Low (D sources only; flow-autooff.md lesson 9).

## Decisions only the owner can make

1. **Is the person's reply a door no route can reach, with the asked person as a second kind of sender beside the
   runtime?** Recommend yes. Why: a route that could send `reply` could forge a person's yes; WS-HumanTask and Temporal
   Update validators both check the answerer where the answer is saved. Cost: about 250 lines and one checker rule
   (`flow/route-to-door`). It answers the settled notes' open "are all inputs equal" for people only. How sure: 80%.
2. **Must every person ask state its end (`--within` or `--until`), refused at save with a hint, instead of a default
   30 day ceiling?** Recommend yes. Why: WS-BPEL4People's default is infinity and Durable Functions waits for ever, both
   the failure we avoid; a default ceiling hides a guessed number in the runtime; the settled rule asks for the most
   explicit syntax with no shortcuts, and autooff and budgets already refuse a missing bound. Tradeoff: a quick typed line
   gets longer, and a too-short end is harsh on a person who is asleep. How sure: 60%.
3. **Does escalation live inside the person step as `--then`/`--after` (a ladder as a chain of actors), with escalation
   written as a route refused?** Recommend yes. Why: it keeps the gate with one person member and avoids the multi-merge,
   and two specs put escalation in the task. Tradeoff: the ladder is not visible on the line, so the question page must
   unfold it; no data on how many levels real teams write. How sure: 60%.

## What would change this answer

- **A person trial.** If people cannot write `ask` with `timeout` and `--then` in 15 minutes, the spelling changes. Today
  only models were run.
- **The `nudges` gap.** A controlled study (grade C) of reminder count and spacing would replace the 3, 12h and 1d guesses,
  and a read of Transport's presence would decide away-skip.
- **The owner's answer on hearing every output.** Newest-only kills rule 6 as written.
- **Reading a server.** If Temporal's or Azure's server records a timer's firing only when a worker polls, the support for
  rule 6 gets weaker.
- **Real escalation policies.** If most teams use three or more levels, a chain of actors may be too hidden, and a named
  ladder object would be better.

## Limits

- No person was tested. Every learnability number is a model reading a sheet.
- No grade C source was found for any part of this question.
- The `nudges` gap read was not done, so reminder numbers, timings and away status rest on product docs.
- I verified three claims in their sources. The rest of the table is as the earlier files graded it; I did not re-read
  each D source.
- No tie between a reply and a timer was run in any engine. Server-side ordering is from docs only.
- Costs in the earlier files (lines, hours) are sized by feel, not built.
- WS-HumanTask and WS-BPEL4People come from one committee, so they are one family of evidence, not two fully independent
  ones; BPMN is the independent spec.
- flow-hardware.md was not read; no claim here touches hardware.
