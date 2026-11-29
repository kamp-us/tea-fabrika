# @kalfa/ci

Our CI: which builds of a repository run, and which start first when there is not room for all of them. CI knows
commits, never change requests. The words are in [`GLOSSARY.md`](./GLOSSARY.md).

The package holds two things that do not meet:

- **The core** (`@kalfa/ci`): the values, the facts CI keeps on the Ledger, `Slots`, `Read` and the `ci` settings. It
  is pure so far: no host and no Ledger call. The service that asks a build host and writes to the Ledger comes next.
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
