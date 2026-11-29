
# The shortest path to running this repo's CI admission on @kalfa/ci

This is the kalfa packages (`kalfa/`), new work, and this repository's own CI (`.github/workflows/`). It is not a plan for
one pull request: it orders tickets and names the one new ticket the path needs. Written 2026-11-29, during a sev0
freeze, from the plan of ticket 2156 on branch `fabrikalfa/kalfa-ci-2156` (`.kalfa/quests/kalfa-ci-2156-PLAN.md`), the
tickets 2157 to 2167, the merged `@kalfa/github` (pull request 2407) and `@kalfa/codehost` on main, the App login plan on
branch `fabrikalfa/kalfa-github-app-login`, and `.github/workflows/check.yaml` at main.

**The answer.** After 2156, three tickets and one new one put this repository's pull request builds through `@kalfa/ci`
with a fix class first: **2164** (the GitHub host), **2158** (cancel), **2165** (cancel on GitHub), and a new ticket for
the small program that runs CI and asks it for builds. Preempt (2160) is not needed for a fix to go ahead of a normal
build: admission already picks the highest class first whenever a slot frees, so a fix waits at most for the first
running build to end. About 30 agent hours, 70% sure. The owner's calls D1 and D2, both settled as leaned, cut about 14 of them.

## Doubts for the owner

All four are settled: the owner took every lean on pull request 2494 (2026-11-28, about 6:50 PM PST). Each lean below is
now the call, and the percentages are kept as they were written.

- **D1. Where CI runs, and with which login. Settled: (b), the owner's own token on the owner's Mac, for phase 1.** `@kalfa/ci` is a long-running program with a Ledger and a
  GitHub login that can make branches. A branch made with a workflow's own `GITHUB_TOKEN` starts no run (GitHub's rule,
  quoted in `.kalfa/research/github-actions-build-facts.md` on branch `research/github-actions-build-facts`), so it needs
  an App installation token or a person's token. Decision 0077 turned down a long-lived key in the repository's
  settings, and the App key sits only in the owner's macOS keychain (the App login plan, "Doubts, at the top", item 1).
  So it runs on the owner's Mac, as `sev.ts`'s cancel loop does today. Two ways:
  - **(a) Ticket-faithful:** the App's installation login. Needs 1953 (App login, waiting on the owner's I4 run), 1956
    (installation login) and a way to hand the key to the signer: 2102 (the system's own store) or 2105 (environment
    variables). About 9 agent hours more.
  - **(b) Shortest:** phase 1 logs in with the owner's own token, as the lead's scripts already do through `gh`, held as
    `GitHub.Login.Token`. Builds then show as started by the owner's account, and (a) replaces it later with no code
    change in `@kalfa/ci/github`, since the login is the app's wiring, not the host's.
  - Lean: (b) for phase 1, 70%. What settles it: the owner's yes on a person's token for branch pushes.
- **D2. Polling or `watch`. Settled: poll now, switch to `watch` later.** Ticket 2164 asks `changes` to use
  `@kalfa/github`'s `watch`, which needs 1947 (remembered answers, ETags) and 1948 (watch), both open. Plain polling of
  one page of runs every `github.poll-interval` (30 seconds) costs 120 calls an hour, about 2.4% of an installation's
  5,000 an hour (GitHub's limit, from memory, not fetched here). Lean: 2164 polls with `GitHub.pages` and switches to
  `watch` when 1948 lands, one call changed, 75%. This takes 1947 and 1948 (about 5 agent hours) off the path.
- **D3. The slot count is in builds, not runners (70%). Settled: `ci.slots` starts at 1.** One build of `check.yaml` takes up to about 12 runners at once
  (changes, check, typecheck, up to 5 `next` shards and 2 end-to-end legs, select, related legs, ci-required), and runs
  GitHub starts by itself (the merge queue, main's pushes, the hourly `scheduled`, `mutation` and `mutation-heartbeat`)
  are not counted in phase 1. With 20 runners, `ci.slots` of 1 leaves room for those; 2 risks a queue at GitHub again.
  Lean: start at `ci.slots = 1` and raise it from our own counts. What settles it: a week of `ci.admit` spans against
  GitHub's queued time per job.
- **D4. A pull request's build tests its head, not its merge with main (75%). Settled: it tests the head.** Today `pull_request` runs on
  `refs/pull/<n>/merge`. A build CI starts runs on CI's branch at the head commit. The merge queue still tests the merged
  result before anything lands, so nothing unsafe lands; a pull request can only look green while it conflicts with main.
  What settles it: the owner's yes, or the runner asking for a build of `refs/pull/<n>/merge`'s commit instead (it is a
  real commit GitHub keeps, and `holds` reads it).

## The first real use

Today's `check.yaml` runs on four triggers: `pull_request` (opened, synchronize, reopened, ready_for_review, labeled),
`merge_group`, and `push` to `main`. The wasted runs of 2026-11-29 were pull request runs. Phase 1 takes exactly these:

| Run today | Phase 1 | Why |
|---|---|---|
| A ready pull request's run (`ready_for_review`, `synchronize` and `labeled` while ready) | **admitted by `@kalfa/ci`** | the runs that starved the fixes; CI asks for them, so CI counts and ranks them |
| A draft's fast run | stays on `pull_request` | cheap (changes and the fast jobs), and drafts do not land |
| The merge queue's `merge_group` run | stays on GitHub | GitHub takes the queue's required check only from `merge_group`; holding it needs the gate (2166) |
| `push` to `main`, and the hourly `scheduled`, `mutation` and `mutation-heartbeat` | stay on GitHub | host-started builds need triage (2162) to be counted |

How it plugs in:

1. **check.yaml gains a trigger:** `push` to `kalfa-ci/**` (the setting `ci.github.branch-prefix`, ticket 2164's
   plan). Its `pull_request` trigger keeps only drafts: each job's `if:` skips a ready pull request's event, which the
   runner now asks CI for. `changes.mjs` reads `BASE` from the merge base of the pushed commit with `origin/main` on a
   `kalfa-ci/` push, since `github.event.before` is all zeros for a new branch and "history that cannot be read runs
   everything" (check.yaml's comment) would run every job. `workflow-lint.ts` learns the new trigger.
2. **The required check stays `ci-required`.** GitHub matches a required check by name on the head commit, and CI's
   branch points at that same commit, so its `ci-required` counts on the pull request (the research note, item 1:
   `push` is an eligible event for required checks; a hand dispatch is not). The ruleset does not change.
3. **The runner** (the new ticket) is a `kalfa` subcommand the lead runs on the owner's Mac, beside `sev.ts`. Every
   `github.poll-interval` it lists open ready pull requests and asks `CI.request({ commit: head, class }, id)` with the
   request id `pr-<number>-<head>`. The class is `fix` when the pull request carries the label the setting
   `ci.runner.fix-label` names, or is on `sev.ts`'s allowed list, else `normal`. When a pull request's head moves, it
   cancels the old build (2158) before it asks for the new one, which is what today's `cancel-in-progress` does.
4. **Settings for this repository:** `ci.classes = ["fix", "main", "normal"]` (the defaults), `ci.slots = 1` (D3),
   `ci.jobs = [{ name = "ci-required", counts = true }]`, so the verdict is the one check the ruleset reads, and
   `ci.github.workflow = "check.yaml"`.
5. **The sev0 cancel loop stays** in phase 1. With one slot and fixes first, a fix is admitted as soon as the running
   build ends, so the loop should find nothing to cancel among CI's builds. The floor (2161) replaces the loop later.

What the owner sees first: a ready pull request's checks start on a `kalfa-ci/...` branch run, and a pull request with
the fix label starts before the normal ones waiting with it.

## The ticket order

| Order | Ticket | Why it is on the path | Agent hours |
|---|---|---|---|
| 0 | 2156, slice 2 (being built) | `BuildHost`, the memory host, `CI.request` and `get` | 3 left |
| 1 | 2164, GitHub host | starts a build by a branch, reads its ending | 8 |
| 2 | 2158, cancel | a superseded build must end and free its slot; GitHub's own `cancel-in-progress` cannot reach CI's branches, and a canceled host build the core skips would hold its slot forever | 4 |
| 3 | 2165, cancel on GitHub | `BuildHost.cancel` for real | 3 |
| 4 | new: the runner | the program that builds the layers, asks for builds and cancels superseded ones, plus the check.yaml and `changes.mjs` change | 6 |
| 5 | phase 1 turned on | the owner's yes on D1, then the lead starts the runner | 1 |

About 25 agent hours with D1 (b) and D2, as settled. With D1 (a), add 1953 (3, partly done), 1956 (3) and 2102 or 2105
(3): about 34. With `watch` as the ticket says, add 1947 and 1948: about 5 more.

The new ticket, filed as https://github.com/kamp-us/tea-fabrika/issues/2495: **"CI: run @kalfa/ci for this repository's ready pull requests"**. It builds a `kalfa ci
run` subcommand that joins the `ci`, `ci.github`, `ci.runner` and `github` settings groups, builds `CI.layer` over
`@kalfa/ci/github` and the memory Ledger, asks for a build of each ready pull request's head and cancels a superseded
one; and it changes check.yaml and `changes.mjs` as above. Acceptance: a law on the `@kalfa/github/test` fake that a
fix-labeled pull request is admitted before an older normal one; one hand run on a throwaway branch before the owner
turns it on. Blocked by 2164 and 2165.

## What can wait, and why

| Ticket | Why it can wait |
|---|---|
| 2160, preempt | Priority already puts a fix next in line. Preempt only saves the wait for one running build (at most check.yaml's longest leg, 33 minutes, usually a few). Worth it once D3's counts show fixes waiting. |
| 2161, the floor | It replaces the sev0 cancel loop by rule. Phase 1 keeps the loop; the floor is phase 2's first ticket. |
| 2159, restart catch-up | Phase 1 keeps the Ledger in memory, so a restart starts empty. The runner then asks again for every ready head; `start` finds CI's branch or its run by build id and starts nothing new. A build that ended while CI was down stays Running until the runner cancels it: the runner, at start, cancels every in-progress run on `kalfa-ci/` branches and asks again, at the cost of those runs. 2159 and a lasting Ledger (2087) remove that cost. |
| 2087, SQLite Ledger | As above; only needed once restarts are common. |
| 2157, verdict, watch, endings | The runner reads `get`; GitHub shows the verdict on the pull request itself. Also blocked by 2086. |
| 2162, 2163, triage | Only for builds GitHub starts by itself (main, the queue, schedules), which phase 1 leaves alone. |
| 2166, the gate | Holds a host-started run before it takes a runner; needed only to admit the merge queue's runs. |
| 2167, webhooks | Polling every 30 seconds is fast enough next to builds of 10 to 30 minutes. |
| 1947, 1948, watch | D2. |
| 1953, 1956, 2102 or 2105, App login | D1 (b). |

## What this cannot tell us

- Whether one slot is right (D3): nothing measured the runners a check.yaml run holds at once; 12 is counted from the
  jobs and matrix in check.yaml, not from a run.
- Whether a branch made by the API at a commit that changes a workflow file needs a token with the `workflows`
  permission. From memory, GitHub refuses a push that changes `.github/workflows/` without it; not checked here. Ticket
  2164's plan lists it in the README's App needs.
- Whether a `kalfa-ci/` branch's push run cancels itself on red the same way (`stop the run` in check.yaml's changes
  job): it should, since the step reads its own run, but the run then ends `cancelled`, which 2164's plan reads as an
  ending with a failed job, never as a cancel.
- Nothing here ran. The hours come from 2156's plan (about 6 agent hours for about 700 product lines) and the size of
  each ticket's criteria.
