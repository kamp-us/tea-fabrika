# Pipeline

The steps a ticket goes through on its way to a merged [change request](../codehost/GLOSSARY.md#change-requests), in the Fabrika pack.

## Language

**Plan**:
The proposed change and tests for one **change request**, written in one or more comments on its **ticket**.
The builder and reviewer read the same plan, which can be prepared on its own.
_Avoid_: quest (the ticket's whole way through the steps), spec (a ruling not built yet)

**Reservation**:
The exclusive right of one job to hold a kind of work on a ticket until that job ends.
_Avoid_: assignment, lease

**Holder**:
The job with that **Reservation**. A helper can request it for the job.
_Avoid_: assignee, pid, helper
