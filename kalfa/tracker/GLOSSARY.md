# Tracker

Tickets as a person sees them: filing, triage, statuses, assignees, parent and blocking links, criteria and done, and
questions put to a person. Its words are Linear's, with "ticket" for Linear's "issue", the way other contexts take
GitHub's. [Pipeline](../fabrika/GLOSSARY.md) owns the plan on a ticket. Carrying a question to chat belongs to Conversation.

The [Fabrika pack](../../.kalfa/packs/fabrika/tickets/) can file, read, assign and unassign a ticket locally, record evidence,
drop a criterion and reopen one.
The [project host](../../fabrikalfa/app/src/Tracker.ts) records a plan, adds and rewords criteria,
and keeps each close and pending update.
The remaining operations are planned. The historical names and labels come from the [retired workspace](../../README.md#retired-app-and-pipeline).

## Language

### Tickets

**Ticket**:
One piece of work with a title, a body and its criteria. The project keeps the same **Ticket** and its history when
the **Provider** changes.
_Avoid_: issue (GitHub's), task (Dispatch's), card, item, story

**Brief**:
The current details a caller may read about a **Ticket**, including its [Plan](../fabrika/GLOSSARY.md) when recorded.
_Avoid_: summary, prompt, issue body

**Pending update**:
The exact change the **Provider** still owes for one saved **Ticket** revision.
_Avoid_: synced, receipt, retry

**Provider**:
A link between Tracker and a place where people see and change **Tickets**. The GitHub provider shows a **Ticket** as
an issue and brings edits back for Tracker to check.
_Avoid_: backend, adapter, store, source

**Provider link**:
The outside ticket that shows one project **Ticket** at one **Provider**.
_Avoid_: address, issue number

**Sync receipt**:
The **Provider**'s own record that it applied one **Pending update**, with the outside ticket it changed.
_Avoid_: receipt alone (Program's word for an accepted send), confirmation

**Outstanding**:
Said of a **Pending update** that no matching **Sync receipt** has cleared, whatever the last answer was.
_Avoid_: failed, open

**Close**:
A fact in a **Ticket**'s history that records when it closed. The ticket may since have reopened, and the
**Provider** may still be catching up.
_Avoid_: done (a **Status**), merged (Code hosting's), synced

**Conflict**:
Two edits to a **Ticket** that cannot both stand and whose order Tracker cannot establish.
_Avoid_: change, error, drift (Reconciliation's)

**File**:
To make a new ticket. A filed ticket starts in triage.
_Avoid_: open, create, report, submit; `filed` (historical name, same word)

### Statuses

**Status**:
Where a **Ticket** stands, one of triage, backlog, todo, in progress, done, canceled or duplicate.
Tracker works it out from the facts on the **Ticket**, so nobody sets it by hand.
_Avoid_: state, stage, column, step; `State` with `open` and `closed` (historical name)

**Triage**:
The status of a filed ticket nobody has sorted yet, and the sorting itself: accept, decline, mark as duplicate or
snooze.
_Avoid_: inbox (Program's), new, needs triage, untriaged

**Accept**:
Triage's yes: the ticket moves to the default status.
_Avoid_: approve, approve to build, ready, triaged

**Default status**:
Where accept puts a ticket, a setting. It is todo unless a team sets backlog.
_Avoid_: initial status, start status

**Decline**:
Triage's no: the ticket moves to canceled.
_Avoid_: reject, won't fix, not planned (Code hosting's closed-as)

**Backlog**:
The status of an accepted ticket parked for later. No agent takes work from it.
_Avoid_: icebox, someday, later

**Todo**:
The **Status** of an accepted **Ticket** that nobody has started. An agent looking for a new **Ticket** takes
only one in todo with nothing blocking it.
_Avoid_: ready, ready for agent, open, unstarted; `ready-for-agent` (historical label)

**In progress**:
The status of a ticket with an assignee.
_Avoid_: started, doing, claimed, active

**Done**:
The status of a ticket whose every criterion is met or dropped, with at least one criterion. Nobody sets it by hand: a
person who wants a ticket done drops the criteria left. A merged change request never closes a ticket by itself.
_Avoid_: closed, completed, resolved, shipped, landed (Delivery's), merged (Code hosting's)

**Canceled**:
The status of a ticket a person declined or closed as not wanted.
_Avoid_: closed, not planned, won't do, rejected, dropped (a criterion's)

**Duplicate**:
The status of a ticket marked as a copy of another, which it points at. Its attachments move to the other ticket.
_Avoid_: dupe, merged, canceled

**Mark as duplicate**:
To make a ticket a duplicate of another.
_Avoid_: merge, close as duplicate

**Reopen**:
To bring a done, canceled or duplicate ticket back. A done ticket comes back only when a criterion is opened again or a
new one is added.
_Avoid_: revive, restore; `reopened` (historical name, same word)

**Snooze**:
To hide a ticket in triage, or a question, until a time a person picks or until something new happens on its ticket.
_Avoid_: later, defer, postpone, park; `later` (historical name)

### Who is on it

**Assignee**:
The one person or agent responsible for a **Ticket**, if anyone. Assignment alone never reserves the **Ticket** for a flow.
_Avoid_: owner, claimant, holder, worker, hands (Dispatch's)

**Assign**:
To make someone a ticket's assignee: yourself, or another person or agent.
_Avoid_: claim, take (Dispatch's), grab, pick up; `lane-claim:` and `claiming` (historical names)

**Unassign**:
To end a ticket's assignee, whoever made it.
_Avoid_: release, unclaim, drop

### Links

**Parent**:
The ticket another ticket is part of. A parent is never done by its children alone; its own criteria decide.
_Avoid_: epic, umbrella, map

**Child**:
A ticket that is part of a parent.
_Avoid_: sub-issue, sub-ticket, subtask, child process (Program's)

**Blocked by**:
A ticket cannot start until another one is done. A loop of blocked-by links is refused.
_Avoid_: depends on, waits on, after

**Blocks**:
The other side of blocked by.
_Avoid_: blocking, prerequisite of, before

**Related**:
Two tickets a person linked with no order between them.
_Avoid_: see also, linked, connected

### Criteria and done

**Criterion**:
One line on a ticket that says what done needs. It is open, met or dropped. Rewording a criterion starts it open
again.
_Avoid_: acceptance criterion, checkbox, check, requirement, row; `Entry` in the criteria book (historical name)

**Opening**:
One attempt to satisfy one **Criterion**. Reopening the same words starts another attempt.
_Avoid_: wording version, ticket revision

**Open** (a criterion):
Nobody has shown it is met.
_Avoid_: unchecked, pending, todo (a ticket's status)

**Met**:
A criterion with evidence that it is true.
_Avoid_: checked, passed, done (a ticket's status), green; `checked` and `grade: pass` (historical names)

**Dropped**:
A criterion a person said no longer counts.
_Avoid_: removed, waived, skipped, canceled (a ticket's status); `removed` (historical name)

**Evidence**:
What shows a criterion is met. It says its kind and points at it: a landed change for code, a resolution for a
decision, or a person's yes for a task.
_Avoid_: proof (Permissions', Identity's), verdict (Delivery's, CI's), check

### Questions

**Question**:
What the machine puts to a person on a ticket, with picks and a rec. A builder who cannot meet a criterion as written,
or who disputes a review, asks a question that points at that criterion. A question is open, settled, snoozed or
withdrawn.
_Avoid_: ask (Program's old name for call; fabrikalfa's request), prompt (Agents'), request; `Ask` and `AskIdentity`
(historical names)

**Pick**:
One choice on a question; also the choice a person made.
_Avoid_: option, answer (Program's, Agents', Transport's), choice, reply (Conversation's)

**Rec**:
The pick the asker recommends.
_Avoid_: default, suggestion, recommendation

**Note**:
Free text a person adds to a pick.
_Avoid_: comment, reason, message (Program's)

**Settled**:
A **Question** with an accepted **Pick**. The first valid **Pick** settles it everywhere, and later picks change nothing.
_Avoid_: answered, resolved, closed; `Answered` and `answered` (historical names)

**Withdrawn**:
A question the asker no longer needs, such as one whose ticket was canceled.
_Avoid_: canceled (a ticket's status), dropped (a criterion's), expired
