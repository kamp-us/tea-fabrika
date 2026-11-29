
# Plan: the frontier walker, tickets 2579, 2578 and 2577

Today's lead tooling (the skills, CI scripts and workflows), not `next/`. Every path below was read on `origin/main` at
`f1772a0`. One plan covers three tickets from the sev0 of 2026-11-28:

- https://github.com/kamp-us/tea-fabrika/issues/2579: each step goes to a fresh session, not one long chain lead.
- https://github.com/kamp-us/tea-fabrika/issues/2578: the commander waits on events, not timed model check-ins.
- https://github.com/kamp-us/tea-fabrika/issues/2577: someone notices a fix branch that has gone quiet.

```text
today:   one chain lead holds 7 tickets, 13 hours, $469; commander checks in every 10 to 30 minutes as a model turn
planned:
  to-tickets  -> tickets with native blocked_by edges (same package folder = an edge)
  owner adds label `walking` to the parent issue
  walker (a Claude cloud scheduled task, fresh session per fire, poke-only plus one fallback every 6 hours)
     -> frontier query (GitHub search: open, sub-issue of a walking parent, ready-for-agent, not blocked, no assignee)
     -> claims ONE ticket, becomes its lead, runs plan / laws and build / review as subagents
     -> between steps: subscribe_pr_activity on its own PR, end the turn (no in-turn wait, no timed check-in)
     -> PR lands -> ticket closes -> lead fires the walker trigger -> session ends
  quiet check (GitHub Actions, every 30 minutes, no model)
     -> a PR or claimed ticket with no push, review or member comment for 60 minutes gets one comment
     -> that comment is a PR event, so it wakes the lead subscribed to it
```

## Doubts first

1. **GitHub search's `is:blocked` qualifier (lean 70%).** On 2026-11-29, `is:blocked` matched 0 of the 279 open
   `ready-for-agent` issues and `-is:blocked` matched all 279. Either no edge exists yet or the qualifier is not
   supported. Slice 1's first act settles it: plant one `blocked_by` edge on two test issues and read both counts. If
   it is not supported, the query reads `issue_dependencies_summary.blocked_by` per hit (one REST call each, the form
   `.kalfa/issue-tracker.md` already gives).
2. **One session per ticket, with steps as subagents, not one cloud session per step (lean 75%).** Ticket 2579 asks
   for a child session per step. Last night's cost came from one session living 13 hours over 7 tickets: each turn
   re-read a context that held every ticket. A per-ticket lead holds one ticket, and its step subagents already start
   fresh and return only a report. A session per step would also lose what decision 0096 keeps: a fix round resumes the
   same laws-and-build agent. What settles it: slice 3 measures the first walked ticket's cost with `get_session`
   against last night's per-ticket average.
3. **Does a comment from `github-actions[bot]` reach a session through `subscribe_pr_activity`? (lean 80%).** The
   tool says it delivers PR comments; it does not say whose. If bot comments are dropped, slice 4 adds the comment as
   a review comment instead, or the walker's fallback fire reads the `quiet` notes. Slice 4's first run settles it.
4. **The CI gate in place of the cancel loop (lean 70%).** It moves the sev0 freeze into CI itself. It is the biggest
   deletion, and also the riskiest, so it is the last slice and lands only after the current sev0 closes.

## What we can delete

Each custom piece in this area, why it exists (from git log and decisions), and the call.

| Piece | Why it exists | Call | Why |
| --- | --- | --- | --- |
| Chain lead (one lead session walking many tickets) | Nothing walks a set of tickets, so a lead took the chain (sev0 2026-11-28) | **Delete** | One fresh lead per ticket, picked by the walker. It was the $469 |
| Lead skill's "group tickets that touch the same files into one lane", "run one after the other", "plan every row as soon as its tier opens" | Kept two builds off the same files (lead skill, Who runs which step) | **Shrink** to data | to-tickets writes a `blocked_by` edge between tickets that share a package folder, so the frontier is already safe to run side by side |
| Commander's timed check-ins (every 10 to 30 minutes, a model turn each) | No wake signal existed (2578) | **Delete** | `subscribe_pr_activity` wakes on PR comments, reviews and CI; a background command wakes the session when it exits; one `send_later` fallback each hour |
| Ticket 2578's proposed watch script (about 50 lines) | The ticket's fix | **Do not build** | The two wake signals above already exist |
| Commander's "beat between sevs" (at least hourly) | Someone had to look at the full run, speed and flaky tests | **Delete** | The full run and the daily speed check already open a `ci-scheduled` issue. The walker takes `ci-scheduled` issues first, as tickets |
| Ticket 2577's `sev.ts status` change | The ticket's fix | **Do not build** | A sev-only check misses quiet work on a normal day. A no-model Actions check covers both (slice 4) |
| `Freeze.ts` cancel loop, `sev.ts loop`, its heartbeat, "newest loop wins", its 2-hour restart, about 2,000 REST calls an hour (sev SKILL.md) | A sev0 must stop every run but the fixes' (PR 2521 made it cloud-safe) | **Delete** in slice 5 | A first job in each PR workflow reads one issue and skips when a sev0 is open and the branch is not allowed. No loop to keep alive |
| `LogIssue.ts` loop comment that the loop edits each beat | The loop's log and heartbeat | **Shrink** in slice 5 | Goes with the loop. Command comments stay |
| `Incident.ts` (`open`, `next`, `allow`, `fix`, `close`) | The sev0 commands | **Keep, shrink** in slice 5 | The allow list moves into the sev0 issue's body, which the gate reads. `open` does one cancel sweep of runs already queued |
| `Land.ts` (`sev.ts land`) | In a sev0 the queue cannot land a fix, because CI itself is what broke (decision 0095 kept it) | **Keep** | No tool fits: the queue runs the broken check |
| `Level.ts`, `sev.ts status`, `AlertsGh.ts`, `Rest.ts`, `WorkflowRunsGh.ts` | Read the level; REST only | **Keep** | Small, used, cloud-safe. `status` does not grow |
| `worktree.ts`, `publish.ts`, `stepcommit.sh` | Make a branch, push, open a draft | **Keep** | Not orchestration |
| `gatequeue.ts` | The line for the one mutation box | **Keep** | Out of this area (mutation) |
| `flow/host.ts` | The old host step; its header says nothing calls it now | **Finding** | Only the plant catalog still uses it as a target. Its own ticket |
| chief-of-staff "each pull request is a lane" | Lanes were started by hand | **Shrink** | Points at the walker; the chief of staff starts nothing per ticket |

Net: about 1,500 lines of code and tests go, about 250 lines come in (one Actions check and its rule, one gate step,
skill prose).

## How others do it

- **GitHub itself is the queue.** Native issue dependencies and sub-issues (`.kalfa/issue-tracker.md`, Blocking and
  Frontier query) already define "unblocked". The frontier query in wayfinder and to-tickets is the same idea; we
  only run it on a schedule instead of by hand.
- **Erlang/OTP: a supervisor holds almost nothing.** It starts a fresh worker per job, the worker ends when the job
  ends, and the supervisor re-reads state instead of carrying it. The walker is a supervisor with no memory: each
  fire re-reads GitHub. (OTP design principles, supervisor behaviour; not fetched this session.)
- **Kubernetes jobs and GitHub Actions:** a job per unit of work, a `schedule` as the fallback, an event as the main
  trigger. The quiet check is a CronJob; the lead firing the walker on landing is the event.
- **Claude Code cloud:** `create_trigger` with `create_new_session_on_fire` starts a fresh session per fire; a
  trigger with no `cron_expression` is poke-only and fires only by `fire_trigger` (tool descriptions in this session).

## The shape

The walker is no code. It is one scheduled task and one section of the lead skill.

```text
Scheduled task (Claude cloud), sketch:
  name:     frontier walker
  fresh session per fire: yes
  schedule: every 6 hours as a fallback (one fire costs a short session; poke-only alone would stall the walk
            if a lead died before firing it)
  prompt:   "Use the lead skill with no ticket: walk the frontier."
```

The lead skill's new section, in prose, does this on each fire:

1. **Who is quiet.** Read open PRs that carry a quiet note (slice 4). For each whose lead session is gone
   (`get_session` is completed or failed), unassign its ticket so the frontier sees it again, and comment why.
2. **How many leads run.** Count open, assigned `ready-for-agent` tickets under walking parents. At the cap (2), end.
3. **Pick.** First an open `ci-scheduled` issue with no assignee, then the frontier:
   `is:issue is:open label:ready-for-agent no:assignee -is:blocked` on the sub-issues of each parent labeled
   `walking`, in the parent's sub-issue order. Empty: end the session.
4. **Claim.** Assign, then comment `claimed by <this session's URL>`. Re-read the comments: if an earlier claim
   comment from another session exists, unassign nothing, end. (Every cloud session shares one GitHub login, so the
   assignee alone cannot tell two sessions apart.)
5. **More room?** If the cap still has room and the frontier holds more, `fire_trigger` the walker once.
6. **Lead it** by the lead skill's steps, each step a subagent. Open the draft PR at the first commit and
   `subscribe_pr_activity` on it. Between events, end the turn.
7. **When it lands:** the ticket closes by `Closes #n`. Post the session's cost on the ticket (`get_session`),
   `fire_trigger` the walker, end.

The quiet rule is code (slice 4), a pure function with laws:

```ts
// .github/ci/quiet.mjs, sketch. No dependencies: node runs it with no install, like mutation-gate.mjs.
type Item = {
  readonly number: number
  readonly kind: "pull" | "claim"          // an open PR with `Closes #n`, or a claimed ticket with no PR yet
  readonly inQueue: boolean                // in the merge queue: GitHub is working, not quiet
  readonly checksRunning: boolean          // a check run in progress on the head
  readonly events: ReadonlyArray<{ at: string; by: "member" | "other"; quietNote: boolean }>
}
type Verdict = { readonly _tag: "Quiet"; readonly minutes: number } | { readonly _tag: "Busy" } | { readonly _tag: "Noted" }
export const verdict: (item: Item, now: string, limitMinutes: number) => Verdict
```

- The clock is the newest member event: a push, a review or a comment by `OWNER`, `MEMBER` or `COLLABORATOR`. A
  stranger's comment does not reset it.
- `Noted`: the newest member event is already a quiet note, so one note per quiet spell.
- `limitMinutes` is a setting (`QUIET_MINUTES` in the workflow's `env`, default 60), since it is a choice we may tune.

The CI gate (slice 5), in place of the cancel loop:

```text
check.yaml (and each workflow that runs on pull_request), first job `sev`:
  one REST read: the open issue labeled `sev0` by a member, if any
  no such issue                      -> run
  event is merge_group or push main  -> run
  branch is in the issue's allow list -> run
  else                               -> every later job is skipped (needs: sev, if: outputs.run)
```

## One value traced: last night's M6, walked the new way

1. M5's PR lands. Its ticket closes. M5's lead posts its cost on the ticket, fires the walker, and its session ends.
2. The walker fires in a fresh session. Step 1 finds nobody quiet. Step 2 counts 0 leads. Step 3: M6's only blocker
   (M5) is closed, so M6 is on the frontier.
3. The session claims M6 and becomes its lead. It runs the plan subagent, approves, runs the laws-and-build subagent,
   opens the draft PR, subscribes to it, and ends its turn while CI runs.
4. CI goes green: a PR event wakes the lead. It runs the review subagent, turns on auto-merge, ends its turn.
5. Say the review sends back and the build agent stalls. At 60 minutes with no push, review or member comment, the
   quiet check comments on the PR. The comment wakes the lead, which asks its build agent what blocks it. Last night
   this sat for about 5 hours with nobody asking.
6. The queue merges. Back to step 1, with M7.

## Generators

Inputs to `verdict` (slice 4):

- (a) newest member event older than the limit, no checks running, not in the queue
- (b) a member comment inside the limit, an older push
- (c) a stranger's comment inside the limit, the newest member event older than the limit
- (d) a check run in progress, every event old
- (e) in the merge queue, every event old
- (f) the newest member event is a quiet note
- (g) a claim with no PR, the claim comment older than the limit

Inputs to the sev gate (slice 5):

- (h) a `sev0` issue open, the branch in its allow list
- (i) a `sev0` issue open, the branch not in it
- (j) a `sev0` issue open, the event is `merge_group` or a push to main
- (k) no `sev0` issue
- (l) a `sev0` issue closed
- (m) an open `sev0` issue opened by a stranger

## Laws

| Law | Kind | Generator | Check | Plant |
| --- | --- | --- | --- | --- |
| Q1 an item whose newest member event is older than the limit, with nothing running, is `Quiet` with its minutes | test | fc.record: items over (a) (c) (g), 200 runs | `quiet.test.ts` | a `>=` where `>` belongs, so an item exactly at the limit flips: (a) red. Compare with the newest event of anyone: (c) red. Drop the claim kind: (g) red |
| Q2 a member event inside the limit makes it `Busy` | test | fc.record: items over (b), 200 runs | `quiet.test.ts` | read only pushes, not comments: (b) red |
| Q3 a check in progress or a queue entry makes it `Busy`, however old the events | test | fc.record: items over (d) (e), 200 runs | `quiet.test.ts` | delete the `checksRunning` read: (d) red. Delete the `inQueue` read: (e) red |
| Q4 a quiet note as the newest member event gives `Noted`, so one note per spell | test | fc.record: items over (f), 200 runs | `quiet.test.ts` | delete the `quietNote` read: (f) red, two notes |
| Q5 `quiet.yaml` runs on `schedule` and `workflow_dispatch` only, with `issues: write` and `pull-requests: write` and nothing else, and no install step | lint | lint | `.github/ci/workflow-lint/quiet.ts` | add `contents: write`, red. Add a pnpm install step, red |
| G1 the gate runs every job for (h), (j), (k), (l) and (m) | test | fc.record: issue state, author, event and branch over (h) (j) (k) (l) (m), 200 runs | `sev-gate.test.ts` | read the allow list as empty: (h) red. Skip when no issue is found: (k) red. Ignore the issue's state: (l) red. Ignore its author: (m) red. Gate `merge_group` too: (j) red |
| G2 the gate skips every later job for (i) | test | fc.record: over (i), 200 runs | `sev-gate.test.ts` | always run: (i) red |
| G3 each workflow that runs on `pull_request` has the `sev` job first and every other job `needs` it | lint | lint | `.github/ci/workflow-lint/sev-gate.ts` | remove `needs: sev` from one job, red |
| S1 the lead, sev, sev-commander, chief-of-staff and to-tickets skills still pass the skill check | lint | lint | `pnpm lint` (`skillscheck.sh`) | a broken link to a removed section, red |

Laws Q1 to Q4 run on every PR (plain vitest, no real GitHub). The real GitHub read is checked once by a hand run of
`quiet.yaml` after merge, not by a `.integration.` law: the rule is pure and the REST calls are the same ones
`mutation-gate.mjs` already makes.

## Files

| File | Owner | Product lines expected | Change |
| --- | --- | ---: | --- |
| `.agents/skills/lead/SKILL.md` | lead | docs | Slice 1: new "Walk the frontier" section (the 7 steps), "Wait by ending your turn"; delete the grouping and tier lines |
| `.agents/skills/to-tickets/SKILL.md` | lead | docs | Slice 1: tickets sharing a package folder get a `blocked_by` edge |
| `.kalfa/issue-tracker.md` | lead | docs | Slice 1: the walking label, the search form of the frontier query, the claim comment |
| `.agents/skills/chief-of-staff/SKILL.md` | lead | docs | Slice 1: lanes come from the walker |
| `.agents/skills/sev-commander/SKILL.md` | lead | docs | Slice 3: delete the beat; wait on PR events, the background loop's exit and one hourly `send_later` |
| `.agents/skills/sev/SKILL.md` | lead | docs | Slice 3: "No agent waits" points at the wake signals. Slice 5: delete the loop's prose and commands |
| `.github/ci/quiet.mjs` | tests | 70 | Slice 4: the rule and its REST reads |
| `.github/ci/quiet.test.ts` | tests | tests | Slice 4: Q1 to Q4 |
| `.github/workflows/quiet.yaml` | tests | 35 | Slice 4: every 30 minutes, setup-node, `node .github/ci/quiet.mjs` |
| `.github/ci/workflow-lint/quiet.ts` | tests | 15 | Slice 4: Q5 |
| `.github/ci/workflow-lint/quiet.test.ts` | tests | tests | Slice 4: Q5's plants |
| `.github/ci/workflow-lint/sev-gate.ts` | tests | 15 | Slice 5: G3 |
| `.github/ci/workflow-lint/sev-gate.test.ts` | tests | tests | Slice 5: G3's plants |
| `.github/ci/plants.ts` | lead | 0 | Read only: still names `flow/host.ts` (Findings) |
| `.github/ci/sev-gate.mjs` | tests | 40 | Slice 5: the gate's rule and its one read |
| `.github/ci/sev-gate.test.ts` | tests | tests | Slice 5: G1, G2 |
| `.github/workflows/check.yaml` | tests | 15 | Slice 5: the `sev` job first, `needs: sev` on the rest |
| `.agents/skills/sev/scripts/Freeze.ts` | tests | -337 | Slice 5: deleted, but for a one-shot `cancel` that `open` calls (about 40 lines kept in `Incident.ts`) |
| `.agents/skills/sev/scripts/Freeze.test.ts` | tests | tests | Slice 5: deleted, the one-shot cancel's laws move to `Incident.test.ts` |
| `.agents/skills/sev/scripts/Incident.ts` | tests | 40 | Slice 5: the allow list in the `sev0` issue body; one cancel sweep at `open` |
| `.agents/skills/sev/scripts/Incident.test.ts` | tests | tests | Slice 5: the allow list's laws on the issue body |
| `.agents/skills/sev/scripts/LogIssue.ts` | tests | -120 | Slice 5: the loop comment and heartbeat go |
| `.agents/skills/sev/scripts/LogIssue.test.ts` | tests | tests | Slice 5: their laws go |
| `.agents/skills/sev/scripts/sev.ts` | tests | -20 | Slice 5: the `loop` command goes |
| `.kalfa/runbooks/sev-nothing-lands.md` | lead | docs | Slice 5: no loop to start or restart |

## Size

Each slice lands alone on today's main, in this order (what the owner feels first).

1. **One lead per ticket, from the frontier** (tickets 2579 and the walker): about 80 lines of skill prose in, about 15
   out. Deletes the chain lead and the grouping judgment. Lands as prose (lint only).
2. **Turn the walker on:** 0 lines in the repo. The scheduled task is made with `create_trigger`. Waits for the
   owner's yes, since it is a new schedule that spends money. Then one parent gets the `walking` label.
3. **The commander waits on events** (2578): about 20 lines of prose in, about 15 out. Deletes the timed check-ins,
   the beat and the watch script the ticket proposed. Also posts the first walked ticket's cost on 2579 (doubt 2).
4. **The quiet check** (2577): about 135 lines (rule, workflow, lint row) plus tests. Deletes the `sev.ts status`
   change the ticket proposed. Runner cost: about 15 seconds every 30 minutes, about 12 runner minutes a day.
5. **The sev0 freeze moves into CI:** about 95 lines in, about 480 product lines and about 1,000 test lines out.
   Deletes the cancel loop, its heartbeat and its restarts. Lands after the current sev0 closes.

## Settings

- The cap on leads at once (2): in the lead skill's prose, not code. It is a money choice, so it is the owner's
  number; a setting file would add a reader for one integer.
- The quiet limit (60 minutes) and the walker's fallback (6 hours): one in the workflow's `env`, one in the scheduled
  task itself.

## What is lost if not recorded now

Last night's numbers: $469 of about $915 for one 13-hour chain lead, and 4 to 5 idle hours on M6 and M7. They live on a
branch (`wiki/sev0-2026-11-28.md`), not on main. Slice 1's PR body quotes them.

## What this plan cannot tell us

- Whether a per-ticket session really costs less, until one is measured (doubt 2).
- Whether `is:blocked` works in REST search (doubt 1).
- How often the walker fires with nothing to do. The fallback every 6 hours caps it at 4 a day.

## Findings

- `.agents/skills/lead/scripts/flow/host.ts` says "Nothing calls this step now that the laptop quest runner is gone";
  only `.github/ci/plants.ts`, `plants.test.ts` and `plant-cases.ts` still name it, as a plant target. A delete
  candidate for its own ticket, which re-points those plants.
- 279 open `ready-for-agent` issues and no parent is walking. The walker never reads issues outside a `walking`
  parent, so these stay untouched until the owner picks parents.

## Open questions for the owner

1. Lead cap 2 at once? ok?
2. Start/stop a walk by label `walking` on parent? ok?
3. Walker fallback every 6h ok, or poke-only?
4. Freeze into CI (slice 5) after this sev0: yes?
