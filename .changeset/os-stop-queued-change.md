---
"@kalfa/os": minor
---

The question before a stop or a kill says what waits in the queue. A stop tries to take the job's own change out, a kill leaves it there, and each line says whether the change may still merge. It leaves an entry of a job that goes on, or of a person, where it is. Once the job is over, the same lines say what became of the change: out, taken out by somebody, or merged.

The host of an installer that queues gains `settleEnded`: one round over the deliveries whose jobs are over. It takes out what a saved stop owes and saves what became of the others. Run it as the project opens and again and again. So a stop is finished by the next process when the first one died.

`Outside.queue` takes `merged`, `account` and `theirs`, all optional, and the state `over`. The Ledger holds new rows after a stop, which an older version cannot read.

A delivery row that this version cannot read holds up its own delivery alone. The rounds go on for every other one and log a warning. A question about a stop or a kill fails only when that row could be about the job: its own delivery, or the maker of an entry it follows. If the row does not even say whose it is, every such question fails.
