# Plan: @kalfa/ci/github, start a build by a pushed branch and read how it ended (ticket 2164)

This is the kalfa packages (`kalfa/`): `@kalfa/ci` and its new entry point `@kalfa/ci/github`. It is not `next/` and not
today's frozen tooling. The ticket is https://github.com/kamp-us/tea-fabrika/issues/2164. Its parent is CI's protocol,
https://github.com/kamp-us/tea-fabrika/issues/1756 (decision 1802), with the owner's answers on its gaps from
https://github.com/kamp-us/tea-fabrika/issues/1893. Its blockers are done: 2156 landed as
https://github.com/kamp-us/tea-fabrika/pull/2722 (plan `.kalfa/quests/kalfa-ci-2156-PLAN.md`), 2157 as
https://github.com/kamp-us/tea-fabrika/pull/2747 (plan `.kalfa/quests/kalfa-ci-2157-PLAN.md`), and 1944, 1946 and 1956
are closed. 1948 (`watch`) is still open: see D2. Words: `kalfa/ci/GLOSSARY.md`; new words are under `## New names`.

This is the second plan for the ticket. The first lives on branch `fabrikalfa/kalfa-ci-2164` (closed pull request
https://github.com/kamp-us/tea-fabrika/pull/2494). Its code passed one review and two rechecks (merge-ready on
2026-11-29, then sent back once only to split its test support by owner). Main was rewritten under it since. **This plan
keeps that design and says exactly what changes to fit main.** The agent starts each file from the old branch
(`git show origin/fabrikalfa/kalfa-ci-2164:<path>`) and applies the changes below. It never merges or rebases the branch.

```ts
// The whole idea, a sketch. Read against main, Effect 4.1.3 and @kalfa/github on main; not type-checked.
import * as CiGitHub from "@kalfa/ci/github";

// Layer<BuildHost, never, GitHub.GitHub>: any GitHub service, whatever login the app gave it (D1).
const host = CiGitHub.layer({
  repository: CiGitHub.Repository.make({ owner: "kamp-us", name: "tea-fabrika" }),
  settings,
});

// holds(c)        GET  /repos/{o}/{r}/commits/{ref}                               404 or 422 -> false
// start(b, c, js) GET  /repos/{o}/{r}/actions/workflows/{wf}/runs ?event=push&branch=kalfa-ci/<b>   a run -> found
//                 POST /repos/{o}/{r}/git/refs { ref: "refs/heads/kalfa-ci/<b>", sha: c }        422 -> GetRef, same sha -> found
// cancel(b)       HostError, sends nothing: 2165 (D8)
// changes         every GitHub.poll: one page of the workflow's push runs, then the jobs of each run that changed
// list(since)     GitHub.pages over the push runs created since (since - ci.github.lookback), updated at or after since
const live = CI.layer(values, repository).pipe(
  Layer.provide([host, ledger]),
  Layer.provide(gitHubLive),
);
```

## Doubts, read first

Each is a call this plan takes and builds on. D3 to D6 are under 80%. None goes to the owner: each picks how the code
does what 2164, 1893 and the decisions already say.

- **D3. A run GitHub ended `cancelled` is an ending, not a cancel, when the build was red before anything canceled it
  (75%).** Red before the cancel means: a job ended `failure` before the first canceled job's `completed_at`; or a
  canceled job's own step failed before that job's first `cancelled` step (a red job that canceled its own run); or a
  canceled job carries GitHub's time-limit note. Else it is `HostCanceled`. This matters more on main than it did: CI's
  fiber now keeps every `HostCanceled` as `Canceled` by `person` (2157's law C10), so a red run read as a cancel would
  lose its verdict for good. A `failure` after the first cancel is the freeze or person case: today's `ci-required` runs
  `if: always()` and fails after a cancel (`.github/workflows/check.yaml`, job `ci-required`). Today's check.yaml no
  longer cancels its own run ("no job cancels"), but the workflow is a setting, so the rule stays general. Settles it:
  the three real-run vectors, and 2165, which reads the same fields.
- **D4. CI's branch is deleted one poll after its ending was reported (75%).** `BuildHost` has no "the ending is
  written" call. CI's one fiber pulls `changes` one element at a time and appends `Ended` before it pulls again
  (`kalfa/ci/src/CI.ts`, the fiber), so by the next poll the ending is on record. The run keeps its `head_branch` after
  the delete, so `start` and `list(since)` still find it. A failed delete is logged and tried at the next poll; it never
  fails `changes`. Settles it: 2159's restart law, the first to read a deleted branch's run.
- **D5. `HostError` stays empty; the why goes on the host's span (75%).** 2156's D5 left this to 2164. Keeping the
  cause, as `.kalfa/patterns/effect-errors-keep-their-cause.md` asks, needs `Hidden.Cause` from `@kalfa/diagnostics` in
  the core, and 2156's accepted line says the core imports from kalfa only `@kalfa/git`, `@kalfa/config` and
  `@kalfa/ledger`. Changing that line is the owner's, so this plan does not. The host sets `error.type` (the GitHub
  reason's `_tag`: `ClientError`, `ServerError`, `Unavailable`, `Undecodable`, `LoginFailed`, or `RateLimited`) and
  `http.response.status_code` when there is one, on its own span, and fails `new HostError()`. A `HostError` is never
  stored, so adding a cause later loses no fact. Settles it: the first time a person must find why CI stopped.
- **D6. `changes` waits and asks again on a failure GitHub may get over, and fails only on one a retry cannot help
  (75%).** CI's fiber stops for good when `changes` fails (2156's D4) until 2159, so one 502 would stop every ending.
  Re-grounded for PR https://github.com/kamp-us/tea-fabrika/pull/2730: `@kalfa/github` now waits out a rate limit
  inside `send` and fails `RateLimited` at once, with no sleep, only when the wait would pass `github.longest-wait`
  (15 minutes by default; `kalfa/github/README.md`, "Errors"). So the old rule "wait until `until`" now only covers a
  limit longer than that bound, and never waits twice. The table:

  | What a poll fails with                                        | `changes`                                                                                      |
  | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
  | `ServerError`, `Unavailable`                                  | why on the span; the next poll asks again                                                      |
  | `RateLimited` (the client already gave up waiting)            | why on the span; sleeps until `until`, then polls                                              |
  | `LoginFailed` whose `cause` is `ServerError` or `Unavailable` | as a `ServerError`: the next poll (the outage rule of `@kalfa/codehost/github`'s `loginError`) |
  | `ClientError`, `Undecodable`, any other `LoginFailed`         | fails the stream with `HostError`                                                              |

  `holds`, `start` and `list` turn every failure into `HostError` (the ticket), save the "not there" answers each names.

The calls at or over 80%:

- **D1. The host takes any `GitHub` service and names no login (85%).** Settled with the owner and lead on 2026-11-28
  (the old plan's D1): decision 1797 puts logins behind the client, and `GitHub.call` sends with whatever the live Layer
  logged in as. 1956 is now closed, so the app's wiring for an installation is
  `GitHubLive.layer({ login: <an installation login>, settings })`; the README says so. Phase 1 of dogfooding uses the
  owner's own token. The host never sees a token.
- **D2. `changes` polls one page every `GitHub.poll`, not `watch` (80%).** Settled by the owner and lead on 2026-11-28.
  The facts did not change: `GitHub.watch` is not on main (`kalfa/github/src/GitHub.ts` has no `watch`), and 1948 and
  1947 (ETags) are open on 2026-11-30. The poll is one function, so the switch to `watch` is one call. The README says
  the ticket's `watch` line waits on 1948.
- **D7. CI reads GitHub's jobs by exact `name`, and leaves out a job not asked for (80%).** A branch push cannot pick
  jobs. A job asked for and missing from the run is left out, and the core already reads a missing counting job as
  failed.
- **D8. `cancel` fails `HostError` and sends nothing until 2165; the shared laws keep their cancel clause through the
  test's own wrapper (80%).** On main, `BuildHostTest.ts` has no `Subject.cancels` switch (the old branch added one; it
  never reached main), and H3 always draws class (w), a cancel of a running build. CI sends no cancel of its own yet
  (`kalfa/ci/src/CI.ts`: "CI sends no cancel of its own yet"), so a failing `cancel` reaches no caller. In the suite's
  runner, the test's wrapper around the host (it already moves the clock after each `start`) answers `cancel` by having
  the stand-in GitHub cancel the run as a person on GitHub would, then moving the clock one poll. So H3's (w) still holds
  on this host, and checks the half this ticket owns: a run a person canceled on GitHub reads as `HostCanceled`. The
  shared suite is not touched, and 2165 deletes the wrapper's `cancel` when the real one lands. The other way, putting
  `Subject.cancels` back into the shared suite, was not taken: it weakens H3 for this host and edits 2156's file.
- **D9. `@kalfa/github` is an optional peer and a dev dependency of `@kalfa/ci`, never a dependency (85%).**
  `@kalfa/codehost` already does this for its `/github` entry point (`kalfa/codehost/package.json`, its law K1), so a
  user of CI's core alone installs no GitHub client. The old plan made it a dependency; the sibling's shape is newer.
- **D10. The stand-in GitHub answers through `@kalfa/github/test` (85%).** The ticket asks for laws "on the
  `@kalfa/github/test` fake". The old stand-in built its own `GitHub.of(...)` and so skipped the fake's rate-limit
  waiting, which main now has. Here the stand-in is a list of `GitHubTest.Answer`s over one model, served by
  `GitHubTest.layer(answers, { poll, longestWait })`, so a rate-limited reply runs the client's own wait. A thin wrapper
  over that layer's `send` adds what no reply can say (a dropped connection, `Unavailable`; a failed login,
  `LoginFailed`) and one `Effect.yieldNow` per request, so calls made at once meet at GitHub.
- **D11. The entry point imports the core, `@kalfa/github`, and two of the core's own dependencies: `@kalfa/config`
  for `Setting.make` and `@kalfa/git/CommitId` as a type (80%).** The ticket says "only the core and @kalfa/github".
  Both extra imports are packages the core already depends on, so the package's dependencies do not grow; the old
  review accepted `@kalfa/config`. The old code dodged `CommitId` with `Parameters<BuildHost["Service"]["holds"]>[0]`,
  which reads worse than the import. If the lead reads the ticket line strictly, the `Parameters` form comes back and
  nothing else changes.

## What changed since the first plan

Each line is a fact on main today, with what it changes here.

1. **`BuildHost` has `cancel` and H3 requires it** (`kalfa/ci/src/BuildHost.ts`, `kalfa/ci/src/BuildHostTest.ts`). No
   `Subject.cancels`. See D8.
2. **2157's rule: a host cancel with no CI cancel on record is a person's** (law C10; the 2158 comment of 2026-11-30).
   D3's line between an ending and a cancel now decides `Failed` against `Canceled` by `person` on the Ledger. G10 (new)
   draws it through CI.
3. **`@kalfa/github` waits out rate limits itself** (PR 2730; `github.longest-wait`, `kalfa/github/src/internal/limit.ts`)
   and **`GitHubError.reason` gained `LoginFailed`** (1953, 1956). See D6, D10, and the error table under The host.
4. **The custom tooling is cut** (https://github.com/kamp-us/tea-fabrika/issues/2610, decision 0096): no
   `oxlint-plugins/`, so the old pin test `oxlint-plugins/layers.test.ts` (old L1) is dropped; the rows stay in the root
   `layer-rules.json` and `boundary-rules.json`, checked by `pnpm lint:layers` and `pnpm lint:boundaries`. No
   `plancheck`, no `survivors.ts`, no tests-step and build-step split: one agent writes the laws, then the build, in
   that commit order. Per-package rule files (https://github.com/kamp-us/tea-fabrika/issues/2501) are still open, so
   decision 2563's "split your rows out" does not bite yet, by its own consequence line.
5. **Each module owns its test support** (decision 2563). The split the old review asked for is the starting shape
   (Files). The small generator tools (`between`, `pick`, `text`, `SEED`, `asBuildId`, `buildText`, `toCommit`,
   `toJob`, `eventually`, `HEX`, `ID_CHARS`, `LOWER`) are already exported by `kalfa/ci/src/BuildHost.test-support.ts`;
   the new files import them from there and copy none.
6. **`@kalfa/codehost/github` exists** (`kalfa/codehost/src/github/`): the shape for the manifest (D9), the rule rows
   (`kalfa-codehost-github`, layer 3) and the rank sentence in `kalfa/AGENTS.md`.
7. **Today's check.yaml runs `push` only on `main`** and cancels nothing of its own. A push to CI's branch starts no
   run on this repository until the dogfood runner, https://github.com/kamp-us/tea-fabrika/issues/2495, changes the
   workflow. Nothing in this ticket needs a real run; the owner step below does.

Not changed, read on both trees: the route texts and fields the old `Routes.ts` uses still compile against
`@octokit/openapi-types` 29.0.1 (the catalog pin), `GitHub.route`, `call` and `pages` keep their signatures, and
`GitHubTest.Answer` is still `{ route, reply }`. Effect is 4.1.3.

## What changes, in one paragraph

`@kalfa/ci` gains the entry point `@kalfa/ci/github`, a `BuildHost` over `@kalfa/github`. It declares eight operations
in GitHub's route text, each with a Schema for only the fields it reads. `holds` reads the commit. `start` finds a push
run on CI's branch for the build, else makes the branch `refs/heads/<prefix>/<build>` at the commit; a repeat starts
nothing. `cancel` fails `HostError` until 2165. A pure translation turns a GitHub "workflow run" and its jobs into a
`HostBuild`. `changes` polls one page of the workflow's push runs and reports each run on CI's branches whose state
changed after the reader joined; `list(since)` reads the runs as pages. The branch is deleted the poll after its ending
is reported. A settings group `ci.github` holds the workflow, the branch prefix, the page size and the look-back. The
host passes `@kalfa/ci/test` on a stand-in served by `@kalfa/github/test`. Out of scope: cancel on GitHub (2165), the
gate (2166), webhooks (2167), `watch` (1948, D2), the job token check of decision 1879, and 2541 and 2542 (below).

## Searched first

- `rg -il "workflow run|build host|GITHUB_TOKEN|time limit|timeout-minutes"` and `rg -il "installation token|branch
  push|poll|rate limit"` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` and
  `.kalfa/research`: decisions 1746, 1802, 1816, 1833, 1879, 1888; the glossary map; the patterns
  `effect-reach-for-what-ships.md` and `effect-errors-keep-their-cause.md` (D5); the research note
  `ci-shard-time-limits.md`. Each hit was read. 1879 puts the job token check in `@kalfa/ci/github` too, and its test
  showed a pushed branch's job gets the token: not this ticket. 1833 and 1888 are Delivery's. No hit changes a call.
- Decisions since the first plan: the eleven that landed between the two plans. 0096 (one agent writes laws and build), 2563 (each package owns its
  parts) and 2655 (the App logs in with `@octokit/auth-app`) touch this plan; 2655 only through D1.
- `kalfa/ci/GLOSSARY.md`: **Build** avoids "workflow run"; **New build** says a re-run is never an attempt of CI's
  build (R3); **Canceled** and **Failed** say a time limit is failed, never canceled (R2).
- PR 2494's review and two rechecks (its comments, 2026-11-29): the four faults found and fixed (step order in D3, the
  first-poll baseline, two unguarded guards, a running build re-reported) each keep their law here (R2, G9, G2, G5,
  G3). Their two open edges became 2541 and 2542.
- Real runs read through REST on 2026-11-30: `GET /repos/kamp-us/tea-fabrika/actions/workflows/check.yaml/runs?event=push`
  answers `event`, `head_branch`, `status`, `conclusion`, `run_attempt`, `run_started_at` and `updated_at` in whole
  seconds (run 46393445616). The old branch holds three vectors from real runs: 46215864934 (a freeze cancel),
  a run its own `stop the run` canceled, and 46212474889 (a job past its time limit, with its annotation). GraphQL is
  refused in this session and not needed.

## How others do it

- **Erlang/OTP:** `changes` is a process that polls on a timer and sends messages; CI's layer scope is its supervisor.
  A transient failure waits and asks again inside the process, as a `gen_server` with `erlang:send_after` would; a fault
  it cannot fix crashes it for the supervisor (D6). (https://www.erlang.org/doc/apps/stdlib/gen_server.html, from
  memory, not fetched.)
- **Elm:** the translation from GitHub's JSON to a `HostBuild` is a pure decoder, `Translate.hostBuild`, tested with no
  GitHub at all; the host is the effect runner around it.
- **Kubernetes:** list, then watch. `list(since)` is the list; `changes` is the watch, held by each run's state instead
  of a resource version (https://kubernetes.io/docs/reference/using-api/api-concepts/#efficient-detection-of-changes,
  from memory).
- **GitHub's own docs:** a push made with a workflow's `GITHUB_TOKEN` starts no new run ("Triggering a workflow from a
  workflow"); on a rate limit, wait until `x-ratelimit-reset` or `retry-after` ("Best practices for using the REST
  API"). From memory, not fetched; the compiler checks every route text and query key against the pinned description.
- **Our own sibling:** `@kalfa/codehost/github` maps every client failure through one function per kind of call and
  reads a `LoginFailed` over an outage as unavailable. This host does the same.

## The shape

### The operations

`kalfa/ci/src/github/Routes.ts`, kept from the old branch as it is: `GetCommit`, `CreateRef`, `GetRef`, `DeleteRef`,
`ListRuns`, `GetRun`, `ListJobs` (with each job's `steps` and their `conclusion`, in order), `ListAnnotations`, and
the Schemas `Run`, `Job`, `Annotation`. Six are the ticket's. `GetRef` lets a repeat of `start` tell CI's branch at the
same commit from one at another. `ListAnnotations` is the only place GitHub writes the time-limit note (a job's id is
its check run's id), and is asked only for a job that ended `cancelled`. `GetRun` is declared as the ticket asks and
first called by 2165.

```ts
// kalfa/ci/src/github/Routes.ts, the old branch's shape. Only the fields the host reads.
export const Run = Schema.Struct({
  id: Schema.Int,
  head_branch: Schema.NullOr(Schema.String),
  head_sha: Schema.String,
  status: Schema.NullOr(Schema.String),
  conclusion: Schema.NullOr(Schema.String),
  updated_at: Schema.DateTimeUtcFromString,
  run_started_at: Schema.optionalKey(Schema.DateTimeUtcFromString),
  run_attempt: Schema.optionalKey(Schema.Int),
});
export const ListRuns = GitHub.route(
  "GET /repos/{owner}/{repo}/actions/workflows/{workflow_id}/runs",
  {
    query: {
      event: Schema.optionalKey(Schema.String),
      branch: Schema.optionalKey(Schema.String),
      created: Schema.optionalKey(Schema.String),
      per_page: Schema.Int,
    },
    success: Schema.Struct({ workflow_runs: Schema.Array(Run) }),
  },
);
```

### CI's branch

`kalfa/ci/src/github/Branch.ts`, kept as it is. A build id holds `[A-Za-z0-9_.:-]`, up to 255 characters. Git refuses
`:` and `..` and a part that starts with `.`, so `_` is written `__`, `:` is `_c` and `.` is `_d`, and the text is cut
into parts of at most 200 characters joined by `/`. `build(p, branch(p, b))` is `Some(b)`, and any name `branch` did not
make is `None`.

```ts
export const branch: (prefix: BranchPrefix, build: BuildId) => string                 // "kalfa-ci/build_cland-41"
export const build:  (prefix: BranchPrefix, name: string) => Option.Option<BuildId>    // None: not CI's branch
```

### The translation

`kalfa/ci/src/github/Translate.ts`, kept as it is (the fixed step-order rule included).

```ts
export const hostBuild: (input: {
  readonly build: BuildId; readonly run: Run; readonly jobs: ReadonlyArray<Job>
  readonly timedOut: ReadonlySet<number>      // ids of canceled jobs whose notes hold the time-limit note
  readonly asked: ReadonlyArray<JobName>
}) => Option.Option<HostBuild>                 // None: queued, waiting, requested or pending
```

| GitHub says                                                                                                          | `HostBuild`                                        |
| -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| run `in_progress`                                                                                                    | `HostRunning { at: run_started_at ?? updated_at }` |
| run `queued`, `waiting`, `requested`, `pending`                                                                      | none                                               |
| `completed`, `success` or `failure`                                                                                  | `HostEnded { at: updated_at, jobs }`               |
| `completed`, `cancelled`, red before the cancel (D3)                                                                 | `HostEnded`                                        |
| `completed`, `cancelled`, otherwise                                                                                  | `HostCanceled { at: updated_at }`                  |
| `completed`, any other conclusion (`timed_out`, `startup_failure`, `action_required`, `neutral`, `skipped`, `stale`) | `HostEnded`, every asked job failed                |

`jobs` holds each asked job GitHub listed, by exact name: `success` is `passed`, `skipped` is left out, a job in
`timedOut` is `failed`, any other conclusion is `failed`. The note is GitHub's text `has exceeded the maximum execution
time of`, a constant beside its vector, not a setting.

### The host

`kalfa/ci/src/github/GitHubBuildHost.ts`, from the old branch with the changes marked **new**.

```ts
export class Repository extends Schema.Class<Repository, { readonly brand: unique symbol }>("@kalfa/ci/github/Repository")({
  owner: Schema.NonEmptyString, name: Schema.NonEmptyString }) {}
export const layer: (options: { readonly repository: Repository; readonly settings: Settings.Values })
  => Layer.Layer<BuildHost, never, GitHub.GitHub>
```

- `holds(commit)`, span `ci.github.holds`: `GetCommit` with `ref` the commit id. 200 is true; a `ClientError` 404 or 422
  ("No commit found for SHA") is false; any other failure is `HostError`. Any ref that keeps the commit is enough, so a
  commit only on `refs/kalfa/candidates/<id>` is held.
- `start(build, commit, jobs)`, span `ci.github.start`: records the asked jobs and the host's own first-start time for
  the build; `ListRuns` with `event=push` and `branch` the build's branch, one page, and a run whose `head_branch` is
  that branch is the build, found. Else `CreateRef`. A `ClientError` 422 reads `GetRef`: the same commit is found;
  another commit, or a 422 for another reason, is `HostError`. **New:** a found run adds `kalfa.ci.github.run` (GitHub's
  run id) to the span, the one place the link from a build to its run is recorded before 2165.
- `cancel`: **new**, fails `HostError` and sends no request (D8). No span: 2165 adds `ci.github.cancel`.
- `changes`: as the old branch, with the fixes of its review rounds. Each reader takes its join time from the app's
  clock when its stream starts. Every `GitHub.poll` it sends the deletes owed, then reads one page of `ListRuns`
  (`event=push`, `per_page` the setting), keeps runs on CI's branches, and for each run whose
  `(status, conclusion, updated_at, run_attempt)` moved reads its jobs (and the annotations of each canceled job),
  translates, and emits when the `HostBuild` differs from the last one it gave for that build. A running build is
  compared by tag and build only. Before the reader's first poll that answers, a run counts as a change if this host
  started its build at or after the join (the host's own clock), else if its `updated_at` is at or after the join. A
  poll moves the reader's state only when it read everything. Failures as D6 (**new**: the `RateLimited` and
  `LoginFailed` rows).
- `list(since)`, span `ci.github.list`: `GitHub.pages(ListRuns, { event: "push", created: ">=" + (since - lookback), per_page })`,
  CI's branches only, each build's newest run with `updated_at` at or after `since`, translated, once each.
- The delete, span `ci.github.delete`: each build reported `HostEnded` or `HostCanceled` at one poll gets `DeleteRef` at
  the next (D4). A 404 or 422 is done; any other failure is a warning and stays owed.

The one error mapping, **new** for `LoginFailed` (one function, `kalfa/ci/src/github/GitHubBuildHost.ts`):

| Client failure                                    | `holds`     | `start`                      | `list`      | a poll of `changes`  | the delete |
| ------------------------------------------------- | ----------- | ---------------------------- | ----------- | -------------------- | ---------- |
| `ClientError` 404 or 422                          | false       | 422 on `CreateRef`: `GetRef` | `HostError` | fails the stream     | done       |
| other `ClientError`, `Undecodable`                | `HostError` | `HostError`                  | `HostError` | fails the stream     | owed       |
| `ServerError`, `Unavailable`                      | `HostError` | `HostError`                  | `HostError` | next poll            | owed       |
| `RateLimited`                                     | `HostError` | `HostError`                  | `HostError` | sleeps until `until` | owed       |
| `LoginFailed` over `ServerError` or `Unavailable` | `HostError` | `HostError`                  | `HostError` | next poll            | owed       |
| other `LoginFailed`                               | `HostError` | `HostError`                  | `HostError` | fails the stream     | owed       |

### Settings

`kalfa/ci/src/github/Settings.ts`, kept as it is, with `Setting.make` from `@kalfa/config`, `all` and `Values`.

| Setting                   | Field          | Schema                                                                                                                                                                                                         | Default                                                   |
| ------------------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `ci.github.workflow`      | `workflow`     | a workflow file name, `^[A-Za-z0-9_.-]+\.ya?ml$`                                                                                                                                                               | none: only the repository knows its build                 |
| `ci.github.branch-prefix` | `branchPrefix` | ref parts of `[A-Za-z0-9-]` joined by `/`                                                                                                                                                                      | `kalfa-ci`                                                |
| `ci.github.page-size`     | `pageSize`     | a whole number from 1 to 100                                                                                                                                                                                   | 100, GitHub's most for these lists                        |
| `ci.github.lookback`      | `lookback`     | `Setting.DurationText` from `@kalfa/config` (above zero, finite), at most 400 days (GitHub's longest log retention for a run), as `6 hours`, decoded with `Schema.DurationFromString` where read (fix round 1) | `6 hours`, GitHub's longest job on a GitHub-hosted runner |

The poll is `github.poll-interval`, read through `GitHub.poll`. The rate-limit bound is `github.longest-wait`. Both are
`@kalfa/github`'s.

### Spans

| Span               | Attributes                                                                                                                                                                 |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ci.github.holds`  | `vcs.ref.head.revision`                                                                                                                                                    |
| `ci.github.start`  | `cicd.pipeline.run.id` (the build id), `vcs.ref.head.revision`, `vcs.ref.head.name` (CI's branch), `kalfa.ci.github.found`, and `kalfa.ci.github.run` when a run was found |
| `ci.github.list`   | `kalfa.ci.github.runs` (runs read), `kalfa.ci.github.reported` (host builds given); one per poll and one per `list`                                                        |
| `ci.github.delete` | `cicd.pipeline.run.id`, `vcs.ref.head.name`                                                                                                                                |

Each is `Effect.fn`, so `@kalfa/github`'s `github.call` and `github.pages` spans are its children. A failure adds
`error.type` and, when there is one, `http.response.status_code` (D5). No token, body, job list, setting value or
annotation text is an attribute. `cicd.*` and `vcs.*` are OpenTelemetry's, as the core uses them
(`kalfa/ci/src/CI.ts`); `kalfa.ci.github.*` is decision 1807's form.

## One value traced: a build started, then ended

Settings: workflow `check.yaml`, prefix `kalfa-ci`, page size 100, look-back `6 hours`; `github.poll-interval` 30
seconds. The core: one slot, job `ci-required` counts. The stand-in holds commit `c1` only on
`refs/kalfa/candidates/7`.

1. `holds(c1)`: `GET /repos/kamp-us/tea-fabrika/commits/c1` answers 200. True.
2. CI seats `build:land-41` and calls `start(build:land-41, c1, [ci-required])`.
3. `ListRuns ?event=push&branch=kalfa-ci/build_cland-41`: none. `CreateRef { ref: "refs/heads/kalfa-ci/build_cland-41",
   sha: c1 }`: 201. The stand-in, as GitHub would, starts push run 900 on that branch, `queued`.
4. Poll 1: run 900 `queued`: nothing. Poll 2: `in_progress`: `HostRunning`; CI already holds it as Running.
5. Poll 3: `completed`, `success`; jobs `ci-required: success`, `next (1): success`. `ListJobs`, translate:
   `HostEnded { jobs: { "ci-required": "passed" } }` (`next (1)` was not asked).
6. CI's fiber appends `Ended`; `get` answers `Passed`; ending number 1.
7. Poll 4: `DeleteRef heads/kalfa-ci/build_cland-41`: 204.
8. A second `start(build:land-41, c1, ...)`: `ListRuns` with that branch finds run 900. Found; nothing written;
   `kalfa.ci.github.run` is 900.

The same build canceled by a person on GitHub at step 5 instead: every job `cancelled` at one time, `ci-required` then
`failure` 8 seconds later (`if: always()`). No `failure` came before the first cancel, so `HostCanceled`, and CI keeps
`Canceled` by `person`; `CI.verdict` fails `BuildCanceled`.

## Generators

Each is an Effect `Arbitrary`, in the test support of the module whose laws draw it. The letters (s) to (w) are
2156's host scenes in `kalfa/ci/src/BuildHost.test-support.ts`, so this plan's letters skip them.

- `builds` (`Branch.test-support.ts`): (a) build ids of 1, 60 and 255 characters holding `_`, `.`, `:`, `-`, `..`, a
  leading `.`, `__`, `_c`; (b) names CI never made: another prefix, a bare prefix, `_x`, a lone `_`, a part over 200
  characters, a cut in another place, `main`.
- `prefixes` (`Settings.test-support.ts`): (c) `kalfa-ci`, `a/b-c`; (d) prefixes the setting refuses: empty, `a//b`,
  `.a`, `a.lock`, `a:b`, `-a/`.
- `runs` (`Translate.test-support.ts`): (e) each status and conclusion of the table, 0 to 6 jobs of drawn names and
  conclusions, asked and not asked, with and without `run_started_at`; (f) `cancelled` runs drawn as orderings: several
  canceled jobs at drawn times, a `failure` before, in the same second as, and after the first cancel, a canceled job
  with no time, step lists in drawn order (a failure before and after the job's own `cancelled` step, and none), a
  canceled job with the time-limit note and with another note; (g) a re-run, `run_attempt` 2, ending other than the
  first.
- `commits` (`GitHubBuildHost.test-support.ts`, as the rest): (h) a commit on a branch, on `refs/kalfa/candidates/<id>`
  only, and on no ref; (i) answers for `GetCommit`: 404, 422, 403, 500, a dropped connection, a rate limit past the
  longest wait, a `LoginFailed`.
- `starts`: (j) `start` 1 to 5 times, in turn and at once; (k) CI's branch already at the same commit, at another
  commit, deleted with its run kept, and a `create` run (not `push`) on it; (l) `CreateRef` refused with a 422 of another
  reason (a commit that changes a workflow file without that permission).
- `polls`: (m) 1 to 8 polls with runs that change, do not change, change only `updated_at` (with and without
  `run_started_at`), and appear on other branches and other events, with the stand-in's branch filter on and ignored;
  (n) a reader joining after some runs exist.
- `failures`: (o) each failure on a poll: 500, a dropped connection, a rate limit the client waits out within
  `longestWait`, one past it with its `until`, a `LoginFailed` over an outage, a `LoginFailed` over a refused key, 404
  (the workflow file missing), an answer that does not decode; (o2) the same on a reader's first poll, joined at 1 to
  999 milliseconds into a second, followed by starts and ends before the next poll that answers.
- `since`: (p) runs created before `since - lookback`, between, and after; updated before, at and after `since`; more
  than one page; a non-push run on CI's branch.
- `deletes`: (q) a delete answering 204, 404, 422 and 500, after an ending and after a cancel.
- `cancels`: (r) **new** a `cancel` of each kind of `HostBuild` (running, ended, canceled), of a build started and one
  never started.
- `through CI`: (x) **new** one build through `CI.layer`, ended on the stand-in by (f)'s orderings: a person's cancel
  (no failure first), a cancel after a red job, a time limit, and a plain success and failure.

No law waits on real time: the poll and the fake's rate-limit wait run on `TestClock`. The stand-in writes every time
to the whole second, as GitHub does.

## Laws

Every property law runs 100 to 200 runs under `it.effect.prop`, in memory, with `BuildHost.test-support.ts`'s `SEED`. A
law over 10 seconds lowers its runs, never its classes. Each plant is first seen red by hand.

| Law                                                                                                                                                                                                                                                                                                                                                              | Kind | Generator                                                                                                                                              | Plant                                                                                                                                                                                                                                                                  | Where                                                 |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| B1, the branch: `build(p, branch(p, b))` is `Some(b)` for every id and prefix; every branch is a valid git ref name (no `:`, `..`, part starting `.`, part over 200); every name of (b) is `None`                                                                                                                                                                | test | builds (a), (b)                                                                                                                                        | write `.` as itself: (a) red; drop the `__` escape: (a) red; take any name under the prefix: (b) red; cut no parts: (a) red                                                                                                                                            | `kalfa/ci/src/github/Branch.test.ts`                  |
| B2, the settings: (c) and the defaults decode; each of (d) is refused naming its key; `ci.github.workflow` has no default; `page-size` 0 and 101 refused; `lookback` takes `6 hours`, refuses `six`, `Infinity`, `-6 hours`, `0 seconds`, `99999999999999999 weeks`, `999999999999999 weeks` and `401 days`                                                      | test | prefixes (c), (d)                                                                                                                                      | refuse a `/` in a prefix: (c) red; let `a//b` through: (d) red; give `workflow` a default: red                                                                                                                                                                         | `kalfa/ci/src/github/Settings.test.ts`                |
| R1, the translation: each row of the table for every run of (e); only asked jobs in `jobs`; `skipped` left out; a queued run answers none; a running run without `run_started_at` dates at `updated_at`                                                                                                                                                          | test | runs (e)                                                                                                                                               | report every job GitHub listed: (e) red; read `skipped` as failed: (e) red; `HostRunning` for a queued run: (e) red                                                                                                                                                    | `kalfa/ci/src/github/Translate.test.ts`               |
| R2, a cancel or an ending (D3): each run of (f) is `HostEnded` exactly when red before the first cancel or a job has the note, the noted job `failed`; else `HostCanceled`. The three vectors answer the same                                                                                                                                                    | test | runs (f)                                                                                                                                               | read any `failure` as an ending: (f) red; take the last cancel, not the first: (f) red; count a failure in the same second as before: (f) red; count a canceled job's failed step after its own `cancelled` step: (f) red; read every `cancelled` as a cancel: (f) red | `kalfa/ci/src/github/Translate.test.ts`               |
| R3, re-runs: a run with `run_attempt` 2 is translated as any run; through CI the first ending stays, since CI writes no ending for a build that is not running                                                                                                                                                                                                   | test | runs (g)                                                                                                                                               | report the second attempt as a new build (`inWords` keyed on attempt): (g) red                                                                                                                                                                                         | `kalfa/ci/src/github/GitHubBuildHost.ci.test.ts`      |
| G1, holds: true exactly for a commit the stand-in holds, a candidate ref alone included; 404 and 422 are false; every other answer of (i) fails `HostError` with the reason's `_tag` as `error.type`                                                                                                                                                             | test | commits (h), (i)                                                                                                                                       | answer false on a 500: (i) red; read only branches' commits: (h) red; answer false on a `LoginFailed`: (i) red                                                                                                                                                         | `kalfa/ci/src/github/GitHubBuildHost.test.ts`         |
| G2, find or start: after `start` of one build 1 to 5 times, in turn and at once, the stand-in holds one branch and one run for it; same commit found; another commit `HostError`, nothing moved; a deleted branch with its run kept found, not made again; a `create` run on the branch is not the build; a 422 of (l) `HostError`; a found run's id on the span | test | starts (j), (k), (l)                                                                                                                                   | make the ref without listing runs: (k) red; take any listed run as found (`length > 0`): (j) red; drop `event: "push"` from the find: (k) red; treat every 422 as found: (l) red                                                                                       | `kalfa/ci/src/github/GitHubBuildHost.test.ts`         |
| G3, changes: each change after the reader joined is reported once, in order; an unchanged poll and a change of `updated_at` alone (with or without `run_started_at`) report nothing new; other branches and events never; a run seen before the join not replayed                                                                                                | test | polls (m), (n)                                                                                                                                         | report every run each poll: (m) red; compare a running build's time: (m) red; replay the first poll's runs: (n) red; drop the branch check, with the filter ignored: (m) red                                                                                           | `kalfa/ci/src/github/GitHubBuildHost.changes.test.ts` |
| G4, a failed poll (D6): each row of D6's table, for a poll after the first that answered; a rate limit within `longestWait` reports as if nothing failed, at the poll after the wait; one past it asks nothing before its `until`, then reports what changed meanwhile                                                                                           | test | failures (o)                                                                                                                                           | fail the stream on a 500: (o) red; retry a 404 for ever: (o) red; poll again before `until`: (o) red; fail the stream on a `LoginFailed` over an outage: (o) red                                                                                                       | `kalfa/ci/src/github/GitHubBuildHost.changes.test.ts` |
| G5, list: `list(since)` gives each of CI's builds updated at or after `since` once, across pages, none created before `since - lookback`, and never a non-push run; the query carries `event`, `created` and `per_page` from the settings                                                                                                                        | test | since (p)                                                                                                                                              | compare `updated_at` with `>`: (p) red; read only the first page: (p) red; drop `event: "push"`: (p) red                                                                                                                                                               | `kalfa/ci/src/github/GitHubBuildHost.test.ts`         |
| G6, the delete (D4): a build's branch is deleted at the poll after its ending or cancel was reported, never before; 404 and 422 done; a 500 tried again next poll and never fails `changes`                                                                                                                                                                      | test | deletes (q)                                                                                                                                            | delete in the poll that reports the ending: (q) red; fail the stream on a 500 delete: (q) red; delete after a `HostRunning`: (q) red                                                                                                                                   | `kalfa/ci/src/github/GitHubBuildHost.changes.test.ts` |
| G7, the suite: `@kalfa/ci/github` over the stand-in passes `@kalfa/ci/test`'s H1, H2 and H3 whole, with the test's wrapper moving the clock one poll after each start and end, and answering `cancel` with a person's cancel on the stand-in (D8); then the tally test checks every law ran                                                                      | test | 2156's host scenes (s) to (w)                                                                                                                          | answer `holds` from the layer's first read only: H2 red; read a run canceled with no red job as `HostEnded`: H3 (w) red                                                                                                                                                | `kalfa/ci/src/github/GitHubBuildHost.ci.test.ts`      |
| G8, through CI: `CI.layer` over this host and the memory Ledger asks for a build of a commit held only on a candidate ref, sees its branch made, answers `Passed` after the stand-in ends the run with `ci-required` success; no check run is ever made (the stand-in holds no check-run route, so a post dies)                                                  | test | scenario: one request by hand; the class is one path                                                                                                   | post a check run: red                                                                                                                                                                                                                                                  | `kalfa/ci/src/github/GitHubBuildHost.ci.test.ts`      |
| G9, a failed first poll: after each failure of (o2) on a reader's first poll, a build started (or started and ended) before the next poll that answers is reported as it is then                                                                                                                                                                                 | test | failures (o2)                                                                                                                                          | set the baseline at the first poll that answers: (o2) red; judge the join by `updated_at` alone: (o2) red; use `isGreaterThan` for the start time: (o2) red                                                                                                            | `kalfa/ci/src/github/GitHubBuildHost.changes.test.ts` |
| G12, **fix round 1**, a repeated start replays nothing: builds started before a reader joined (ended or running then) and started again after it joined, while its first poll failed and after it answered, are never reported to it; a build first started after the join is                                                                                    | test | repeats: 1 to 3 builds ended or running, started again 1 to 3 times; the first poll meets a 500, a dropped connection or a failed login over an outage | stamp each start with its own time, not the build's first start: red                                                                                                                                                                                                   | `kalfa/ci/src/github/GitHubBuildHost.changes.test.ts` |
| G10, **new**, endings through CI (C10 on GitHub): for each build of (x), `CI.verdict` answers `Passed` or `Failed` for an ending and fails `BuildCanceled` with `person` exactly for a person's cancel; a time limit is `Failed`                                                                                                                                 | test | through CI (x)                                                                                                                                         | read every `cancelled` run as `HostCanceled`: (x) red; drop the time-limit read: (x) red                                                                                                                                                                               | `kalfa/ci/src/github/GitHubBuildHost.ci.test.ts`      |
| G11, **new**, cancel until 2165 (D8): `cancel` of every (r) fails `HostError` and the stand-in receives no request                                                                                                                                                                                                                                               | test | cancels (r)                                                                                                                                            | answer `cancel` with `Effect.void`: (r) red; send `GetRun` first: (r) red                                                                                                                                                                                              | `kalfa/ci/src/github/GitHubBuildHost.test.ts`         |
| S1, spans: each host step makes its span from the Spans table with exactly those keys; `github.call` and `github.pages` spans are its children; a failure carries `error.type`; no attribute holds a token, body, job list, annotation or setting value                                                                                                          | test | starts (j), failures (o)                                                                                                                               | put the branch name on `ci.github.list`: red; name the start span `ci.github.begin`: red; drop `error.type` on a 500: (o) red; drop `http.response.status_code` on a failed step: (o) red                                                                              | `kalfa/ci/src/github/GitHubBuildHost.test.ts`         |
| T1, the types: `layer` is `Layer<BuildHost, never, GitHub.GitHub>`; a plain object is no `Repository`; a plain text is no `Settings.Values["lookback"]`                                                                                                                                                                                                          | type | type                                                                                                                                                   | require `GitHubLive` in the layer: red; type `lookback` as `string`: red                                                                                                                                                                                               | `kalfa/ci/src/github/GitHubBuildHost.types.test.ts`   |
| P1, the manifest (changed): the core's kalfa dependencies stay `@kalfa/config`, `@kalfa/git`, `@kalfa/ledger`; `@kalfa/github` is only an optional peer and a dev dependency; exports gain `./github` to `./src/github/index.ts`, a file                                                                                                                         | test | scenario: the package's own manifest at head                                                                                                           | add `@kalfa/github` to the dependencies: red; make its peer required: red; leave out `./github`: red                                                                                                                                                                   | `kalfa/ci/src/Package.test.ts`                        |
| L1, the rank: a row `kalfa-ci-github`, layer 3, paths `kalfa/ci/src/github`, imports `kalfa-ci`, `kalfa-github`, `kalfa-config`, `kalfa-git` (D11), listed before `kalfa-ci`; `kalfa-ci`'s row unchanged                                                                                                                                                         | lint | lint                                                                                                                                                   | import `@kalfa/github` in `kalfa/ci/src/Read.ts`: `lint:layers` red (sideways); import `@kalfa/codehost` in `Routes.ts`: red                                                                                                                                           | `layer-rules.json`                                    |
| L2, the package's imports: `boundary-rules.json`'s `kalfa-ci` row gains `kalfa-github`                                                                                                                                                                                                                                                                           | lint | lint                                                                                                                                                   | leave the row as is: `lint:boundaries` red on the first `@kalfa/github` import                                                                                                                                                                                         | `boundary-rules.json`                                 |

No law is host-only, so no `.integration.` file is added: every behavior is shown on the stand-in, and the vectors tie
it to real GitHub. A live run is the owner's step below.

## Is this a setting?

- The workflow, the branch prefix, the page size, the look-back: yes, `ci.github`.
- The poll interval and the rate-limit bound: yes, already `github.poll-interval` and `github.longest-wait`.
- The owner and repository: no, a layer argument, as the core takes its repository; a setting could name one the app's
  login cannot reach.
- The retry wait after a transient failure: no new setting; it is the poll interval (D6).
- The time-limit note's text: no, GitHub's words, kept with their vector.
- The escapes of the branch name and the 200-character part: no, the stored shape and a file system's limit.

## What fact is lost if it is not recorded now

- **GitHub's run id for a build.** Not on the Ledger: `HostBuild` has no field for it, and changing the seam is not
  this ticket's. It is found again from CI's branch name, which the run keeps after the delete, for as long as GitHub
  keeps the run (the repository's log retention). It now goes on `ci.github.start` as `kalfa.ci.github.run` when found.
  2165 finds it the same way.
- **Who canceled.** GitHub names no canceler; CI's own record is the only source (2158, 2165). Nothing GitHub gave is
  lost here.
- **The time-limit note.** Read once into the job's `failed`; the rule and its vector stay, so it can be read again.

## Files

| File                                                                                                 | Slice | Product lines expected | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------------------------------------------------------------------------------------------------- | ----- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `kalfa/ci/src/github/Routes.ts`                                                                      | 1     | 136                    | new, from the old branch as it is                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `kalfa/ci/src/github/Branch.ts`                                                                      | 1     | 94                     | new, as it is                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `kalfa/ci/src/github/Translate.ts`                                                                   | 1     | 126                    | new, as it is                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `kalfa/ci/src/github/Settings.ts`                                                                    | 1     | 97                     | new, as it is                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `kalfa/ci/src/github/GitHubBuildHost.ts`                                                             | 2     | 430                    | new, from the old branch: `cancel` (D8), the error table's `LoginFailed` rows and the `RateLimited` note (D6), `CommitId` imported (D11), `kalfa.ci.github.run`                                                                                                                                                                                                                                                                                                                      |
| `kalfa/ci/src/github/index.ts`                                                                       | 2     | 52                     | new, as it is                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `kalfa/ci/package.json`                                                                              | 2     | config                 | `./github` export; `@kalfa/github` optional peer and dev dependency (D9)                                                                                                                                                                                                                                                                                                                                                                                                             |
| `pnpm-lock.yaml`                                                                                     | 2     | lockfile               | the importer's new workspace link, from one `pnpm install --offline`                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `layer-rules.json`, `boundary-rules.json`                                                            | 2     | rules                  | L1, L2                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `kalfa/ci/README.md`                                                                                 | 2     | docs                   | the GitHub host: settings; what the App needs (contents: read a commit, make and delete a branch; actions: read runs and jobs, and cancel for 2165; checks: read annotations; workflows when a commit changes a workflow file); a workflow `GITHUB_TOKEN` push starts nothing; a time limit belongs on a step so it ends failed; the login is the app's (D1); the poll, not `watch`, until 1948 (D2); `cancel` until 2165; the build host table's `cancel` row names the memory host |
| `kalfa/ci/GLOSSARY.md`                                                                               | 2     | docs                   | the two words under New names                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `kalfa/AGENTS.md`                                                                                    | 2     | docs                   | the rank sentence: CI's `/github` entry point imports GitHub and ranks above it; the core does not                                                                                                                                                                                                                                                                                                                                                                                   |
| `kalfa/ci/src/Package.test.ts`                                                                       | 2     | tests                  | P1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `kalfa/ci/src/github/Branch.test-support.ts`, `Branch.test.ts`                                       | 1     | tests                  | (a), (b); B1                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `kalfa/ci/src/github/Settings.test-support.ts`, `Settings.test.ts`                                   | 1     | tests                  | (c), (d); B2                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `kalfa/ci/src/github/Translate.test-support.ts`, `Translate.test.ts`                                 | 1     | tests                  | (e) to (g) and the vectors' readers; R1, R2                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `kalfa/ci/src/github/vectors/run-freeze-cancel.json`, `run-stop-the-run.json`, `run-time-limit.json` | 1     | tests                  | from the old branch as they are (logins and runner paths already redacted)                                                                                                                                                                                                                                                                                                                                                                                                           |
| `kalfa/ci/src/github/GitHubBuildHost.test-support.ts`                                                | 2     | tests                  | the stand-in as `GitHubTest.Answer`s over one model, served by `GitHubTest.layer`, with the thin `send` wrapper (D10), a `cancel` control for a person's cancel, and (h) to (r), (x)                                                                                                                                                                                                                                                                                                 |
| `kalfa/ci/src/github/GitHubBuildHost.test.ts`                                                        | 2     | tests                  | the host's calls and spans: G1, G2, G5, G11, S1                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `kalfa/ci/src/github/GitHubBuildHost.changes.test.ts`                                                | 2     | tests                  | the host's changes: G3, G4, G6, G9, G12 (fix round 1: split by owner under oxlint's 1,000-line cap)                                                                                                                                                                                                                                                                                                                                                                                  |
| `kalfa/ci/src/github/GitHubBuildHost.ci.test.ts`                                                     | 2     | tests                  | the host under CI's suite or CI itself: G7 and the suite's wrapper (D8), R3, G8, G10                                                                                                                                                                                                                                                                                                                                                                                                 |
| `kalfa/ci/src/github/GitHubBuildHost.types.test.ts`                                                  | 2     | tests                  | T1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

`kalfa/ci/src/BuildHostTest.ts` and `BuildHost.test-support.ts` do not change. The test support imports the small
tools from `../BuildHost.test-support.ts`.

## Size

1. **Slice 1, the pure parts:** `Routes.ts`, `Branch.ts`, `Translate.ts`, `Settings.ts` (about 450 lines), with B1, B2,
   R1, R2 and the vectors. They stand and pass alone.
2. **Slice 2, the host and its wiring:** `GitHubBuildHost.ts` and `index.ts` (about 480 lines), the manifest, the lock
   file, the two rule rows, the docs, and R3, G1 to G11, S1, T1, P1, L1, L2.

One pull request, two slices, the laws of each committed before its build (decision 0096). About 930 product lines,
nearly all ported. About 4 agent hours, 75% sure: the doubt is the stand-in's move onto `GitHubTest.layer` (D10) and
the suite wrapper's cancel (D8), each new.

Checks the agent runs: `pnpm format`, `pnpm lint` (both rule files included), the new test files by path,
`nice -n 15 pnpm exec turbo run test --filter=@kalfa/ci`, then once at the end
`nice -n 15 pnpm exec turbo run test typecheck --affected` and `pnpm check`.

## New names

- OpenTelemetry's: `cicd.pipeline.run.id`, `vcs.ref.head.revision`, `vcs.ref.head.name`, `error.type`,
  `http.response.status_code`. Ours, decision 1807's form: `kalfa.ci.github.found`, `.run`, `.runs`, `.reported`.
- GitHub's words, kept as GitHub writes them in code and quoted in prose: "workflow run", job, step, annotation, ref,
  `head_branch`, `run_attempt`, `conclusion`.
- For `kalfa/ci/GLOSSARY.md`:
  - **CI's branch**: the branch the GitHub host makes at a build's commit so GitHub starts the build, named from the
    build id and deleted after the build ends. _Avoid_: build branch, temp branch, trigger ref.
  - **Look-back**: how far before the time asked about the GitHub host reads runs when it lists what changed, so a run
    started earlier and still changing is not missed. _Avoid_: window, grace, buffer.

## The follow-ups, 2541 and 2542

Neither is settled here, and neither is made harder:

- https://github.com/kamp-us/tea-fabrika/issues/2541 (a late reader whose first poll fails can miss a change in its
  join's own second): the reader keeps its join time and the host keeps each build's first start time by its own clock,
  so the choice 2541 asks for (replay or miss) is one rule in the first poll's baseline.
- https://github.com/kamp-us/tea-fabrika/issues/2542 (`list` and `changes` can date a running build differently without
  `run_started_at`): `Translate.hostBuild` stays the one place that dates a `HostRunning`, so its fix is there.

## The owner's step: one live run

Not a law, and not planned as one. With a real token on the owner's machine (D1), on a throwaway branch and a workflow
that runs on `push` to `kalfa-ci/**` (today's check.yaml runs `push` on `main` only; the workflow change is 2495's):
`start` once, see the push run made and found again on a repeat; end it; see the branch deleted and no new run from the
delete; and, if it is cheap, see a 422 when the commit changes a workflow file and the token lacks the `workflow` scope.

## What this cannot tell us

- Nothing here was built or type-checked on today's main. The ported files compiled and passed on the old branch
  against 2156's seam as it was then.
- Whether D3 holds for every way a run is canceled: it rests on three real runs and drawn orderings. A cancel between
  two steps that leaves no step `cancelled`, then an `if: always()` step that fails, would read as an ending; the old
  recheck named this with no real run to prove it.
- Whether a branch delete starts a `push` run: from memory, no. The owner's step shows it.
- Whether 30 seconds is a good poll for CI: `@kalfa/github`'s default, not ours.
- Whether `GitHubTest.layer`'s one answer per route can carry the stand-in's state across eight routes without
  friction (D10): the first law written says.

## Open questions

None for the owner. Every doubt above picks how the code does what the ticket, 1893 and the decisions say. One line
the lead may read the other way: D11, the ticket's "imports only the core and @kalfa/github".

## Findings

None outside the ticket with proof. The README line on `cancel` ("a running one is then `HostCanceled`") is true of the
memory host only; this ticket fixes it, since it adds the second host.
