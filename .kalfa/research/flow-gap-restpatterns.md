---
summary: What the Workflow Resource Patterns catalog, WS-HumanTask 1.1, WS-BPEL4People 1.1, the YAWL and Flowable source, PagerDuty and Gerrit say about delegation, escalation, deallocation and "two different people", and whether one `--then` backup is enough for a levels-and-rota model.
---

# Delegation, escalation, deallocation and separation of duties: is one `--then` honest?

Gap read for q10, built on `flow-hitl.md` (P5, P8 and its trace), `flow-patterns.md` (lessons 9 and 12) and `flow-gates.md`
(count gates, Gerrit). **Every spelling below is a placeholder.** The settled rulings in the
[working notes on 3494](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431) were read first; none
is overruled. Read on 2026-12-08. `by` is the stamped answerer, as in `flow-hitl.md` P3. It is not the `--by` arg of
`flow-timers.md`, which names who runs a step.

## Answer first

**1. One `--then` is enough for the shape "asked person, then a backup". It is not enough as the whole model.** Three
real needs push past it, and each has a source behind it.
- A third level (a manager after the backup). WS-HumanTask lets a task carry several deadlines, each with its own
  escalation, and a sequence of any length. PagerDuty allows up to 20 levels.
- A clear end after the last level. PagerDuty leaves the incident with the last user and stops notifying. YAWL's timer
  skips or force-completes the work. Both end quietly. Our `timeout` (flow-hitl P4) is the better end, and it must stay.
- A rota that changes. PagerDuty freezes the ladder when the incident starts but picks the person at the moment a level
  fires. WS-BPEL4People says a people group may be looked up again each time.

The honest fix is small. Keep `--then @backup --after 1d` on the line. Let the backup be an actor whose own program has
its own `--then`, so a ladder is a chain of actors. Add one checker rule so a level that starts after the ceiling is
refused. Do not add repeated `--then`/`--after` pairs: they pair by position, and the 3494 notes say nothing goes by
position. **How sure:** moderate (about 60%). Two A sources (WS-HumanTask, the catalog) and two B sources (YAWL, Flowable)
agree that real engines carry more than one level, but no source tests how many levels people really write.

**2. PagerDuty's published model, in short.** A policy is an ordered list of levels. The first level is paged at once.
Each level has a timeout (30 minutes by default). When nobody acknowledges, it moves down. The whole policy may repeat up
to nine times. A level with nobody on call is skipped. After the last loop the incident stays with the last user and
PagerDuty stops notifying. We do not need the repeat: it exists because a PagerDuty incident has no other end. Our ask
has a ceiling and a `timeout`. **How sure:** high that this is what the docs say (one source, graded D, but a vendor's
own words); moderate that "no repeat" is right for us.

**3. Smallest rule for "two different people across steps" on a count gate.** Count distinct `by` values, not steps.
Gerrit's `distinctvoters` is the nearest and counts distinct accounts across several labels. In words: **a gate with
`distinct` counts each person once per round, over the members whose newest answer is the counted case.** It is a
property of the gate, so it lives in the flow program and no person program needs to know about the gate. A small run
(below) shows the usual "can N still be reached?" test stays exact when there are enough different people, and waits
too long (but never lies) when audiences are narrow. For two steps in a line, WS-HumanTask and YAWL already do the
other half: exclude whoever answered an earlier step (`excludedOwners`, `familiarTask`). Our `except` field on the
question can carry that with no new spelling. **How sure:** low to moderate (about 55%). The only source for the count
side is Gerrit's documentation (D). The rest is our own small run (B).

**4. Three side findings.** Two engines never check the delegate (check at the reply, against `by`). "Escalate" means
add someone in some sources and replace the asked people in others, so `--then` adding is a choice. A person who hands
the work back must not get it again (YAWL's ignore list), as an act inside the ask and not an answer.

## Evidence table

Stance: steal, avoid or open. Grades as in the task: A spec or formal text, B source or run, D official docs, E report.
The catalog's pattern text is graded A (published definition). Its per-product notes are graded D (the Initiative
summarizing vendor docs of 2005 products).

| # | Claim | Source | Grade | Stance |
| --- | --- | --- | --- | --- |
| 1 | Delegation is a person's act on an unstarted item; a receiver without rights is a known problem | [WRP-27](http://www.workflowpatterns.com/patterns/resource/detour/wrp27.php) | A | steal |
| 2 | Escalation is the system's act; the item leaves every earlier list and goes to the new people | [WRP-28](http://www.workflowpatterns.com/patterns/resource/detour/wrp28.php) | A | open (replace vs add) |
| 4 | Deallocation can hand the item back to the same person; three fixes are listed | [WRP-29](http://www.workflowpatterns.com/patterns/resource/detour/wrp29.php) | A | steal |
| 5 | Separation of Duties: a later task cannot go to anyone who completed named earlier tasks in the case; two engines only look at the previous instance | [WRP-5](http://www.workflowpatterns.com/patterns/resource/creation/wrp5.php) | A | steal (whole case, not last instance) |
| 7 | Excluded owners are removed from potential owners; an excluded owner may not do any operation | [WS-HumanTask 1.1](https://docs.oasis-open.org/bpel4people/ws-humantask-1.1-spec-cs-01.html) 3.1, 7.1.5 | A | steal |
| 8 | A task may have several deadlines; an escalation holds exactly one action, notify or reassign | WS-HT 4.9 | A | steal |
| 9 | Reassignment replaces the potential owners; if several fire, the first in lexical order wins | WS-HT 4.9 | A | open |
| 10 | A sequence routing pattern assigns people in order, one sub task per step, any length | WS-HT 4.7.1.2 | A | steal |
| 11 | A completion condition may count outcomes and a time; on a match, the running siblings become Obsolete; no match leaves the state unchanged | WS-HT 4.8, 4.8.1 | A | steal / avoid (see text) |
| 12 | Delegate makes the receiver actual owner and adds them to the potential owners | WS-HT 4.10.3 | A | avoid for us |
| 13 | A people query that fails counts as empty; a task with nobody stays in Created until an admin nominates | WS-HT 4.10.1 | A | avoid |
| 14 | Notifications have no deadlines, comments or roles, so a reminder cannot escalate | WS-HT 6 | A | steal |
| 15 | `except(set1, set2)` exists "to allow enforcing the separation of duties" | WS-HT 7.2 | A | steal |
| 16 | Expiry puts the task in Exited and throws `taskExpired`; no user action runs; default is never | [WS-BPEL4People 1.1](https://docs.oasis-open.org/bpel4people/bpel4people-1.1-spec-cs-01.html) 4.7, 4.8 | A | steal |
| 17 | Second approval excludes the first approval's actual owner (`excludedOwners = getActualOwner(first)`) | BPEL4People, appendix D.1 example | A | steal |
| 18 | A people group may be re-resolved on each use; reuse needs an explicit copy | BPEL4People 3.2.1 | A | steal |
| 19 | SoD takes one `familiarTask` and removes every person who completed it in the case; it rebuilds the set from the log after a restart | [YAWL](https://github.com/yawlfoundation/yawl/blob/616fa7ecd54388dd5aedf1d804406dccaa6cf302/src/org/yawlfoundation/yawl/resourcing/constraints/SeparationOfDuties.java#L61) and [ResourceManager](https://github.com/yawlfoundation/yawl/blob/616fa7ecd54388dd5aedf1d804406dccaa6cf302/src/org/yawlfoundation/yawl/resourcing/ResourceManager.java#L1814) | B | steal |
| 20 | `delegateWorkItem` checks the sender's privilege and moves the item; it does not look at the receiver | [YAWL ResourceManager L1362](https://github.com/yawlfoundation/yawl/blob/616fa7ecd54388dd5aedf1d804406dccaa6cf302/src/org/yawlfoundation/yawl/resourcing/ResourceManager.java#L1362) | B | avoid |
| 21 | Deallocation adds the person to a per-item ignore list, then redistributes | YAWL ResourceManager L1338 to L1350 | B | steal |
| 22 | An empty audience after filters goes to an admin queue with a warning, not a silent wait | [YAWL ResourceMap L337 to L356](https://github.com/yawlfoundation/yawl/blob/616fa7ecd54388dd5aedf1d804406dccaa6cf302/src/org/yawlfoundation/yawl/resourcing/ResourceMap.java#L337) | B | open |
| 23 | A work item has at most one timer; expiry skips an unstarted item or force-completes a started one; errors in the handler are swallowed | [YAWL YWorkItemTimer](https://github.com/yawlfoundation/yawl/blob/616fa7ecd54388dd5aedf1d804406dccaa6cf302/src/org/yawlfoundation/yawl/engine/time/YWorkItemTimer.java#L116) | B | avoid |
| 24 | Delegate keeps the owner, sets PENDING; resolve returns the task to the owner who completes it | [Flowable DelegateTaskCmd](https://github.com/flowable/flowable-engine/blob/9d05b6fef9263bc1815b23dcbad100f4a3666957/modules/flowable-engine/src/main/java/org/flowable/engine/impl/cmd/DelegateTaskCmd.java), [DelegationState](https://github.com/flowable/flowable-engine/blob/9d05b6fef9263bc1815b23dcbad100f4a3666957/modules/flowable-task-service-api/src/main/java/org/flowable/task/api/DelegationState.java) | B | open |
| 25 | Identity link types are assignee, candidate, owner, starter, participant, reactivator. There is no "excluded" | [Flowable IdentityLinkType](https://github.com/flowable/flowable-engine/blob/9d05b6fef9263bc1815b23dcbad100f4a3666957/modules/flowable-identitylink-service-api/src/main/java/org/flowable/identitylink/api/IdentityLinkType.java) | B | avoid |
| 26 | Candidates and due date are evaluated once at task creation; in that class the due date starts no timer | [Flowable UserTaskActivityBehavior](https://github.com/flowable/flowable-engine/blob/9d05b6fef9263bc1815b23dcbad100f4a3666957/modules/flowable-engine/src/main/java/org/flowable/engine/impl/bpmn/behavior/UserTaskActivityBehavior.java#L348) | B | avoid |
| 27 | A non-interrupting boundary event runs as its own execution, "completely independent" of the task | [Flowable BoundaryEventActivityBehavior](https://github.com/flowable/flowable-engine/blob/9d05b6fef9263bc1815b23dcbad100f4a3666957/modules/flowable-engine/src/main/java/org/flowable/engine/impl/bpmn/behavior/BoundaryEventActivityBehavior.java) | B | avoid as route |
| 28 | Levels are ordered rules; up to 20 rules; repeat up to nine times; 30 minute default timeout; the first level is paged at once; after the last loop the incident stays with the last user and notifying stops | [PagerDuty, escalation policy basics](https://support.pagerduty.com/main/docs/escalation-policy-basics) | D | steal (levels), avoid (repeat) |
| 30 | A level with nobody on call is skipped; the policy is a snapshot at trigger, but a schedule target is resolved when the level fires | PagerDuty, Limits and Schedule Targets | D | steal |
| 32 | `distinctvoters:[A,B]&count>1` counts distinct accounts across labels; `label:X&count>1` counts one label; `user=non_uploader` excludes a role; author and committer can be forged | [Gerrit submit requirements](https://gerrit-review.googlesource.com/Documentation/config-submit-requirements.html), [search](https://gerrit-review.googlesource.com/Documentation/user-search.html) | D | steal |
| 33 | "N of M, can N still be reached" is exact with enough distinct people, and waits too long with narrow audiences (never says `unmet` wrongly) | own run, below | B | steal |

## Workflow Resource Patterns (catalog pages and paper)

Read: the index, patterns 5, 27, 28, 29, 30 (pages, HTML turned to text by a script, read whole) and the working paper
[Workflow Resource Patterns, BETA WP 127](http://www.workflowpatterns.com/documentation/documents/Resource%20Patterns%20BETA%20TR.pdf)
(73 pages, text pulled with `pdftotext`; read patterns 5 and 27 to 30 and the evaluation tables). The page lists the paper
as 2004; the PDF's own creation date is November 2005. I did not read the later conference version.

- **Delegation (27).** "The ability for a resource to allocate an unstarted work item previously allocated to it ... to
  another resource." The person does it. The one issue named: the receiver may lack the right to run it. In the engine
  where this can happen, the receiver sees the item but cannot run it, and the only way out is to delegate again.
  That matches `flow-hitl.md` P5 (rights checked at the reply).
- **Escalation (28).** The system acts, usually on a missed deadline. In the web text the item is "removed from the work
  lists of all resources to which it was previously offered or allocated and added to the work lists of the users to which
  it is being reassigned". That is replace. The paper's figure names transitions such as `escalate_sm` and `escalate_mm` (single or multiple
  offers), which suggests offering more people is in the model. The catalog does not say which one to prefer.
- **Deallocation (29).** The person gives the item back. The named problem: "it could ultimately be re-allocated to the
  same resource". Three fixes: make them unavailable, stop their offers, or never pick a previous holder again. YAWL took
  the third (row 21).
- **Separation of Duties (5).** The rule is per case, and the text says several earlier tasks may be linked. Two engines
  only look at "the previous instance" of the linked task. That is weaker than "anyone who completed it" when a task runs
  more than once (a loop, a fix round). Pick the scope on purpose: whole run for an audit rule, one round for a quorum.

## WS-HumanTask 1.1 (OASIS committee specification, 17 August 2010)

Read whole as text, by section: 3.1, 3.3, 3.5.3, 4.7.1, 4.8 to 4.8.2, 4.9, 4.10.1 to 4.10.3, 6, 7.1.1, 7.1.5, 7.2 (and the
long claims example in the appendix). This closes part of the gap flow-hitl listed (programming interface, notifications,
4.8).

- **Levels are native.** 4.9 allows many start and completion deadlines, each with its own escalations. Each escalation
  holds exactly one action. If several reassignments fire, the first in lexical order wins, and "the task is set to state
  Ready after reassignment". So WS-HumanTask does not use one backup. It uses a list of deadlines.
- **Sequence of people.** 4.7.1.2 gives `htd:sequence`: one sub task per step, nested patterns allowed. This is a ladder
  in the "who" part, apart from the deadlines.
- **Completion behavior (4.8).** Conditions run in order. They are checked "before starting the first subtask", on each
  sub task completion, and when a `waitFor` or `waitUntil` time passes. On a match the running siblings must be set to
  Obsolete. An error in a condition counts as false. If none match, "the state of the task ... remains unchanged". The
  example counts outcomes (`getCountOfSubtasksWithOutcome("Rejected") / getCountOfSubtasks() > 0.5`) and adds `waitFor("P7D")`.
  Steal: the close of siblings and the time in the same condition. Avoid: the "stays unchanged" end. It is the complex
  gateway stall `flow-gates.md` already rejects (our `unmet` decides when N is out of reach).
- **Who is in a parallel pattern.** `type="all"` makes one assignment per user returned by one people query. A query
  returns a set, so those people are different by construction. That is the one place where the spec gets "different
  people" without a rule. It does not cover two separate queries that overlap.
- **Excluded owners.** 3.1: "Excluded owners ... cannot become an actual or potential owner". 7.1.5: an excluded owner "MUST
  NOT perform any of the operations". 7.2 adds `except(set1, set2)` with the note that it enforces the "4-eyes principle".
  The spec never says what happens when `delegate` (which "MUST" add the receiver to the potential owners, 7.1.1) names an
  excluded owner. Two MUSTs meet and the text is silent. I could not find the answer in the sections I read.
- **Delegate versus forward (4.10.3).** Delegate makes the receiver the actual owner and a potential owner. Forward replaces
  the sender in the potential owners, and is refused when owners come from groups. Both need an active task. This
  gives rights with the work. Our rule (flow-hitl P5) is the opposite: a delegate must already hold the rights.
- **Empty audience (4.10.1).** Task creation "succeeds irrespective of whether the people assignment returns a set of values
  or an empty set", and failed people queries "are treated as if they were returning an empty set". The task waits in
  Created for an administrator. Avoid. Our `error { kind: nobody }` is better.
- **Notifications (6).** "Notifications do not have ad-hoc attachments, comments or deadlines." So a reminder cannot
  itself escalate. Our `--remind` cap should be built the same way: a reminder has no clock of its own.

## WS-BPEL4People 1.1 (OASIS committee specification, 17 August 2010)

Read 3.2.1, 4.7, 4.8, section 5 functions and the appendix D.1 example. BPEL4People puts WS-HumanTask tasks inside a process.

- **Expiry is a fault, not an answer (4.7, 4.8).** When the time passes, the task state becomes Exited, "Additional
  user-defined actions MUST NOT be performed", and the process gets `b4p:taskExpired` in the enclosing scope. The default
  is "infinity". This is the same shape as our reserved `timeout` that is never yes, and it names the missing piece
  flow-hitl P4 already fixed (a ceiling).
- **Two steps, two different people (appendix D.1).** The second approval is declared with
  `<htd:excludedOwners>` taken from `b4p:getActualOwner("tns:firstApproval")`. This is the smallest sequential rule in any
  source I read. Section 5 adds the caution that these functions "only guarantee to return data once the corresponding
  task has reached a final state". So it cannot be used while the first task is still open. That is the gap a count gate has.
- **The rota can drift (3.2.1).** A people group "MAY be re-evaluated" each time it is used. To keep one result, copy it
  into a variable. For us: say whether an actor is resolved when the ask is made or when each level fires (row 30).

## YAWL resource service (source, commit 616fa7e, read 2026-12-08)

Read `SeparationOfDuties.java` whole, the delegate, deallocate and timer-expiry code in `ResourceManager.java`, `ResourceMap.java`
`distribute` and `doOffer`, `ResourceAdministrator.java`'s unoffered queue, and `YWorkItemTimer.java`. The YAWL docs were
not read.

- **SoD is one constraint with one key.** `familiarTask` names one earlier task. The constraint removes every participant
  who completed it in this case, so a loop does not forget earlier people. After a restart it rebuilds the set from the
  event log. Steal both: a set of all answerers, and a rebuild from the record.
- **Delegation skips the filters.** `delegateWorkItem` tests `CAN_DELEGATE` for the sender, moves the item from one allocated
  queue to the other and logs. The receiver is not tested against the offer set, the constraints or availability. So in
  this function a delegate can be someone SoD would have removed. I did not read the callers or the start path, so I
  cannot say whether a later step re-checks. It is still the reason to check `by` at the reply.
- **Deallocation is done well.** The person is added to the item's ignore list, then the whole distribution runs again.
  Ignored and unavailable people are removed. If nothing is left, the item goes to the administrator's unoffered queue,
  with a warning and an announcement. That is a loud end with a named human catcher. Our end is `error { kind: nobody }`,
  and `--then @admin` would be the same catcher, spelled as the last level.
- **The timer is not an escalation.** Each work item has at most one timer. On expiry, an enabled item is skipped and a
  started item is force-completed with the data it has. The handler's `catch` is empty ("handle exc."). So in YAWL, a timeout
  quietly means "go on". That is the silent yes `flow-hitl.md` P4 forbids. Escalation proper lives in YAWL's worklet service,
  which I did not read.

## Flowable (source, commit 9d05b6f, read 2026-12-08)

Read `DelegateTaskCmd`, `ResolveTaskCmd`, `DelegationState`, `IdentityLinkType`, `UserTaskActivityBehavior`,
`BoundaryEventActivityBehavior` and `BoundaryTimerEventActivityBehavior`. Camunda's source was not read (see the end).

- **Delegate means "help me, then give it back".** `delegate` sets PENDING and keeps the owner. `resolve` sets RESOLVED and
  makes the owner the assignee again. The owner completes. So the final `by` is the owner, not the person who did the work.
  That is a third meaning beside WS-HumanTask's "give away" and the catalog's. Our stamp rule must pick: `by` is who sent
  the reply (flow-hitl P5), and an owner-completes model would hide the helper unless we also stamp the helper.
- **No exclusion in the engine.** There are candidates, an assignee and an owner. Nothing says "may not". Separation of
  duties must be written in the expression that picks the candidates.
- **Boundary events.** `interrupting` ends the task. The non-interrupting version runs as its own execution, "completely
  independent". That is the escalation-as-route shape flow-hitl's trace showed as a multi-merge risk. It confirms the
  rule: keep the backup inside the ask.

## PagerDuty (official docs, read 2026-12-08)

[Escalation policy basics](https://support.pagerduty.com/main/docs/escalation-policy-basics) read whole as text.

- **Levels with repeats.** The list is ordered. Level 1 is paged with no delay. Each level has "escalates after N min"
  (default 30; the minimum is 1 minute for one target, 3 for several). Up to 20 levels. "Repeat up to nine times" restarts
  the whole policy from level 1. After the last loop "the incident will stay assigned to the last user and will not
  continue to notify".
- **A rota is a target, not a level.** A schedule can be the target of a level. The person on call is resolved "when an
  incident is triggered, assigned, or escalated to the schedule's rule". If nobody is on call at a level, that level is
  skipped. A policy is snapshotted when the incident starts, so later edits do not touch open incidents.
- **Not stated.** Whether an earlier level's person can still acknowledge after the next level is paged. The page says
  "single target at a time" is the aim.

## Gerrit (official docs, read 2026-12-08)

[Submit requirements](https://gerrit-review.googlesource.com/Documentation/config-submit-requirements.html) and
[search operators](https://gerrit-review.googlesource.com/Documentation/user-search.html), as text.

- `label:Code-Review=+1&count>=2` counts votes on one label. The max `count` is 5, and `count=0` returns 400.
- `distinctvoters:[Code-Review,Trust]&value=MAX&count>1` "allows checking for distinct voters across more than one label".
  Two to N labels. This is our case: different steps, one person must not fill two seats.
- `user=non_uploader` (also `non_author`, `non_committer`, `non_contributor`) excludes a role. The docs warn that author
  and committer "can be forged" with a permission. Lesson: compare the stamped identity, never one the answerer can type.
- These pages do not say one account holds one vote per label. For us a step has one newest answer per round, which gives
  the same shape inside one step.

## A small run: does "can N still be reached?" stay exact with `distinct`?

Script run on 2026-12-08, not committed (it lives in the session scratchpad). It enumerates every partial state of a
2-of-3 gate where each member is pending or has answered `approved` or `changes` by one of three people, one answer per
member per round, and compares two tests against ground truth (try every way the pending members could still answer).
The tests are: the simple one (`counted + pending < N`, `counted` = distinct `by` among approvals) and a matching one (each
pending member needs a different person not yet counted).

| Audiences | States checked | Simple test wrong | Direction | Matching test wrong |
| --- | --- | --- | --- | --- |
| everyone may answer everything, plain count | 208 | 0 | none | not run |
| everyone may answer everything, `distinct` | 247 | 0 | none | not run |
| r1 and r3 only @kit, r2 @kit or @mel, `distinct` | 40 | 11 | all 11 say "wait" when `unmet` is already true | 0 |

So the simple test never says `unmet` too early. With narrow audiences it waits until the ceiling when it could already
say `unmet`. An exact test is a small matching problem (Hall's marriage theorem), cheap for at most 5 members (Gerrit's own
cap). It works only if the audiences are literals the gate can see. For a rota resolved late it cannot be exact. This is
one small space, not a proof.

## A trace that tries to break the distinct gate

Real shape: `2 of (r1, r2, r3).approved distinct as q`. r1 is `--who @kit`, r2 is `--who @team` (@kit and @mel), r3 is
`--who @scout` (an agent). Two rounds. A fix round resets the gate, as in `flow-gates.md`.

| Time | Event | Gate memory (round p1) | Gate says |
| --- | --- | --- | --- |
| 0 | `b` pushes p1; three asks go out | none | waiting |
| 1 h | r1 approved by @kit | counted {kit} = 1, pending 2 | waiting |
| 2 h | r2 approved by @kit (the team picked @kit) | counted {kit} = 1 (r2 adds nothing), pending 1 | waiting: 1 + 1 >= 2 |
| 2.5 h | r2 repeats the same reply | same | nothing new (newest per step) |
| 3 h | r3 changes, by @scout | counted 1, pending 0 | `unmet`, payload holds all three answers with `by` |
| 3.1 h | `b.fix` gets all three; the fixer sees "@kit twice" | | |
| 5 h | `b` pushes p2; new keys | fresh memory | waiting |
| 6 h | r2 may go to @kit again | | the same failure is possible; `max 2` bounds the rounds |

Without `distinct`, step 2 h would already be `met`. That is the bug the rule prevents. The trace also shows what the rule
does not do:
- The person who is the duplicate has done the work and learns only from `unmet`. A reply-time refusal ("you already count
  on r1") would be kinder. It cannot live in the person program, because programs know nothing of flows (3494 notes). So the
  flow must tell it, as a field. For members asked one after another, `r2.question { except: [r1.by] }` does it with no new
  spelling. For members asked at the same time, nobody knows yet who will answer first.
- A cheap checker rule catches the common case: two members of one `distinct` gate with the same literal `--who`.
- A delegate: if @kit hands r2 to @mel and @mel answers, `by` is @mel and both count. If @mel hands it back to @kit, the
  duplicate is caught, because `by` is the sender of the reply, not the asked person. YAWL's delegate (row 20) would have
  let this through at distribution time.

## What this means for our language

All spellings are placeholders. None is decided. Each one needs the owner.

1. **Keep `--then @backup --after 1d` as the one-backup form.** Make a ladder a chain of actors: `@backup` is an actor
   program that may carry its own `--then`. Why: it uses no new syntax, it respects "named, nothing by position", and a
   PagerDuty policy is also a named object apart from what it pages. Cost: about 60 lines and 3 hours for the chain and the
   checker rule. Risk: the chain is not on the line, so the question page (flow-hitl P7) must unfold it. About 60%.
2. **`flow/ladder-level-after-ceiling` (error, placeholder).** A level whose start is at or past `--within` can never run.
   Sum the `after` values along the chain and compare. Cheap, exact for literal actors, and it stops the "repeat forever"
   habit PagerDuty needed nine repeats for. About 85%.
3. **No repeat.** `--remind` with its cap and the ceiling already end the ask. A person who wants a second go uses a fix
   round with `max`. About 60%. Counter: a team that wants "page everyone again every 30 minutes for a day" must write that
   as the actor's own program.
4. **Resolve late, freeze early.** Fix the ladder when the ask starts (so edits do not reroute an open ask). Resolve each
   level's person when the level fires. Stamp `by`. This is PagerDuty's rule and it answers BPEL4People's open "re-evaluate
   or not". About 65%.
5. **Add or replace is a choice.** `--then` adds (first reply wins, the other page closes with a reason, flow-hitl P6).
   Sources for replace: WS-HumanTask reassign, the catalog's text. Sources for add: BPMN non-interrupting, the catalog's
   figure (by its transition names). PagerDuty warns that many owners cause confusion. Lean: keep add, because the first person may be
   mid-answer, and the page closure removes the confusion. About 55%.
6. **Decline is an act, not an answer.** The person program accepts a `decline` from the asked person (placeholder). It adds
   them to the ask's ignore list (YAWL), starts the next level now, and ends with `error { kind: nobody }` when none is left.
   The flow sees `waiting`, as in P5. The closed answer list stays closed. About 60%.
7. **Gate `distinct` (placeholder spelling `2 of (r1, r2, r3).approved distinct`).** Count distinct `by`. Rounds and "newest
   per step" stay as in `flow-gates.md`. Add the cheap checker rule for equal literal `--who`. The `unmet` test uses the simple
   bound, and the ceiling covers the narrow-audience wait. If a flow needs exact early `unmet`, add matching later. Cost:
   about 40 lines on the gate and 20 on the checker, 3 to 4 hours. About 55%.
8. **SoD against earlier steps is a field, not a keyword.** `except` takes `by` values of earlier answers
   (`r2.question { except: [b.by] }`, placeholder). It needs `by` to be readable as a field of an answer, which flow-hitl P3
   stamps. Scope: say "this round" or "whole run" on purpose (the catalog's "previous instance" gap, row 6). Lean: whole run for
   author-versus-reviewer, one round for a quorum.
**Conflicts to list for the owner (no ruling overruled).**
- flow-hitl P5 says a delegate must already hold the rights. WS-HumanTask 4.10.3 gives rights with the work. Not covered by
  a settled ruling. Lean: stay with flow-hitl.
- Repeated `--then`/`--after` pairs would pair by position. The 3494 notes say everything is named. I did not propose it.
- A cross-step reply refusal inside a person program would make the program know the flow. The 3494 notes say programs know
  nothing of flows. I put the rule in the gate and in a question field.

## What this cannot tell us

- **How many levels people really write.** The only counts are PagerDuty's limits (20 levels, 9 repeats) and WS-HumanTask's
  open lists. No source here measures real policies, so "one backup is not enough" rests on what engines allow, not on use.
- **Whether early `unmet` matters.** The run is one small space. I did not test 4 or 5 members, mixed machine and person
  members, or answers that change within a round.
- **Delegation callers in YAWL.** Row 20 is about one method. A caller or a start step may re-check.
- **Whether WS-HumanTask refuses a delegate to an excluded owner.** The text does not say, in the sections I read.
- **Cost numbers.** Lines and hours are sized by feel against the earlier files, not built.
- **People.** Nothing here shows a person can read a chain of actors or a `distinct` gate in 15 minutes. The people half of
  the bar still has no data (flow-hitl).

## Sources I could not read, or read only in part

- **No summarizing fetch was used.** Every page was downloaded whole and turned to text by a script, then searched and read
  in parts. The PDF went through `pdftotext`.
- **`https://www.workflowpatterns.com/...` did not connect from this machine** (no HTTP status). The same pages worked over
  `http://`, and the links above use that form. The content was the same as the page names in the task.
- **Workflow Resource Patterns:** read patterns 5 and 27 to 30 on the site, and the same patterns plus the tables in the paper.
  Not read: the other 38 patterns, Retain Familiar (7) and History-Based Distribution (9) pages in full (they matter for
  "same person", and I only saw their titles), the conference version of the paper, the animations.
- **WS-HumanTask 1.1:** 13,700 lines of text. Read the sections listed. Not read: the coordination protocol (8), lean tasks
  (9), the SOAP and EPR parts (10), the WSDL appendices, the full state tables of 4.10.4, the history events of 4.11.
- **WS-BPEL4People 1.1:** read 3.2.1, 4.7, 4.8, the section 5 functions and the appendix example. Not read: abstract
  processes (7), the coordination part (6) and the conformance part.
- **YAWL:** `ResourceManager.java` is 2,994 lines. Read only the methods above. Not read: the worklet and exception service
  (`build/workletService`, binaries and samples only in the tree), the engine's skip and force-complete paths, the YAWL
  user manual. The "one timer" claim comes from a comment in `YWorkItemTimer`.
- **Flowable:** read the classes above. Not read: `TaskHelper.changeTaskAssignee`, the job executor that fires timers, the
  CMMN side, the Flowable 5 code. The "no timer from due date" claim covers `UserTaskActivityBehavior` only.
- **Camunda:** not read in this pass (Flowable stood in for the engine read). flow-hitl already read Camunda 8's
  user-task page.
- **PagerDuty and Gerrit:** one basics page and two documentation pages. Not read: PagerDuty's schedules page and REST docs,
  Gerrit's source for `distinctvoters`.
- **Not read at all:** Jira Service Management and ServiceNow approvals, Opsgenie, and any measured study of escalation
  policies or delegation habits.
