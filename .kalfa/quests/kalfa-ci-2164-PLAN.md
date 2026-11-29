Approved by the lead agent, builds ticket 2164; body 
Plancheck-Version: 3

# Plan: @kalfa/ci/github, start a build by a pushed branch and read how it ended (ticket 2164)

This is the kalfa packages (`kalfa/`), new work. It is not today's frozen version and not `next/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2164, a GitHub issue, so its pull request says `Closes #2164` and carries no
`fabrika close ticket` line. Its parent is CI's protocol, https://github.com/kamp-us/tea-fabrika/issues/1756 (decision
0061), with the owner's answers in that issue's last comment (from 1893). It builds on the `BuildHost` seam as ticket
2156's plan sketches it (`.kalfa/quests/kalfa-ci-2156-PLAN.md` on branch `fabrikalfa/kalfa-ci-2156`, "The host seam and
the memory host"); 2156's slice 2 is being built now, so every name from it below is the plan's, not merged code. Words:
`kalfa/ci/GLOSSARY.md`; new words are under `## New names`. The path this ticket is on is
`.kalfa/quests/kalfa-ci-dogfood-PATH.md`.

```ts
// The whole idea, a sketch. Calls were read on main and in 2156's plan; nothing was type-checked.
import * as CiGitHub from "@kalfa/ci/github"

// Layer<BuildHost, never, GitHub.GitHub>: any GitHub service, whatever it logged in as (D1).
const host = CiGitHub.layer({ repository: CiGitHub.Repository.make({ owner: "kamp-us", name: "tea-fabrika" }), settings })

// holds(c)        GET  /repos/{owner}/{repo}/commits/{ref}                         404 or 422 -> false
// start(b, c, js) GET  /repos/{owner}/{repo}/actions/workflows/{workflow_id}/runs   ?branch=kalfa-ci/<b>: a run -> found
//                 POST /repos/{owner}/{repo}/git/refs { ref: "refs/heads/kalfa-ci/<b>", sha: c }   422 -> read it, same sha -> found
// changes         every github.poll-interval: one page of the workflow's runs, then the jobs of each run that changed
// list(since)     GitHub.pages over the workflow's runs, created since (since - ci.github.lookback), updated at or after since
const live = CI.layer(values, repository).pipe(Layer.provide([host, ledger]), Layer.provide(gitHubLive))
```

## Doubts

Each is a call this plan takes and builds on, with what would settle it. D1 and D2 change the ticket's text, so the lead
reads them first; none is a new design call for the owner, since each picks how the code does what 2164 and 1893 already
say.

- **D1. The host takes any `GitHub` service and names no login (80%). Settled with the dogfood path's D1 (the owner,
  2026-11-28 PST): phase 1 logs in with the owner's own token, so the login is the app's wiring.** The ticket says `start` makes the branch "with an
  installation token". Decision 0058 says the client names no operation and logins sit behind its calls, and
  `GitHub.call` sends with whatever the live Layer logged in as. So the installation token is the app's wiring
  (`GitHubLive.layer({ login: Login.Installation ... })`, ticket 1956), and this host never sees a token. That takes 1956
  off this ticket's blockers: the code needs none of it, and the README says which login the app must give. A test can
  only show that the fake was asked; that a workflow `GITHUB_TOKEN` would start nothing is GitHub's rule, quoted in the
  README. What settles it: the lead's read of 0058, or the review.
- **D2. `changes` polls one page with `GitHub.pages`, not `watch`, until 1948 lands (75%). Settled: the owner's yes
  and the lead's approval, 2026-11-28 PST.** The ticket asks for
  `@kalfa/github`'s `watch`, which is ticket 1948, open, itself after 1947 (ETags), open. One page every
  `github.poll-interval` (default 30 seconds) is 120 calls an hour, about 2.4% of an installation's 5,000 (GitHub's
  limit, from memory, not fetched). The poll is one function, `poll`, so the switch to `watch` is one call changed and the
  laws stay. What settles it: the lead, against "never wait on upstream" (`.agents/skills/plan/references/design.md`);
  1948 is our own ticket, so the lead may instead hold 2164 for it.
- **D3. A run GitHub ended `cancelled` is a build that ended, not a cancel, when a job failed before any job was
  canceled, or when a job hit its time limit (70%).** check.yaml's `stop the run` step cancels its own run when a job is
  red, so a red build ends with the run `cancelled`. A freeze's cancel also ends `ci-required` as `failure`, after the
  cancel: run 46215864934 (2026-11-29) has every job `cancelled` at 02:27:41 and `ci-required (draft)` `failure` at
  02:27:49. So the rule reads times: a `failure` whose `completed_at` is before the first `cancelled` job's
  `completed_at` makes the run an ending; else it is a `HostCanceled`. A time-limit note on a canceled job makes that job
  failed and the run an ending (the ticket). What settles it: the vectors the tests step takes from real runs (one freeze
  cancel, one `stop the run`, one time limit), and 2165, which reads the same field for a person's cancel.
- **D4. The branch CI made is deleted one poll after its ending was reported (70%).** `BuildHost` has no "the ending is
  written" call, and 2156's seam is being built now, so this plan adds none. `changes` is pulled one element at a time by
  CI's single fiber, which appends `Ended` before it pulls again, so by the next poll the ending is on record. The run keeps
  its `head_branch` after the delete, so `list(since)` and `start`'s find still see it. A failed delete is logged and tried
  again at the next poll; it never fails `changes`. What settles it: 2159's restart law, which is the first to read a
  deleted branch's run.
- **D5. `HostError` stays empty; the why goes on the span (75%).** 2156's plan (D5) left `HostError` with no cause and
  named this ticket to decide. `GitHubError` has no message and no cause on purpose (its README), and this entry point may
  import only the core and `@kalfa/github`. So the host sets `error.type` to the GitHub reason's `_tag` (`ClientError`,
  `ServerError`, `Unavailable`, `Undecodable`, or `RateLimited`) and `http.response.status_code` on its own span, and fails
  with `new HostError()`. Nothing GitHub said reaches the Ledger. What settles it: the first time a person must find why
  CI stopped; doubt issue 2451 asks the same of Code hosting.
- **D6. `changes` waits and asks again on a failure GitHub may recover from (75%).** 2156's fiber stops when `changes`
  fails (its D4), until 2159. One 502 would then stop every ending. So `poll` waits one more `github.poll-interval` after a
  `ServerError` or `Unavailable`, waits until `RateLimited.until` after a rate limit, and fails the stream only on a
  `ClientError` or `Undecodable`, which a retry cannot help (a missing workflow, a revoked login, a changed answer). No new
  number: the wait is the poll interval GitHub's settings already hold.
- **D7. The jobs CI reads are matched by GitHub's job `name` exactly, and a job not asked for is left out (80%).** A
  branch push cannot pick jobs: the workflow runs what it runs. So `start`'s job list is only what `HostEnded.jobs`
  reports. A matrix job is named `next (1)` on GitHub, which no `JobName` takes, so it can never be asked for; the
  dogfood setting counts only `ci-required` (the path file, step 4). A job asked for and missing from the run is left out,
  and the core already reads a missing counting job as failed.

## What changes, in one paragraph

`@kalfa/ci` gains the entry point `@kalfa/ci/github`, a `BuildHost` over `@kalfa/github`. It declares eight operations in
GitHub's route text, each with a Schema for only the fields it reads. `holds` reads the commit. `start` finds a run on
CI's branch for the build, else makes the branch `refs/heads/<prefix>/<build>` at the commit; a repeat finds the run or the
branch and starts nothing. A pure translation turns a GitHub "workflow run" and its jobs into a `HostBuild`. `changes`
polls one page of the workflow's runs and reports each run on CI's branches whose state changed; `list(since)` reads the
runs as pages. The branch is deleted after the ending is reported. Every GitHub failure becomes `HostError`. A new
settings group `ci.github` holds the workflow, the branch prefix, the page size and the look-back. The host passes the laws
of `@kalfa/ci/test` on a stand-in GitHub built on `@kalfa/github/test`. Out of scope: cancel (2165), the gate (2166),
webhooks (2167), the App and installation logins (1953, 1956), `watch` (1948, D2).

## Searched first

- `rg -il "workflow run|build host|branch push|GITHUB_TOKEN|time limit|timed out"` and `rg -il "installation token|job
  token|ref name"` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns` and `.kalfa/runbooks`: decisions 0058
  (logins sit behind the client: D1), 0061 (the record is CI's, the host has none), 0063 (span names), 0077 (a job shows
  its own token; not this ticket, but it rules out a long-lived key in the repository's settings), 0079 (no stored link
  between traces), and the patterns `effect-errors-keep-their-cause.md` and `settings.md`. Each was read.
- The research note `.kalfa/research/github-actions-build-facts.md` on branch `research/github-actions-build-facts`
  (issue 1801): a hand dispatch's checks do not count for a required check; `POST /git/refs` with an App or personal token
  starts a `push` run, `GITHUB_TOKEN` starts none; a job past `timeout-minutes` reads `cancelled`; no API names who
  canceled. Read whole; not merged, so cited by branch.
- Ticket 1896's answer (Delivery pushes a candidate's commit to `refs/kalfa/candidates/<id>`, which starts no build): read
  in the ticket's text; `holds` reads a commit by id, so any ref that keeps it is enough.
- `@kalfa/github` on main (pull request 2407): `GitHub.route`, `call`, `pages`, the errors, `Login.Token` only, and the
  settings `github.api-url`, `github.poll-interval`, `github.redirects`. `GitHub.GitHub` holds `poll`, the decoded poll
  interval. `@kalfa/github/test`'s `answer` takes a pure function and `Answer` is an exported `{ route, reply }`, so a
  stand-in that keeps state builds its own `reply`.
- `@kalfa/codehost` on main: `CodeHost.make` wraps an adapter's reads in one span per call; `MemoryHost` keeps its
  controls on their own service; `CodeHostTest` is a suite with a `Subject`. No `@kalfa/codehost/github` exists yet, so no
  GitHub adapter shape exists to copy beyond these.
- The App login plan (`.kalfa/quests/kalfa-github-app-login-PLAN.md` on branch `fabrikalfa/kalfa-github-app-login`,
  ticket 1953, unsigned): it adds `Login.App` and `auth: "app"` routes, and moves `@kalfa/github` from layer 2 to layer
  3. Nothing here declares an `auth: "app"` route.
- Real runs of this repository read through REST on 2026-11-29: runs of `check.yaml` with `status=cancelled` and their
  jobs (run 46215457564 and run 46215864934). A job's `name` can be an expression's text
  (`github.event.pull_request.draft && 'lint' || 'check'`), and `ci-required` is named `ci-required (draft)` on a draft.
- GraphQL is not used: this session's proxy refuses it, and every call here has a REST route.
- Not read: the installed `@octokit/openapi-types` 29.0.1, because this checkout has no install; `route` checks each
  route text at compile time, so a wrong one fails the tests step's first typecheck.

## How others do it

- **Erlang/OTP:** `changes` is a process that polls and sends messages; its supervisor is CI's layer scope. A transient
  failure waits and asks again inside the process (D6), as a `gen_server` with a timer would, and a fault it cannot fix
  crashes it for the supervisor.
- **Elm:** the translation from GitHub's JSON to a `HostBuild` is a pure decoder, `Translate.build(run, jobs)`, tested
  with no GitHub at all; the host is the effect runner around it.
- **Kubernetes:** list, then watch, with a resource version. `list(since)` is the list; `changes` is the watch, held by a
  per-run `updated_at` instead of a resource version.
- **Buildkite and GitHub's own merge queue:** start a build by naming a branch and a commit, and read its state back by
  build number. From memory, not fetched.
- **GitHub's REST docs:** the routes, the `branch`, `event`, `created`, `per_page` and `filter=latest` queries, and the
  `422 Reference already exists` answer are from memory of docs.github.com, not fetched here; the compiler checks the
  route texts and query keys against the pinned description.

## The shape

### The operations

```ts
// kalfa/ci/src/github/Routes.ts, a sketch. Only the fields the host reads.
export const GetCommit = GitHub.route("GET /repos/{owner}/{repo}/commits/{ref}", {
  success: Schema.Struct({ sha: Schema.String }) })
export const CreateRef = GitHub.route("POST /repos/{owner}/{repo}/git/refs", {
  payload: Schema.Struct({ ref: Schema.String, sha: Schema.String }),
  success: Schema.Struct({ ref: Schema.String, object: Schema.Struct({ sha: Schema.String }) }) })
export const GetRef = GitHub.route("GET /repos/{owner}/{repo}/git/ref/{ref}", {
  success: Schema.Struct({ object: Schema.Struct({ sha: Schema.String }) }) })
export const DeleteRef = GitHub.route("DELETE /repos/{owner}/{repo}/git/refs/{ref}", {})
const Run = Schema.Struct({
  id: Schema.Int, head_branch: Schema.NullOr(Schema.String), head_sha: Schema.String,
  status: Schema.String, conclusion: Schema.NullOr(Schema.String), updated_at: Schema.DateTimeUtcFromString,
  run_started_at: Schema.optionalKey(Schema.DateTimeUtcFromString), run_attempt: Schema.Int })
export const ListRuns = GitHub.route("GET /repos/{owner}/{repo}/actions/workflows/{workflow_id}/runs", {
  query: { event: Schema.optionalKey(Schema.String), branch: Schema.optionalKey(Schema.String),
           created: Schema.optionalKey(Schema.String), per_page: Schema.Int },
  success: Schema.Struct({ workflow_runs: Schema.Array(Run) }) })
export const GetRun = GitHub.route("GET /repos/{owner}/{repo}/actions/runs/{run_id}", { success: Run })
const Job = Schema.Struct({ id: Schema.Int, name: Schema.String, status: Schema.String,
  conclusion: Schema.NullOr(Schema.String), completed_at: Schema.NullOr(Schema.DateTimeUtcFromString) })
export const ListJobs = GitHub.route("GET /repos/{owner}/{repo}/actions/runs/{run_id}/jobs", {
  query: { filter: Schema.Literal("latest"), per_page: Schema.Int },
  success: Schema.Struct({ jobs: Schema.Array(Job) }) })
export const ListAnnotations = GitHub.route("GET /repos/{owner}/{repo}/check-runs/{check_run_id}/annotations", {
  query: { per_page: Schema.Int },
  success: Schema.Array(Schema.Struct({ message: Schema.NullOr(Schema.String), annotation_level: Schema.NullOr(Schema.String) })) })
```

The ticket lists six operations (read a commit, create and delete a ref, list runs, read one, list its jobs). Two more
are taken: `GetRef`, so a repeat of `start` can tell CI's branch at the same commit from one at another, and
`ListAnnotations`, the only place GitHub writes the time-limit note (a job's id is its check run's id). `GetRun` is declared as the ticket asks and first used by 2165, which reads a run again after its cancel. `ListAnnotations`
is asked only for a job that ended `cancelled`.

### The branch name

```ts
// kalfa/ci/src/github/Branch.ts, a sketch. Pure and total both ways.
export const branch: (prefix: BranchPrefix, build: BuildId) => string      // "kalfa-ci/build_cland-41"
export const build:  (prefix: BranchPrefix, name: string) => Option.Option<BuildId>  // None: not CI's branch
```

A build id holds `[A-Za-z0-9_.:-]`, up to 255 characters. Git refuses `:` and `..` in a ref and a part that starts with
`.`, so each character is written as itself except `_` as `__`, `:` as `_c` and `.` as `_d`, and the text is cut into parts
of at most 200 characters joined by `/` (a part of a ref is a file name, at most 255 bytes on the common file systems). The
encoding is a bijection: `build(p, branch(p, b))` is `Some(b)`, and any name it did not make is `None`.

### The translation

```ts
// kalfa/ci/src/github/Translate.ts, a sketch. Pure.
export const hostBuild: (input: {
  readonly build: BuildId; readonly run: Run; readonly jobs: ReadonlyArray<Job>;
  readonly timedOut: ReadonlySet<number>;            // ids of canceled jobs whose annotation is the time-limit note
  readonly asked: ReadonlyArray<JobName>;
}) => Option.Option<HostBuild>                        // None: queued, waiting or pending, nothing to report yet
```

| GitHub says | `HostBuild` |
|---|---|
| run `in_progress` | `HostRunning { build, at: run_started_at ?? updated_at }` |
| run `queued`, `waiting`, `requested` or `pending` | none |
| run `completed`, conclusion `success` or `failure` | `HostEnded { build, at: updated_at, jobs }` |
| run `completed`, `cancelled`, and a job `failure` ended before the first `cancelled` job, or a job in `timedOut` | `HostEnded` (D3) |
| run `completed`, `cancelled`, otherwise | `HostCanceled { build, at: updated_at }` |
| run `completed`, any other conclusion (`timed_out`, `startup_failure`, `action_required`, `neutral`, `skipped`, `stale`) | `HostEnded` with every asked job failed |

`jobs` holds each asked job GitHub listed, by exact name: `success` is `passed`, `skipped` is left out, a job in `timedOut`
is `failed`, and every other conclusion is `failed`. A run attempt after the first (`run_attempt > 1`, a person's re-run)
is read the same way; its new ending is a resend to the Ledger only if equal, else `IdReused`, and CI keeps the first
(2156's rule, an ending never changes).

The time-limit note is GitHub's text, `has exceeded the maximum execution time of`, matched inside an annotation's
message. It is a constant with its source (a `vector:` fixture from a real run), not a setting: no deployment would set it
to another text, and a change of GitHub's words is a code change with its new vector.

### The host

```ts
// kalfa/ci/src/github/GitHubBuildHost.ts, a sketch.
export class Repository extends Schema.Class<Repository>("@kalfa/ci/github/Repository")({
  owner: Schema.NonEmptyString, name: Schema.NonEmptyString }) {}
export const layer: (options: {
  readonly repository: Repository; readonly settings: Settings.Values
}) => Layer.Layer<BuildHost, never, GitHub.GitHub>
```

- `holds(commit)`, in `ci.github.holds`: `GetCommit` with `ref` the commit id. 200 is true. A `ClientError` of 404 or
  422 (GitHub's "No commit found for SHA") is false. Every other failure is `HostError`.
- `start(build, commit, jobs)`, in `ci.github.start`: `ListRuns` with `branch` the build's branch and `event=push`,
  one page. A run there is the build, found: no write. Else `CreateRef`. 201 is started. A `ClientError` 422 reads
  `GetRef`: the same commit is found; another commit is `HostError` (someone moved CI's branch). The jobs are kept in
  memory by build id for the translation; after a restart they come back from `start` again, since the core calls it for
  each admitted build (2159).
- `changes`: a `Stream` that, every `GitHub.poll`, reads one page of `ListRuns` (`event=push`, `per_page`
  `ci.github.page-size`), keeps the runs whose `head_branch` is one of CI's (`Branch.build` is `Some`), and for each whose
  `(status, conclusion, updated_at, run_attempt)` differs from the last poll reads `ListJobs` once (and `ListAnnotations`
  for each canceled job), translates, and emits the `HostBuild` when it differs from the last one emitted for that build.
  The first poll after a subscriber joins sets the baseline and emits nothing for runs already seen, so a subscriber sees
  only changes after it joined (the H3 law). Failures as D6. Spans: one `ci.github.list` per poll.
- `list(since)`, in `ci.github.list`: `GitHub.pages(ListRuns, { created: ">=" + (since - ci.github.lookback) })`, CI's
  branches only, each run with `updated_at` at or after `since`, translated, once each.
- `cancel`: not this ticket. It fails `HostError` and its README line says 2165 builds it; the law that `cancel` reports
  `HostCanceled` is skipped for this host by the suite's `Subject` until 2165 (see Laws).
- The delete: for each build reported `HostEnded` or `HostCanceled` at one poll, the next poll sends `DeleteRef`
  (D4). A 404 or 422 there is done. Span `ci.github.delete`.

### Settings

| Setting | Field | Schema | Default |
|---|---|---|---|
| `ci.github.workflow` | `workflow` | a workflow file name, `^[A-Za-z0-9_.-]+\.ya?ml$` | none: required, since only the repository knows which workflow is its build |
| `ci.github.branch-prefix` | `branchPrefix` | one or more ref parts of `[A-Za-z0-9-]`, joined by `/` | `kalfa-ci` |
| `ci.github.page-size` | `pageSize` | a whole number from 1 to 100 | 100, GitHub's most for these routes (the `@kalfa/github` README) |
| `ci.github.lookback` | `lookback` | a length of time, as `6 hours`, decoded with `Schema.DurationFromString` where it is read | `6 hours`, GitHub's longest job on a GitHub-hosted runner (the research note, "time limits") |

The poll interval is `github.poll-interval`, already a setting, read through `GitHub.poll`. Declared with `Setting.make`
from `@kalfa/config`, as `kalfa/github/src/Settings.ts` does, with `all` and `Values`.

### Spans

| Span | Attributes |
|---|---|
| `ci.github.holds` | `vcs.ref.head.revision` |
| `ci.github.start` | `cicd.pipeline.run.id` (the build id), `vcs.ref.head.revision`, `vcs.ref.head.name` (CI's branch), `kalfa.ci.github.found` |
| `ci.github.list` | `kalfa.ci.github.runs` (runs read), `kalfa.ci.github.reported` (host builds given) |
| `ci.github.delete` | `cicd.pipeline.run.id`, `vcs.ref.head.name` |

Each is `Effect.fn`, so `@kalfa/github`'s `github.call` and `github.pages` spans are its children. A failure sets
`error.type` to the GitHub reason's `_tag` and, when there was one, `http.response.status_code` (D5). No token, body,
job list, setting value or annotation text is an attribute.

## One value traced: a build started, then ended

Settings: workflow `check.yaml`, prefix `kalfa-ci`, page size 100, look-back `6 hours`. The core's settings: slots 1,
jobs `[ci-required ✓]`. The stand-in GitHub holds commit `c1` only on `refs/kalfa/candidates/7`.

1. `holds(c1)`: `GET /repos/kamp-us/tea-fabrika/commits/c1` answers 200. True.
2. The core admits `build:land-41` and calls `start(build:land-41, c1, [ci-required])`.
3. `ListRuns` with `branch=kalfa-ci/build_cland-41`: no run. `CreateRef` `{ ref: "refs/heads/kalfa-ci/build_cland-41",
   sha: c1 }`: 201. The stand-in GitHub, as the real one, starts a `push` run 900 on that branch, `queued`.
4. Poll 1: run 900 `queued`: no host build. Poll 2: `in_progress`: `ListJobs`, translate: `HostRunning`.
5. Poll 3: `completed`, `success`; jobs `ci-required: success`, `next (1): success`. Translate: `HostEnded { jobs:
   { "ci-required": "passed" } }` (`next (1)` was not asked).
6. The core's fiber appends `Ended`; `get` answers `Passed`.
7. Poll 4: `DeleteRef` `heads/kalfa-ci/build_cland-41`: 204.
8. A second `start(build:land-41, c1, ...)` (a restart): `ListRuns` with that branch finds run 900. Found; no write.

## Generators

Every generator is an Effect `Arbitrary` in `kalfa/ci/src/github/GitHubBuildHost.test-support.ts`, beside a stand-in GitHub
held in memory (refs, commits, runs, jobs, annotations) built as a list of `@kalfa/github/test` `Answer`s over one
mutable model, with controls to start, move and end a run. Each law draws its whole class.

- `builds`: (a) build ids of 1, 60 and 255 characters, holding `_`, `.`, `:`, `-`, `..`, a leading `.`, `__`, `_c`;
  (b) names CI never made: another prefix, a bare prefix, `_x`, a lone `_`, a part over 200 characters, `main`.
- `prefixes`: (c) `kalfa-ci`, `a/b-c`; (d) prefixes the setting refuses: empty, `a//b`, `.a`, `a.lock`, `a:b`, `-a/`.
- `runs`: (e) each status and conclusion of the table, with 0 to 6 jobs of drawn names and conclusions, asked and not
  asked; (f) `cancelled` runs: a job `failure` before the first cancel; a `failure` after it (the freeze case, run
  46215864934); a canceled job with the time-limit note; a canceled job with another note; no failed job; (g) a re-run,
  `run_attempt` 2, ending other than the first.
- `commits`: (h) a commit on a branch, on `refs/kalfa/candidates/<id>` only, and on no ref; (i) answers for `GetCommit`:
  404, 422, 403, 500, a dropped connection, a rate limit.
- `starts`: (j) `start` 1 to 5 times, in turn and at once; (k) a branch of CI's already at the same commit, at another
  commit, and deleted with its run kept; (l) `CreateRef` answering 422 for a reason other than "already exists" (a commit
  that changes a workflow file, refused for a missing permission).
- `polls`: (m) 1 to 8 polls with runs that change between them, do not change, change only `updated_at`, and appear on
  other branches and other events; (n) a subscriber joining after some runs exist; (o) each failure on a poll: 500, a
  dropped connection, a rate limit with `until`, 404 (the workflow file missing), an answer that does not decode.
- `since`: (p) runs created before `since - lookback`, between, and after; updated before, at and after `since`; more
  than one page.
- `deletes`: (q) a delete answering 204, 404, 422 and 500.

No law waits on real time: the poll runs on `TestClock`, and a law moves the clock by `GitHub.poll`.

## Laws

Run caps: every property law runs 100 to 200 runs under `it.effect`, in memory. The tests step reports a law over 10 s and
lowers its runs, never its classes.

| Law | Kind (lint, type or test?) | Generator | Plant | Where |
|---|---|---|---|---|
| B1, the branch: `build(p, branch(p, b))` is `Some(b)` for every id and prefix; every branch is a valid git ref name (no `:`, `..`, part starting `.`, part over 200); every name of (b) is `None`. 200 runs | test | Effect Arbitrary: builds | write `.` as itself: (a) red; drop the `__` escape, so `_c` and `:` meet: (a) red; take any name under the prefix: (b) red; cut no parts: (a) red | kalfa/ci/src/github/Branch.test.ts |
| B2, the settings: every value of (c) and the table's defaults decode; each of (d) is refused naming its key; `ci.github.workflow` has no default; `page-size` 0 and 101 are refused; `lookback` takes `6 hours` and refuses `six` | test | Effect Arbitrary: prefixes | refuse a prefix with a `/`, so `a/b-c` fails: (c) red; let `a//b` through: (d) red; give `workflow` a default: red | kalfa/ci/src/github/Settings.test.ts |
| R1, the translation: each row of the table answers its `HostBuild` for every run of (e); only asked jobs are in `jobs`; `skipped` is left out; a queued run answers none. 200 runs | test | Effect Arbitrary: runs | report every job GitHub listed: (e) red; read `skipped` as failed: (e) red; report `HostRunning` for a queued run: (e) red | kalfa/ci/src/github/Translate.test.ts |
| R2, a cancel or an ending (D3): each run of (f) answers `HostEnded` exactly when a `failure` ended before the first cancel or a job has the time-limit note, the noted job `failed`; else `HostCanceled`. Three `vector:` fixtures from real runs of this repository (a freeze cancel, a `stop the run`, a time limit) answer the same | test | Effect Arbitrary: runs | read any `failure` as an ending, so the freeze case ends failed: (f) red; read every `cancelled` as a cancel: (f) red; match the note anywhere in the job's log text instead of an annotation: (f) red | kalfa/ci/src/github/Translate.test.ts |
| R3, re-runs: a run with `run_attempt` 2 is translated as any run, and CI keeps the first ending (the Ledger answers `IdReused`, the fiber logs and reads on) | test | Effect Arbitrary: runs | take the newest attempt's ending over the first: (g) red | kalfa/ci/src/github/GitHubBuildHost.test.ts |
| G1, holds: true exactly for a commit the stand-in holds, on any ref, a candidate ref alone included; 404 and 422 are false; every other answer of (i) fails `HostError`, with the reason's `_tag` as the span's `error.type` | test | Effect Arbitrary: commits | answer false on a 500: (i) red; read only branches' commits: (h) red | kalfa/ci/src/github/GitHubBuildHost.test.ts |
| G2, find or start: after `start` of one build 1 to 5 times, in turn and at once, the stand-in holds one branch and one run for it; a branch at the same commit is found; at another commit fails `HostError` and moves nothing; a deleted branch whose run is kept is found and not made again; a 422 of (l) fails `HostError`. 100 runs | test | Effect Arbitrary: starts | make the ref on each of two calls at once and read no 422, so one fails: (j) red; make the ref without listing runs first: (k) red; treat every 422 as found: (l) red; compare no commit on a found branch: (k) red | kalfa/ci/src/github/GitHubBuildHost.test.ts |
| G3, changes: each change after the subscriber joined is reported once, in order; an unchanged poll and a change of `updated_at` alone report nothing new; runs on other branches or events are never reported; a run seen before joining is not replayed. 100 runs | test | Effect Arbitrary: polls | report every run each poll: (m) red; replay the first poll's runs to a late subscriber: (n) red; drop the branch filter: (m) red | kalfa/ci/src/github/GitHubBuildHost.test.ts |
| G4, a failed poll (D6): a 500 or a dropped connection waits one poll and asks again, and the stream goes on; a rate limit waits until its `until`; a 404 or an answer that does not decode fails the stream with `HostError` | test | Effect Arbitrary: polls | fail the stream on a 500: (o) red; retry a 404 for ever: (o) red; retry a rate limit before `until`: (o) red | kalfa/ci/src/github/GitHubBuildHost.test.ts |
| G5, list: `list(since)` gives each of CI's runs updated at or after `since` once, across pages, and none created before `since - lookback`; the query sent carries `created` and `per_page` from the settings | test | Effect Arbitrary: since | compare `updated_at` with `>`: (p) red; read only the first page: (p) red | kalfa/ci/src/github/GitHubBuildHost.test.ts |
| G6, the delete (D4): a build's branch is deleted at the poll after its ending was reported, never before; 404 and 422 are done; a 500 is tried again next poll and never fails `changes` | test | Effect Arbitrary: deletes | delete in the same poll that reports the ending: (q) red; fail the stream on a 500 delete: (q) red | kalfa/ci/src/github/GitHubBuildHost.test.ts |
| G7, the suite: `@kalfa/ci/github` over the stand-in GitHub passes `@kalfa/ci/test`'s H1, H2 and H3 (the cancel law skipped by the `Subject` until 2165) | test | scenario: 2156's suite, run on this host's `Subject` | answer `holds` from the layer's first read only: H2 red | kalfa/ci/src/github/GitHubBuildHost.test.ts |
| G8, through CI: `CI.layer` over this host and the memory Ledger asks for a build of a commit held only on a candidate ref, sees it made as a branch, and answers `Passed` after the stand-in ends its run with `ci-required` success; no check run is ever created (the stand-in dies on any `POST .../check-runs`) | test | scenario: one request, by hand, on the stand-in | post a check run: red | kalfa/ci/src/github/GitHubBuildHost.test.ts |
| S1, spans: each host step makes its span from the Spans table with exactly those keys; `github.call` spans are its children; no attribute holds a token, a body, a job list, an annotation or a setting value. 100 runs | test | Effect Arbitrary: starts | put the branch name in `ci.github.list`: red; name the start span `ci.github.begin`: red | kalfa/ci/src/github/GitHubBuildHost.test.ts |
| T1, the types: `layer` is `Layer<BuildHost, never, GitHub.GitHub>`; a plain string is no `Repository`; a plain text is no `Settings.Values["lookback"]`; every route text compiles against `@kalfa/github`'s description | type | type | require `GitHubLive` in the layer: red; type `lookback` as `string`: red | kalfa/ci/src/github/GitHubBuildHost.types.test.ts |
| P1, the manifest: dependencies gain `@kalfa/github` as `workspace:*`; exports gain `./github`, a file | test | scenario: the package's own manifest at head | leave out `./github`: red | kalfa/ci/src/Package.test.ts |
| L1, the rank: `kalfa-ci-github` is a layer row for `kalfa/ci/src/github` one above the higher of `kalfa-ci` and `kalfa-github`, importing exactly those two; `kalfa-ci`'s row still imports no `kalfa-github`; the layers test pins it with its reason | test | pinned: the two rule files at head | let `kalfa-ci` import `kalfa-github`: red; put the row at `kalfa-github`'s layer: red | oxlint-plugins/layers.test.ts |
| L2, imports: `kalfa/ci/src/github/**` imports from kalfa only `@kalfa/ci`'s core files and `@kalfa/github` (root and `/test` in test support); the core imports nothing under `github/`; held by `lint:layers` and `lint:boundaries` | lint | lint | import `@kalfa/codehost` in `Routes.ts`: lint red; import `github/Routes.ts` in `CI.ts`: lint red | boundary-rules.json |

No law is host-only. No `.integration.` file is added in this ticket: every behavior is shown on the stand-in, and the
three `vector:` fixtures are what ties it to the real GitHub. The first real start is the dogfood runner's hand run on a
throwaway branch (the path file, the new ticket), since a real `CreateRef` needs an installation or a person's token,
which CI does not hold (decision 0077).

## Is this a setting?

- The workflow, the branch prefix, the page size, the look-back: yes, the `ci.github` group above.
- The poll interval: yes, already `github.poll-interval`.
- The owner and repository: no, a layer argument, as 2156's core takes its repository: the app knows which repository it
  runs, and a setting could name one the app's login cannot reach.
- The retry wait after a transient failure: no new setting; it is the poll interval (D6).
- The time-limit note's text: no, GitHub's words, with a vector (see "The translation").
- The escape characters of the branch name: no, part of the stored shape; a change on one copy would hide the other
  copy's branches.
- The 200-character ref part: no, a file system's limit on one name, kept as a constant with that reason.

## What fact is lost if it is not recorded now

- **GitHub's run id for a build.** Not written to the Ledger by this ticket: `HostBuild` has no field for it, and 2156's
  seam is being built. The run is found again from the branch name, which the run keeps after the delete. Lost only if
  GitHub deletes old runs (it keeps them for the repository's log retention, 90 days by default, from memory). 2165 needs
  it to cancel, and finds it the same way.
- **Why a canceled run was canceled.** GitHub names no canceler (the research note). Nothing is lost here that GitHub
  ever gave; 2158 and 2165 record CI's own cancels before they are sent.
- **The time-limit note.** Read once into the job's `failed`; the note's text is not kept. The rule is in the code and the
  vector, so it can be read again from GitHub while the run is kept.

## Files

| File | Owner | Slice | Product lines expected | Change |
|---|---|---|---|---|
| kalfa/ci/src/github/Routes.ts | build | 1 | 70 | new: the eight operations |
| kalfa/ci/src/github/Branch.ts | build | 1 | 40 | new: `branch`, `build`, `BranchPrefix` |
| kalfa/ci/src/github/Translate.ts | build | 1 | 70 | new: `hostBuild` and the time-limit note |
| kalfa/ci/src/github/Settings.ts | build | 1 | 55 | new: the four settings, `all`, `Values` |
| kalfa/ci/src/github/GitHubBuildHost.ts | build | 1 | 170 | new: `Repository`, `layer`, the poll, the delete, the spans |
| kalfa/ci/src/github/index.ts | build | 1 | 10 | new: the `./github` entry point |
| kalfa/ci/README.md | build | 1 | docs | the GitHub host: the settings, what the App needs (contents to read a commit and make and delete a branch, actions to read runs and jobs, checks to read annotations, workflows when a commit changes a workflow file), that a workflow `GITHUB_TOKEN` would start nothing, that a time limit belongs on a step so it ends failed, the login is the app's (D1), the poll (D2) |
| kalfa/ci/GLOSSARY.md | build | 1 | docs | the new terms under `## New names` |
| kalfa/AGENTS.md | build | 1 | docs | the rank sentence for `@kalfa/ci/github` |
| kalfa/ci/package.json | tests | 1 | tests | P1 |
| pnpm-lock.yaml | tests | 1 | tests | the importer's new workspace link, written by one `pnpm install --offline` |
| layer-rules.json | tests | 1 | tests | L1: the `kalfa-ci-github` row |
| boundary-rules.json | tests | 1 | tests | L2: the row's imports |
| oxlint-plugins/layers.test.ts | tests | 1 | tests | L1 |
| kalfa/ci/src/github/GitHubBuildHost.test-support.ts | tests | 1 | tests | the host laws' generators and the stand-in GitHub, and `SEED` with the shared helpers the other support files import |
| kalfa/ci/src/github/Branch.test-support.ts | tests | 1 | tests | the branch name's generators. Amendment, 2026-11-28 10:10 PM PST: split by owner |
| kalfa/ci/src/github/Settings.test-support.ts | tests | 1 | tests | the settings' generators. Amendment, 2026-11-28 10:10 PM PST: split by owner |
| kalfa/ci/src/github/Translate.test-support.ts | tests | 1 | tests | runs, jobs, the cancel cases and the vectors' readers. Amendment, 2026-11-28 10:10 PM PST: split by owner |
| kalfa/ci/src/github/vectors/run-freeze-cancel.json | tests | 1 | tests | `vector:` run 46215864934 and its jobs |
| kalfa/ci/src/github/vectors/run-stop-the-run.json | tests | 1 | tests | `vector:` a run its own `stop the run` canceled, found by the tests step |
| kalfa/ci/src/github/vectors/run-time-limit.json | tests | 1 | tests | `vector:` a job past its `timeout-minutes`, with its annotation |
| kalfa/ci/src/github/Branch.test.ts | tests | 1 | tests | B1 |
| kalfa/ci/src/github/Settings.test.ts | tests | 1 | tests | B2 |
| kalfa/ci/src/github/Translate.test.ts | tests | 1 | tests | R1, R2 |
| kalfa/ci/src/github/GitHubBuildHost.test.ts | tests | 1 | tests | R3, G1 to G8, S1 |
| kalfa/ci/src/github/GitHubBuildHost.types.test.ts | tests | 1 | tests | T1 |
| kalfa/ci/src/Package.test.ts | tests | 1 | tests | P1 |
| kalfa/ci/src/BuildHostTest.ts | tests | 1 | tests | G7: an optional `Subject.cancels` (default true). With `false`, the host scene draws no cancel and H3 drops class (w); a runner that passes nothing, the memory host included, keeps the whole law. Amendment, 2026-11-28 7:20 PM PST |

## Existing tools

- `kalfa/ci/src/github/Routes.ts`: searched `@kalfa/github`'s `route` (used for each), `.agents/skills/sev/scripts/WorkflowRunsGh.ts` (today's
  tooling, reads runs through `gh`; a map of the fields, not imported) and `@octokit/rest` (not installed, and the client
  is ours by decision 0058).
- `kalfa/ci/src/github/Branch.ts`: searched `@kalfa/ledger`'s `child` (makes the ids; no reverse), git's `check-ref-format`
  rules (followed) and `encodeURIComponent` (writes `%`, which git takes but GitHub's branch filter query would need
  escaped twice; not used).
- `kalfa/ci/src/github/Translate.ts`: searched the research note's tables (followed) and today's
  `next/packages/libfabrika/src/ci/` (read as a map; not imported).
- `kalfa/ci/src/github/Settings.ts`: searched `kalfa/github/src/Settings.ts` (`PollInterval` as text decoded where read,
  `Setting.make`, `all`, `Values`: followed) and 2156's `kalfa/ci/src/Settings.ts` sketch (followed).
- `kalfa/ci/src/github/GitHubBuildHost.ts`: searched `kalfa/codehost/src/CodeHost.ts` (`make` with one span per call:
  followed), 2156's `MemoryBuildHost` sketch (the seam it fills), `GitHub.pages` (used for `list` and for one page in the
  poll), `Stream.repeatEffectWithSchedule` and `Schedule.spaced` (used for the poll) and `@kalfa/github`'s `watch` (not on
  main: D2).
- `kalfa/ci/src/github/index.ts`: searched `kalfa/codehost/src/index.ts` (namespaced re-exports: followed).
- `kalfa/ci/src/github/GitHubBuildHost.test-support.ts`: searched `@kalfa/github/test`'s `answer`, `pages` and `Answer`
  (used; `Answer`'s own `reply` for the routes whose answer depends on state) and the fixtures of `@kalfa/github`'s own tests (a model).

## Calls taken

- The host lists runs on CI's branch before it makes the branch (85%), so a deleted branch whose run is kept is found, and
  H1 holds after a delete.
- `holds` reads `GET /commits/{ref}` with the commit id, not `GET /git/commits/{sha}` (80%): the first answers 422 for a
  missing commit and reads any commit the repository holds; either works, and this one is the ticket's "read a commit".
- `event=push` filters the runs (85%): CI's branch starts only `push` runs, and a `create` run on the same branch is not
  CI's build.
- A run that is `queued` or `waiting` is no host build (80%): 2156's `HostBuild` has no waiting case, and the core already
  holds the build as Running from its own admit.
- `changes` sets a baseline at its first poll and emits nothing for it (80%), as H3 asks; `list(since)` is the catch-up.
- The jobs a build asked for are kept in the host's memory by build id (75%): `HostEnded` must report only those, and the
  run does not say which were asked. After a restart the core calls `start` again for each running build (2159), which
  fills it. Before 2159, a build whose ending arrives with no jobs on record reports every job GitHub listed whose name is a
  valid `JobName`, so a counting job is still read.
- Amendment, 2026-11-28 7:20 PM PST: G7's cancel skip lives in 2156's suite file, `BuildHostTest.ts`, as one optional `Subject` field this ticket adds (85%). The 2156 lane declined to add it in its own pull request, since its plan names no such option. The default keeps H3 whole, so only a runner that says `cancels: false` loses class (w), and 2165 deletes the field when real cancel lands. The other route, a minimal cancel pulled forward from 2165, was not taken: it would build 2165's scope in this ticket.
- Amendment, 2026-11-28 10:10 PM PST: the test support is split by owner (85%). The owner ruled tonight against "mega file" designs: each module owns its own code. One 1,274-line support file served four modules, so each module's generators move to its own `*.test-support.ts`, and the stand-in GitHub stays with the host's. No law, plant or behavior changes. The shared rule rows (`layer-rules.json`, `boundary-rules.json`) stay, because they are the per-package mechanism every package uses today. Moving them to the packages is a ticket of its own.
- The seven doubts at the top: 80%, 75%, 70%, 70%, 75%, 75%, 80%.

## Validation

- The tests step runs its new files by path, then `pnpm format` and `pnpm lint`. It does not run the changed-tests
  command or a typecheck: the lead does.
- The build runs the same narrow files, `pnpm format` and `pnpm lint`. The lead runs the changed tests and the typecheck
  once at the end, outside any box; CI runs the rest.
- This plan was checked with `plancheck.sh --draft` only; nothing was run.

## Size

1. Slice 1, the whole host: 415 lines (`GitHubBuildHost.ts` 170, `Routes.ts` 70, `Translate.ts` 70, `Settings.ts` 55,
   `Branch.ts` 40, `index.ts` 10), plus the stand-in GitHub, three vectors and the laws. One pull request: the host is
   useless in parts, and the dogfood runner needs it whole.

About 415 product lines, about 7 agent hours, 70% sure. The doubt is the stand-in GitHub that keeps state across the
`Answer` list (G2, G3, G6), likely sent back once, and the three vectors, one of which (a time limit) the tests step may
have to make on a throwaway branch. Budget basis: 2156's plan priced slices of 300 to 400 lines at about $12 to $14 a
step. Tests at about $16 (the stand-in), build at about $14, review at about $8, one likely send-back at about $10.

Estimate: 4 steps, $48

## New names

- `cicd.pipeline.run.id`, `vcs.ref.head.revision`, `vcs.ref.head.name`, `error.type`, `http.response.status_code`:
  OpenTelemetry's, as 2156's plan read them in the installed semantic conventions 1.43.0. `kalfa.ci.github.*`: decision
  0063's form.
- GitHub's words, kept as GitHub writes them in code and quoted in prose: "workflow run", job, annotation, ref,
  `head_branch`, `run_attempt`, `conclusion`.
- Code names: `Routes`, `GetCommit`, `CreateRef`, `GetRef`, `DeleteRef`, `ListRuns`, `GetRun`, `ListJobs`,
  `ListAnnotations`, `Branch.branch`, `Branch.build`, `BranchPrefix`, `hostBuild`, `Repository`, `timedOut`, `asked`,
  `found`, `poll`.
- New domain words, for `kalfa/ci/GLOSSARY.md`:
  - **CI's branch**: the branch CI makes at a build's commit so the host starts the build, named from the build id and
    deleted after the build ends. _Avoid_: build branch, temp branch, trigger ref.
  - **Look-back**: how far before `since` the host reads runs when it lists what changed, so a run started earlier and
    still changing is not missed. _Avoid_: window, grace, buffer.

## Records

- `kalfa/ci/GLOSSARY.md` gains the two terms above.
- `kalfa/ci/README.md` gains the GitHub host section (see the files table).
- `kalfa/AGENTS.md`'s import order gains: `@kalfa/ci/github` imports CI's core and the GitHub client, and ranks above
  both.
- No decision record: D1 applies 0058 as written. If the lead does not agree with D1, the ticket's blocker 1956 stays, and
  that is a comment on 2164, not a decision.

## What this cannot tell us

- Nothing here was built, type-checked or run. Whether each route text and query key compiles against the pinned
  description is the tests step's first typecheck.
- Whether D3's rule holds for every way a run is canceled: it was read from two real runs of one kind (a freeze cancel);
  the `stop the run` and time-limit cases come from the research note and check.yaml's comments, not from a run read here.
- Whether making a branch at a commit that changes a workflow file needs the `workflows` permission on the App, or the
  `workflow` scope on a person's token: from memory, not checked. G2's class (l) shows the host fails loudly if so.
- Whether a branch delete starts a run: the research note says a delete fires a `push` event; `event=push` and the
  branch filter keep such a run out of CI's builds, but it would still take a runner if check.yaml listened. The dogfood
  runner's check.yaml change must skip a delete (`github.event.deleted`).
- Whether 30 seconds is a good poll for CI: it is `@kalfa/github`'s default, not ours; the first week of dogfood spans
  says.
- 2156's seam may still change while its slice 2 is built; every `BuildHost` name here is its plan's.

## Open questions

None.

D1 and D2 pick how the code does what 0058 and the ticket already say, and the lead's read settles them; none goes to the
owner. The owner's own calls for dogfooding (where CI runs, which login) are in `.kalfa/quests/kalfa-ci-dogfood-PATH.md`.

## Findings

- check.yaml's `ci-required` ends `failure`, not `cancelled`, when a person or the freeze cancels the run (run
  46215864934, 2026-11-29). Today's sev tooling reads a full run's word as its verdict
  (`.agents/skills/sev/SKILL.md`, "Judgment"); a reader of `ci-required` alone would read a freeze cancel as red. Not
  fixed here.
