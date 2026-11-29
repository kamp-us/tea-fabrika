# @kalfa/ci

Our CI: which builds of a repository run, and which start first when there is not room for all of them. CI knows
commits, never change requests. The words are in [`GLOSSARY.md`](./GLOSSARY.md).

The package holds three things:

- **The core** (`@kalfa/ci`): the values, the facts CI keeps on the Ledger, `Slots`, `Read` and the `ci` settings. It
  is pure so far: no host and no Ledger call. The service that asks a build host and writes to the Ledger comes next.
- **The GitHub host** (`@kalfa/ci/github`): a build host over `@kalfa/github`, described below. It imports the core and
  the GitHub client; the core imports nothing of it.
- **The docs-only classifier** (`@kalfa/ci/DocsOnly`), described at the end.

The core imports from this repository's packages only Source control (`@kalfa/git/CommitId`), Configuration
(`@kalfa/config`) and the Ledger (`@kalfa/ledger`).

## The values

- A **request id** is the asker's own Ledger entry id, with no format of its own. A **build id** is
  `buildFor(request)`, which is the Ledger's `child("build", request)`: `build:<request id>` while that fits in 255
  characters, and a hash after. A plain entry id is never a build id.
- A **priority class** is a lowercase letter, then up to 62 lowercase letters, digits or `-`. A **job name** is a
  letter or digit, then up to 99 letters, digits, `_`, `.` or `-`.
- A `BuildRequest` is a commit, a class, and the jobs when the asker names them (one at least, or left out).
- A build is `Waiting`, `Running`, `Passed` or `Failed`. An ended build keeps the host's whole report in `jobs`.

## The facts and their ids

Each fact is one Ledger entry. The entry's `type` is the fact's tag and its body is the rest of the fact as JSON.
`toEntry` makes the entry and its id, and `fromEntry` reads a fact back; an entry of another type, or a body that is
not the fact's, is a `SchemaError`.

| Fact | Entry id | What it holds |
|---|---|---|
| `Requested` | the request id | the request id, commit, class, and each job with whether it counts |
| `Admitted` | `child("admitted", build)` | the build |
| `Ended` | `child("ended", build)` | the build, and the host's verdict for each job |

A request keeps whether each job counts as the settings said when it was asked, so a later change of `ci.jobs` never
turns an old verdict around.

## Slots

`Slots.empty(values)` starts from the settings, and `slots.apply(fact)` gives a new value and the work the fact asks
of the host. It never changes the value it was called on, so two folds of the same facts are `Equal`.

- A request of a class `ci.classes` does not list is `UnknownClass`. A request of a build on record changes nothing.
- An admit of a build that is not waiting, or an ending of one that is not running, is `NoSuchBuild`.
- Only an admit asks for work: one `Start` of its build, commit and job names.

`slots.admit()` is the admit a free slot gives now: the waiting build of the highest class, and the oldest request of
that class. It is none while the running builds fill `ci.slots`, or while nothing waits. An ended build takes no slot.

## Read

A `Read` is a question answered from a value of `Slots`. `Read.build(id)` answers where a build stands, and
`NoSuchBuild` when it is not on record. A build passes when every job that counts passed; a counting job missing from
the host's report failed, and a job that does not count changes nothing. `read.answer(slots)` answers a read from any
fold.

## Errors

| Error | When |
|---|---|
| `UnknownClass` | a class `ci.classes` does not list |
| `UnknownJob` | a job `ci.jobs` does not list |
| `NoSuchCommit` | a commit the host does not hold |
| `NoSuchBuild` | no build of this id where the ask needs it |
| `HostError` | the host could not do what it was asked |
| `CiRefused` | the Ledger will not keep a fact: its `reason` is `AdmissionRefused`, `TooBig` or `IdReused` |
| `CiUnavailable` | CI could not answer now: its `reason` is `Unreachable`, `StorageFailed`, `BadRow`, `HostError` or `RevisionConflict` |

The reason of `CiRefused` and `CiUnavailable` is also their `cause`, so a print names it. A caller that retries reads
the reason first: a retry never helps after `BadRow`.

## Settings

| Setting | Value | Default |
|---|---|---|
| `ci.classes` | the priority classes, at least one, each once, highest first | `["fix", "main", "normal"]` |
| `ci.slots` | how many builds run at once, a whole number from 1 | 5 |
| `ci.jobs` | each job as `{ name, counts }`, at least one, each name once, at least one that counts | none: required |
| `ci.conflicts` | the most conflicts in a row one call takes, a whole number from 1 | 10 |

An app joins `Settings.all` into its own group; `Settings.Values` is what `Slots.empty` takes.

## The GitHub host

`@kalfa/ci/github` runs builds on GitHub Actions. `layer({ repository, settings })` is a `BuildHost` that needs any
`GitHub` service from `@kalfa/github`, and names no login.

- **Start.** `start` looks for a run of the workflow on CI's branch for the build (`<prefix>/<build id>`, written so git
  takes it). When there is none, it makes that branch at the commit, and the push starts the run. A repeat finds the run,
  or the branch at the same commit, and starts nothing; CI's branch at another commit fails `HostError`.
- **Holds.** `holds` reads the commit by its id, so a commit kept only on a candidate ref is held too.
- **Changes.** `changes` asks for one page of the workflow's runs every `github.poll-interval` (30 seconds by default),
  and reports each run on CI's branches that changed after the reader joined. `@kalfa/github`'s `watch` will take its
  place when it lands; the poll is one call. A 5xx answer, a lost connection or a rate limit waits and asks again; any
  other failure ends the stream with `HostError`. `list(since)` reads the runs created since `since` minus the look-back.
- **Endings.** A run `success` or `failure` is an ending with each asked job's verdict (`skipped` is left out). A run
  `cancelled` is still an ending when the build was red before it was canceled: a job failed before the first cancel, a
  canceled job's own step failed (check.yaml's `stop the run`), or a job hit its time limit, which GitHub writes only as
  the note `has exceeded the maximum execution time of`. Otherwise it is a cancel. CI's branch is deleted at the poll after
  its ending was reported.
- **Cancel.** `cancel` fails `HostError`: ticket 2165 builds it.
- **Errors.** Every GitHub failure is `HostError`. The step's span names why: `error.type` is the GitHub reason's tag, and
  `http.response.status_code` its status. Nothing GitHub said goes further.

What the app must give it:

- **A login that may start a run.** A push made with a workflow's own `GITHUB_TOKEN` starts no run, so the app logs in
  as a person or as an installation. The login is the app's wiring, never this host's.
- **These permissions:** contents, to read a commit and make and delete a branch; actions, to read runs and jobs;
  checks, to read a job's notes; workflows, when a commit to build changes a workflow file.
- **A time limit on a step,** not only on a job, where a limit should end red: a job past its `timeout-minutes` ends
  `cancelled`, and only its note tells it from a cancel.

| Setting | Value | Default |
|---|---|---|
| `ci.github.workflow` | the workflow file that is the build, as `check.yaml` | none: required |
| `ci.github.branch-prefix` | the prefix of CI's branches: parts of letters, digits and `-`, joined by `/` | `kalfa-ci` |
| `ci.github.page-size` | how many runs one page asks for, 1 to 100 | 100 |
| `ci.github.lookback` | how far before `since` a list reads runs, as `6 hours` | `6 hours` |

An app joins `Settings.all` from `@kalfa/ci/github` into its own group, beside `@kalfa/github`'s.

## The docs-only classifier

`src/DocsOnly.ts` says what kind of change each repo-relative path is: `code` when a program or a test reads it,
`instructions` when an agent reads it as its instructions (skill prose, `AGENTS.md`, `CLAUDE.md`, an agent's
definition), and `docs` for Markdown that nothing reads. Markdown is docs unless a reader is named for it, so a
`GLOSSARY.md` and every `kalfa/` Markdown file but `kalfa/config/README.md` are docs. Why: an instruction file takes a
quick edit with no test first.

Two users read it, and must agree:

- `.github/ci/changes.mjs`, the changes job's classifier, which skips the heavy jobs on a docs-only
  change (`check.yaml` links this package before it runs).
- `.agents/skills/lead/scripts/pr/Arm.ts`, which arms a docs-only pull request on its automatic check.

`DocsOnly.ts` imports nothing, so CI can run it before any install; a lint rule holds that. Its laws are in
`src/DocsOnly.test.ts`, and the table every tool's law reads is `src/DocsOnly.test-support.ts`.
