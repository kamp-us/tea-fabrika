# One question, two places to answer

These two drafts try the [flow question](https://github.com/kamp-us/tea-fabrika/blob/main/.kalfa/decisions/0139-only-a-question-waits-for-a-person-a-notice-a-refusal-and-an-ended-step-never-do.md)
in place of the separate choice step in the [first experiment](../README.md). The old demo stays as it ran.
The programs live in the brain for this example. The window keeps the draft until Enter. The hands run the agent.
Tracker can show a waiting question on its ticket and report a reply. The flow owns the question and accepts an
answer through one of its own inputs.

| Script | What asks | What a person sends to the flow |
| --- | --- | --- |
| [land.fab](./land.fab) | Two automatic fixes are used up. A third request for changes reaches `then -> ?`. | `@t7 fix --notes "change the flag"` |
| [meteor.fab](./meteor.fab) | The cameras agree. The event with the two views, judge, price and deadline goes straight to `-> ?`. | `@night pick --side east` |

Example starts in a room that holds the drafts, after the people and agents are available there.

```text
from . use land, meteor
land --ticket 7 --builder @forge --reviewer @scout as t7
meteor --ticket 42 --judge @noor as night
```

The lines in the table show the short form for one open question. An answer has to identify the exact question.
The program name, step name and input are separate. Both scripts start `close` as `closer`. The merge and the
print receipt each give their own reason to call `@closer.close`. The public names and the exact spelling of
`inputs` are proposals. Both drafts follow [the fabsh language page](https://github.com/kamp-us/tea-fabrika/blob/main/.kalfa/guidelines/programs/fabsh.md)
for imports and inputs. The page's example ends at a merge. This draft also tries closing the ticket.
[The folder tree ruling](https://github.com/kamp-us/tea-fabrika/issues/3571#issuecomment-7691006706)
puts imports on their own lines. [Decision 0150](https://github.com/kamp-us/tea-fabrika/blob/main/.kalfa/decisions/0150-a-name-carries-at-wherever-it-is-used-and-is-bare-only-where-it-is-made.md)
marks an existing actor with `@`.

## What ran

From this folder, run `node replay.mjs` after installing the workspace dependencies. The two parts are independent.

1. The earlier checker accepted both sets of imports and edges after quoting the paths for
   its parser. The old runner matches answers by the destination step. It settled the question in land, where the
   capped arrow remembers the builder. In meteor the direct question has no destination. Both picks reached the
   same step and the question stayed open. The [prototype decision](https://github.com/kamp-us/tea-fabrika/issues/3573#issuecomment-7691007060)
   already replaced that rule. An answer names its question.
2. Two simulated replies raced on the real memory Ledger. Each tried to append at the revision where the same
   question opened. We tried each order. One pick was saved each time. A late reply to q42 left q43 open.
   An exact retry returned the first placement. A changed pick under the same id was refused.

## A close that comes back after a reopen

Run `node reopen.mjs` here. This separate check uses the SQLite Ledger and a scratch file that the program removes.
It closes and opens the database between the first close and a simulated reopen. There is no GitHub request or
Tracker implementation. The entries stand in for decisions that passed the project's checks.

1. The first close gets revision 2, but its caller loses the reply. A reopen gets revision 3.
2. Repeating the original close returns revision 2. The ticket's latest entry is still the reopen.
3. A new id with the old revision fails. The old id with a different commit fails too.
4. Giving that old work a new id **and** the latest revision records a new close at revision 4.
   The Ledger sees a fresh write. Only Tracker knows the work belonged to the earlier opening.

This shows why a receipt for an earlier close cannot tell the caller if the ticket is closed now. It cannot tell
whether an edit on GitHub happened before or after the change on the Ledger.

## Limits

The second part assumes a checked sender and the right question id. It exercises storage alone. The first part
supplies events by hand with a stand-in declaration for the observatory. There is no live pack loading, GitHub
delivery, checkout, scheduled expiry or charge. Deciding what to show if someone answers during typing is on
[shared flow controls](https://github.com/kamp-us/tea-fabrika/issues/3636). A Ledger check can guard our own
decisions. A person editing an issue directly on GitHub can still race an issue update.
