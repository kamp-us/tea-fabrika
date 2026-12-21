# The Fabrika pack, one job per name

[Ticket 7](https://github.com/kamp-us/tea-fabrika/issues/3793) needs a Help link. Start with the smallest job that can satisfy the caller.

| What the caller wants           | What they use                                 | What can happen                                                               |
| ------------------------------- | --------------------------------------------- | ----------------------------------------------------------------------------- |
| Read what is already on file    | `from /packs/fabrika/tickets use read_ticket` | Local read, even while sync is down                                           |
| Check a supplied brief          | `from /packs/fabrika/work use plan`           | `check` is free. The caller can stop at `needs_plan`.                         |
| Get a usable plan on the ticket | `from /packs/fabrika use plan`                | Can pay a planner and publish a plan                                          |
| Make a checked edit             | `from /packs/fabrika use build`               | Requires a plan. Can pay a builder and request a push.                        |
| Find or run checks              | `from /packs/fabrika use ci`                  | `observe` reads. `check` can spend CI capacity. Neither pays an agent.        |
| Get this ticket merged          | `from /packs/fabrika use land`                | Can assign, plan, edit, push, check, review, request fixes and queue delivery |

This is the [adopted first-run inventory](https://github.com/kamp-us/tea-fabrika/issues/3793#issuecomment-7901169635).
The [scripts](../../../../.kalfa/packs/fabrika) run in the [rehearsal](README.md).
Open [edit](../../../../.kalfa/packs/fabrika/work/edit.fab.ts), [verify](../../../../.kalfa/packs/fabrika/work/verify.fab.ts),
[push](../../../../.kalfa/packs/fabrika/work/push.fab.ts) and [ci](../../../../.kalfa/packs/fabrika/ci.fab.ts) for their typed
declarations and implementations. The [catalog](catalog.mjs) reads their declarations and stands in for the other native
entries. The real program package still has its earlier API.

Mount [the reviewed project tree](https://github.com/kamp-us/tea-fabrika/issues/3793#issuecomment-7899244881)
once at `/packs`. In this list all names start at `/packs/fabrika`. Each room supplies its direct entries.
Callers can import nested rooms under ordinary permissions. `work` is a room like any other.
A name can be public without giving every caller permission to run it. A helper that nobody calls from a script stays in its module.

## Nine scripts, 180 lines

| File                                                                                | Takes                                                                              | Gives back                                        | Choice it makes                                                     |
| ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------- |
| [land.fab](../../../../.kalfa/packs/fabrika/land.fab)                               | ticket, planner, builder, reviewer, optional reviewMaxAge. Accepts answer and fix. | done with the merged commit, or stopped           | Owns retries, human questions about repairs and the final answer    |
| [plan.fab](../../../../.kalfa/packs/fabrika/plan.fab)                               | ticket, by. Accepts answer.                                                        | ready with the plan, or stopped                   | Reserve, check and request preparation at most once                 |
| [build.fab](../../../../.kalfa/packs/fabrika/build.fab)                             | ticket, by, optional reviewMaxAge. Accepts fix.                                    | pushed with the commit, or stuck with a reason    | Require a fitting plan. Keep the builder available for another fix. |
| [sync_tickets.fab](../../../../.kalfa/packs/fabrika/sync_tickets.fab)               | a running provider supplied with `with`                                            | Ongoing sync                                      | Route pending updates, receipts, failures and answer candidates     |
| [work/pickup.fab](../../../../.kalfa/packs/fabrika/work/pickup.fab)                 | ticket                                                                             | held with the brief, or blocked with a reason     | Read once, then reserve the work for the owning job                 |
| [work/plan.fab](../../../../.kalfa/packs/fabrika/work/plan.fab)                     | ticket, by. Accepts check, prepare and answer.                                     | needs_plan, ready with brief and plan, or stopped | Forward a real question. Leave the decision to pay with the caller. |
| [work/prepare_change.fab](../../../../.kalfa/packs/fabrika/work/prepare_change.fab) | ticket, by. Accepts answer.                                                        | ready, open, delivering or stopped                | Pick up existing work before considering a new plan                 |
| [work/build_change.fab](../../../../.kalfa/packs/fabrika/work/build_change.fab)     | ticket, by, reviewMaxAge. Accepts write and fix.                                   | pushed or stuck                                   | Verify every edit before requesting publication                     |
| [work/finish_change.fab](../../../../.kalfa/packs/fabrika/work/finish_change.fab)   | by, reviewMaxAge. Accepts observe, check and follow.                               | failed, changes, merge_failed, landed or stopped  | Run missing checks, review the patch set and follow delivery        |

Pass named arguments when starting a program. An input acts on a running process. An ordinary event keeps that process alive.
An ending such as `ready!` closes that step. The outer job keeps its ticket reservation until its own end.
The flow records each accepted input, chosen connection, step version, question, counter and ending.
A committed delivery keeps its destination through recovery.

Direct `build` emits `pushed` and remains available for a fix. The job still holds its reservation. End it
before using `land` to pick up that change. See the [handoff and concurrent assignment tests](lab.test.mjs).

## The work behind those scripts

Each row below names a proposed TypeScript program. The owner of the record checks the claim before acting on it.
Refusal and unavailable evidence stay distinct from a normal negative answer. An unanswered request can wait.
A typed message alone cannot prove the work behind it.

| Program                    | Operation and result                                                                                          | State, access and cost                                                                                                                                                                           |
| -------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `work/reserve`             | `--work land`, take a brief. Return held, busy or failed.                                                     | Project keeps the holder and version per stable ticket and kind of work. Standalone and nested jobs contend for the same work.                                                                   |
| `work/read_change_request` | Read a brief. Return absent, open, queued, merged or closed.                                                  | Read Code hosting, Delivery and the writer's saved requests. Match the ticket, plan, exact patch set and current commit. Missing evidence holds the job.                                         |
| `work/plan_work`           | Check a brief, prepare it or accept an answer. Emit needs_plan, asks, ready or blocked.                       | Read the plan with the ticket. Only preparation can start the first paid planning turn. Record inputs, ordered parts, corrections and publication. Another turn needs its own approval to spend. |
| `work/check_plan`          | Check a brief. Return ready or blocked.                                                                       | Use the same validation with no agent, publication or payment power. The standalone builder needs only this much.                                                                                |
| `work/edit`                | Write from a checked brief and plan, or fix from notes. Emit edited with a worktree reference, or stuck.      | The Mac keeps the worktree. Check the accepted handoff, grant and budget before a paid builder turn. Refuse an early fix permanently for that send.                                              |
| `work/verify`              | Check a worktree. Emit verified with a checked reference, or failed.                                          | Bind the check result to the exact edit, parent, worktree contents and job. The rehearsal models the result.                                                                                     |
| `work/push`                | Submit a checked reference. Emit pushed or stuck.                                                             | Ask the sole branch writer to publish. Verify its receipt against the actual edit and turn before emitting.                                                                                      |
| `changerequest`            | Propose a base and commits, or push further commits. Report patch sets, reviews, moves, closure and merge.    | One lasting writer per change request. Only this program changes its granted branch. The rehearsal models its records inside push.                                                               |
| `listener`                 | Watch a repository with a minimum refresh interval and a catch-up schedule. Supply current facts and changes. | One shared process per repository. Save the last successful read for each watch. A notification wakes a read. Duplicates and silence prove nothing.                                              |
| `ci`                       | Observe or check a commit. Emit passed, failed or canceled. Only observation can say unchecked.               | Keep input ID, build ID, actual commit, required jobs, rules and verdict. Recover the original build after a lost reply.                                                                         |
| `review`                   | Check a commit. Emit approved, changes with notes, or stuck.                                                  | Verify the exact passing build, plan and patch set. Reuse a matching independent verdict or pay a reviewer. A bot check cannot provide a required human approval.                                |
| `deliver`                  | Accept ready or observe an existing delivery. Report landed, failed, replaced or withdrawn.                   | Verify current approvals and checks before queueing. Withdraw on stop while queued. Recover a lost reply against the queue and actual merged commit.                                             |

Use the [branch writer](https://github.com/kamp-us/tea-fabrika/issues/3481#issuecomment-7473966737),
[change request](https://github.com/kamp-us/tea-fabrika/issues/3512#issuecomment-7729177149),
[CI](https://github.com/kamp-us/tea-fabrika/issues/3513#issuecomment-7725182435) and
[Delivery](https://github.com/kamp-us/tea-fabrika/issues/3514#issuecomment-7726180681) rules.
The branch writer is a separate lasting process in the design. A second writer in a build handler would defeat recovery.
A grant names the program, for example `/packs/fabrika/deliver`. Calling the step `merger` has no effect on its grant.

## Ticket operations

[Tracker](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7864097813) owns the rules and the local history.
These are the proposed calls under `tickets/`. Only reading, assignment if empty and the sync connections have local stand-ins here.
A mutation saves the checked sender, expected version, change, result and pending update together.
A refused change leaves the revision alone. Retrying the exact authorized request recovers the same result.

| Program            | Input                                                   | Result and saved fact                                                                                           |
| ------------------ | ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `file_ticket`      | Title, body and initial criteria                        | New project number, revision and pending publication                                                            |
| `import_ticket`    | Outside reference                                       | New or existing link between the stable outside identity and project ticket                                     |
| `read_ticket`      | Ticket number                                           | Found with brief and any recorded plan, or confirmed missing. No write.                                         |
| `assign_ticket`    | Ticket, expected assignment and new assignee            | Assigned or changed. The landing call uses `if_empty` and keeps an existing assignee.                           |
| `unassign_ticket`  | Ticket and expected assignment                          | Unassigned or changed, with revision                                                                            |
| `show_question`    | Open question, approved wording and answer instructions | Recorded question link and pending publication, including relevant cost                                         |
| `check_answer`     | Candidate, actual sender, question and source message   | Verify the allowed value, current work, timing and access. The flow saves the first valid reply with its input. |
| `record_evidence`  | Criterion, wording version, opening and evidence        | Verify kind, subject and source. Return remaining work or the ticket's close.                                   |
| `drop_criterion`   | Criterion, opening and reason                           | Authorized drop. Apply the same completion rule.                                                                |
| `reopen_criterion` | Criterion, opening and reason                           | A new opening. Keep prior evidence in history.                                                                  |

For landing, `assign_ticket.if_empty` expects an unchanged empty field and assigns the starter.
Return `assigned` with the updated brief. On a concurrent change, read the new assignment. Keep the assignee
and return `kept` with the current brief. A stale empty field or rejected request gives `failed`.
An unknown outcome waits. Tracker's general assignment operation still reports `assigned`, `changed` or `rejected`.

An opening is one attempt to satisfy a criterion. Reopening the same words makes a new opening.
Only a ticket with at least one criterion and all criteria met or explicitly dropped is complete.
A project flow can feed a verified merge into `record_evidence` for that opening. A separate screenshot can still be due.
Leave ticket closure out of `land`.

### One provider per sync process

[Project startup](../../../../.kalfa/etc/start.fab) starts `tickets/providers/local` as `@board`.
For the deployed project, keep the existing sync import and replace the local provider import and startup line.

```fab
from /packs/fabrika/tickets/providers use github
summon github --repo kamp-us/tea-fabrika as board
summon sync_tickets with { provider: @board } as tracker
```

- `tickets/pending_updates` reads saved obligations and emits pending updates, including after a restart.
- `tickets/providers/local` and `tickets/providers/github` apply one update, report synced or failed, and forward answer candidates.
  Provider details end here. The host supplies credentials and services.
- `tickets/sync_log` confirms only the exact pending effect and records failure. Unknown outcomes stay pending.
- `tickets/check_answer` handles a candidate. An ordinary edit or comment cannot answer a flow question.

Stopping sync leaves its [borrowed provider](https://github.com/kamp-us/tea-fabrika/issues/3793#issuecomment-7900057243)
running. A bad explicit binding fails. For incoming edits, compare the last agreed version and both current values, then use the
same checked ticket operations. Ask once for a genuine conflict. The trial covers outgoing routes and answer forwarding only.

## What stays outside

- The project owns [start](../../../../.kalfa/etc/start.fab), the proposed `/etc/config`, [try_once](../../../../.kalfa/etc/try_once.fab)
  and [check_after_land](../../../../.kalfa/etc/check_after_land.fab). The last two are examples.
- The OS mounts rooms and supplies root, the runner, the Ledger and the shell. Inspection belongs to `/bin`.
- [Tracker](../../../tracker/GLOSSARY.md), [Code hosting](../../../codehost/src/index.ts), [CI](../../../ci/src/index.ts),
  [Delivery](../../../delivery/GLOSSARY.md) and [Git](../../../git/README.md) supply the domain terms.
  Tracker and Delivery have glossaries here. Their real implementations still need building.
  Turning saved history into a brief is a pure function inside `read_ticket`. Expose it only if another script needs to transform
  supplied history independently. There is no extra `tracker`, `read_plan`, `ticket_provider` or Git program in this proposal.

The [plan](PLAN.md) says how to test these boundaries with the actual runner. This list cannot prove that a handler
delivers the result it promises, that a service is available or that a person has access.
