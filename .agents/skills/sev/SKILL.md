---
name: sev
description: How the lead acts when CI is the emergency, at one of two levels. Use when the owner says "sev0" or "sev 0" (only he calls one, and an agent never opens a sev0 by itself), and while a sev1 is on, which is any open GitHub issue labeled `ci-scheduled`. `/sev 0` opens a sev0; `/sev 1` or `/sev` reads the level now.
---

# sev

A sev is CI as the emergency, at one of two levels. A sev0 is the owner's call: nothing lands, so CI freezes and
the fixes land one at a time. A sev1 is on by itself while a `ci-scheduled` issue is open: changes still land, and
one named fix at a time goes ahead by admin merge. The lead is the incident commander at both levels. The script
does what code can; each runbook holds one situation; this page holds the judgment.

```text
none --(full run red, or a speed number over goal: its issue opens)--> sev1
sev1 --(that issue closes)--> none
none or sev1 --(the owner says sev0: open 0)--> sev0
sev0 --(every fix merged, or the owner calls it off: close)--> sev1 if an issue is open, else none
```

| | sev0 | sev1 |
|---|---|---|
| What is broken | Nothing can land, or every run makes it worse | The full run is red, or a speed number is over its goal |
| CI runs | All canceled but the allowed branches', the queue's, main's `check` and a `survivors` run on main | All run |
| How a fix lands | One at a time, by `sev.ts land` | One at a time, by `sev.ts land`; the rest uses the queue |
| Other work | Stops; every agent saves and waits | Keeps going |
| Who calls it | Only the owner | The full run or the daily speed check opens its issue |

Below a sev1 there is no level: a slow or odd run is a ticket, and a flaky test is fixed the day it is seen. A check
that cries wolf puts us in a sev1, so fixing it goes first.

## The runbooks

- [Main is red](../../../.kalfa/runbooks/sev-main-is-red.md): a sev1, "Scheduled CI is red on main", or main looks red with no issue.
- A sev1 "CI speed: a stage is over its goal" has no runbook yet; write one after the first is worked.
- [Nothing lands](../../../.kalfa/runbooks/sev-nothing-lands.md): a sev0, on the owner's word.
- [A fix is red](../../../.kalfa/runbooks/sev-a-fix-is-red.md): a fix's `ci-required` or its review comes back red.
- [Two fixes at once](../../../.kalfa/runbooks/sev-two-fixes-at-once.md): a second fix is ready while one lands.
- [Main goes red in a freeze](../../../.kalfa/runbooks/sev-main-red-in-a-freeze.md): a sev0, main's own check goes red.
- [The rate limit runs out](../../../.kalfa/runbooks/sev-rate-limit-runs-out.md): GitHub's limit for the login reaches 0.
- [Close and walk](../../../.kalfa/runbooks/sev-close-and-walk.md): every fix merged, the owner calls it off, or the issue closed.

## Judgment

- **A fix makes CI land again, faster, cheaper or green.** A feature almost done is not one.
- **A full run's word is its verdict:** red ends `failure`; `cancelled` means something stopped it, so read its
  report job first.
- **A narrowed proof bar is the lead's to sign** when it keeps every law and tickets the dropped cause. A loosened or
  removed law goes to the owner.
- **Only the owner raises to sev0.** When nothing can land, tell him in one line that a sev0 may fit, and why. Do
  not argue the level while it is on.
- **The critical-path fix runs where the commander can make its calls on the spot,** and a fix keeps one owner
  until it lands.
- **GitHub is the coordination layer.** A pull request's state is its report. A message is only for a decision, a
  conflict, the owner's yes, or a fix owner's `ready <pr> <full head sha>`.
- **No agent waits on CI or on a reply.** Merges in a sev are the commander's alone, one at a time.

## The commands

`sev.ts` speaks GitHub REST only and keeps one shared log on the open issue labeled `sev-log`, so any session on a
laptop or in the cloud can read the sev, write it, or take over its loop. Its header says the rest.

```sh
S=.agents/skills/sev/scripts/sev.ts
node $S status                                   # the level now, a sev1's named fix, the loop's last heartbeat
node $S open 0 --reason "..." --allow <branch>   # a sev0, on the owner's call; in the background
node $S next <branch>                            # REPLACES the allow list with this one fix
node $S allow <branch>                           # ADDS one branch to the list
node $S fix <branch>                             # a sev1's one fix landing now; --drop lets it go
node $S close --by lead                          # every fix merged; --by owner when he called it off
node $S loop                                     # take over the cancel loop from any session
node $S land <pr> <sha>                          # the sev's only merge: refuses until every check holds
```

The allow list holds only fix branches and pull requests ready to land. Tell a lane "hold" or "go" only after the
command ran and printed what it kept and dropped.

## What only the owner can do from a cloud session

The cloud's GitHub proxy refuses GraphQL and some REST paths, so these wait for the owner: see or empty the merge
queue, read or set an Actions variable such as `CI_CONFIG`, write a check run, and remove an old native stack. Ask
for each in one line, with what waits on it.

## The write-up

When a sev ends, write one short note the same day: what broke, each level with its start and end, each fix with its
pull request, what it cost (runner minutes, hours of stopped work, agent dollars), and what we learned. For a sev0,
paste the summary `close` prints.
