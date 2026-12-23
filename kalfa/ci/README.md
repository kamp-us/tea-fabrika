# @kalfa/ci

Our CI: which builds of a repository run, and which start first when there is not room for all of them. CI knows
commits, never change requests. The words are in [`GLOSSARY.md`](./GLOSSARY.md).

The package includes these entry points.

- **The core** (`@kalfa/ci`): the values, the facts CI keeps on the Ledger, `Slots`, `Read`, the `ci` settings, the
  `BuildHost` seam and the `CI` service that asks a build host and keeps its facts on the Ledger. The memory host is
  `@kalfa/ci/memory`, and the laws every build host passes are `@kalfa/ci/test`.
- **The deferred tool** (`@kalfa/ci/program`) lets a program ask for a build and take its ending in a later step.
  Only this entry point needs the optional `@kalfa/program` peer.
- **The GitHub host** (`@kalfa/ci/github`): a build host over `@kalfa/github`, described below. It imports the core,
  the GitHub client, and two of the core's own dependencies (Configuration for its settings, Source control for the
  commit type); the core imports nothing of it. `@kalfa/github` is an optional peer, so a user of the core alone
  installs no GitHub client.

The core imports from this repository's packages only Source control (`@kalfa/git/CommitId`), Configuration
(`@kalfa/config`) and the Ledger (`@kalfa/ledger`).

## Ask for a build and read it

```ts
import { CI, Read } from "@kalfa/ci";
import * as MemoryBuildHost from "@kalfa/ci/memory";
import * as MemoryLedger from "@kalfa/ledger/memory";

const program = Effect.gen(function* () {
  const ci = yield* CI.CI;
  const build = yield* ci.request({ commit, class: "main" }, requestId); // build:<request id>
  return yield* ci.get(Read.build(build)); // Waiting | Running | Passed | Failed | Canceled
});

const live = CI.layer(values, repository).pipe(
  Layer.provide([MemoryBuildHost.layer([commit]), MemoryLedger.layer()]),
);
```

`CI.layer(values, repository)` takes checked settings and one repository, and needs a `BuildHost` and a `RemoteLedger`; a layer that gives the Ledger gives it too. It
keeps every fact on the Ledger stream `ci/<repository>` and folds `Slots` from it on every call, so a new layer over the
same Ledger answers as the old one did.

`request(ask, id)`, in order:

1. The jobs: the ones asked, or every job of `ci.jobs` when none are named, in the order the setting reads its table
   (a name that is an array index, such as `7` but not `07`, first, then the rest as written) with no repeats, each with whether it counts. A job the setting does not list is `UnknownJob`. Named jobs none of which counts are
   `NothingCounts`, before anything is read: such a build could never pass or fail. This is the plan's lean, chosen
   for now; the owner may overturn it for "let it run and answer failed".
2. A request id already on record: an equal ask answers its build and calls no host; another commit, class or job list
   is `CiRefused` with `IdReused`.
3. A new one: a class `ci.classes` does not list is `UnknownClass`. Then the host is asked once whether it holds the
   commit: no is `NoSuchCommit`. A host that knows the commit and found it on no branch or candidate ref says `NoBranch`: then CI looks
   the build up, takes the request when the host has that build already, and otherwise fails `NoBranch` and keeps nothing.
   On a host with `ask`, CI then tells the host of the build. The host answers its place among every build it heard of,
   and a tell that fails puts nothing on CI's record: the caller asks again under the same id. If only its answer was
   lost, the host keeps the ask, and the repeat gets the same place.
4. The `Requested` fact, with that place, is appended under the request id with no expected revision, since it chooses nothing.
   From here on the build is on record, and CI sees it through whatever becomes of the caller or of this copy of CI.
5. The seating rounds: read, fold, take `slots.seat()`, and append it with the expected revision of the head read. A
   conflict reads again, at most `ci.conflicts` times in a row; past that the call is `CiUnavailable` with the last
   `RevisionConflict`. The host starts a build only after its `Seated` is kept. On a host with
   `lookup`, CI then reads that seat once and keeps an ending it finds, since a build that was already over sends no
   change again. The rounds end when nothing is seated. When a round fails, or the `Requested` save above, the caller
   gets `CiUnavailable` at once. When a round fails, or its caller stops in the middle of it, as `Effect.timeout` makes it
   do, CI owes one more round, below.

`get(read)` reads, folds and answers the read.

The layer owns one fiber that reads the host's `changes`. Each `HostEnded` of a build CI holds as running is kept as
`Ended`, and each `HostCanceled` of one as `Canceled` by `person`, then the seating rounds run, so the next waiting build
starts. CI sends no cancel of its own yet, so every cancel the host reports is a person's. An ending or a cancel of a
build that is not running is not written. If the live reader's first ending append gets `Unreachable` or
`StorageFailed`, it logs the original warning and resends the same append once. Only the resend has a one-second
deadline, per failed change. The reader runs seating rounds at once only when the Ledger acknowledges the write. If the
resend fails or times out, the reader moves on without another warning, and CI owes one round, below: the ending may
be on record all the same. That round sends no ending. A later delivery or catch-up may keep a missed ending. On a
host with `lookup`, CI reads the seat again instead and saves its ending until it is on record, and a seat it then
finds over owes a round too. Other keep and round failures still warn and read on; a failed round is then owed.
Catch-up still tries each ending append only once per pass.

Beside the reader, once it has joined, the fiber catches up. It lists what changed since the whole second the oldest
running build was seated in, starts each running build the host does not list, keeps each ending and cancel it missed,
then seats. On a host with `lookup` it reads each running build by itself instead, and tries that build again until the
host answers. With nothing running it skips `list`, but the seating rounds can still call `start`. Reads and requests
are available before the first `list`, after the first catch-up and its seating rounds finish, or when the first pass
fails with a typed error. If a startup round keeps a seat first, the layer also returns for reads just before it
calls `start`. While that start is outstanding, a read can see the seated build as `Running` and a later queued
build as `Waiting`, even with a free slot. Reads being available does not mean startup rounds have finished. Without
`list`, requests still wait for catch-up and its rounds to finish or for a typed pass failure.

When `changes`, `list` or the catch-up's own read fails, the fiber logs one warning and runs the whole pass again
after a wait: from 1 second, doubling, at most 30 seconds, jittered, for ever. So a lost change waits for the next
pass, not for a restart.

CI's record is the list of the work left, and the layer follows it with the Ledger's `follow`. Work is left when a build
waits while a slot is free, or when a build is on record as running and nobody in this copy of CI looks after it. Each time
the record grows with work left on it, whoever wrote, CI owes a round. A round that fails with `CiUnavailable`, whoever ran
it, is owed too, and so is one whose caller stopped. A second fiber runs the owed round a second later, and again on the
same wait until one works. It seats what waits. It also takes over each running build that nobody looks after: it asks the
host, and starts the build only if the host does not have it. However many rounds are owed, one runs. Each failed try logs
one warning. A `CiRefused` owes nothing: the seat is not tried again until the record grows. A follow that fails logs one
warning and starts over on the same wait. Closing the layer ends these fibers, and the next open's catch-up does what is left.

Two copies of CI over one Ledger stream never both fill the last slot: every `Seated` names the head its copy read, so
the second one is a `RevisionConflict`, and that copy reads again. When both copies choose the same seat at the same
head, the second append is the Ledger's resend of the first, and the host's find-or-start runs the build once. When one
copy closes, or loses its caller, between two of its steps, the copy that stays open finishes the work about a second after
the record grew. Both copies may ask the host to start the same build, and the host still runs it once.

## Wait for a verdict, watch a read, read the endings

```ts
// The verdict: ask for a build and wait for it to end. It needs CI, as Effect's Workflow.execute needs its engine.
const verdict = CI.verdict({ commit, class: "main" }, requestId); // Passed | Failed, or fails BuildCanceled

// A watch: the answer now, then each answer that differs from the last.
const page = Stream.unwrap(CI.CI.useSync((ci) => ci.watch(Read.slots))); // Stream<Slots, CiUnavailable>

// The endings: each once, numbered 1, 2, 3 ... with no gaps. A reader saves the last number and resumes after it.
const next = Stream.unwrap(CI.CI.useSync((ci) => ci.endings(Option.some(saved)))); // Stream<Numbered, CiUnavailable>
```

- `watch(read)` folds CI's stream, answers the read, then waits with the Ledger's `wait` until the stream grows, reads
  only what is new, and answers again; an answer equal to the last is dropped. It never ends by itself.
- `endings(after)` rides the same folds and gives each ending after the number `after`, or every one for none.
- `CI.verdict(ask, id)` is `request`, then a watch of `Read.build` until it is an ending. A canceled build has no
  verdict, so it fails `BuildCanceled` with the build and its canceler. Asked again under the same id, it answers the
  same. It adds no error of its own besides `BuildCanceled`, so `NothingCounts` comes from `request`.

Each reader gets its own reads and waits, and a reader that stops interrupts its wait. Neither stream retries: a failed
read or wait ends it as `CiUnavailable`. A caller that wants to go on retries with a `Schedule` (`Stream.retry`), and a
reader of the endings resumes after the last number it saw, so a retry loses nothing. No call has a timeout of its own;
a caller bounds one with `Effect.timeout`.

An entry on CI's stream of a type CI does not know is skipped. One of CI's own types that does not decode, or that the
fold refuses, fails the call as `CiUnavailable` with a `BadRow`.

## Ask from a program

A step calls `RequestBuild({ ask, id })` and ends once the host has accepted the hand-off. A later step
receives the answer. Supply the same operation contract to the declaration and its provider.

```ts
import { BuildRequests, layer, requestBuild, RequestBuild } from "@kalfa/ci/program";
import { Program } from "@kalfa/program";

const declaration = Program.make("landing", {
  args: {},
  inputs: {
    check: RequestBuild.parameters.annotate({ actions: ["request"] }),
    checked: RequestBuild.answer.annotate({ actions: [] }),
  },
  events: {},
  outputs: {},
  startup: { actions: [] },
  needs: [{ service: BuildRequests, contract: requestBuild }],
});

const implementation = Program.implement(declaration, {
  inputs: {
    check: (params) => RequestBuild(params),
    checked: ({ result }) => record(result),
  },
});

// The host supplies live CI, a journal, and a way to wake this process.
const requests = layer((use) =>
  Effect.sync(() => {
    pending.set(use.token.id, use);
    wake(use.build);
  }),
).pipe(Layer.provide(live));
```

Keep the pending map per asking process. Queue an immediate check on registration, since CI might
already have the ending. On that wake and each wake from `ci.endings`, run `use.read` for each matching
build outside the asking step. Two tokens can share one build. `None` means waiting or running.
On `Some(answer)`, enqueue `{ _tag: "checked", data: answer }` through the program's input stream.
A callable program lists `RequestBuild.answer` in `Program.inputs` and takes the answer directly.
The host authorizes senders. A token only identifies the use.

A success holds `Passed` or `Failed` with the whole report, or `Canceled` with its canceler.
A request error becomes a failure answer. Even `CiUnavailable` can follow a saved request or
seat, and CI then starts the build by itself.
Check that request id before asking again. A read error after acceptance stays with the host,
which can retry the read while the use remains pending.

On restart supply the layer even with no new input. Program resends each unanswered request with
its saved id and token. CI returns the existing build, so the host can rebuild its map.
The request runs in the original step's trace. The answer step links back to that step.

## The build host

`BuildHost` is what CI asks of the system that runs builds. A host serves one repository and one CI: a build id names
one build only inside that host, so two repositories never share a host.

| Call                         | What it does                                                                                                                          |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `holds(commit)`              | whether the host holds the commit, so a build of it can run. A host may fail `NoBranch` for one that no branch or candidate ref holds |
| `ask(work)`                  | optional: keeps that the build was asked for and answers its place, before CI keeps the request; it starts nothing                    |
| `lookup(work)`, if it has it | one build as it is now, or none, by its id, commit and jobs, with no time compared                                                    |
| `start(build, commit, jobs)` | starts the build, or finds the one started before under this build id                                                                 |
| `cancel(build)`              | cancels a build; on the memory host a running one is then `HostCanceled`. The GitHub host fails it until ticket 2165                  |
| `list(since)`                | each build whose last change is at or after `since`, once, as it is now                                                               |
| `changes`                    | every change after the reader joined, in order                                                                                        |

`Builds` is what a host can prove about its builds, for a reader that must answer for a commit. `read({ build, commit,
jobs })` gives the commit it built, how each asked job ended (an exit, a signal, or GitHub's word), why a failed one
failed, and the state now. A job it leaves out neither passed nor failed. `ofCommit(commit)` names the builds the host
holds of a commit. `ordinary`, where a host has it, finds and reads a run the repository started by itself on exactly
that commit. A read that fails is `HostError`, never an absence.

A host says a build is `HostWaiting`, `HostRunning`, `HostEnded` with its report, or `HostCanceled`, each with the time `at`. A running
build's `at` is when it started: it does not move while the build runs, and `list` and `changes` give the same one.

The memory host, `MemoryBuildHost.layer(held)`, holds the commits it is given and stamps each change with Effect's
`Clock`. A `start` of a build it holds under another commit dies, naming the build and both commits, so a host shared by
mistake fails loudly. Its controls are on their own service, `MemoryBuildHost`, never on `BuildHost`: `hold` a commit from now on,
`end` a build it started with a report, `fail` one call with an error (or with none, to answer again), and `calls`, the
calls asked, in order, each start with the jobs it was asked to run. A failing `changes` also ends every reader that had joined.

`@kalfa/ci/test` holds the laws every host passes: a host's test gives `suite` a `Subject`, which says how to make a
host that holds some commits, and how that host holds one more commit, notes progress on a running build and ends a
build.

## The GitHub host

`@kalfa/ci/github` runs builds on GitHub Actions. `layer({ repository, settings })` is a `BuildHost` that needs any
`GitHub` service from `@kalfa/github`, and names no login.

- **Start.** `start` looks for a push run of the workflow on CI's branch for the build (`<prefix>/<build id>`, written
  so git takes it). When there is none, it makes that branch at the commit, and the push starts the run. A repeat finds
  the run, or the branch at the same commit, and starts nothing; CI's branch at another commit fails `HostError`. A run
  found puts its id on the start's span as `kalfa.ci.github.run`.
- **The first run is the build.** A build's run is the first push run on its branch. A later run on that name, such as
  the one GitHub makes when the branch is deleted, says nothing.
- **Lookup.** `lookup` reads the build's branch, then lists that branch's runs, and compares no time. A branch with no
  run yet is `HostWaiting`. A branch that is gone with no run is a build GitHub never had. A run or a branch at another
  commit, and any read that fails, is `HostError`.
- **Holds.** A build is made only for a commit that a branch or a Delivery candidate ref of this repository holds. The
  host reads, until one holds it:

  1. the branches whose newest commit it is;
  2. the default branch, with its history;
  3. the branch of each of the commit's pull requests in this repository, with its history;
  4. the candidate refs (`refs/kalfa/candidates/<id>`) at the commit itself.

  CI's own branches and the merge queue's do not count. A commit found nowhere fails `NoBranch`, and one GitHub does not
  know is not held. An older commit of a branch that has no pull request is not found either: open its pull request, or
  push it to a branch of its own.

- **Jobs.** Every page of a run's jobs is read. A list with fewer jobs than GitHub counts is no answer: the host asks
  again, and still reports every other run.
- **Changes.** `changes` asks for one page of the workflow's push runs every `github.poll-interval` (30 seconds by
  default), and reports each run on CI's branches that changed after the reader joined. GitHub writes its times to the
  whole second, so a reader is also told every run that changed in its join's own second, even just before the join: a
  repeat is a resend CI takes as a no-op, and a lost ending would hold a build running for ever. A run that changed two or
  more seconds earlier is never told, unless this host started or looked up its build since the join. The reader's join
  is read on GitHub's clock: the first answer's `date` less the time since the join, so a host whose clock is off misses nothing; it
  may also be told the second before its join's. A 5xx answer, a lost connection,
  or a failed login over one of those waits for the next poll. The client waits out a rate limit that fits its budget.
  If a limited read escapes, the reader sleeps its `wait` once before the usual poll spacing. Without that duration,
  it keeps the best-effort wall-clock wait until `until`. Any other failure ends the stream with `HostError`. `list(since)` reads
  the push runs created since `since` minus the look-back.
  A started build whose branch has no run one poll interval later is asked for by its branch. Without a run it is told
  in the log once, as `CI build has no run yet, and it holds a slot` with the build, its branch and its commit.
- **The proof of builds.** `layerWithBuilds({ repository, settings, logBytes })` adds `Builds` and the delivery service.
  A failed job's log names each failed job of the run and its failed step, then gives GitHub's notes or, without a
  useful note, the end of that job's log, in at most `ci.github.log-bytes` bytes. Jobs that were not asked come first,
  since a required job often only says that another failed. `ordinary` reads the runs a push or the merge queue started
  on the commit, never one on CI's branches, and is `HostError` while a newer one goes on.
- **Deliveries.** With `layerWithDeliveries({ repository, settings })`, the repository listener can bring the next read
  forward for every active reader. Each reader finishes its current read and honors recovery waits. Several deliveries
  can share a read. Polling continues even if every delivery is lost. Only the GitHub read supplies the answer.
- **Waiting.** A run with status `waiting` gives `HostWaiting` at its `updated_at`. The branch stays. A build CI already admitted
  keeps its slot. A build GitHub started can wait at the gate before CI admits it.
  A run with status `queued`, `pending` or `requested` gives no answer in `list` and `changes`; `lookup` says it waits.
- **Running.** A run `in_progress` is a running build from GitHub's start of its latest attempt, or from the run's
  creation when GitHub sends no start. That time never moves while the build runs, so `list` and `changes` give the same.
- **Endings.** A run `success` or `failure` is an ending with each asked job's verdict (`skipped` is left out). A run
  `cancelled` is still an ending when the build was red before it was canceled: a job failed before the first cancel, a
  canceled job's own step failed before that job was canceled, or a job hit its time limit, which GitHub writes only as
  the note `has exceeded the maximum execution time of`. Otherwise it is a cancel, which CI keeps as canceled by a
  person. CI's branch is deleted at the poll after its ending was reported. If the client gives up on a delete and
  returns a rate limit with a `wait`, the reader sends no more requests in that poll. After the wait and usual poll
  spacing, the next poll starts with the pending deletes. Ordinary delete failures keep the branch queued but still
  allow reads.
- **Cancel.** `cancel` fails `HostError` and sends GitHub nothing: ticket 2165 builds it.
- **Errors.** Every GitHub REST failure is `HostError`. The step's span names why: `error.type` is the GitHub reason's tag, and
  `http.response.status_code` its status when there is one. Nothing GitHub said goes further.

The listener calls `Deliveries.verify` with an Effect `Mac`, the redacted secret and the original delivery bytes.
It accepts `workflow_run`, `workflow_job` and `deployment_protection_rule` requests. A bad signature, unknown event
or invalid payload fails with `WebhookRefused`. A verified delivery for another repository gives `None`.

```ts
import { Deliveries } from "@kalfa/ci/github";
import { Effect, Option } from "effect";

// In the listener, using the same layer as the reader of BuildHost.changes
const receive = Effect.gen(function* () {
  const deliveries = yield* Deliveries;
  const result = yield* deliveries.verify(secret, { headers, body });
  if (Option.isSome(result)) {
    const { id, wake } = result.value;
    if (yield* journal.accept(id)) yield* wake;
  }
});
```

The listener owns the journal and checks for repeats. GitHub signs the body only. The event name and delivery id
come from unsigned headers. Each use of `wake` creates one `ci.github.delivery` span with `kalfa.ci.github.event`.
Each reader links its next `ci.github.list` span to the deliveries that woke it.

What the app must give it:

- **A login that may start a run.** A push made with a workflow's own `GITHUB_TOKEN` starts no run, so the app logs in
  as a person or as an installation, such as `GitHubLive.layer({ login: <an installation login>, settings })`. The
  login is the app's wiring, never this host's.
- **These permissions:** contents, to read a commit and make and delete a branch; pull requests, to read which
  of them hold a commit; actions, to read runs, jobs and logs (and, from 2165, to cancel one); checks, to read a job's
  notes; workflows, when a commit to build changes a workflow file.
- **A time limit on a step,** not only on a job, where a limit should end red: a job past its `timeout-minutes` ends
  `cancelled`, and only its note tells it from a cancel.

| Setting                   | Value                                                                                                                             | Default        |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| `ci.github.workflow`      | the workflow file that is the build, as `check.yaml`                                                                              | none: required |
| `ci.github.branch-prefix` | the prefix of CI's branches: parts of letters, digits and `-`, joined by `/`                                                      | `kalfa-ci`     |
| `ci.github.page-size`     | how many runs one page asks for, 1 to 100                                                                                         | 100            |
| `ci.github.lookback`      | how far before `since` a list reads runs: a length above zero and at most 400 days (the longest GitHub keeps a run), as `6 hours` | `6 hours`      |
| `ci.github.log-bytes`     | the most bytes of notes or log kept for each failed job, a whole number from 1                                                    | 8192           |

An app joins `Settings.all` from `@kalfa/ci/github` into its own group, beside `@kalfa/github`'s. One that takes
`layerWithBuilds` joins `Settings.logBytes` too and passes its value.

| Span               | Attributes                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ci.github.holds`  | `vcs.ref.head.revision`                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `ci.github.start`  | `cicd.pipeline.run.id`, `vcs.ref.head.revision`, `vcs.ref.head.name` (CI's branch), `kalfa.ci.github.found`, and `kalfa.ci.github.run` when a run was found                                                                                                                                                                                                                                                                                            |
| `ci.github.list`   | `kalfa.ci.github.runs` (runs read), `kalfa.ci.github.reported` (host builds given): one for each poll and each `list`; a reader's first poll that answers adds `kalfa.ci.github.join_second` (how many runs it reported from the join's own second); each poll that answered with a `date` adds `kalfa.ci.github.skew` (how far GitHub's date is ahead of the host's clock, in milliseconds, unlike `@kalfa/github`'s `kalfa.github.skew`, in seconds) |
| `ci.github.lookup` | `cicd.pipeline.run.id`, `vcs.ref.head.revision`                                                                                                                                                                                                                                                                                                                                                                                                        |
| `ci.github.proof`  | none of its own: one for each read of `Builds`                                                                                                                                                                                                                                                                                                                                                                                                         |
| `ci.github.delete` | `cicd.pipeline.run.id`, `vcs.ref.head.name`                                                                                                                                                                                                                                                                                                                                                                                                            |

A step whose answer proves nothing yet ends with `error.type` `OtherCommit`, `ShortList` or `StillGoing`.
`@kalfa/github`'s `github.call` and `github.pages` spans are their children.

## The local host

`@kalfa/ci/local` runs builds on one computer, in a process of its own (`serve`). A project reaches it through one
SQLite file (`layer`). `history({ database })` is for a third process that acts on finished builds. It has two reads
and starts, cancels and writes no build:

| Read              | What it gives                                                                                                                                  |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `after(position)` | every state a build was told in past that position, in order, each with its position and the build's id, commit and jobs. From 0, all of them. |
| `commands`        | what the build host runs for each job, as it said when it last started. None: it never started.                                                |

A build's first row is its ask, in the state `HostWaiting`, and its position is the build's place. So the order of the
first rows says which build of a commit is the newest, also of one that has not started. `lookup`, `list` and `Builds`
do not know a build until its start. If the project dies after the ask and before its own record, or the
Ledger fails or refuses that record, the row stays: the build is the commit's newest and waits until the same request is
asked again under the same id, or a later build ends.

A row that cannot be read is `HostError`, never left out.

While another process holds the file, `serve` waits and tries again, at its start and while it runs, and says each new
trouble once. A running job goes on, and its result is saved once the file is free. A full disk or an I/O fault is
waited for the same way. The wait reads the errors of a `node:sqlite` connection. Wrong settings, a file that is not a build host's and SQLite's other errors end it.

Give `serve` a `tell` to show a person what it does. `tell.ready` runs once, when the file is the host's own. `tell.note`
runs with a build and its [note](#when-something-goes-wrong) each time the note changes, and not at each try.

Two calls need no project and no host that runs:

| Call                      | What it does                                                                                                                                                                                        |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `running({ database })`   | names the jobs that go on in their containers, as far as the host that has just stopped knew                                                                                                        |
| `cancel({ database }, b)` | ends the build `b` for a person, and names no account. `Done`: nobody had taken it, so it is over. `Asked`: its host ends it, now or at its next start. `Refused` says why, and then wrote nothing. |

A file has one host. When a second `serve` opens it, the first one ends with `HostError` at its next step and writes
nothing more.

### Where a job runs

`serve` needs a `JobRunner` and gives none. `containerRunner(options)` is the one to use. It gives each job a
[container](../container/README.md) of its own with the files of the build's commit in `/session/work`, and nothing else
of this computer. The commit in the evidence is what the container says it has, read before any program of the job runs.
A job gets `HOME`, `PATH=/usr/local/bin:/usr/bin:/bin`, `LANG` and `TMPDIR`, and nothing of this computer's environment. A
command that needs more starts with `/usr/bin/env`.

```ts
const runner = containerRunner({
  builds: "/absolute/path/builds.db", // the host's file; the containers are marked with it
  gitDirectory: "/absolute/path/repo.git",
  image, // name@sha256:..., never pulled
  size: "20G",
  cpus: 2,
  memory: "2G",
  processes: 1024,
  tmp: "256M",
  stopWait: Duration.seconds(5),
});

serve({ database, commands, poll, logBytes, logWait, retry }).pipe(Effect.provide(runner));
```

The mark is the path of the host's file as it is given. If the project's folder moves, or the path changes in any other
way, a new host does not find the containers of the one before it, and their jobs are lost.

### When something goes wrong

A container goes on when the host dies. The host that starts next reads from the container what the job did:

| When the host died                                  | What the next host does                                         |
| --------------------------------------------------- | --------------------------------------------------------------- |
| before the job's start was saved                    | takes away what was half made, and begins the job               |
| the start was saved, and the job had not begun      | starts it in the same container                                 |
| the job runs                                        | waits for it                                                    |
| the job ended, and nobody had read how              | saves its exit and its log                                      |
| the container stopped, restarted or is gone         | says that the result is lost, and never runs the job again      |
| the build was begun by a host without a `JobRunner` | says that the result is lost, and never runs its open job again |

A running build that does not go on says why in the `note` of its evidence:

- **`NotStarted`**, with the job and a reason. The host tries again by itself. The reasons are those of
  `@kalfa/container`, and `checkout` when the commit's files did not get into the container.
- **`NoAnswer`**, with the job and a reason: the job's start was saved, and the container tool does not say what became
  of it. The host asks on, and the note goes with the first answer. It comes only after a silence of
  `ci.local.retry-interval`, so one refusal in between gives none.
- **`NoCommand`**, with a job the settings do not name. No further job of the build starts until a host has a command for
  it, or somebody cancels the build.
- **`ResultLost`**, with the job. The build stays open, neither passed nor failed, until somebody cancels it.
- **`Killed`**, with the job and the signal that ended it, when nobody had asked it to end: for example `SIGKILL`, when it
  took more than `ci.local.memory`. That is no verdict, so the build waits for a cancel too. If the kill hits only a
  program that the job started, the job may go on and exit by itself, and its exit is the verdict.

A cancel first saves that the job is asked to end, and then asks it. However the job ends after that, also with 0 and also
when the host died meanwhile, its exit is saved and the build is canceled. If nobody can say that it ended, the build
keeps its slot until its container is removed.

A slot counts builds, and not what an ended job left behind: a program that outlives its job may run until the container
is removed, mostly about a second later, or once the container tool allows it.

The host removes the container of each job that is over. What it could not remove, or what an earlier host left, it
tries again later. It touches only containers with the mark of its own file, and none of a build that is open or that it
cannot read.

### Its settings

| Setting                   | Default      | What it says                                                                       |
| ------------------------- | ------------ | ---------------------------------------------------------------------------------- |
| `ci.local.commands`       | none         | each job's program and arguments; only the project's own file may set it           |
| `ci.local.image`          | none         | the image, as `name@sha256:...`; only the project's own file may set it            |
| `ci.local.size`           | `20G`        | how large one job's volume may grow                                                |
| `ci.local.cpus`           | `2`          | how many processors one job gets                                                   |
| `ci.local.memory`         | `2G`         | how much memory one job gets                                                       |
| `ci.local.processes`      | `1024`       | how many processes and threads one job may have at once                            |
| `ci.local.tmp`            | `256M`       | how much `/tmp` may hold, which is part of the memory and has to be below it       |
| `ci.local.poll-interval`  | `1 second`   | how often the host looks for new builds and at each running job                    |
| `ci.local.log-bytes`      | `8192`       | how much of the end of a job's output is kept                                      |
| `ci.local.log-wait`       | `1 second`   | how long the host waits for the rest of the output, once the job exited            |
| `ci.local.stop-wait`      | `5 seconds`  | how long a canceled job has to end by itself                                       |
| `ci.local.retry-interval` | `30 seconds` | how long the host waits before it tries again to start a job or remove a container |

Raise `ci.local.processes` when you raise `ci.local.cpus`, or when a job's log says that it could start no more programs:
[these are the words](../container/README.md#how-many-programs-may-run). With a number above what the container's
machine allows, no job starts: each waits with the reason `failed`. Set a lower one and start the host again. With the
installed `kalfa`, run `kalfa project configure` in between: its host reads only the approved file.

A project's own file, `.kalfa/kalfa.toml`, names what each job runs:

```toml
[ci.local.commands]
lint = ["pnpm", "lint"]
```

## The values

- A **request id** is the asker's own Ledger entry id, with no format of its own. A **build id** is
  `buildFor(request)`, which is the Ledger's `child("build", request)`: `build:<request id>` while that fits in 255
  characters, and a hash after. A plain entry id is never a build id.
- A **priority class** is a lowercase letter, then up to 62 lowercase letters, digits or `-`. A **job name** is a
  letter or digit, then up to 99 letters, digits, `_`, `.` or `-`.
- A `BuildRequest` is a commit, a class, and the jobs when the asker names them (one at least, or left out).
- A build is `Waiting`, `Running`, `Passed`, `Failed` or `Canceled`. An ended build keeps the host's whole report in
  `jobs`. A **report** is each job's name with its verdict, `passed` or `failed`. A canceled build keeps its
  `canceler`, today only `person`.
- A `Verdict` is `Passed | Failed`; an `Ending` is `Passed | Failed | Canceled`. An **ending number** counts a
  repository's endings from 1 with no gaps, and `Numbered` is one ending with its number.

## The facts and their ids

Each fact is one Ledger entry. The entry's `type` is the fact's tag and its body is the rest of the fact as JSON.
`toEntry` makes the entry and its id, and `fromEntry` reads a fact back; an entry of another type, a body that is not
the fact's, or a fact under an id that is not its own (the table below), is a `SchemaError`. On CI's stream that is a
`BadRow`.

| Fact        | Entry id                 | What it holds                                                                                                                  |
| ----------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| `Requested` | the request id           | the request id, commit, class, the host's place if it gives one, and each job with whether it counts, one at least that counts |
| `Seated`    | `child("seated", build)` | the build                                                                                                                      |
| `Ended`     | `child("ended", build)`  | the build, and the host's verdict for each job                                                                                 |
| `Canceled`  | `child("ended", build)`  | the build, and its canceler                                                                                                    |

A cancel is kept under the same id as an ending, so the Ledger keeps at most one ending of either kind for a build: a
second one with another body is `IdReused`, and the first stays.

A request keeps whether each job counts as the settings said when it was asked, so a later change of `ci.jobs` never
turns an old verdict around.

## Slots

`Slots.empty(values)` starts from the settings, and `slots.apply(fact)` gives a new value and the work the fact asks
of the host. It never changes the value it was called on, so two folds of the same facts are `Equal`.

- A request of a class `ci.classes` does not list is `UnknownClass`. A request of a build on record changes nothing.
- A seat of a build that is not waiting, or an ending or a cancel of one that is not running, is `NoSuchBuild`. A
  cancel frees the build's slot.
- The builds stand in the order they were asked for: by the host's place, or by the record on a host that gives none.
  So the last build of a commit is its newest, for CI and for whoever reads the host's own list.
- Only a seat asks for work: one `Start` of its build, commit and job names.

`slots.seat()` is the seat a free slot gives now: the waiting build of the highest class, and the oldest request of
that class. It is none while the running builds fill `ci.slots`, or while nothing waits. An ended or canceled build
takes no slot.

`slots.endings(after)` gives each ending kept after the one numbered `after`, or every one for none, numbered on from
it. The number is counted from the order the endings were kept on CI's stream, and never stored: the stream holds one
ending for each build, so a number never changes.

## Read

A `Read` is a question answered from a value of `Slots`. `Read.build(id)` answers where a build stands, and
`NoSuchBuild` when it is not on record. `Read.slots` answers the fold itself and never fails. A canceled build is
`Canceled`, never passed or failed. A build passes when every job that counts passed; a counting job missing from
the host's report failed, and a job that does not count changes nothing. `read.answer(slots)` answers a read from any
fold.

## Errors

| Error           | When                                                                                                                 |
| --------------- | -------------------------------------------------------------------------------------------------------------------- |
| `UnknownClass`  | a class `ci.classes` does not list                                                                                   |
| `UnknownJob`    | a job `ci.jobs` does not list                                                                                        |
| `NothingCounts` | the named jobs hold none that counts: it names them                                                                  |
| `NoSuchCommit`  | a commit the host does not hold                                                                                      |
| `NoBranch`      | a commit the host knows and found on no branch or candidate ref of the repository                                    |
| `NoSuchBuild`   | no build of this id where the ask needs it                                                                           |
| `HostError`     | the host could not do what it was asked                                                                              |
| `CiRefused`     | the Ledger will not keep a fact: its `reason` is `AdmissionRefused`, `TooBig` or `IdReused`                          |
| `CiUnavailable` | CI could not answer now: its `reason` is `Unreachable`, `StorageFailed`, `BadRow`, `HostError` or `RevisionConflict` |
| `BuildCanceled` | `verdict` of a build that was canceled: it names the build and its canceler                                          |

The reason of `CiRefused` and `CiUnavailable` is also their `cause`, so a print names it. A caller that retries reads
the reason first: a retry never helps after `BadRow`.

## Settings

| Setting        | Value                                                                  | Default                     |
| -------------- | ---------------------------------------------------------------------- | --------------------------- |
| `ci.classes`   | the priority classes, at least one, each once, highest first           | `["fix", "main", "normal"]` |
| `ci.slots`     | how many builds run at once, a whole number from 1                     | 5                           |
| `ci.jobs`      | a table from each job's name to `{ counts }`, at least one that counts | none: required              |
| `ci.conflicts` | the most conflicts in a row one call takes, a whole number from 1      | 10                          |

```toml
# The jobs, in the app's settings file: each name once, as a table can only hold it.
[ci.jobs]
lint = { counts = true }
e2e = { counts = false }
```

Only the project's own file may set `ci.jobs`. A personal file or a variable that names it stops the start.

An app joins `Settings.all` into its own group; `Settings.Values` is what `Slots.empty` and `CI.layer` take, with the jobs
as a list of `{ name, counts }`. Each of these settings has an exact JSON Schema form, so the editor takes what the start
takes.

## Spans

Each call and host step is one span. No job list, fact body or setting value is ever an attribute, and a failed span
also has `error.type`, the failure's tag.

| Span         | Attributes                                                                                                                                                                                                                 |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ci.request` | `vcs.ref.head.revision`, `kalfa.ci.request`, `kalfa.ci.class`; `cicd.pipeline.run.id` once known                                                                                                                           |
| `ci.get`     | `cicd.pipeline.run.id`; `cicd.pipeline.run.state` `pending` or `executing`, or `cicd.pipeline.result` `success`, `failure` or `cancellation`                                                                               |
| `ci.verdict` | `vcs.ref.head.revision`, `kalfa.ci.request`, `kalfa.ci.class`; `cicd.pipeline.run.id` once known; `cicd.pipeline.result` at the end. It is the parent of its `ci.request` and `ci.watch`                                   |
| `ci.watch`   | `kalfa.ci.read` (`build` or `slots`); `cicd.pipeline.run.id` for a read of one build                                                                                                                                       |
| `ci.endings` | `kalfa.ci.after`, the number it resumes after, left out for none                                                                                                                                                           |
| `ci.seat`    | `cicd.pipeline.run.id`, `vcs.ref.head.revision`, `kalfa.ci.class`, `kalfa.ci.expected_revision`                                                                                                                            |
| `ci.holds`   | `vcs.ref.head.revision`                                                                                                                                                                                                    |
| `ci.start`   | `cicd.pipeline.run.id`, `vcs.ref.head.revision`                                                                                                                                                                            |
| `ci.catchUp` | `kalfa.ci.facts` (endings and cancels it kept), `kalfa.ci.started` (builds it started), `kalfa.ci.listed` (builds the host listed); `kalfa.ci.since` when something ran. Each `ci.start` of a build it starts is its child |

The `cicd.*` and `vcs.*` names are OpenTelemetry's; the core imports no telemetry package.
