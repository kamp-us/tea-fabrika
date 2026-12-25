# An input that fails with a failure it did not declare

**On the lab's kernel it stops the process for every caller, and a reopen does not help. On the joined kernel it is
one refused message and the next caller is served. So the rule that was written for a bug covers this too.**
10 tests, green on the first run. From `lab/`: `npx vitest run findings/v1/x/undeclared/`.

The `read-wire` worker saw the stop on candidate 2 as it is ([its report](../read-wire/REPORT.md)). The types forbid
an undeclared failure. A cast, a library or a wrong `mapError` puts one there all the same.

| What the input does         | The lab's kernel                                | The joined kernel, and the one with the message id              |
| --------------------------- | ----------------------------------------------- | --------------------------------------------------------------- |
| Fails as declared (control) | the failure, and the process goes on            | the same                                                        |
| Fails with another failure  | stopped, for the next caller and after a reopen | `refused: died`, the next caller is served, also after a reopen |
| Dies of a bug               | stopped, the same                               | `refused: died`, the same                                       |

[`seen.json`](./seen.json) is written by the run.

**Against my guess.** Right on each point. I had named the way I could be wrong: the rule might look at defects
alone. It does not.

**What it leaves open.** The sender of the undeclared failure hears `refused: died`, the same words as for a bug.
After a person replays it, the old id still says so ([`../replayed/`](../replayed/REPORT.md)).

**What this cannot tell us.** One program on three kernel copies. A question that fails in an undeclared way was
not run here: the worker's report says it hurts nobody else. A library's watcher that fails was not run.
