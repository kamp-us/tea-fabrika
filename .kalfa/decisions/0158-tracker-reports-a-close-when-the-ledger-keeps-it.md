# Tracker reports a close when the Ledger keeps it

[A ticket lives on the project's Ledger](0031-tickets-live-on-our-ledger.md), and its GitHub issue may be out of date.
Tracker reports `closed` when the Ledger keeps the close, even if GitHub is down. This lets a flow rely on the same
fact with any provider and choose separately whether to wait for the provider to confirm the change.

## Consequences

- Tracker still owes the provider update after the flow ends. Pending work must survive a restart. Waiting for the
  provider inside `closed` would tie every caller to its availability, including callers that only need the Ledger.
- An [event](0131-a-program-emits-events-and-a-flow-hears-each-one-in-order.md) says what happened. A later reopen
  leaves the earlier close in the history. A flow that needs the ticket to be closed now must check again when it acts.
- A delayed copy of the original change cannot close a reopened ticket. Changes to independent fields can both stand.
  When conflicting edits cannot be put in order, a flow asks [one question](0139-only-a-question-waits-for-a-person-a-notice-a-refusal-and-an-ended-step-never-do.md)
  about the competing edits. This costs someone a decision, but keeps either edit from silently replacing the other.

For example, the Ledger keeps a close at revision 2, but the caller loses the reply. A member reopens a criterion,
and the Ledger keeps that change at revision 3. A retry of the original close may return its revision 2 receipt.
The ticket stays open.

The [SQLite experiment](https://github.com/kamp-us/tea-fabrika/blob/ef249a86632fa17aeed6fc712bd3c8125b7062b5/kalfa/program/prototype/flow-run/tracker/questions/reopen.mjs)
reproduces the retry and an unsafe variant. Giving the old work a fresh id and the latest revision closed the ticket
again. The experiment simulated the edits and never contacted GitHub. The [Tracker protocol discussion](https://github.com/kamp-us/tea-fabrika/issues/3511)
still has to settle how a flow waits for provider confirmation and which results the flow promises its callers.
