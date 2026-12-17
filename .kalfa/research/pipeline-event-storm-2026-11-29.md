---
summary: Where time went in the kalfa package build pipeline, 2026-11-28 to 2026-11-29, measured from this repo's own GitHub history and lane session records
---

# Event storm: the kalfa package build pipeline, 2026-11-28 to 2026-11-29

This study reads this repo's own GitHub history, not outside sources. It is kept as the measured "before" for the slim pipeline.

A read-only study, written 2026-11-29. It covers pull requests created or merged from 2026-11-28T08:00Z to about
2026-11-29T02:40Z in kamp-us/tea-fabrika, and the lane sessions the cloud lead started in that time. Every number is
measured from GitHub's REST API or from the lane sessions' result records, unless it says **guess**. All times are UTC.
Hours are wall-clock hours unless a line says otherwise.

## The answer first

- **The review and fix loop eats the most time.** For the 16 kalfa pull requests that began and merged in the window,
  first commit to merge took **57.1 hours in all, median 2.4 hours** per pull request. Of that:
  - laws plus build: **13.9 h** (24%), median 0.66 h;
  - review and fix rounds, from the first build commit to the last work commit: **30.9 h** (54%), median 1.5 h, with
    **30 fix rounds** in all, median 2 per pull request;
  - the last stretch, last work commit to merge: **12.3 h** (22%), median 0.52 h. Inside it, CI on the last head is
    5.9 h (median 0.29 h), green to queue is 1.8 h (median about 1 minute) and the merge queue is 2.0 h (median 9
    minutes).
- **Inside the loop, the time is waiting, not typing.** Commits inside a fix round span only 1.4 h in all. The other
  27.3 h are the gaps between rounds: the review, the lead noticing, a new lane starting, and the fix agent working
  before its first commit. The lane records show the lead took a median of about **1.3 h** from one lane's last report
  to the next lane on the same pull request.
- **Tooling pull requests are short.** The 10 merged in the window took **11.2 h** in all, median 1.0 h. Their last
  stretch (CI and queue) is 4.3 h of that, so for tooling CI is the main cost.
- **The 27 lane sessions the cloud lead started** (21:46 to 02:37) ran **30.9 lane-hours** of wall clock and cost
  **$177.55** at list price: Opus $113.28, Sonnet $64.25. The fix and recheck lanes are 17.4 h and $72.5; the build
  lanes are 12.0 h and $93.1; the land lanes are 1.5 h and $11.9.
- **Lines per hour:** the 16 kalfa pull requests added 6,769 product lines and 25,344 test lines in 57.1 PR-hours:
  **about 560 lines per PR-hour, 80% of them tests**. That is near the notes' 600 lines an agent hour, but it is a
  different unit (see section 4).
- **The top 5 time sinks** (section 3): waits between fix rounds (27.3 h); lead gaps and failed lane starts; CI
  churn (125 of 265 pull request runs canceled, and a 17-minute leg limit that cut `next (2)` and forced reruns);
  pushes and CI that never started (no push key, merge conflicts); and a runner queue that grew from 2 s to a p90 of
  294 to 440 s after 01:00, ended by the sev0 at 02:19.

## Sources

- Pull requests: `gh api repos/kamp-us/tea-fabrika/pulls?state=all&per_page=100&sort=updated&direction=desc`, three
  pages, filtered to created or merged at or after 2026-11-28T08:00Z. Pull request 2362 was read on its own.
- Per pull request: `pulls/<n>/commits` (committer dates, subject prefixes), `pulls/<n>/files` (additions per file),
  and `commits/<sha>/check-runs` for all 303 commits.
- Check runs have no `created_at`, so queue time comes from the jobs API instead:
  `actions/runs?created=>=2026-11-28T06:00:00Z` (449 runs), and `actions/runs/<id>/jobs` for the 297 `check` runs
  of events `pull_request` and `merge_group`. Queue time is a job's `created_at` to `started_at`; run time is
  `started_at` to `completed_at`.
- Merge queue: the `merge_group` runs, matched by head branch `gh-readonly-queue/main/pr-<n>-...`.
- Lane sessions: the child sessions of the cloud lead (27 lanes with work, 7 that failed to start, plus plan,
  probe and sev0 sessions that are not pipeline lanes). For each lane, the newest result records: `duration_ms`,
  `duration_api_ms`, `subagent_stats.by_type`, `modelUsage` and `total_cost_usd`. Cost and API time in those
  records add up over a session, so the newest record gives the lane's total.
- The format follows [ci-event-storm-2026-11-28.md](https://github.com/kamp-us/tea-fabrika/blob/archive/twin-handoff/wiki/ci-event-storm-2026-11-28.md).

### How commits were sorted into steps

- A subject starting `T<n> lead:` or `Plan` is a lead edit or plan approval. `tests`, `build` and `fix` mark those
  steps. `Merge ...` is a merge from main.
- **Guess:** many kalfa commits carry a package prefix instead (`@kalfa/transport:`, `Secrets:`, `Permissions:`).
  I counted a subject that names laws as `tests`, and every other one as `build`. This moves a few minutes between
  "laws plus build" and "review and fix", not the totals.
- A fix round is a group of work commits after the first build commit, split where two commits are more than 20
  minutes apart.
- A file counts as test when its path holds `.test.`, `test-support`, `/test/`, `/fixtures/` or ends in `Test.ts`.
  Markdown and the lockfile are left out of the line counts.

## 1. The event storm, in time order

Actors: the **lead** (the cloud lead session, and before 21:46 an earlier lead whose lanes are not in the data), the
**lane** sessions and their step subagents (plan, tests, build, review), **GitHub** (CI, the merge queue) and the
**owner**.

### A. A typical kalfa pull request: 2401, `@kalfa/ledger` slice 2

Medians from 16 kalfa pull requests are in section 3. This one sits near the middle: 5 fix rounds and 5.4 hours.

| #   | Domain event                                                                                            | Actor                                      | Time (UTC)                                                   | Gap from the event before  |
| --- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------ | -------------------------- |
| 1   | TicketBriefed                                                                                           | lead                                       | not in the data (an earlier lead)                            |                            |
| 2   | PlanWritten                                                                                             | plan step                                  | not in the data: the plan is written before the pull request |                            |
| 3   | **PlanApproved**                                                                                        | lead commit `lead: approve slice 2's plan` | 18:12:21                                                     |                            |
| 4   | **LawsPushed**                                                                                          | tests step                                 | 18:46:38, again 19:00:49                                     | 34 min                     |
| 5   | CIQueued, CIStarted                                                                                     | GitHub                                     | 18:46:48, 18:46:51; canceled at 18:48 by the next push       | 3 s queued                 |
| 6   | **BuildPushed**                                                                                         | build step                                 | 19:20:59                                                     | 20 min after the last laws |
| 7   | CIStarted, CIGreen (draft-sized run)                                                                    | GitHub                                     | 19:21:14 to 19:24:06                                         | 3 min run                  |
| 8   | Ready run started, then canceled                                                                        | GitHub                                     | 19:25:02 to 19:44:35, canceled by the next push              | 81 s queued                |
| 9   | ReviewAnswered: sent back (guess: the review is not on record; the next commit is a fix)                | review step                                | before 19:44:36                                              |                            |
| 10  | **FixRoundPushed** 1 to 3                                                                               | build and tests steps                      | 19:44:36; 20:16:23 and 20:16:40; 20:41:42 and 20:42:07       | 24 to 32 min apart         |
| 11  | CI on each push canceled by the next push; `next (2)` ran 1028 s and 1038 s before its run was canceled | GitHub                                     | 19:44 to 21:00                                               |                            |
| 12  | Merge from main                                                                                         | lane                                       | 21:04:02                                                     |                            |
| 13  | **CIRed** (`next (2)` cut at the 17-minute limit), rerun, **CIGreen**                                   | GitHub, lane                               | red 21:22:18, green 21:32:50                                 | 29 min                     |
| 14  | **LeadNoticed**: recheck lane started                                                                   | lead                                       | 21:46:08                                                     | 13 min after green         |
| 15  | **RecheckAnswered: sent back** to tests                                                                 | review step                                | 22:03:19                                                     | 17 min                     |
| 16  | Report blocked: the lane's message to the lead was refused for want of a trusted device                 | platform                                   | 22:03                                                        |                            |
| 17  | **FixRoundPushed** 4                                                                                    | fix step                                   | 22:23:24 and 22:28:22                                        | 20 min                     |
| 18  | CIGreen                                                                                                 | GitHub                                     | 22:48:33                                                     | 13.5 min run, 2 s queued   |
| 19  | Lead plan amendment, guard answers (fix round 5)                                                        | lead                                       | 22:50:24, 23:04:58                                           |                            |
| 20  | CIGreen                                                                                                 | GitHub                                     | 23:22:25                                                     | 17 min                     |
| 21  | **QueueEntered**                                                                                        | lead (auto-merge)                          | 23:22:50                                                     | 25 s                       |
| 22  | Queue CI green, **Merged**                                                                              | merge queue                                | 23:36:24, merged 23:36:31                                    | 14 min                     |

13 CI runs on this pull request, 8 of them canceled. First commit to merge: 5.40 h.

### B. A typical tooling pull request: 2476, CI lets `--changed` narrow a lockfile change

| #   | Domain event                                  | Actor                         | Time (UTC)                   | Gap                       |
| --- | --------------------------------------------- | ----------------------------- | ---------------------------- | ------------------------- |
| 1   | **PlanApproved**                              | lead commit `lead: plan, ...` | 00:08:26                     |                           |
| 2   | TicketBriefed, **session failed to start**    | lead                          | 00:09:24, archived 00:09:45  |                           |
| 3   | TicketBriefed again                           | lead                          | 00:26:44                     | 17 min lost               |
| 4   | Merge from main                               | lane                          | 00:27:40                     |                           |
| 5   | **LawsPushed**                                | tests step                    | 00:56:04                     | 29 min                    |
| 6   | Draft CI green                                | GitHub                        | 00:56:15 to 00:59:45         | 3.5 min                   |
| 7   | **BuildPushed**                               | build step                    | 01:08:00                     | 12 min                    |
| 8   | CIQueued, CIStarted, **CIGreen** (ready run)  | GitHub                        | 01:09:40, 01:11:06, 01:26:44 | 86 s queued, 15.6 min run |
| 9   | **ReviewAnswered: done**, no fix round        | review step                   | lane report 01:28:49         | 2 min                     |
| 10  | **Merged**, with no merge queue run on record | not in the data               | 01:43:12                     | 14 min after the review   |

First commit to merge: 1.58 h.

### C. Hotspots across all lanes

- **Sessions that failed to start: 7.** They were archived 2 to 22 s after creation: one at 21:59 (2407), six from
  23:59 to 00:09 (2406, 2415, 2399, 2477, 2476, 2362). The six were started again at 00:26, 17 to 27 minutes later.
- **Lane reports refused: 5 lanes** (2401, 2405, 2398, 2416, 2414, between 22:03 and 23:27). Their message to the
  lead needed a trusted device, so each report had to be relayed by hand.
- **No bot push key in the cloud: at least 9 lanes** pushed with a plain `git push`.
  - 2403's fix commits were made at 22:16 and 22:18 and pushed at 23:03, 45 minutes later.
  - 2391's head `bed7f7b`, pushed at about 23:41, got **no CI run at all**. The lane polled for about 50 minutes.
- **Merge conflicts:** 22 of the 41 pull requests carry 31 merges from main. The conflicts named in lane reports are
  in `layer-rules.json`, `oxlint-plugins/layers.test.ts`, `kalfa/AGENTS.md`, `.oxlintrc.json` and the lead skill.
  A pull request with a conflict gets no CI run: 2405 twice, 2408 once.
- **CI retries:** 8 runs needed a second attempt. `next (2)` was cut at the 17-minute job limit on 2401 (21:22), 2403
  (23:21) and 2398. 2408's `next (2)` failed the slow-law check on two laws, which took 4 commits of lower run counts.
  One flaky test, `time-table.test.ts` TT6, failed once on 2398.
- **Canceled runs:** 111 of the 250 pull request runs on these pull requests were canceled, most by a newer push to
  the same branch.
- **Refusals inside lanes:**
  - `pnpm lint` was killed for memory in about 11 lanes. It starts 23 parts at once in a 4-CPU box.
  - The guard check (`survivors.ts`) needs Docker on arm64, and it ran in no cloud lane. About 15 lanes ended with
    "guard check pending".
  - `land.ts check` needs GraphQL, which is refused here (5 lanes).
  - A stop hook asked 4 lanes (2403, 2391, 2399, 2415) to rewrite commit authors. Each spent turns declining.
- **Polling:** the 2406 fix lane woke 13 times, a minute apart, to read CI. The 2414 and 2416 land lane logged 42 or
  more short turns, 30 to 60 s apart.
- **The sev0:** the owner called it at 02:19. CI on lane branches was canceled. Lanes 2405, 2408, 2471, 2472, 2473 and
  2485 paused, and the queue run for 2414 was canceled at 02:22. A landing session now owns every merge. The CI
  queue had been growing for an hour before (section 3, sink 5).
- **Merged with no merge queue run on record:** 2398, 2399, 2406 and 2476 (01:38 to 01:57), and 2475, 2480 and 2482
  (seconds after opening). The data does not show how.

## 2. Per pull request, hours per stage

"Laws + build" is the first commit (plan approval) to the first build commit. "Review and fix rounds" is the first
build commit to the last work commit, with the number of fix rounds after the first build. "Last commit to CI green"
is the last commit to the last green `ci-required`. Open pull requests show the time so far, to 02:40. The plan
step is not here: it happens before the pull request opens. Lead tooling pull requests made only of `lead:`
commits have no step split (`-`).

| PR   | Track   | State                | Laws + build | Review and fix rounds (rounds) | Last commit to CI green | Green to queue | Queue        | First commit to merge, or so far | CI runs (canceled) |
| ---- | ------- | -------------------- | ------------ | ------------------------------ | ----------------------- | -------------- | ------------ | -------------------------------- | ------------------ |
| 2378 | kalfa   | merged (began 11-27) | 16.94        | 8.67 (4)                       | 0.50                    | 0.01           | 0.23         | 26.35                            | 9 (6)              |
| 2379 | kalfa   | merged (began 11-27) | 17.29        | 1.35 (2)                       | 0.36                    | 0.02           | 0.27         | 19.30                            | 12 (6)             |
| 2386 | kalfa   | merged               | 0.72         | 0.68 (1)                       | 0.43                    | 0.01           | 0.17         | 2.02                             | 8 (4)              |
| 2387 | kalfa   | merged               | 0.36         | 0.55 (0)                       | 0.36                    | 0.01           | 0.01         | 1.29                             | 7 (3)              |
| 2390 | kalfa   | merged               | 0.44         | 0.31 (0)                       | 0.20                    | 0.01           | 0.01         | 0.97                             | 4 (1)              |
| 2393 | kalfa   | merged               | 0.89         | 0.33 (0)                       | 0.31                    | 0.34           | 0.15         | 2.02                             | 6 (4)              |
| 2394 | kalfa   | merged               | 0.00         | 0.04 (0)                       | 0.20                    | 0.02           | 0.19         | 0.44                             | 3 (1)              |
| 2395 | kalfa   | merged               | 0.60         | 1.36 (3)                       | 0.20                    | 0.02           | 0.06         | 2.23                             | 6 (2)              |
| 2396 | kalfa   | merged               | 0.59         | 1.82 (1)                       | 0.22                    | 0.22           | 0.22         | 4.32                             | 14 (6)             |
| 2397 | kalfa   | merged               | 0.65         | 1.28 (2)                       | 0.29                    | 0.03           | 0.20         | 2.45                             | 7 (3)              |
| 2398 | kalfa   | merged               | 1.74         | 4.82 (5)                       | 0.55                    | -              | no queue run | 8.17                             | 11 (5)             |
| 2399 | kalfa   | merged               | 2.70         | 5.36 (3)                       | 0.35                    | -              | no queue run | 8.47                             | 7 (2)              |
| 2401 | kalfa   | merged               | 1.14         | 3.73 (5)                       | 0.29                    | 0.01           | 0.23         | 5.40                             | 13 (8)             |
| 2402 | kalfa   | merged               | 0.61         | 1.50 (2)                       | 0.25                    | 0.02           | 0.02         | 2.41                             | 7 (3)              |
| 2403 | kalfa   | merged               | 0.66         | 2.58 (3)                       | 1.27                    | 0.46           | 0.51         | 5.47                             | 8 (2)              |
| 2406 | kalfa   | merged               | 1.41         | 4.27 (3)                       | 0.38                    | -              | no queue run | 6.37                             | 7 (2)              |
| 2407 | kalfa   | merged               | 1.39         | 2.30 (2)                       | 0.28                    | 0.02           | 0.06         | 4.05                             | 5 (2)              |
| 2409 | kalfa   | merged               | -            | -                              | 0.26                    | 0.63           | 0.14         | 1.03                             | 2 (0)              |
| 2384 | tooling | merged (began 07:48) | -            | -                              | 0.36                    | 0.02           | 0.01         | 0.39                             | 2 (0)              |
| 2392 | tooling | merged               | -            | -                              | 0.24                    | 0.02           | 0.30         | 1.49                             | 6 (3)              |
| 2400 | tooling | merged               | -            | -                              | 0.22                    | 0.08           | 0.17         | 1.14                             | 5 (3)              |
| 2412 | tooling | merged               | -            | -                              | 0.23                    | 0.02           | 0.23         | 1.66                             | 6 (3)              |
| 2416 | tooling | merged               | 2.66         | 0.30 (0)                       | 0.44                    | 0.01           | 0.63         | 4.03                             | 6 (1)              |
| 2453 | tooling | merged               | -            | -                              | 0.05                    | 0.01           | 0.07         | 0.27                             | 2 (0)              |
| 2475 | tooling | merged               | 0.00         | 0.00 (0)                       | 0.07                    | -              | no queue run | 0.02                             | 1 (0)              |
| 2476 | tooling | merged               | 0.99         | 0.00 (0)                       | 0.31                    | -              | no queue run | 1.58                             | 3 (0)              |
| 2477 | tooling | merged               | 0.00         | 0.00 (0)                       | 0.13                    | 0.08           | 0.01         | 0.92                             | 1 (0)              |
| 2480 | tooling | merged               | -            | -                              | 0.01                    | -              | no queue run | 0.04                             | 1 (0)              |
| 2482 | tooling | merged               | 0.00         | 0.00 (0)                       | -                       | -              | no queue run | 0.00                             | 0 (0)              |
| 2391 | kalfa   | open                 | 0.92         | 5.21 (7)                       | -                       | -              | -            | 10.24                            | 17 (8)             |
| 2405 | kalfa   | open                 | 1.34         | 4.99 (5)                       | -                       | -              | -            | 7.24                             | 9 (6)              |
| 2408 | kalfa   | open                 | 1.49         | 4.67 (3)                       | -                       | -              | -            | 6.74                             | 8 (6)              |
| 2471 | kalfa   | open                 | 1.25         | 0.56 (1)                       | -                       | -              | -            | 2.83                             | 5 (3)              |
| 2472 | kalfa   | open                 | 1.32         | 0.57 (1)                       | -                       | -              | -            | 2.81                             | 5 (3)              |
| 2473 | kalfa   | open                 | 1.96         | 0.49 (1)                       | -                       | -              | -            | 2.75                             | 2 (2)              |
| 2362 | tooling | open (began 11-27)   | 38.99        | 0.61 (1)                       | 0.39                    | -              | -            | 40.45                            | 4 (0)              |
| 2414 | tooling | open                 | 0.48         | 2.52 (1)                       | 0.45                    | 0.01           | -            | 4.39                             | 5 (0)              |
| 2415 | tooling | open                 | -            | -                              | 0.21                    | -              | -            | 4.38                             | 4 (0)              |
| 2470 | tooling | open                 | 1.63         | 1.01 (2)                       | -                       | -              | -            | 3.01                             | 7 (4)              |
| 2484 | tooling | open                 | 0.00         | 0.47 (0)                       | -                       | -              | -            | 1.61                             | 4 (2)              |
| 2487 | tooling | open                 | -            | -                              | -                       | -              | -            | 4.69                             | 11 (7)             |

Notes on the table:

- 2378 and 2379 began on 2026-11-27, so their "laws + build" holds a night. They are left out of the medians below.
- 2403's last stretch is long because its fix commits waited 45 minutes for a push (no key), and its first queue
  group was canceled and rebuilt twice.
- 2362 began on 2026-11-27 and has been open for 40 hours; its lane was still reworking at 02:27.

## 3. Totals, medians and the top 5 time sinks

### Stage totals, from GitHub

These are wall-clock hours on the pull requests that began and merged in the window. Stages run in parallel across
pull requests, so the sums are PR-hours, not hours of the day.

| Stage                               | Kalfa, 16 merged: sum h | Kalfa median h | Tooling, 10 merged: sum h   | Tooling median h | Open, 12: sum h so far     |
| ----------------------------------- | ----------------------- | -------------- | --------------------------- | ---------------- | -------------------------- |
| Plan                                | not measured            |                | not measured                |                  |                            |
| Laws + build                        | 13.9                    | 0.66           | 3.6 (5 with a build commit) | 0.0              | 49.4 (38.99 of it is 2362) |
| Review and fix rounds               | 30.9                    | 1.50           | 0.3                         | 0.0              | 21.1                       |
| of which, gaps between rounds       | 27.3                    | 1.36           | 0.0                         | 0.0              | 18.5                       |
| of which, commits inside a round    | 1.4                     | 0.10           | 0.0                         | 0.0              | 2.1                        |
| Fix rounds, count                   | 30                      | 2              | 0                           | 0                | 22                         |
| Last work commit to merged          | 12.3                    | 0.52           | 4.3                         | 0.47             |                            |
| of which, last commit to CI green   | 5.9                     | 0.29           | 1.7                         | 0.22             |                            |
| of which, green to queue (lead)     | 1.8 (13 queued)         | 0.02           | 0.2 (6 queued)              | 0.02             |                            |
| of which, merge queue               | 2.0 (13 queued)         | 0.15           | 1.4 (6 queued)              | 0.20             |                            |
| **First commit to merge**           | **57.1**                | **2.43**       | **11.2**                    | **1.03**         | **91.1**                   |
| CI jobs, machine-hours of run time  | 42.1                    | 1.87           | 10.2                        | 0.36             | 31.3                       |
| CI jobs, hours waiting for a runner | 3.6                     | 0.10           | 0.4                         | 0.01             | 13.7                       |
| CI runs (canceled)                  | 115 (48)                | 7 (2.5)        | 31 (10)                     | 2.5 (0)          | 81 (41)                    |

**The stage that eats the most is review and fix: 54% of kalfa PR-hours**, and 88% of that is gaps between rounds.

### Stage totals, from the lane sessions

27 lanes from 21:46 to 02:37, so about 6 lanes ran at once on average. "Model time" is `duration_api_ms` as the
records give it. Subagent counts are from the newest record of each lane. A resumed turn can drop them (the 2401
recheck lane shows none, though its report names a reviewer), so they are a floor.

| Lane kind                               | Lanes  | Wall clock sum h | Median h | Model time h | Cost $    | Opus $    | Sonnet $ |
| --------------------------------------- | ------ | ---------------- | -------- | ------------ | --------- | --------- | -------- |
| Fix and recheck                         | 15     | 17.4             | 1.02     | 2.7          | 72.5      | 40.8      | 31.7     |
| Build (plan, laws, build, first review) | 9      | 12.0             | 1.47     | 3.1          | 93.1      | 62.4      | 30.7     |
| Merge and land                          | 3      | 1.5              | 0.27     | 0.3          | 11.9      | 10.1      | 1.8      |
| **All**                                 | **27** | **30.9**         | **1.04** | **6.1**      | **177.5** | **113.3** | **64.2** |

Subagents inside these lanes: 22 build, 17 review, 5 tests, 1 plan and 1 general-purpose. The records give how many
ran, not how long each took. The median lane costs $6.32.

### The top 5 time sinks

1. **Gaps between fix rounds: 27.3 PR-hours on 15 kalfa pull requests, median 1.36 h each.** Commits inside a round
   span only 1.4 h. The worst: 2399 (5.25 h over 3 rounds), 2398 (4.58 h over 5), 2391 (4.71 h over 7, still open),
   2405 (4.50 h over 5, open), 2406 (4.13 h over 3) and 2408 (4.08 h over 3, open). Each gap holds a review, a lead
   decision, a lane start and the fix agent's work before its first commit. The data cannot split those apart.
2. **The lead's gap from one lane's report to the next lane, median about 1.3 h** (8 cases): 2405 2.48 h, 2416 2.45 h,
   2398 1.94 h, 2414 1.31 h, 2406 1.28 h, 2391 0.22 h, 2399 0.18 h, 2484 0.13 h. On top of that, 7 lane starts failed
   and cost 17 to 27 minutes each before a restart. Five lanes could not send their report at all. **Doubt:** 2398 and
   2405 got commits inside their gaps (00:02 and 00:24) from an actor not in the lane list, so their gaps may hold
   work.
3. **CI churn: 125 of 265 pull request runs in the window were canceled (47%).** Most were canceled by a newer push to
   the same branch. A green ready run takes a median of **7.1 min, p90 21 min** (137 runs). Long legs were cut at the
   17-minute limit and rerun: 2401, 2403 and 2398, each about 13 to 17 minutes more. Pull request CI used 87.5
   machine-hours of job run time in the window.
4. **Pushes and CI that never started.** With no bot key, 2403's fixes waited 45 minutes for a push, and 2391's
   pushed head got no CI run at all (about 50 minutes of polling). A merge conflict with main starts no CI run, which
   hit 2405 twice and 2408 once. Each was found only when a lane went looking. 22 of 41 pull requests needed a merge
   from main.
5. **The runner queue after 01:00.** All day a job waited a median of 2 s for a runner. From 01:00 to 01:59 the
   median was 26 s and the p90 294 s (349 jobs, worst 1107 s). From 02:00, the median was 70 s and the p90 440 s.
   Merge queue jobs had a p90 of 539 s. The owner called the sev0 at 02:19 and CI on lane branches was canceled.

Not a sink: **green to queue**. Once CI was green, the lead queued within about a minute (median 0.02 h), because
auto-merge was set.

## 4. Lines per hour, per merged pull request

The notes' reference is about 600 lines an agent hour for a whole pipeline. **The unit here is not the same.**
Agent hours per pull request cannot be measured for these pull requests: their first build lanes ran before 21:46,
under a lead whose sessions are not in the data. So this section divides lines by the pull request's wall clock,
first commit to merge. That clock includes waits, and lanes overlap, so it is a different number from agent hours.

| PR                   | Product lines | Test lines | First commit to merge h | Lines per PR-hour               |
| -------------------- | ------------- | ---------- | ----------------------- | ------------------------------- |
| 2386                 | 85            | 716        | 2.02                    | 396                             |
| 2387                 | 62            | 621        | 1.29                    | 528                             |
| 2390                 | 34            | 410        | 0.97                    | 458                             |
| 2393                 | 157           | 905        | 2.02                    | 525                             |
| 2394                 | 3             | 43         | 0.44                    | 105                             |
| 2395                 | 253           | 1,108      | 2.23                    | 609                             |
| 2396                 | 235           | 1,662      | 4.32                    | 439                             |
| 2397                 | 164           | 1,110      | 2.45                    | 520                             |
| 2398                 | 580           | 4,006      | 8.17                    | 562                             |
| 2399                 | 95            | 2,122      | 8.47                    | 262                             |
| 2401                 | 604           | 2,793      | 5.40                    | 629                             |
| 2402                 | 1,458         | 2,104      | 2.41                    | 1,476                           |
| 2403                 | 1,220         | 1,970      | 5.47                    | 583                             |
| 2406                 | 1,380         | 4,149      | 6.37                    | 868                             |
| 2407                 | 439           | 1,611      | 4.05                    | 507                             |
| 2409                 | 0             | 14         | 1.03                    | 14                              |
| **Kalfa, all 16**    | **6,769**     | **25,344** | **57.1**                | **562** (118 product, 444 test) |
| 2392                 | 26            | 43         | 1.49                    | 46                              |
| 2400                 | 36            | 181        | 1.14                    | 190                             |
| 2412                 | 139           | 235        | 1.66                    | 225                             |
| 2416                 | 3             | 0          | 4.03                    | 1                               |
| 2476                 | 59            | 430        | 1.58                    | 310                             |
| 2477                 | 60            | 238        | 0.92                    | 322                             |
| **Tooling, these 6** | **323**       | **1,127**  | **10.8**                | **134**                         |

Tooling pull requests 2453, 2475, 2480 and 2482 added 0 to 20 code lines in minutes and are left out.

- **Kalfa: about 560 lines per PR-hour, median about 520**, against the reference 600. **About 80% are test lines.**
  Product code comes at about 120 lines per PR-hour.
- **Model mix:** every merged pull request here had its first build before 01:00, so its builder was **Sonnet** (from
  the brief; the first-round lanes are not in the data to confirm it). The 21 lanes started before 01:00 spent Opus
  $63.3 and Sonnet $64.2. The 6 lanes started after 01:00 (2405 and 2408 rechecks, 2484, 2487, 2473 and the 2484 merge
  lane) spent **Opus only, $49.9**. No pull request built by Opus had merged by 02:40, so this window cannot compare
  lines per hour between the two models.

## 5. What this cannot tell us

- **The plan step and TicketBriefed** for most pull requests: plans are written before the pull request, and the
  lanes before 21:46 belong to an earlier lead that this session cannot list. So the first laws, build and review
  rounds of every merged kalfa pull request have no session record, no cost and no model record.
- **Time inside subagents.** The result records count subagents by type but give no time per subagent. Whether
  `duration_api_ms` includes subagent calls is not stated, so "model time" may be low.
- **Older turns of long lanes.** Each lane listing returned its newest 100 events and said more existed. Cost, model
  time and subagent counts add up in the newest record, so the totals hold. Turn-by-turn wall time of the oldest turns
  was not read.
- **The review's own time.** Reviews leave no commit, so "review" and "waiting for the lead" fall into the same gap.
  Lane reports name the outcome, not the start and end of the review.
- **The lead's own work**, and the commits on 2398 (00:02) and 2405 (00:24) that no listed lane made.
- **How 2398, 2399, 2406 and 2476 merged** with no merge queue run.
- **The step split** of unprefixed commits is a guess (see "How commits were sorted").
- **Lines per agent hour.** Section 4 uses PR wall clock. A real agent-hour rate needs every lane's record from the
  first build on, which this window does not have.
