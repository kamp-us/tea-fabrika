# Ordinary steps for the Tracker experiment

Run this from the repository root with Node.js 26.

```sh
node kalfa/program/prototype/flow-run/calls/ordinary/check.ts
node kalfa/program/prototype/flow-run/calls/endings/recovery.mjs --ordinary
```

The existing compiler checks these examples with ordinary program declarations.
The only project name is `github`, where the caller already uses it. There is no
Tracker service declaration or special request syntax.

| File                                           | What it checks                                                                     | Edges |
| ---------------------------------------------- | ---------------------------------------------------------------------------------- | ----: |
| [read_ticket.fab](read_ticket.fab)             | Read ticket history, then make a brief. The caller gets a brief or a reason.       |     3 |
| [land.fab](land.fab)                           | Read, write, push, check, review and deliver, with the existing caps and question. |    16 |
| [tracker.fab](tracker.fab)                     | Apply pending updates to issues and record success or failure.                     |     3 |
| [build.fab](build.fab)                         | Reusable builder with a fix input and ordinary pushed or stuck events.             |    10 |
| [land_with_builder.fab](land_with_builder.fab) | Use the nested builder in landing.                                                 |    12 |
| [try_once.fab](try_once.fab)                   | Use the same nested builder for one check.                                         |     5 |

All six examples compile without named calls. Removing the missing-ticket route
fails the first check. So does leaving the pending update out of a failure.
When two updates fail for the same reason, the log still needs to know which
one failed. Field checking can require an update. It cannot prove that the
program returned the right one.

The second command uses the [same two SQLite databases and 33 cases](../endings/recovery.mjs)
as the earlier trial. It adds a route for an unanswered reader to make that
exit visible. Run the command again without `--ordinary` to compare. In both
cases a second saved ending loses, duplicate deliveries repeat no accepted
action, and a write interrupted before commit leaves no answer. Reopening
databases tests the stored records. It does not simulate every kind of crash.

Program names and fields are examples. The tests do not run GitHub, execute
the saved actions, establish which fix caused a push, or choose how to retry
a delayed update after a ticket reopens.
