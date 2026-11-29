---
name: sev
description: How the lead acts when CI is the emergency, at one of two levels. Use when the owner says "sev0" or "sev 0" (only he calls one, and an agent never opens a sev0 by itself), and while a sev1 is on, which is any open GitHub issue labeled `ci-scheduled`. `/sev 0` opens a sev0; `/sev 1` or `/sev` reads the level now.
---

# sev

A sev is CI as the emergency, at one of two levels. A sev0 is the owner's call: nothing lands, so
CI freezes and the fixes land one at a time. A sev1 is on by itself while one of two checks has its
issue open: changes still land, and a fix goes ahead by admin merge, one at a time. The lead is the incident
commander at both levels. Each situation has its own runbook, below; the script does what code can;
this page holds the judgment.

```text
none --(full run red, or a speed number over goal: its issue opens)--> sev1
sev1 --(that issue closes)--> none
none or sev1 --(the owner says sev0: open 0)--> sev0
sev0 --(every fix merged, or the owner calls it off: close)--> sev1 if an issue is open, else none
```

| | sev0 | sev1 |
|---|---|---|
| What is broken | Nothing can land, or every run makes it worse | Changes land, but the full run is red or a speed number is over its goal |
| Merge line | Stopped; the owner empties the queue | Runs as normal |
| CI runs | All canceled, except the allowed branches', the merge queue's, main's `check` run and a `survivors` run started on main | All run |
| How a fix lands | One at a time, by admin merge, on current main | One at a time, by admin merge, on current main; every other change stays on the merge line |
| Other work | Stops; every agent saves and waits | Keeps going |
| Who calls it | Only the owner | Nobody: the full run or the daily speed check opens its issue |
| Ends when | Every fix has merged, or the owner calls it off; it then becomes a sev1 or ends | That issue closes, which the same check does when it is green or inside the goal again |

The sev0 rule is; the two levels are; where each rule changed, 0611 says.
Below a sev1 there is no level: a slow or odd run is a ticket, and a flaky test is fixed the day it
is seen.

The cost of a sev1 with no caller: the two checks must stay worth trusting. A false alarm puts us in
a sev1, so a check that cries wolf is itself a fix that goes first.

## The runbooks

Open the one for what happened. Each has a trigger, roles, steps, an exit and comms.

- [Main is red](../../../.kalfa/runbooks/sev-main-is-red.md): a sev1, "Scheduled CI is red on main", or main looks red with no issue.
- A sev1 "CI speed: a stage is over its goal" has no runbook yet; one is written after the first speed sev1 is worked and written up.
- [Nothing lands](../../../.kalfa/runbooks/sev-nothing-lands.md): a sev0, on the owner's word.
- [A fix is red](../../../.kalfa/runbooks/sev-a-fix-is-red.md): a fix's `ci-required` or its review comes back red.
- [Two fixes at once](../../../.kalfa/runbooks/sev-two-fixes-at-once.md): a second fix is ready while one lands.
- [Main goes red in a freeze](../../../.kalfa/runbooks/sev-main-red-in-a-freeze.md): a sev0, main's own check goes red.
- [The rate limit runs out](../../../.kalfa/runbooks/sev-rate-limit-runs-out.md): GitHub's limit for the login reaches 0.
- [Close and walk](../../../.kalfa/runbooks/sev-close-and-walk.md): every fix merged, the owner calls it off, or the issue closed.

`pnpm lint` checks that each runbook has its parts and that this list links every one
(`records check runbook`).

## Judgment

- **A fix makes CI land again, faster, cheaper or green;** a feature almost done is not one.
- **A full run's word is its verdict.** A red full run ends `failure`. `cancelled` means a person, the freeze or a
  leg's limit stopped it, so read its report job's line first. On 2026-11-15 a red full run read as cut off, and its
  pull request merged with two red laws.
- **A narrowed proof bar is the lead's to sign** when it keeps every law and files the dropped cause as a ticket. A
  loosened or removed law goes to the owner.

## When unsure which level

- Only the owner raises to sev0. When it looks like one, tell him in one line that a sev0 may fit,
  and why. Do not argue the level while it is on; that goes in the write-up after (PagerDuty says
  the same: https://docs.pagerduty.com/ops-guides/incident-response-guide/severity-levels). An agent,
  a reviewer, a red main or a cost you measured is never a sev0 by itself.
- **It looks like a sev1, but no issue is open:** the first steps of
  [Main is red](../../../.kalfa/runbooks/sev-main-is-red.md) start the full run so the check opens its own
  issue. Never open, close or label a `ci-scheduled` issue by hand.
- **Moving up:** when nothing can land, or each run makes it worse, tell the owner a sev0 may fit.

## Many agents at once

A sev often runs agents in several places at once: the lead's machine, cloud sessions, another
tool's sessions. What kept the work moving on 2026-11-17, and what slowed it:

- **The critical-path fix runs on the lead's machine,** with the lead's own step agents, and the lead
  makes its judgment calls on the spot. On 2026-11-17 a cloud child spent an hour on one fix's
  tests; a laptop agent finished the rest in 15 minutes.
- **Owners stay fixed until their work lands.** Three handovers in one evening cost about an hour of
  stopping, pushing, receipts and restarts. A new owner only takes work nobody holds.
- **GitHub is the coordination layer.** A pull request is its own report: draft is working, ready
  is reviewed, its checks are its progress. The lead watches pull request state, not messages; a
  message is only for a decision, a conflict an agent cannot resolve, or the owner's yes. A
  coordinator that relays status adds a wait to every question; it fills slots and keeps one
  writer per file instead.
- **No agent waits on CI or on a reply.** It keeps building, reviews, and arms its own pull request
  when the checks are green. In a sev, merges are serialized: a fix owner marks its pull request
  ready and sends the incident commander one line, `ready <pr> <full head sha>`, and the commander
  admin-merges each in order, never two at once. Only what needs the owner's own GitHub login waits
  ([what only the owner can do](#what-only-the-owner-can-do-from-a-cloud-session)).
- **No native stacks**. Each layer is a plain pull request and lands on its own, bottom
  first: through the queue on a normal day, by admin merge in a sev0. On 2026-11-18 a three-layer
  stack waited because the old stack command needed every layer in one merge while the queue built two
  entries at once. Children stay current by merging their parent's head in, never by a rebase.
- **Lead tooling and CI fixes take the fast track:** no plan step, one builder, one review.
- **Proof comes from the automatic changed and related CI.** A hand-started proof run that the
  automatic CI already covers takes shared slots from every other pull request.
- **The code-quality sweeps count as sev work:** lint rules, Effect checks, mock and exam sweeps. Bad
  code on main poisons every later agent's context. A sweep with a fix command is one pull request per
  rule on [the mechanical branch](../lead/SKILL.md#the-mechanical-branch), not one per folder.

## The write-up

When a sev0 or a sev1 ends, write one short write-up the same day. It holds: what broke;
each level and when it started and ended; each fix with its pull request; what it cost (runner
minutes, hours of stopped work, agent dollars); and what we learned, including any doubt about the
level. For a sev0, paste the summary `close` prints.

## The commands

Run them from any checkout, on a laptop or in a cloud session, with `gh api` as the GitHub login.
Every call is GitHub's REST API, since a cloud session's GitHub proxy refuses GraphQL. They share one
log, kept on the one open GitHub issue labeled `sev-log` (`SEV_LOG_ISSUE=<number>` picks one by
number): a comment per command, and a comment per cancel loop that the loop edits each beat. So a sev
outlives the container or laptop it began in, and any session reads it, writes it, or takes over its
loop. The log keeps each sev0's open, fixes, cancels and close, and a sev1's named fix; the open
`ci-scheduled` issues are the record of the level itself. The first write makes the issue when none
is open; a closed one is refused, never replaced, so do not close it. Only comments whose author GitHub calls the
repo's `OWNER`, a `MEMBER` of its organization or a `COLLABORATOR` are read, so a stranger's comment opens,
closes or allows nothing. The runbooks say when each command runs.

```sh
S=.agents/skills/sev/scripts/sev.ts
node $S status                                   # the level now, since when, why, a sev1's named fix, a sev0 loop's last heartbeat
node $S open 0 --reason "..." --allow <branch>   # a sev0, on the owner's call; in the background
node $S next <branch>                            # REPLACES the allow list with this one fix; it prints each branch it dropped
node $S allow <branch>                           # ADDS one branch to the list, keeping the rest
node $S fix <branch>                             # a sev1's one fix landing now; --drop lets it go
node $S close --by lead                          # every fix merged; --by owner when he called it off
node $S loop                                     # the cancel loop again, from any session; the loop before it ends on its next read
node $S land <pr> <sha>                          # the admin merge of a sev: refuses until every check holds, then merges and logs it
```

- **`next` replaces, `allow` adds.** An `allow` before a `next` is dropped by it: run `allow` again
  for any branch `next` printed as dropped that must keep its runs. The allow list holds only fix
  branches, allowed while they are built, and pull requests ready to land; never a lane that is not a fix
  and still building. Tell a lane "hold" or
  "go" only after the allow-list command has run and printed its line.
- **An admin merge is `node $S land <pr> <sha>`, never `gh api ... /merge` by hand.** Only the
  commander runs it, at the `<sha>` the fix owner's `ready <pr> <sha>` line names. It refuses, naming
  each reason, unless: the pull request is open at `<sha>`; the head is 0 commits behind main, read at
  the moment of the merge (on 2026-11-28 pull request 2508 said ready one minute before 2486 merged and
  changed the same file); `ci-required` and `changes` are a success at `<sha>`, and `select` and `typecheck`
  a success or skipped (a docs-only change runs no typecheck, and `ci-required` folds in whether each was
  needed); the newest review comment that names `<sha>` and ends with an `answer:` line answers done, so a
  send-back after a done wins (a pull request of decisions, docs and field notes alone needs no review: it
  lands at once); the branch is on the sev0's allow list or is the sev1's named fix; and no other land is in
  flight (one younger than 15 minutes with no end). Then it writes `landing`, admin-merges over REST
  pinned to `<sha>`, and writes `landed` with the merge commit, or `unlanded` with GitHub's reason; a merge
  whose answer is lost is read back from the pull request, so a real merge is never logged as none. Two
  lands that race both write `landing`, and the first in the log wins. The leak grep is gone (decision 0097).
- **The loop is safe to start again from anywhere.** The newest loop wins: a loop that reads a
  newer loop's start in the log ends at once, so a loop in a container that went away never cancels
  beside the new one. `status` prints the loop's last heartbeat, and the loop beats while it waits out a
  rate limit. Silent for more than three of its own beats (its start line names its beat), it is read as dead, and `node $S loop` in any session takes over. Start it in the background, since it
  runs until the close.
- **Run each command bare from the repo root.** A chain such as `cd <dir> && gh api ...` misses the
  repo's allow rules for `gh api` and `node`, and asks a person each time.
- `SEV_SECONDS` sets the beat, 20 seconds by default; `close` waits three beats for the loop. A read
  of the log issue is kept 10 seconds and asks only for comments changed since the last read, so a
  close, `next` or `allow` from another session counts within about 10 seconds. A 20-second beat
  costs about nine REST calls: five run lists, two log reads, the heartbeat edit and one edit per line
  the loop wrote; a cancel is one more. That is under 2,000 an hour, of a limit shared by every agent on
  the login. A command reads the log anew before it writes.
- **A log read that fails does not stop the loop.** It writes one `failed` line with `call: "log"` and
  goes on with the last log it read until GitHub answers; it asks again 10 seconds after each failure.
  Only a log that reads closed, or a newer loop, ends it. A loop started while the log cannot be read
  asks again each beat.
- **A line that does not follow is set aside, never a reason to refuse.** Two sessions that close at
  once both write a close; `status` names the second as set aside, and every command goes on. Lines
  are ordered on GitHub's clock, so a machine whose clock is off cannot reorder them.
- The script never reruns a run, and it only reads `ci-scheduled` issues.
- `GH_REPO=<owner>/<name>` names the repo when the checkout's origin is not a github.com URL.

## What only the owner can do from a cloud session

A cloud session reaches GitHub through a proxy that lets `gh api` REST through and refuses the rest.
Measured on 2026-11-28 and 2026-11-29 (Pacific), these need the owner, from the owner's own machine or the
GitHub site:

- **See and empty the merge queue.** It exists only in GraphQL, which the proxy refuses with HTTP 403.
  In a sev0 the commander asks the owner to empty it, and names what is queued when it can tell from
  the pull requests' own state.
- **Read or set an Actions variable,** such as `CI_CONFIG`. The proxy refuses `actions/variables` with
  HTTP 403, "Access to this GitHub Actions path is not permitted through this proxy", and reconnecting
  GitHub does not change it.
- **Write a check run or a check suite.** The proxy refuses every write under `check-runs` and
  `check-suites`.
- **Remove an old native stack** (`gh stack unstack`), which asks GraphQL.

`gh pr ...` and `gh issue ...` ask GraphQL too, so a session uses their REST routes
(`repos/<owner>/<name>/pulls`, `.../issues`). The proxy has its own routes for what GraphQL alone does:
`gh api -X POST repos/<owner>/<name>/pulls/<n>/ccr/ready_for_review` marks a pull request ready, and
`.../pulls/<n>/ccr/auto_merge` (PUT or DELETE) turns merge when ready on or off.

What does work from a cloud session, measured the same nights: `gh run list`, listing and cancelling
runs, starting a workflow (`actions/workflows/<file>/dispatches`), reading a job's log
(`actions/jobs/<id>/logs`), reading the rate limit, reading check runs, and issues and comments over
REST. The admin merge call
above reaches GitHub through the proxy (a call on an old, already merged pull request got GitHub's own answer), but
no session has yet landed an open pull request that way. The first sev to do it says here whether it worked.
