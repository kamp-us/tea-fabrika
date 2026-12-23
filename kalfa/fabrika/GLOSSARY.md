# Pipeline

The steps a ticket goes through on its way to a merged [change request](../codehost/GLOSSARY.md#change-requests), in the Fabrika pack.

## Language

**Plan**:
The proposed change and tests for one **change request**, written in one or more comments on its **ticket**.
The builder and reviewer read the same plan, which can be prepared on its own.
_Avoid_: quest (the ticket's whole way through the steps), spec (a ruling not built yet)

**Part**:
One numbered piece of a **Plan**, saved on its ticket. All parts in order are the plan.
_Avoid_: chunk, page, section

**Correction**:
Text added after a plan's last **Part**. The later one counts.
_Avoid_: edit, amendment, patch

**Verdict**:
What an agent answered after it read one commit: approved, or changes with notes. An answer that is not clearly one of
them is no verdict.
_Avoid_: review (that is a person's), approval

**Basis**:
Everything a verdict was given on: the commit, criteria, plan, build, required jobs and the reviewer's brief.
_Avoid_: context, snapshot

**Author**:
An agent that was asked to build for a change, also when its commit was never pushed. It is known by its id, never by a
name.
_Avoid_: committer, owner

**Reservation**:
The exclusive right of one job to hold a kind of work on a ticket until that job ends.
_Avoid_: assignment, lease

**Holder**:
The job with that **Reservation**. A helper can request it for the job.
_Avoid_: assignee, pid, helper

**Change writer**:
The one lasting process that may move one change request's branch. Every job asks it to publish.
_Avoid_: branch owner, commit writer (codehost's service), pusher

**Take over**:
A **Change writer** claims a branch that a person pushed. It does so only when no process has claimed the branch, it is
at the exact commit the request names, and it has no change request. From then on this process is the branch's one
writer, and a later push by hand is found as a move.
_Avoid_: adopt, import

**Outside patch set**:
A patch set that no request of the change's writer made. While the change is open the project looks for them, and wakes
the writer, which tells each one once.
_Avoid_: foreign push, manual push, unknown push

**Publish**:
One accepted request carried to its last commit and, the first time, to an open change request.
_Avoid_: push (one of the requests), deploy, release

**Unsettled publish**:
A **Publish** whose result the **Change writer** cannot prove yet. It takes no other request until it can. An asker who
lost access does not hold it up: the next request learns the result from the host, and the asker is told if access returns.
While the **Change writer**'s own process is down it waits, with no write, and goes on when that process is back.
_Avoid_: failed push, pending review

**Push receipt**:
The `pushed` event read as proof for one job, request and turn.
_Avoid_: receipt alone (Program's word for an accepted message)

**Checked push**:
A push that the project's own records tie to one accepted edit of the job.
_Avoid_: confirmed push, valid receipt

**Confirmed absence**:
Every place a ticket's work could be was read whole, and none has any. Only this lets a job open a new change request.
_Avoid_: not found, missing (a change the code host lost), empty, none
