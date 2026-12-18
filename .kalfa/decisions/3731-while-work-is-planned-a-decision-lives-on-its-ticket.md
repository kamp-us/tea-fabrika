# While work is planned a decision lives on its ticket, and a decision file lands with what it explains

A ruling became a decision file the turn it was made. From 2026-11-18 to 2026-12-17 that added 171 decision files, and
in the last 10 of those days 38 pull requests went back into 62 existing ones to keep them true. On 2026-12-17 two
sessions wrote decisions minutes apart that disagreed. We decided that while work is still being planned, a decision's
one home is the answer on its ticket, and that a decision file lands in the pull request that builds what it explains.
We chose this because the three tests for a decision (hard to undo, surprising to a reader of the code, a real
trade-off) are judged against what is built, and because the wayfinder skill we copy already says a decision "lives in
exactly one place, its ticket".

## Considered Options

- **Keep writing a decision file the turn a ruling is made:** dropped. That practice began so no ruling would sit
  unwritten. A ticket's answer is public and is written the same turn, so the reason is still met.
- **One issue per decision, in a repo of its own, with labels for planned and built:** not taken now. The author of
  the skills we copy moved an agent-run repo to this on 2026-12-17, after it added 200 decision files in 23 days and
  deleted 108 of them ([its rules](https://github.com/mattpocock/cookout/blob/main/docs/agents/decisions.md)). It is
  too new to judge.
- **Only a reader on every decision's pull request:** it catches a clash and leaves the count as it is. The reader
  stays, and it follows the decision to the ticket.

## Consequences

- A search of the checkout does not find a decision made while work is planned. The settled check also searches the
  wayfinder tickets, open and closed, as the tracker rules say.
- A ticket's answer is kept true. A later ruling edits the answer comment, and a short new comment gives each changed
  line as it was, because GitHub's REST API returns only a comment's current text.
- A fresh reader looks for a clash once an answer is posted and before its ticket closes, as it does for a decision
  file's pull request.
- A rule is covered too: its why lands in the pull request that changes the rule's home, as rule R2 in
  [rules and records](../guidelines/practice/rules-and-records.md) already says. This decision lands that way.
- The records settings already keep a ruling that is not built on the tracker, as a spec. When a map clears, `/to-spec`
  cuts that spec, and it lists the decisions again.
- The glossary does not change: a settled word goes into its glossary the turn it settles.
- **Not changed here:** how a decision file that already exists changes when part of it goes out of date. Three places
  give three rules for it, and which one stands is open. Which of the two a later ruling edits, once a spec is cut from
  an answer, is open too. The files written before this decision stay.
