---
summary: What BPMN and WS-HumanTask, GitHub environment approvals, LangGraph interrupts, Temporal signals, Step Functions callback tokens, approval products and agent protocols teach the flow language about asking a person a typed question (deadlines, reminders, escalation, delegation, absence), and how `ask.question` and a person's answers fit the type system and the gates.
---

# People in the loop: a person as a program with typed answers

This file answers one question for `@kalfa/flow`: how does a person become "just another program" whose answers a
route must handle, and what do deadlines, reminders, escalation, delegation and absence do to the types and the gates?
**Every spelling below is a placeholder.** The shapes are the proposal. Settled rulings are in the
[working notes on 3494](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431). Read on
2026-12-08. Earlier files are named by file name.

## Answer first

**Treat a person as a program with the same kind of declaration as any other, and add only what a person has that a
program lacks.** The field agrees on the program half and disagrees on the rest.

- **The program half is easy and well known.** One input carries the question in. One input, a door only the asked
  person can use, carries the reply. The answers are a closed list the declaration names, and "no" is one of them, not
  a failure. This is WS-HumanTask's `possibleOutcomes`, Power Automate's custom responses and our own `Tool.deferred`
  ([0052](https://github.com/kamp-us/tea-fabrika/blob/main/.kalfa/decisions/0052-outside-work-is-a-tool.md)). It costs
  almost nothing new.
- **A person has four things a program lacks.** Time (deadline, reminder, escalation). Identity (who really answered,
  not the same person twice, a hand-over). Mistakes (a stale page, a wrong click, a reply to a question that closed).
  And a right to give no answer. The sources answer each, and most answer badly. The best answers are WS-HumanTask for
  typed outcomes and deadlines, GitHub for stale approvals and self-review, Temporal Update validators for refusing a
  reply before it is recorded, and Step Functions for telling a late answerer that the token is closed.
- **Our own trace found one thing the sources did not say.** Escalation written as a route (`timeout -> ask a second
  person`) puts two routes into one join after an AND split, which is the multi-merge bug in `flow-gates.md`. So the
  escalation chain belongs inside the asked party (an audience with a `then`), and the flow sees one step and one
  answer with a stamped `by` field.
- **Most products get these wrong in the same ways.** "No" is a failure in four CI products. An outcome is a loose
  variable in BPMN. A wait has no end by default in two engines. A timeout can quietly say yes. An emailed link is the
  only proof of who answered. An escalation nobody catches is dropped without a sound.

**Cost.** About 12 files and 900 lines with tests, 40 to 50 agent hours, for the stock `ask` program, the reply door,
stamped fields, deadlines, audience, four checker rules and the page that shows what each answer will do. The person's
own client page is outside that. One more trial arm for the people half of the 15-minute bar. **How sure.** About 75%
on the shape (a person is a program with a door and a closed set), 60% on escalation inside the asked party, 55% on
the "what each answer does" preview.

## Lessons, ranked

Ranked by how many sources reach it and how much it changes the design. Tags: steal, avoid, open.

1. **steal: a person's outcome is a closed, declared list, and "no" is an answer a route can take.**
   WS-HumanTask gives a task `possibleOutcomes` and says a client "might choose to show this as a dropdown list, list
   box with single selection, a set of submit buttons, or a radio button group"
   ([WS-HumanTask 1.1, 4.4](https://docs.oasis-open.org/bpel4people/ws-humantask-1.1-spec-cs-01.html); quote corrected in
   cross-check).
   Power Automate lets the flow author define the options and has four modes (everyone, first to respond, each with
   approve/reject or custom responses) ([approvals](https://learn.microsoft.com/en-us/power-automate/get-started-approvals)).
   The contrast is the point. In GitHub "If a job is rejected, the workflow will fail"
   ([review deployments](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/review-deployments));
   in CodePipeline a rejection or no answer in seven days "is the same as an action failing"
   ([approvals](https://docs.aws.amazon.com/codepipeline/latest/userguide/approvals.html)); in Jenkins "no" is an abort
   ([input step](https://www.jenkins.io/doc/pipeline/steps/pipeline-input-step/)). BPMN's User Task has "no additional
   attributes", so the outcome is a variable read later by a gateway
   ([BPMN 2.0.2, 10.3.4](https://www.omg.org/spec/BPMN/2.0.2/PDF)), and Camunda merges "all variables submitted" into the
   process ([user tasks](https://docs.camunda.io/docs/components/modeler/bpmn/user-tasks/)). Argo tests a string:
   `when: ... == YES` ([intermediate inputs](https://argo-workflows.readthedocs.io/en/latest/intermediate-inputs/)).
   Agrees with `flow-line-prior-art.md` lesson 1 and the index's lesson 1.

2. **steal: bind every answer to what it answers, and refuse a stale one out loud.**
   GitHub records the diff an approval saw and dismisses the approval "as stale" when it changes, or else lets an
   approval stand if "someone other than the person who made the most recent changes approves"
   ([protected branches](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches)).
   Step Functions makes a new random token when a callback task times out, and answers a late sender
   `TaskTimedOut`: "the task token has either expired or the task associated with the token has already been closed"
   ([SendTaskSuccess](https://docs.aws.amazon.com/step-functions/latest/apireference/API_SendTaskSuccess.html),
   [callbacks](https://docs.aws.amazon.com/step-functions/latest/dg/connect-to-resource.html)). The weak version is
   Temporal's sample, which matches a decision to "request_id" in a handler and otherwise does nothing
   ([human in the loop](https://docs.temporal.io/ai-cookbook/human-in-the-loop-python)). Ours: the answer carries the
   subject it answers, stamped by the runtime, and a late one is refused to the person with the reason.

3. **steal: refuse a bad reply before it is recorded.**
   Temporal Update validators "reject an Update before it is written to History"
   ([message passing](https://docs.temporal.io/develop/typescript/message-passing)), while a Signal is "asynchronous"
   and "you cannot await any response or error" ([sending messages](https://docs.temporal.io/encyclopedia/workflow-message-passing)).
   LangGraph validates a resume value only against a Python type, and "does **not** validate" a plain JSON Schema
   ([interrupts](https://raw.githubusercontent.com/langchain-ai/docs/main/src/oss/langgraph/interrupts.mdx);
   also `flow-agents.md` lesson 4). A person is told at once that the reply is wrong, so the person's door must be a
   checked, answered call, not fire-and-forget.

4. **steal: every ask has an end, and silence is never consent.**
   Durable Functions says "The wait-for-external-event API waits indefinitely by default" and tells you to "race a
   durable timer" ([external events](https://learn.microsoft.com/en-us/azure/azure-functions/durable/durable-functions-external-events)).
   Ceilings in the field: 7 days (CodePipeline), 30 days (GitHub gates, Azure manual validation, Power Automate runs),
   one year (Step Functions) ([Actions limits](https://docs.github.com/en/actions/reference/limits),
   [ManualValidation](https://learn.microsoft.com/en-us/azure/devops/pipelines/tasks/reference/manual-validation-v0)).
   Azure defaults `onTimeout` to `reject` but allows `resume`, and Argo's suspend can resume by itself after a duration
   ([suspending](https://argo-workflows.readthedocs.io/en/latest/walk-through/suspending/)). Copy the fail-closed
   default. Refuse "timeout means yes" as a setting; a flow author can still write it as a visible route.

5. **steal: acknowledging is not answering, and a reminder is not an escalation.**
   PagerDuty's acknowledge "stops the policy from escalating" and "does not resolve the incident"; a policy repeats at
   most nine times, with a 30 minute default timeout ([escalation policy basics](https://support.pagerduty.com/main/docs/escalation-policy-basics)).
   WS-HumanTask's escalation runs when a deadline passes, and "The state of the task is not changed"; it sends a
   notification or reassigns ([4.9](https://docs.oasis-open.org/bpel4people/ws-humantask-1.1-spec-cs-01.html)). BPMN's
   escalation boundary event is non-interrupting by default ([10.5, Table 10.90](https://www.omg.org/spec/BPMN/2.0.2/PDF)).
   Avoid Camunda's rule: an escalation nobody catches is dropped and "The process will continue without escalating"
   ([escalation events](https://docs.camunda.io/docs/components/modeler/bpmn/escalation-events/)). We have reserved
   answers precisely so that nothing is dropped (`flow-types.md`).

6. **steal: escalation, delegation and absence belong inside the asked party, not in the routes.**
   WS-HumanTask keeps reassignment and delegation constraints (`potentialDelegatees="anybody|nobody|potentialOwners|other"`)
   in the task, and a delegated task keeps its data ([4.10.3](https://docs.oasis-open.org/bpel4people/ws-humantask-1.1-spec-cs-01.html)).
   PagerDuty keeps levels inside the policy. GitHub skips a team member whose status is Busy and, if all are busy, "the
   pull request will remain assigned to the team itself"
   ([team review settings](https://docs.github.com/en/organizations/organizing-members-into-teams/managing-code-review-settings-for-your-team)).
   Our trace adds a reason: a route from `timeout` to a second asker makes two routes into one join (see the trace
   below). The flow then sees one step.

7. **steal: separation of duties is enforced where the answer is saved.**
   GitHub: "Prevent self-review" ([environments](https://docs.github.com/en/actions/managing-workflow-runs-and-deployments/managing-deployments/managing-environments-for-deployment)),
   and "approval of the most recent reviewable push" by someone other than the pusher. Azure: "permit or restrict
   approvers from approving their own runs", and "The list of users who can review an Approval is fixed at the time
   approvals & checks start running" ([approvals and checks](https://learn.microsoft.com/en-us/azure/devops/pipelines/process/approvals)).
   WS-HumanTask: excluded owners are "implicitly removed from the set of potential owners" ([3.1](https://docs.oasis-open.org/bpel4people/ws-humantask-1.1-spec-cs-01.html)).
   `flow-patterns.md` lesson 12 left "not the same person" open; this is the answer for one step.

8. **avoid: a link or token as the proof of who answered.**
   Step Functions' own human-approval tutorial emails separate Approve and Reject URLs, each carrying the task token
   ([tutorial](https://docs.aws.amazon.com/step-functions/latest/dg/tutorial-human-approval.html)); in the sample's code
   the token in the link is all the handler reads, and the docs only require tokens to come from "principals within
   the same AWS account". Restate calls its awakeable "similar to a task
   token" ([external events](https://docs.restate.dev/develop/ts/external-events)). `effect-workflow.md` already says
   not to copy Effect's token, which has no sender check. GitHub shows the better rule: an App "can only review their
   own custom deployment protection rules"; a person's gate needs a person
   ([REST: workflow runs](https://docs.github.com/en/rest/actions/workflow-runs)).

9. **steal: quorum and short-circuit are a policy over answers, so they belong in the gate.**
   Power Automate "Everyone must approve" runs its next step "after all the approvers respond, or when a single
   rejection occurs"; "First to respond" ends at one. Azure: "If a group is designated as an approver, only one user
   within the group needs to approve". GitHub environments: "Only one of the required reviewers needs to approve", so
   no two-person rule there. WS-HumanTask completes a parallel group by a condition over outcomes, with `waitFor` for
   time ([4.8](https://docs.oasis-open.org/bpel4people/ws-humantask-1.1-spec-cs-01.html)). `flow-gates.md`'s count gate
   (`N of (...)`, `met` and `unmet`) already covers every row. Agrees; adds that the people not needed any more are told.

10. **open: how to tell "I decided no" from "I did not decide".**
    MCP elicitation has three replies: accept, decline ("explicitly declined") and cancel ("dismissed without making
    an explicit choice") ([elicitation, draft](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/specification/draft/client/elicitation.mdx)).
    The Claude Agent SDK's question tool takes 2 to 4 options and tells you to add an "Other" choice with free text
    because "predefined options won't always cover what users want"
    ([user input](https://platform.claude.com/docs/en/agent-sdk/user-input)). A closed set that is too narrow forces a
    wrong click. Open: whether the stock `ask` has a third case for "not mine to decide" or "none of these".

11. **steal: draw the question, its choices and its form from the declaration, with flat fields.**
    MCP limits a form to "flat objects whose properties are strings, numbers, booleans, or enums" on purpose "to
    simplify client user experience". WS-HumanTask lets a client pick the control from the outcome list. Avoid BPMN's
    answer: rendering is an extension hook whose "content ... is not defined by this International Standard", and
    Camunda forms bind by version (`latest`, `deployment`, `versionTag`), so a form can drift from the process. Ours:
    one declaration drives the client page, the checker and `describe` (index lesson 10).

12. **avoid: an empty audience that waits.**
    WS-HumanTask says people queries that fail "are treated as if they were returning an empty set" and a task with no
    potential owners "remains in the state Created" ([4.10.1](https://docs.oasis-open.org/bpel4people/ws-humantask-1.1-spec-cs-01.html)).
    A question to nobody sits for ever, and no deadline has started. An empty audience must end at once.

## BPMN and WS-HumanTask

**BPMN 2.0.2** ([spec PDF](https://www.omg.org/spec/BPMN/2.0.2/PDF)). A User Task "is executed by and managed by a
business process runtime"; a Manual Task is not. The User Task adds no attributes of its own except an
`implementation` and a `renderings` hook. People are attached as `HumanPerformer` and `PotentialOwner`. There is no
typed outcome. A person's result is data, and a later exclusive gateway tests it. That is the shape we avoid:
the choice and the route live in two places and nothing checks that they match. The event part is worth stealing.
"Error triggers are critical and suspend execution... Escalations are non critical and execution continues at the
location of throwing" (page 253). A timer or escalation on an activity's boundary is either interrupting (solid
border) or non-interrupting (dashed). That is a clean two-way split: "end the wait" against "ping someone and keep
waiting". It matches PagerDuty's acknowledge and WS-HumanTask's unchanged state.

**WS-HumanTask 1.1** ([OASIS](https://docs.oasis-open.org/bpel4people/ws-humantask-1.1-spec-cs-01.html)). The most
complete model I found, and written for exactly this. Roles: initiator, stakeholders, potential owners, actual owner,
excluded owners, administrators, notification recipients (3.1). Outcomes are declared (4.4). Two deadline kinds, start
(reach InProgress) and completion (reach a final state), each with escalations that notify or reassign without
changing state (4.9); "When the task reaches a final state ... all deadlines are deleted". A lifecycle: Created,
Ready (many can claim), Reserved (one owner), InProgress, then Completed, Failed, Obsolete or Exited (4.10.1).
Release returns a task to the pool and keeps its data (4.10.2). Delegate makes someone the owner and adds them to the
potential owners; forward replaces yourself (4.10.3). The `delegation` element says who may be delegated to. What to
copy: declared outcomes, two deadlines, escalation as notify-or-reassign, an explicit "no longer needed" end
(Obsolete), constraints on delegation. What to leave: the claim lifecycle (it belongs inside a team's program) and
XPath expressions (we have no expression language).

**Camunda 8** ([user tasks](https://docs.camunda.io/docs/components/modeler/bpmn/user-tasks/)). Assignee, candidate
users and groups, `dueDate` and `followUpDate` as ISO 8601 instants, a 0 to 100 priority. Due dates inform; nothing
in the page says a due date ends the wait. Steal: a due date is a typed instant with a time zone. Avoid: the
silent-drop rule for an uncaught escalation, and merging submitted variables into the process.

**Workflow Resource Patterns** ([index](http://www.workflowpatterns.com/patterns/resource/index.php)). Names the
detours: delegation is "where a resource allocates a work item previous allocated to it to another resource";
escalation is "where the system attempts to progress a work item that has stalled by offering or allocating it to
another resource". The initiator differs: delegation is the person's act, escalation is the system's. Separation of
Duties is listed with the creation patterns. Use the two words as they are used there.

## GitHub environments and pull-request reviews

([Managing environments](https://docs.github.com/en/actions/managing-workflow-runs-and-deployments/managing-deployments/managing-environments-for-deployment),
[custom rules](https://docs.github.com/en/actions/managing-workflow-runs-and-deployments/managing-deployments/creating-custom-deployment-protection-rules),
[REST: workflow runs](https://docs.github.com/en/rest/actions/workflow-runs).) Up to six reviewers (people or
teams), one approval is enough, self-review can be switched off, a wait timer, an admin bypass that can be switched
off, and a 30 day ceiling on a gate. A custom rule is an App: GitHub posts a webhook, the App answers `approved` or
`rejected` with a comment, and it can post a status report "up to 10 times" (1024 characters, Markdown) without taking
a decision. That is the answer-versus-progress split of `flow-delivery.md`, found in a product. Pull-request review
adds the strongest stale rule in the field (lesson 2) and the one honest note on absence: "If a reviewer who requests
changes isn't available, anyone with write permissions for the repository can dismiss the blocking review". That is an
operator override (`flow-patterns.md` lesson 9) with a stated rule about who may do it. The review call lists a
comment as required.

## Durable engines: Temporal, Step Functions, Restate, Durable Functions, LangGraph

- **Temporal.** A Signal brings a person's answer in; the sample waits with `wait_condition(..., timeout)` and "consumes
  no compute resources" while it waits. Signals cannot report an error back; Updates can, and a validator keeps a bad
  Update out of the history ([cookbook](https://docs.temporal.io/ai-cookbook/human-in-the-loop-python),
  [message passing](https://docs.temporal.io/develop/typescript/message-passing)). The sample lists "Multiple approvers
  with voting" and "Escalation workflows" as extensions and builds neither. So the hard parts are left to the author.
- **Step Functions.** A callback task passes a token to the outside, and "will pause until it receives that task token
  back with a SendTaskSuccess or SendTaskFailure call". `HeartbeatSeconds` ends a wait when no heartbeat comes. The
  success output is free JSON; only the token is checked. Late and unknown tokens get named errors. Cap one year.
- **Restate.** A signal can be resolved many times; an awakeable is "resolved or rejected once", like a task token.
  Steal the line between "many answers" and "one answer".
- **Durable Functions.** The approval is a `bool`. External events have "at-least-once delivery" and "might receive
  duplicates", so "external events contain a unique ID"; an event that comes before anyone waits is kept in an
  in-memory buffer. The human-interaction sample races a timer against the reply and caps attempts
  ([phone verification](https://learn.microsoft.com/en-us/azure/azure-functions/durable/durable-functions-phone-verification)).
  This is `flow-delivery.md` lesson 3 (the input declares its key), again.
- **LangGraph.** `interrupt()` and `Command(resume=...)`; the node "restarts from the beginning" on resume; a typed
  `response_schema` lets clients "render typed input forms"; parallel interrupts need an id per interrupt. Detail is in
  `flow-agents.md`. Nothing new here beyond the one-line check that its plain JSON Schema is not enforced.

## Approval products

- **Power Automate** ([approvals](https://learn.microsoft.com/en-us/power-automate/get-started-approvals),
  [modern approvals](https://learn.microsoft.com/en-us/power-automate/modern-approvals)). Four approval types plus a
  sequential one. A run over 30 days should keep approvals in Dataverse and use two flows, one to ask and one to act on
  the response. The sender can cancel a request. The email updates itself to show the request is done. That is
  withdrawal, told to the person.
- **Azure DevOps** ([ManualValidation](https://learn.microsoft.com/en-us/azure/devops/pipelines/tasks/reference/manual-validation-v0),
  [approvals and checks](https://learn.microsoft.com/en-us/azure/devops/pipelines/process/approvals)). `instructions`
  text, `notifyUsers`, `onTimeout: reject | resume`, a snapshot of the approver list at the start, timeout makes the
  stage "skipped". Steal the snapshot. Avoid "skipped" as a third kind of end.
- **AWS CodePipeline** ([approvals](https://docs.aws.amazon.com/codepipeline/latest/userguide/approvals.html)).
  Notification topic, a comment from the approver, seven days, then Failed.
- **Jenkins `input`** ([step](https://www.jenkins.io/doc/pipeline/steps/pipeline-input-step/)). `message`, `ok`,
  `submitter`, `parameters`, and an `id` "to mechanically respond to the input from some external process". A keyed
  question that a machine can answer is the same idea as `@name` for a person or an agent.
- **Argo** ([intermediate inputs](https://argo-workflows.readthedocs.io/en/latest/intermediate-inputs/)). A suspend
  node with an `enum` parameter, and the options may be "programmatic" (generated by an earlier step). Avoid the
  second: a choice list made at run time cannot be checked before the run, and it is the door through which text could
  pick a route (`flow-security.md` D20).
- **PagerDuty** ([escalation policy basics](https://support.pagerduty.com/main/docs/escalation-policy-basics)). Not an
  approval product, but the best-tested escalation model: ordered levels, a timeout per level, a bounded repeat,
  acknowledge versus resolve.

## Agent protocols

- **MCP elicitation** (draft; lesson 10 and 11). Two modes: a form with a flat JSON Schema, and a URL for anything
  sensitive that "must not pass through the MCP client". The spec says a client "MUST ... Provide UI that makes it clear
  which server is requesting information" and let people "review and modify their responses". Steal the three-way reply
  and the flat form. The URL mode is the model for a passkey proof page (0073), which also keeps the person's act off
  the agent's channel.
- **A2A** ([specification](https://a2a-protocol.org/latest/specification/)). `TASK_STATE_INPUT_REQUIRED` and
  `TASK_STATE_AUTH_REQUIRED` are "interrupted" states, apart from the four ends. The ask is an open message, not a
  typed one. `flow-agents.md` covers it. Here: the idea that a waiting-on-a-person state is not an end.
- **Claude Agent SDK** ([user input](https://platform.claude.com/docs/en/agent-sdk/user-input)). A callback pauses the
  run; the harness picks the questions. One to four questions, two to four options each. Covered more in
  `flow-agents.md` lesson 5 (approval fails closed).

## Proposals for our language

All spellings are placeholders. Each says where it agrees with or conflicts with an earlier file.

### P1. A person is a program with a question input and a reply door

The stock program is `ask` (the tryout sheet's `ask`). Its card, in the sheet's style:

```
ask (Fabrika, 1.0.0)
  what:    asks one person a question and waits for a closed answer
  args:    --who actor, --within duration?, --remind duration?, --then actor?, --after duration?
  inputs:  question { text: string, about: string, context?: facts, except?: actor[] }   key: about
           reply { case: string, why?: string }                                         door: person
  answers: yes { about, by: actor, at: instant, why?: string }
           no  { about, by: actor, at: instant, why?: string }
  progress: waiting { since: instant, reminders: integer, widened: boolean }
  every step also answers: error, timeout, limit, down, denied
```

- `question` is an ordinary input. A route sends to it: `pushed -> q.question { text: "ship it?", about: head }`.
- `reply` has `door: person`. Only the asked actor (or a delegate, P5) may send it, and the sender is checked when the
  message is saved, as 0052 says for a deferred tool's answer. It is not a route target: `flow/route-to-door` is an
  error. This answers the open item "are all inputs equal, with Permissions keeping the runtime's own messages out of
  reach" for the person case. It sits next to index decision 9 (a sender class programs cannot use): a second class,
  the asked person.
- The handler is a `Tool.deferred` ([0052](https://github.com/kamp-us/tea-fabrika/blob/main/.kalfa/decisions/0052-outside-work-is-a-tool.md)).
  It hands the question to the person's client with a key, and a restart resends the same key, so nobody is told twice.
- The program does not need a "person" type. A program is a person-program because its `--who` takes an actor and it
  has a door. An agent behind `@scout` can fill the same declaration (S5, structural fit). What an agent cannot do is
  carry a guarded act's passkey proof, and that is Permissions' job (`flow-security.md`).
- **Agrees with** `flow-agents.md` P3 (a person is a program, closed answers, keyed asks). **Conflicts with** one
  word of it: P3 says the cases are "chosen by the flow author's route list". A declaration that depends on the line
  breaks "the declaration stands alone". Cases come from the declaration (P2). It also says "a default case is
  required for a timeout". Here there is no default case; `timeout` is the reserved answer and an unrouted one stops
  the flow and names the step (`flow-types.md`).
- Cost: about 3 files, 250 lines, 8 to 10 agent hours. Sure: 80%.

### P2. Closed answers: stock sets, and a literal list as the one new mechanism

- Stock programs with fixed cases: `ask` (`yes`, `no`), and others an author publishes (an approve, changes, reject
  set). Zero new mechanism. Covers the sheet's T4, T7 and T11. In the tryout all three models wrote T4 and T7 right in
  both rounds (12 of 12 answers) and routed `timeout`.
- One new mechanism, **open, 55%**: a case list given as a literal arg, `ask.pick --who @lead --options ship|hold|kill
  as q { ship -> ..., hold -> ..., kill -> ... }`. The declaration says "my answer cases are my arg `options`". The
  checker reads the literal. This is the Power Automate "custom responses" and the CrewAI `emit` list that people
  want. It stays inside the rules: a literal only, never spliced from `$arg` (index D13, security D20), so a choice
  cannot be made at run time. Refuse Argo's run-time enum.
- A **value** is not a case. "Which branch?" is `yes { branch: string git.branch }`, a field a later route maps. No
  `if`: a route needs a case, a field moves data. Two answers in one: a decision as the case, a value as a field.
- Fields on a case are **flat**: string, number, boolean, enum, a list of enums, as MCP does. A linter
  (`flow/person-field-not-flat`, placeholder) applies to a program that has a door. Then a client can draw the form.
- A person's free text (`why`) is data like any string. It never selects a route and never holds a line, program or
  case (index D20). No model turns free text into a case (`flow-agents.md` lesson 4 and the CrewAI warning). A client
  may suggest a case and the person confirms.
- Cost: about 80 lines in the checker, one declaration field, 6 agent hours. Sure: 85% on stock sets, 55% on `--options`.

### P3. The runtime stamps the facts a person must not type

`about` (the subject, copied from the pending question), `by` (the authenticated answerer, an `actor`), and `at` (an
`instant`). A client cannot send them; the reply door only takes `case` and the form fields. So a route can trust them.
- `about` has a meaning word. In the tryout `about` is `git.commit`, so a question about a commit never meets a ticket.
  The flow author picks the subject, and with it how strict the round is: ask about the push, and an approval does not
  survive a fix (GitHub's "dismiss stale"); ask about the ticket, and it does. That is the same dial GitHub gives with
  its two settings, spelled by one field.
- `by` has the meaning word `actor` (placeholder), the same word `--who` uses. It is how a later step knows who really
  answered after a delegation.
- Agrees with `flow-gates.md` (rounds keyed by the push) and `flow-delivery.md` D4 (an input declares its key). The
  input key is `about`.
- Cost: about 60 lines, 3 hours. Sure: 85%.

### P4. Deadlines: one end, one reminder, one ceiling

- `--within 2d` ends the ask with the reserved `timeout { after }`. No `--within` means the ceiling, a runtime limit
  (placeholder 30 days, like GitHub and Azure). The ceiling is never unlimited: a person's wait is cheap, but a wait
  with no end is the failure Durable Functions names. `timeout` never means yes. It is routed like any answer, and an
  unrouted one stops the flow. A flow that wants "silence is consent" writes `timeout -> m.go`, in plain sight; the
  checker warns (`flow/silence-is-yes`, placeholder) when `timeout` and `yes` reach the same input.
- `--remind 12h` makes the program nudge the person. It is not a route. It shows as progress (`waiting { reminders }`).
  A cap on the count is built in (placeholder 3), taken from PagerDuty's bounded repeat. Reminders do not wake the flow.
- A fix round is a new question with a new key and a new clock. The cap on rounds (`max 2`) is what bounds the total.
  Without it a flow could ask the same person for ever. Agrees with `flow-patterns.md` lesson 2.
- Durations and instants are typed (`duration`, `instant`, with a time zone), as Camunda's due dates are.
- **Agrees with** `flow-agents.md` P9 (open: two-stage deadlines at 40%): this is a resolution. A first stage, "widen
  the audience", is `--then/--after` (P5), and the second is `--within`. No `late` answer is needed, so the reserved
  list stays at seven (index C10).
- Cost: about 120 lines, 5 hours. Sure: 75%.

### P5. Audience, absence, delegation and escalation live in the asked party

- `--who @lead` is one actor. A group or a rota is an actor whose own program decides who is asked (WS-HumanTask
  claim, GitHub's Busy skip, PagerDuty levels). The flow sees one step. This is how "a person is just another
  program" stays true for a team.
- `--then @backup --after 1d` widens the audience: after a day with no answer, the backup is asked too, and the first
  reply wins and closes the other ask. This is BPMN's non-interrupting escalation, spelled as two args. More levels
  than one: make `@backup` an actor with its own rule. It is the rule from lesson 6, and the trace shows why.
- **Delegation** is the person's own act in the client: hand the question to another actor. Rules, from
  WS-HumanTask 4.10.3 and flow-security D22: the question, its key and its deadline do not change; the answerer must
  hold the rights the question needs, checked at the reply, so a delegate cannot widen what the run may do; `by` shows
  who answered. Whether a person may delegate at all is a program setting (`potentialDelegatees`); the stock `ask`
  says nobody until a flow author asks for it. A delegation is a hand-over inside the step, not a flow event.
- **Absence** has three parts. A person who is away: the person-program may skip to `--then` at once if the actor's
  status says away (GitHub's Busy rule). That needs presence, which now means who is online
  ([0073's note](https://github.com/kamp-us/tea-fabrika/blob/main/.kalfa/decisions/0073-presence-is-a-passkey-approval-of-one-message.md));
  **open**, I did not check what Transport exposes. A person who is gone for good: the ceiling ends the ask with
  `timeout`. An operator may answer for the person through the same door, with the same rights, stamped `by` the
  operator (`flow-patterns.md` lesson 9, `flow-security.md`; it holds the step's permission or it is a way around it).
- `except: [author]` on the question is per question, because the author changes per push. Args are fixed at start, so
  this is a field of the input. The stamp and the check happen when the reply is saved (lesson 7). If everyone is
  excluded or unknown, the ask ends at once with `error { kind: nobody }` (lesson 12), not a wait.
- **Conflicts with** `flow-gates.md` only if someone writes escalation as a route; the checker then reports the
  multi-merge (D6) with a hint to use `--then`. **Open:** "two different people across steps" (`distinct by` on a
  count gate, placeholder). Not solved here; see the trace.
- Cost: about 150 lines, 6 hours. Sure: 65% on audience inside the program, 55% on `--then/--after` as the spelling.

### P6. A closed question closes the person's page, and a late reply is told so

Withdrawing is optional for a machine and required for a person. A person's time is the cost.
- When a round can no longer succeed (a gate's `unmet`, a race lost, a `stop` of the flow), the runner closes the
  pending asks of that round. The person's client shows "Closed: replaced by p2" or "Closed: answered by @backup"
  (Power Automate's email update, WS-HumanTask's Obsolete).
- A reply to a closed question is refused to the person with the reason, logged with its raw text, and routes nothing.
  This keeps `flow-gates.md`'s "late answers dropped", and adds the telling (Step Functions' `TaskTimedOut`, which
  Temporal Signals cannot do).
- Extends `flow-gates.md`: an implicit close of open work for a round that is dead. The gates file speaks of
  withdraw for races; here the same runner action also covers the person's UI. Sure: 75%.
- Cost: about 60 lines. 3 hours.

### P7. The question page shows what each answer will do

Our routes are data. So the page can draw, from the flow data, the message each case would send: "yes: merge `p2`;
no: stop the run; if nobody answers by Friday: stop the run". None of the sources I read does this. In BPMN the
performer never sees the gateway after the task. GitHub shows the environment, not the job's next steps.
- It serves 0073: a passkey proof covers one message by its hash, and the person should see the message. A vouch step
  (`flow-security.md` P4) shows the exact next message for the case being proved. This answers that file's open item
  about how a proof gets onto a message the flow sends: the page is built from the same flow data.
- It is the answer to "a touch shows the person was there, not that they read it": show less, and show the effect.
- Risk: a long flow makes a long page; show only the next step per case. A route may hold a field the person should
  not see (`flow-security.md` reads/needs). Sure: 55%. Cost: about 150 lines, 6 hours.

### P8. Four checker rules and one run-time rule

| Code (placeholder) | Level | What it says |
| --- | --- | --- |
| `flow/route-to-door` | error | a route targets a `door: person` input |
| `flow/silence-is-yes` | warning | `timeout` and `yes` of a person step reach the same input |
| `flow/unknown-actor` | error | a literal `@name` or `--then` actor does not exist or lacks the right the question needs |
| `flow/person-field-not-flat` | error | a case of a program with a door has a nested or non-form field |
| `error { kind: nobody }` | run time | the audience is empty after `except`; ends at once |

About 4 rules at 40 lines, 5 hours. Sure: 80%. An unrouted `no`, `timeout` and `error` are already covered by the
existing "every answer has a route" rule.

### P9. One page-1 rule sheet addition for people

Three lines for the agent sheet and the person's page, spelled like D29: "Ask a person with `ask --who @name as q {
yes -> ..., no -> ..., timeout -> ... }`. `timeout` is no answer; it is never yes. A deadline, reminders and a backup
are args you add later." And a trial arm (index decision 7): three person tasks (T4, T7 and T11 of the tryout), given
to people with a timer. **The people half of the 15-minute bar has no data yet.** Cost: about 3 agent hours plus
volunteers.

## A trace that tries to break it

Real shape: a build, a person, ci and a gate, over two rounds, with a restart, a late click and an escalation.

```
build --ticket 12 as b { pushed -> q.question { text: "ship it?", about: head, except: [author] } & c.run { sha: head }, stuck -> stopped }
; ask --who @lead --then @backup --after 1d --remind 12h --within 3d as q { no -> stopped, timeout -> stopped }
; ci as c { red max 2 -> b.fix { head: sha, notes: [log] } }
; { q.yes & c.green -> m.go { head: q.about } }
; merge as m { merged -> done }
```

(`author` is a field the tryout's `build` does not have; it is imagined here.)

| Time | Event | What the flow does | What the person sees |
| --- | --- | --- | --- |
| 0 | `b` answers `pushed` p1 | sends `q.question{about p1}` and `c.run{p1}`, keys p1 | @lead: ask "ship it?" about p1, with context |
| 2 h | ci answers `red` for p1 | `b.fix` (1 of 2). The p1 round cannot pass, so the runner closes q's p1 ask | @lead's page: "Closed: ci failed on p1" |
| 2.5 h | `b` answers `pushed` p2 | new keys p2: `q.question{about p2}`, `c.run{p2}`. New 3 day clock | new ask about p2 |
| 3 h | @lead clicks yes on the old p1 tab | refused, logged, no route | "this question closed, your answer was not counted" |
| 3.2 h | runner restarts | resends p2 hand-offs with the same keys | no second notification |
| 1 d 2.5 h | no answer for a day | `q` widens to @backup; the flow hears nothing, since `waiting` is progress | both asked; one reminder each |
| 1 d 5 h | @backup answers yes | `q` answers `yes { about p2, by @backup }`; @lead's ask closes | @lead: "answered by @backup" |
| 1 d 6 h | ci answers `green` for p2 | gate `q.yes & c.green` for p2 is met, `m.go { head p2 }` | |

It holds, and the trace found three weak spots:

1. **Escalation as a route breaks the join.** The first version of this trace wrote `timeout -> e.question`, a second
   `ask`, with `e.yes -> m.go`. That makes two routes into `m.go`, one through the gate and one around it, which is
   the multi-merge of `flow-gates.md` and index D6. The checker refuses it. The fix is the one in P5: the backup is part
   of `q`, so the gate has one person-member.
2. **Closing a dead round matters for people, not machines.** At 2 h the p1 ask was still open after ci failed. Without
   P6 @lead would answer a dead question and be told afterwards. The gates file lets a machine finish quietly.
3. **Same person in two roles is not solved.** If @kit were also the reviewer in a quorum with @lead's question, the
   count would hold two answers from one person. `by` makes the fact visible; the gate has no way to say "different
   people" yet. `flow-security.md` lists it as a "correlated quorum" warning. Open, a `distinct by` rule on the count
   gate, about 55%.

Awkward cases checked: a repeat of `pushed` p1 (same key, same body, nothing new); a reply for a run that has ended
(refused, same as late); `except` that removes the only actor (ends at once, `nobody`); a delegate without the right
(`denied`); a `no` with no route (an unrouted answer, an error by lesson 1 of the index).

## Where this touches earlier files

- Agrees with `flow-agents.md` P3 and lesson 4 (a person is a program, closed answers, keyed asks, a refused bad reply
  saves nothing); conflicts in two words (above). Resolves its P9 (two-stage deadlines) without a new reserved answer.
- Agrees with `flow-patterns.md` lesson 9 (operator override) and adds the rule that it comes through the same door,
  with the step's rights and a stamped `by`. Gives lesson 12 (not the same person) an answer for one step, not across
  steps.
- Agrees with `flow-security.md` P4 (the vouch step) and its rule that a person's proof is the only endorsement. Adds
  the page of consequences (P7). The `taint` rules are unchanged: a person's free text is data.
- Extends `flow-gates.md`: the gate's members may be person steps; a dead round closes open asks; late replies are told.
  Raises, not solves, "different people across steps".
- Agrees with `flow-delivery.md`: `yes` and `no` are answers keyed by `about`, `waiting` is progress, the input
  declares its key (D4), effectively once for the hand-off.
- Agrees with `flow-types.md`: closed answers, reserved `timeout`, format words (`actor`, `duration`, `instant`).
  Nothing in it asked for a field that holds a flow.
- Agrees with `effect-workflow.md`: use `Tool.deferred`, do not copy Effect's token.
- Fits `flow-tryout.md`: models routed `timeout` for `ask` 6 of 6 when the sheet named it; T11's `cannot` was right
  because `text` takes one string. With a typed `context` field the question could carry the comments, so T11 becomes a
  line. Not tested.
- Index: raises D12 (a person is a program) from 65% to about 75% with this detail. Adds three owner questions below.

## Questions for the owner

Each is yes or no. None is decided here.

1. Does a program's reply door (`door: person`) make an input unreachable by any route, with the asked person as a
   second sender class beside the runtime's? Yes, about 80%.
2. Does escalation (a backup after a delay) live inside the person step as args, and is a route from `timeout` to a
   second asker, into the same join, an error? Yes, about 60%.
3. Is a case list given as a literal arg (`--options a|b|c`) allowed to set a program's declared answers, while a
   run-time list stays refused? Yes, about 55%. If no, stock sets only.
4. Does a closed round close the pending asks of that round, and is a reply to a closed ask refused to the person with
   the reason? Yes, about 75%.
5. Is a timeout never a yes, with the checker warning when `timeout` and `yes` reach one input? Yes, about 70%.

## What this cannot tell us

- **How people feel about any of it.** No source measures learnability of an approval flow for the person asking or
  being asked. The 15-minute bar's people half still has no data. Reminder noise, widen timing and the 30 day ceiling
  are guesses from product defaults (30 minutes, 7 days, 30 days).
- **Whether `--then/--after` is enough.** One backup covers most; PagerDuty has levels and repeats. A rota may need more
  than an actor program can hide without confusing `describe`.
- **Whether the consequence page (P7) helps or only adds reading.** No source does it; it is an idea from our own flow
  data being data. Needs a person and a page.
- **Cost numbers.** Lines and hours are sized against the earlier files' prototypes, not built.
- **Absence data.** I did not check what Transport's presence exposes, or whether an away status is reliable.
- **Where the trace stops.** One flow, one person, by hand. A quorum of people with different deadlines and a delegate
  was reasoned, not run.
- **Product comparisons are per page.** Defaults and limits can change; I read each page on 2026-12-08.

## Sources I could not read, or read only in part

I did not use a summarizing fetch. Every page was downloaded whole and turned to text with a small script, then read by
searching and reading the parts that matter. These were read in part only:

- **BPMN 2.0.2 PDF** (532 pages): read 10.3.4 Human Interactions, the event trigger rules near page 253, Table 10.90, and
  the User Task and Manual Task tables. Not the rest.
- **WS-HumanTask 1.1** (about 13,000 lines of text): read 3.1 roles, 4.4, 4.8, 4.9, 4.10.1 to 4.10.3 and the
  delegation element. Not the programming interface, the notification section or the coordination protocol.
- **GitHub, Azure, AWS, Power Automate, Camunda, Temporal, Restate, Durable Functions, MCP, A2A, Argo, PagerDuty:** read the
  parts cited. The A2A specification and the Claude Agent SDK page are large; I read only the task-state and
  question-tool parts.
- **Downloaded, not read:** Camunda timer events, Durable Functions overview, Dapr workflow patterns.
- **Not read at all:** the Workflow Resource Patterns for Delegation, Escalation and Separation of Duties (I read only the
  index description; the Separation of Duties quote is from `flow-patterns.md`), WS-BPEL4People, Jira Service Management
  and ServiceNow approvals, Slack and Teams approval apps, Dapr's human interaction pattern, Kubernetes manual gates.
- **Two URLs failed** (a 404 on the older GitHub "reviewing deployments" path, and on the user status page). The first
  was replaced by the current how-to page. I did not read how GitHub marks a user Busy beyond the team-settings page.
- **MCP elicitation is a draft** in the main branch; the wording may change before release.
- **Not measured:** no model or person was run for this file.
