Approved by the lead agent, builds 0061, 0083, 0090; amendment of 2026-11-29 signed, the owner chose (a) one host per repository
Plancheck-Version: 3

# Plan: @kalfa/ci, ask for a build and read it, on a build host held in memory (ticket 2156)

This is the kalfa packages (`kalfa/`), new work. It is not today's frozen version and not `next/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2156, a GitHub issue, so each pull request says `Closes #2156` on its last
slice and carries no `fabrika close ticket` line. Its parent is CI's protocol,
https://github.com/kamp-us/tea-fabrika/issues/1756 (decision 0061), with the owner's answers on its gaps in that issue's
last comment (from https://github.com/kamp-us/tea-fabrika/issues/1893), decisions 0083 and 0090 (read, decide, one
conditional append), the entry id ruling https://github.com/kamp-us/tea-fabrika/issues/1864 and the error name ruling
https://github.com/kamp-us/tea-fabrika/issues/1870. Its three blockers are closed: the Ledger (2082, merged in pull
request 2401 at main `3b12f8a8d`), Git (1932) and Config (1839). `kalfa/ci/` holds only the docs-only classifier
(`src/DocsOnly.ts`) today; it stays as it is. Words: `kalfa/ci/GLOSSARY.md`; new words are under `## New names`.

```ts
// The whole idea, a sketch. Calls were read in Effect 4.1.3 and on main; nothing was type-checked.
import { CI, Read, Settings } from "@kalfa/ci"
import * as MemoryBuildHost from "@kalfa/ci/memory"
import * as MemoryLedger from "@kalfa/ledger/memory"

const program = Effect.gen(function* () {
  const ci = yield* CI.CI
  const build = yield* ci.request({ commit, class: "main" }, RequestId("land-41"))   // BuildId "build:land-41"
  const now = yield* ci.get(Read.build(build))                                      // Waiting | Running | Passed | Failed
  return { build, now }
}) // Effect<..., UnknownClass | UnknownJob | NoSuchCommit | CiRefused | CiUnavailable, CI>

// Inside request, all choosing is one pure value folded from CI's Ledger stream:
//   read -> fold Slots -> slots.admit() : Option<Admitted> -> append(Admitted, { expectedRevision: head })
//   -> conflict? read again (at most `ci.conflicts` in a row) -> landed? slots.apply(admitted).work -> host.start
const live = CI.layer(values, Repository.make("kamp-us/tea-fabrika")).pipe(       // Layer<CI, never, BuildHost | Ledger>
  Layer.provide([MemoryBuildHost.layer([commit]), MemoryLedger.layer()]))
```

## Doubts

Each is a call this plan takes and builds on, under 80% sure, with what would settle it. The owner is not asked any of
them: each picks how the code does what the protocol, 0083, 0090, 1864, 1870 and 1893 already say.

- **D1. A run of conflicts past the bound fails as `CiUnavailable` whose `reason` is the last `RevisionConflict`
  (75%).** The ticket says the call fails as `CiUnavailable` and lists its reasons as the Ledger's three failures and
  the host's `HostError`. A conflict is none of those, and a fifth class would be a second error the ruling of 1870
  forbids. Carrying the Ledger's own refusal tells a caller what happened (the stream kept moving) and keeps one error.
  What settles it: the review, or 2159's plan, whose two-copies law is the first to hit the bound for real.
- **D2. A fact on CI's stream that CI cannot read back, or that `Slots.apply` refuses while folding, fails the call as
  `CiUnavailable` with a `BadRow` CI makes, its cause hidden (70%).** It covers a foreign entry with a CI type, and a
  class dropped from `ci.classes` while builds of it are on record. 1870 says no package adds a second error for a
  broken row, and to CI such a fact is one. The cost: dropping a class in use stops CI until it is put back, loudly. What
  settles it: the first real settings change on a repo with builds on record, or the review.
- **D3. A request's fact records each job with whether it counts, read from the settings when it is asked (75%).** An
  ending never changes (glossary, **Ending**), so a later `ci.jobs` change must not turn an old Passed into Failed. The
  cost: a repeat of a known request id after `counts` changed is `IdReused`. What settles it: the cancel ticket 2158 or
  the verdict ticket 2157, if either needs the jobs read at fold time.
- **D4. When `changes` fails, the fiber that writes endings logs a warning and stops (75%).** Reading it again and
  filling the gap from `list(since)` is ticket 2159's ("A `changes` stream that fails is read again, and the gap is
  filled from `list(since)`"). Until then a failed stream leaves running builds running. What settles it: 2159's build.
- **D5. `HostError` carries no cause in this ticket (75%).** A host's own error may quote what the host said, so its
  cause must be `Hidden.Cause` from `@kalfa/diagnostics`, an import the ticket's last line does not allow the core. The
  memory host has no cause to give. Code hosting took the same call (`.kalfa/quests/kalfa-codehost-1950-PLAN.md`,
  "Doubts, read first"). What settles it: the GitHub host ticket 2164, which may add the import and the field.
- **D6. The defaults: `ci.slots` 5, `ci.conflicts` 10 (70%).** Five is GitHub's merge queue default for builds run at
  once, from memory of GitHub's documents, not fetched here. Ten conflicts in a row has no source: two copies of CI
  conflict at most once or twice per admit, so ten means the stream is not settling. What settles it: our own counts of
  `ci.admit` spans with `error.type` `RevisionConflict`, once CI runs.
- **D7. A request that names only jobs that do not count (2026-11-29, lead) (70%).** Such a build passes whatever its
  jobs do, since no counting job can fail it. The build refuses it at request time when that is a one-line check in
  `ci.request`; otherwise it stays this doubt and the request is taken. What settles it: the verdict ticket 2157, or the
  review.
  2026-11-29, tests: it stays this doubt and the request is taken. No error `request` may fail with fits the case, and a
  new one would change T4.
  2026-11-29, plan, amendment signed by the lead: the review's probe showed the cost plainly. Settings `check`
  (counts) and `lint` (does not), `request({ jobs: ["lint"] })`, the host ends it `{ lint: "failed" }`, and `get`
  answers `Passed`. It stays a doubt in this slice and goes to the verdict ticket 2157, which settles it before any
  merge gate reads a verdict (75%). Why not here: each fix changes something already reviewed or decided elsewhere.
  Refusing it in `request` has no fitting error (`UnknownJob` would name a job the settings do list, and `CiRefused`'s
  reasons are the Ledger's), so it needs a new error and changes T4. `Slots.build` answering `Failed` when no job counts
  changes slice 1's A5 and picks the verdict rule that 2157 owns (`verdict` is out of scope, above). Nothing in this
  ticket reads `Passed` to gate a merge, so the wrong answer reaches no decision before 2157. Cost of waiting: until
  2157, a caller of `get` can be told `Passed` for a build whose only jobs do not count; the README says so in one line
  (Records). What would settle it sooner: a caller that gates on `get` before 2157 lands. T4's error list stays as it
  is. The lead adds a comment on 2157 naming this case and the probe.

## What changes, in one paragraph

`@kalfa/ci` gains its core in two pull requests. The first is pure: the values (`RequestId`, `BuildId`, `BuildRequest`,
the four build states), the errors, the three facts CI keeps as Ledger entries with their exported Schemas, `Slots`
with `apply` and `admit`, `Read`, and the `ci` settings group. Its laws run on `Slots` alone, with no host and no
Ledger. The second adds the `BuildHost` seam, the memory host (`@kalfa/ci/memory`), the laws every host passes
(`@kalfa/ci/test`), and the `CI` service with `request` and `get` over `BuildHost` and the Ledger. The core imports from
kalfa only `@kalfa/git/CommitId`, `@kalfa/config` and `@kalfa/ledger`, and ranks at layer 2. Out of scope, each its own
ticket: `verdict`, `watch`, `Read.slots` and `endings` (2157), cancel and `Canceled` (2158), catch-up after a restart,
the two-copies law and a start healed at restart (2159), preempt (2160), the floor (2161), triage and host-started builds
(2162, 2163), and every GitHub part (2164 to 2167).

## Searched first

- `rg -il "slot|admission|build request|request id" .kalfa/decisions .kalfa/glossary .kalfa/patterns .kalfa/runbooks`
  and `rg -il "expected revision|expectedRevision|conflict"` and `rg -il "RemoteLedger|unavailable"`: decisions 0061,
  0063, 0076, 0081, 0083, 0090, the patterns `effect-errors-keep-their-cause.md`, `effect-pure-domain-returns-result.md`,
  `settings.md` and `effect-services-and-layers.md`. Each was read; their rules are applied below.
- The sibling tickets 2157 to 2167 were read to cut scope; 2159 takes catch-up, the two-copies law and restart healing.
- Ticket 2086 (open): `RemoteLedger` is not on main. The Ledger service on main has exactly `append` and `read` and no
  `transaction` (`kalfa/ledger/src/Ledger.ts`), which is the shape CI needs.
- Open `doubt` issues: 2433 and 2434 (Ledger) and 2451 (Code hosting's host errors carry no cause) touch this plan;
  none changes it. D5 takes the same call as 2451's plan.
- Installed: `effect` 4.1.3 with its one local patch (arbitrary shrinks and `TestConsole`
  lines, nothing this plan uses), `@effect/vitest` 4.1.3, `vitest` 5.1.2, `fast-check` 4.10.2. `Effect.catchReason`,
  `Effect.fn`, `Context.Service`, `Result`, `Data.Class` and `Schema.TaggedError` were read in
  `node_modules/effect/AGENTS.md` and its `ai-docs` examples. OpenTelemetry's names come from the installed
  `@opentelemetry/semantic-conventions` 1.43.0 (`build/src/experimental_attributes.js`): `cicd.pipeline.run.id`,
  `cicd.pipeline.run.state` (`pending`, `executing`, `finalizing`), `cicd.pipeline.result` (`success`, `failure`, ...),
  `vcs.ref.head.revision`. The web page could not be fetched from this session.

## How others do it

- **Expected-revision append, read again on conflict:** EventStoreDB and KurrentDB's optimistic concurrency, the model
  decision 0090 names. A conflict is an answer; the client reads, decides and appends again.
- **Elm:** `Slots.apply` is Elm's `update`, a total function from a value and a message to a new value and the work to
  do (`Cmd`). The host is the effect runner. `admit` is a pure query on the value.
- **Erlang/OTP:** the fiber that reads the host's `changes` is a supervised process tied to the layer's scope; when its
  stream fails it stops and logs (D4), and 2159 makes it restart, as a supervisor would.
- **Priority queues in CI:** GitHub's merge queue and Buildkite's job priority admit higher priority first and first in,
  first out within a priority. From memory, not fetched here.
- **Kubernetes:** list, then watch. CI in this ticket only watches; 2159 adds the list.

## The shape

### Values and errors (slice 1)

```ts
// kalfa/ci/src/Build.ts, a sketch.
export type RequestId = EntryId                                   // 1864: the caller's id, no format of its own
export const BuildId = EntryId.pipe(Schema.brand("@kalfa/ci/BuildId"))   // made only by `buildFor`
export const buildFor = (request: RequestId): BuildId => BuildId.make(child(EntryName.make("build"), request))
export const PriorityClass = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,62}$/u)).pipe(Schema.brand("@kalfa/ci/PriorityClass"))
export const JobName = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/u)).pipe(Schema.brand("@kalfa/ci/JobName"))
export const JobVerdict = Schema.Literals(["passed", "failed"])
export const Repository = Schema.NonEmptyString.check(Schema.isPattern(/^\S+$/u)).pipe(Schema.brand("@kalfa/ci/Repository"))

export class BuildRequest extends Schema.Class<BuildRequest>("@kalfa/ci/BuildRequest")({
  commit: CommitId, class: PriorityClass, jobs: Schema.optionalKey(Schema.NonEmptyArray(JobName)),
}) {}

const fields = { build: BuildId, commit: CommitId, class: PriorityClass }
export class Waiting extends Schema.TaggedClass<Waiting>()("Waiting", fields) {}
export class Running extends Schema.TaggedClass<Running>()("Running", fields) {}
export class Passed  extends Schema.TaggedClass<Passed>()("Passed",  { ...fields, jobs: Schema.Record(JobName, JobVerdict) }) {}
export class Failed  extends Schema.TaggedClass<Failed>()("Failed",  { ...fields, jobs: Schema.Record(JobName, JobVerdict) }) {}
export type Build = Waiting | Running | Passed | Failed

// kalfa/ci/src/Errors.ts, a sketch. Each a Schema.TaggedError with the brand, as the Ledger's are.
UnknownClass { class: Schema.String }        UnknownJob { job: Schema.String }
NoSuchCommit { commit: CommitId }            NoSuchBuild { build: BuildId }
HostError {}                                 // D5
class CiRefused { reason: Schema.Union([AdmissionRefused, TooBig, IdReused]) }   override readonly cause = this.reason
class CiUnavailable { reason: Schema.Union([Unreachable, StorageFailed, BadRow, HostError, RevisionConflict]) }   // D1
                                                                               override readonly cause = this.reason
```

`BadEntry` stays a defect (`Effect.die`): CI builds every entry itself, so a bad one is CI's own bug.

### The facts CI keeps, and their entry ids (slice 1)

```ts
// kalfa/ci/src/Fact.ts, a sketch. The entry's `type` is the `_tag`; the body is the rest, encoded with Schema.toCodecJson.
export const Job = Schema.Struct({ name: JobName, counts: Schema.Boolean })                       // D3
export const Requested = Schema.TaggedStruct("Requested", { request: RequestId, commit: CommitId, class: PriorityClass, jobs: Schema.NonEmptyArray(Job) })
export const Admitted  = Schema.TaggedStruct("Admitted",  { build: BuildId })
export const Ended     = Schema.TaggedStruct("Ended",     { build: BuildId, jobs: Schema.Record(JobName, JobVerdict) })
export const Fact = Schema.Union([Requested, Admitted, Ended])
export const toEntry: (fact: Fact) => { id: EntryId; entry: NewEntry }
export const fromEntry: (entry: Entry) => Result.Result<Fact, Schema.SchemaError>   // types CI does not know are skipped by the fold
```

The id source of every entry kind CI appends, each one of the three 1864 allows:

| Entry type | Entry id | Source (1864) | A repeat |
|---|---|---|---|
| `Requested` | the request id itself | an id the caller handed in | same body: the Ledger gives the first answer; other body: `IdReused` |
| `Admitted` | `child("admitted", build)` | built only from Ledger facts (the build id comes from the `Requested` entry) | two copies that pick the same build write the same entry; the second gets the first answer |
| `Ended` | `child("ended", build)` | built only from Ledger facts and the host's report | the host reporting the same ending again is a resend; another ending for the same build is `IdReused`, and CI keeps the first |

A build id is `child("build", request)`, so each act's ids come from the act's id plus a fixed name, as 1864 asks. A
request id of 255 characters gives hashed children, which `child` already handles.

### Slots (slice 1)

```ts
// kalfa/ci/src/Slots.ts, a sketch. A Data.Class, so two folds of the same facts are Equal.
export class Start extends Schema.TaggedClass<Start>()("Start", { build: BuildId, commit: CommitId, jobs: Schema.NonEmptyArray(JobName) }) {}
export type Work = Start                                     // 2158 adds Cancel
export interface Applied { readonly slots: Slots; readonly work: ReadonlyArray<Work> }

export class Slots extends Data.Class<{ classes; slots: number; builds: ReadonlyArray<Tracked> }> {
  static empty(values: Settings.Values): Slots
  apply(fact: Fact): Result.Result<Applied, UnknownClass | NoSuchBuild>
  //   Requested of a class the settings do not list   -> UnknownClass
  //   Requested of a build already on record           -> no change, no work (the Ledger's resend already kept one)
  //   Admitted of a build that is not waiting           -> NoSuchBuild
  //   Ended of a build that is not running              -> NoSuchBuild
  //   Admitted of a waiting build                      -> running, work [Start(build, commit, job names)]
  admit(): Option.Option<typeof Admitted.Type>   // a free slot and a waiting build: the highest class by rank, oldest first within it
  build(id: BuildId): Option.Option<Build>       // Passed when every job that counts is "passed"; a counting job missing is failed
}
```

Rank is the order of `ci.classes`, highest first. Running builds count against `ci.slots`; ended builds do not.

### Read (slice 1)

```ts
// kalfa/ci/src/Read.ts, a sketch. As @kalfa/codehost's Read: a # member, so only constructors make one.
export class Read<out A, out E> {
  readonly #answer: (slots: Slots) => Result.Result<A, E>
  static build(id: BuildId): Read<Build, NoSuchBuild>
}
```

2026-11-29, lead: `Read` also exports a public `answer(slots)`, so a caller can apply a `Read` to a fold without CI.

### Settings (slice 1)

| Setting | Field | Schema | Default |
|---|---|---|---|
| `ci.classes` | `classes` | a non-empty list of distinct `PriorityClass`, highest first | `["fix", "main", "normal"]`, the glossary's examples |
| `ci.slots` | `slots` | a whole number from 1 | 5 (D6) |
| `ci.jobs` | `jobs` | a non-empty list of `{ name, counts }`, distinct names, at least one that counts | none: required |
| `ci.conflicts` | `conflicts` | a whole number from 1: the most conflicts in a row one call takes | 10 (D6) |

Declared with `Setting.make` from `@kalfa/config`, as `kalfa/codehost/src/Settings.ts` does, with `all` and `Values`.
Each rule that joins two keys lives inside one setting's schema, so no check spans two settings.

### The host seam and the memory host (slice 2)

```ts
// kalfa/ci/src/BuildHost.ts, a sketch.
export class HostRunning  extends Schema.TaggedClass<HostRunning>()("HostRunning",   { build: BuildId, at: Schema.DateTimeUtc }) {}
export class HostEnded    extends Schema.TaggedClass<HostEnded>()("HostEnded",       { build: BuildId, at: Schema.DateTimeUtc, jobs: Schema.Record(JobName, JobVerdict) }) {}
export class HostCanceled extends Schema.TaggedClass<HostCanceled>()("HostCanceled", { build: BuildId, at: Schema.DateTimeUtc }) {}
export type HostBuild = HostRunning | HostEnded | HostCanceled

export class BuildHost extends Context.Service<BuildHost, {
  readonly holds:   (commit: CommitId) => Effect.Effect<boolean, HostError>
  readonly start:   (build: BuildId, commit: CommitId, jobs: NonEmptyReadonlyArray<JobName>) => Effect.Effect<void, HostError>  // find or start
  readonly cancel:  (build: HostBuild) => Effect.Effect<void, HostError>
  readonly list:    (since: DateTime.Utc) => Effect.Effect<ReadonlyArray<HostBuild>, HostError>
  readonly changes: Stream.Stream<HostBuild, HostError>
}>()("@kalfa/ci/BuildHost") {}

// kalfa/ci/src/MemoryBuildHost.ts (@kalfa/ci/memory), a sketch. Controls on their own service, never on BuildHost.
export class MemoryBuildHost extends Context.Service<MemoryBuildHost, {
  readonly hold:  (commit: CommitId) => Effect.Effect<void>                            // the host holds it from now on
  readonly end:   (build: BuildId, jobs: Record<JobName, JobVerdict>) => Effect.Effect<void>   // a build it never started dies
  readonly fail:  (call: "holds" | "start" | "cancel" | "list" | "changes", error: Option.Option<HostError>) => Effect.Effect<void>
  readonly calls: Effect.Effect<ReadonlyArray<{ readonly call: string; readonly about: string }>>   // what was asked, in order
}>()("@kalfa/ci/MemoryBuildHost") {}
export const layer: (held: ReadonlyArray<CommitId>) => Layer.Layer<BuildHost | MemoryBuildHost>
```

`changes` is a `PubSub` subscription: every change after the subscriber joined, in order. `list(since)` gives each
build whose last change is at or after `since`, once, as it is now. `at` is Effect's `Clock`. A cancel of a running build
reports `HostCanceled`; the harmless-once-ended law is ticket 2158's.

2026-11-29, plan, amendment signed by the lead: **a host serves one repository, and a build id is unique
only inside it** (85%). This answers the review's blocking fault. `buildFor(request)` is `child("build", request)`, with
no repository in it. So two CI layers for two repositories over one shared host, asking under the same request id, get
one build id: the second `start` finds the first build, its commit is never built, and both layers keep the one ending,
so `get` answers `Passed` for a commit that never ran. The fix round makes the contract say so, in three places:

- `BuildHost.ts`, the seam's doc: a host serves one repository and one CI; a build id names one build only inside that
  host, and two repositories never share a host.
- `MemoryBuildHost.ts`, `layer`'s doc says the same, and the memory host turns the misuse loud: it keeps each build's
  commit, and a `start` of a build it already holds under another commit dies, naming the build and both commits, as
  `end` of a build it never started dies. About 6 product lines. H4 checks it (Laws).
- `kalfa/ci/README.md`, the build host section: one sentence with the same rule.

Why (a), one host per repository, and not (b), a build id that names the repository:

- Decision 0061 already says "One repository has one CI", and this plan's "Is this a setting?" says the layer is made for
  one repository (protocol ruling 8). The host is part of that one CI. (a) writes down what is decided; (b) designs for a
  shared host nothing asks for.
- (b) changes reviewed and ruled ground. `buildFor` would take the repository, and slice 1's id table, A6 and the
  glossary's **Build id** ("built from its request id") would change. A `Repository` holds `/`, which an `EntryName` may
  not hold, so it needs its own encoding or a hash, and every id would reach the 255-character hash sooner. And 1864's
  rule, cited under the id table ("each act's ids come from the act's id plus a fixed name"), would no longer hold: a
  repository is neither the act's id nor a fixed name, so (b) walks back a ruling, which only the owner can do. The
  stream is already `ci/<repository>`, so the repository would be in each id twice.
- What (a) costs: C8's class (x) is narrowed (below), the seam carries one more rule in prose, and a host that is not the
  memory host can still be shared by mistake with no loud failure. The doubt, the other 15%: a future tool that wants
  one host for several repositories. It would then wrap the host per repository, or reopen (b) with the owner.

**This narrows a written law's class.** C8's class (x) said "two layers for two repositories over one ledger and one
host". It now says one host each. The case it drops, a shared host, was never true of the code and is now outside the
seam's contract, and on the memory host it dies loudly in place of a wrong `Passed`. The lead judges whether that needs
the owner; this plan's lean is that it does not (85%), because 0061 already rules the shared host out. 2026-11-29, lead:
the lead took it to the owner as a narrowed law, and the owner chose (a) on 2026-11-28 at about 8:38 PM PST.

What each choice does to 2164's plan (`.kalfa/quests/kalfa-ci-2164-PLAN.md` on `fabrikalfa/kalfa-ci-2164`): with (a),
nothing. `CiGitHub.layer({ repository, … })` is already one host for one repository, and its branch names come from the
build id alone (`kalfa-ci/build_cland-41`), which stays right inside one repository. With (b), every branch name in 2164
would carry the repository a second time inside the repository that holds the branch, its examples and fixtures over
build ids of 1, 60 and 255 characters would change, and it would merge slice 1's id change again. Neither choice touches
`Subject`'s `{ host, hold, end }`, and 2164's optional `Subject.cancels` fits beside it. The memory host's commit check is
not added to the shared suite, so 2164's host is not bound by it.

### CI (slice 2)

```ts
// kalfa/ci/src/CI.ts, a sketch.
export class CI extends Context.Service<CI, {
  readonly request: (ask: BuildRequest, id: RequestId) => Effect.Effect<BuildId, UnknownClass | UnknownJob | NoSuchCommit | CiRefused | CiUnavailable>
  readonly get: <A, E>(read: Read<A, E>) => Effect.Effect<A, E | CiUnavailable>
}>()("@kalfa/ci/CI") {}

// The stream is `ci/<repository>`, so slots are counted for one repository. Scoped: it owns the fiber that reads `changes`.
export const layer: (values: Settings.Values, repository: Repository) => Layer.Layer<CI, never, BuildHost | Ledger>
```

`request(ask, id)`, in order, inside `Effect.fn("ci.request")`:

1. Resolve the jobs: the asked ones, or the setting's when none are named, in the setting's order with no repeats, each
   with its `counts`. A name the setting does not list fails `UnknownJob`.
2. Read the stream, fold `Slots`. A read failure is `CiUnavailable`; an unreadable or refused fact is D2.
3. The build `buildFor(id)` is on record: its `Requested` equal to this one answers the build id; another commit, class
   or job list fails `CiRefused` with `IdReused`. No host call.
4. New: `slots.apply(requested)` checks the class (`UnknownClass`). Then `holds(commit)` once, in `ci.holds`: `false`
   fails `NoSuchCommit`, a `HostError` fails `CiUnavailable`.
5. Append `Requested` under the request id with no expected revision: it chooses nothing, and the Ledger's id rule
   settles two callers with one id. `IdReused`, `TooBig` and `AdmissionRefused` become `CiRefused`; a failure becomes
   `CiUnavailable`.
6. Admit rounds: read, fold, `slots.admit()`; none ends the rounds. Some: append it with `{ expectedRevision }` of the
   head read, in `ci.admit`. A conflict reads again; `ci.conflicts` in a row fails `CiUnavailable` (D1). Landed:
   `slots.apply(admitted).work` is run on the host, each `Start` in `ci.start`, and a new round begins. A `HostError`
   there fails `CiUnavailable`; the admit stays on record and 2159 heals it at restart.
7. Answer the build id.

`get(read)`, in `Effect.fn("ci.get")`: read, fold, answer `read`'s `Result`.

The layer forks one fiber in its scope, subscribed to `changes` when the layer is built. For each `HostEnded` of a build
`Slots` holds as running, it appends `Ended` (no expected revision: it chooses nothing) and runs the admit rounds of
step 6. Any other host build is skipped (2158, 2162). A failure of a round is logged as a warning and the fiber reads on;
a failure of `changes` itself stops the fiber (D4).

### Spans

| Span | Attributes |
|---|---|
| `ci.request` | `vcs.ref.head.revision`, `kalfa.ci.request`, `kalfa.ci.class`; `cicd.pipeline.run.id` once known |
| `ci.get` | `cicd.pipeline.run.id`; `cicd.pipeline.run.state` `pending` or `executing`, or `cicd.pipeline.result` `success` or `failure` |
| `ci.admit` | `cicd.pipeline.run.id`, `vcs.ref.head.revision`, `kalfa.ci.class`, `kalfa.ci.expected_revision` |
| `ci.holds` | `vcs.ref.head.revision` |
| `ci.start` | `cicd.pipeline.run.id`, `vcs.ref.head.revision` |

Each is `Effect.fn`, so a failure sets the span's error; no job name list, body or setting value is an attribute. The
core imports no Telemetry (decision 0063).

## One value traced: a request admitted, then passed

Settings: classes `["fix", "main", "normal"]`, slots 1, jobs `[{ check, counts: true }, { lint, counts: false }]`,
conflicts 10. The host holds commit `c1`. The stream `ci/r` is empty.

1. `request({ commit: c1, class: "main" }, "land-41")`. Jobs resolve to `[check ✓, lint ✗]`.
2. Read `ci/r`: nothing; head revision 0. `Slots` is empty. Build `build:land-41` is not on record.
3. `apply(Requested)`: `main` is listed. `holds(c1)`: true.
4. Append `Requested` as entry `land-41`: placed at revision 1.
5. Round: read (head 1), fold: one waiting build. `admit()` gives `Admitted { build: build:land-41 }`. Append it as
   `admitted:build:land-41` with `{ expectedRevision: 1 }`: placed at 2. `apply` gives work
   `[Start(build:land-41, c1, [check, lint])]`; `start` runs it.
6. Round: read (head 2), fold: one running, slots full; `admit()` is none. Answer `build:land-41`.
7. `get(Read.build(build:land-41))` answers `Running`.
8. The host control `end(build:land-41, { check: "passed", lint: "failed" })`. The fiber sees `HostEnded`, appends
   `Ended` as `ended:build:land-41`, and runs a round: nothing waits.
9. `get` answers `Passed`: `check` counts and passed; `lint` failed and does not count.
10. A second call `request({ commit: c1, class: "main" }, "land-41")` reads, finds the build on record with an equal
    `Requested`, calls no host, and answers `build:land-41`. With `class: "fix"` it fails `CiRefused { reason: IdReused }`.

## Generators

Every generator is an Effect `Arbitrary` in `kalfa/ci/src/CI.test-support.ts`, beside a tracer held in memory (the
shape of `kalfa/ledger/src/Ledger.test-support.ts`) and Ledger wrappers. Each law draws its whole class: every run
makes one value of every class the law names. A class aimed at one check passes every check before it.

2026-11-29, lead: the test support is split by owner (the owner's rule that each package or module owns its own code,
and the review's finding that `@kalfa/ci/test` loaded all of CI's test support). The host scenes move to
`kalfa/ci/src/BuildHost.test-support.ts`, the settings classes to `kalfa/ci/src/Settings.test-support.ts`, the Slots
histories, endings and asks to `kalfa/ci/src/Slots.test-support.ts`, and `kalfa/ci/src/CI.test-support.ts` keeps CI's
own (Files). It is a move only: no law, class, generator or plant changes, and the generators stay Effect `Arbitrary`s.

- `settings`: (a) settings the schema takes: 1 to 5 classes, 1 to 4 slots, 1 to 5 jobs with any mix of counting
  and not, at least one counting; (b) settings it refuses: a repeated class, a repeated job, an empty list, no job that
  counts, a slot count or conflict bound of `0`, `-1` or `1.5`.
- `histories`: (c) 0 to 40 facts that `Slots` takes: requests of drawn classes (all one class, all different, mixed),
  admits as `admit()` gives them, endings of running builds in a drawn order, with fewer, as many and more waiting
  builds than slots; (d) an ending that frees the last slot while builds of a higher and a lower class wait, the lower
  one asked first; (e) facts `Slots` refuses, each after a valid history: a request of a class not listed, an admit of
  an unknown, a running and an ended build, an ending of an unknown, a waiting and an ended build.
- `endings`: (f) every counting job passed and a job that does not count failed; (g) a counting job failed; (h) a
  counting job missing from the host's report.
- `asks`: (i) request ids of 1, 60 and 255 characters, holding `:`, `.`, `-` and `_`; (j) a repeat with the same ask,
  with jobs left out against jobs named as the setting lists them, and named in another order or with a repeat; (k) a
  repeat that changes only the commit, only the class, or only the jobs; (l) an unknown class, an unknown job, and both;
  (m) a commit the host does not hold, and `holds` made to fail, each for a new request id and for a known one.
- `ledgers`, each a `Ledger` layer around the memory ledger: (n) before CI's conditional append, another writer appends
  a real competing fact (another build's admit into the last slot, or another request) 1 to `conflicts - 1` times in a
  row; (o) exactly `conflicts` times; (p) `read` and `append` failing with each of `Unreachable`, `StorageFailed` and
  `BadRow`; (q) an admission wrapper that refuses with `AdmissionRefused`, and a memory ledger whose byte limit a
  request's entry passes (`TooBig`), each on `Requested` and on `Admitted`; (r) a foreign entry on CI's stream, each
  after valid ones: type `Requested` with a body CI cannot decode, an `Admitted` of an unknown build, and an entry of a
  type CI does not know (skipped).
- `hosts`: (s) `start` of one build 1 to 5 times, in turn and at once; (t) `holds` of held and not held commits, and of
  a commit held after the layer was built; (u) `list` with `since` before, at and after each build's last change; (v) a
  subscriber that joins before some changes and after others; (w) a cancel of a running build.
- `places`: (x) two CI layers for two repositories over one memory ledger, each with its own memory host and one slot,
  asking under the same request id in both and under different ones (2026-11-29 amendment, awaiting the lead's signature;
  it was "over one memory ledger and one host", a case the seam now rules out, The host seam).

2026-11-29, plan, amendment signed by the lead: four guarding checks in `kalfa/ci/src/CI.ts` turned no law red
when the review deleted them, so the fix round widens two classes and adds two:

- (n) also draws, in one call, rivals split across two admits: at most `conflicts - 1` in each stretch between admits
  that land, and at least `conflicts` in all. It reaches the reset of the count after an admit lands (`CI.ts:243`).
- (r) also draws an entry of a type CI does not know appended right after CI's own last entry, so it is the head CI
  reads before an admit. It reaches the head moving past a skipped entry (`CI.ts:155`).
- `endings`: (y) the host reports an ending for a build CI holds as waiting (the law starts it on the host itself while
  CI's slots are full, then ends it), and reports a second ending, with another report, for a build already ended. It
  reaches the `Running` check in the fiber (`CI.ts:333`).
- `asks`: (z) a known request id asked again through a second CI layer over the same ledger and host, whose settings
  flip one asked job's `counts`, with the same commit, class and job names; both settings still hold a job that counts,
  so the second layer's settings pass the schema. It reaches the `counts` comparison in a
  repeat (`CI.ts:119`).

No law waits on real time: a law that waits for the fiber reads again after `Effect.yieldNow`, at most 100 times, and
the host's clock is `TestClock`.

## Laws

Run caps: every property law runs 100 to 200 runs under `it.effect`, in memory. The tests step reports a law over 10 s
and lowers its runs, never its classes. Each `*.types.test.ts` builds real values or wraps its lines in a function it
never calls, so it also runs under vitest.

### Laws, slice 1

| Law | Kind (lint, type or test?) | Generator | Plant | Where |
|---|---|---|---|---|
| A1, admission: after any history, the running builds number at most `slots`, and no waiting build outranks a running one admitted after it; within one class the oldest request is admitted first; `admit()` is none exactly when slots are full or nothing waits. 200 runs | test | Effect Arbitrary: histories | admit the lowest class first: (c) red; last in, first out within a class: (c) red; ignore the slot count: (c) red; count ended builds as running: (d) red | kalfa/ci/src/Slots.test.ts |
| A2, refusals: each fact of (e) answers its error (`UnknownClass` or `NoSuchBuild`) and leaves the value as it was; every fact of (c) answers success. 200 runs | test | Effect Arbitrary: histories | take a class not listed: (e) red; let an admit of a running build pass as a no-op: (e) red | kalfa/ci/src/Slots.test.ts |
| A3, work: `apply` of an admit answers exactly `[Start(build, commit, job names)]`; every other fact answers no work; `apply` never changes the value it was called on. 200 runs | test | Effect Arbitrary: histories | give `Start` on a request: (c) red; reuse the old value's array and push into it: (c) red | kalfa/ci/src/Slots.test.ts |
| A4, replay: folding the same facts twice gives `Equal` values, and so does folding them after `toEntry`, the memory ledger and `fromEntry`. 100 runs | test | Effect Arbitrary: histories | keep waiting builds in a `HashSet`, so order is lost: (c) red; encode `jobs` without `counts`: (c) red | kalfa/ci/src/Slots.test.ts |
| A5, the verdict: `Read.build` of an ended build answers `Passed` exactly when every counting job is `passed`; a missing counting job is failed; a job that does not count changes nothing; an unknown build answers `NoSuchBuild`. 200 runs | test | Effect Arbitrary: endings | treat a missing job as passed: (h) red; count every job: (f) red; pass when any counting job passed: (g) red | kalfa/ci/src/Slots.test.ts |
| A6, the facts: `fromEntry(toEntry(f))` is `f` for every fact; the entry's `type` is the `_tag` and the body holds no `_tag`; the ids are the request id, `child("admitted", build)` and `child("ended", build)`, and `buildFor(id)` is `child("build", id)`, short and hashed. 200 runs | test | Effect Arbitrary: asks | give `Admitted` a random id: (i) red; build the id by plain text joining, so a 255-character request id fails: (i) red | kalfa/ci/src/Fact.test.ts |
| A7, the settings: every value of (a) decodes and every value of (b) is refused with its key named; `defaults` are the table's; `ci.jobs` has no default | test | Effect Arbitrary: settings | refuse a list of five classes or four slots: (a) red; drop the distinct check on classes: (b) red; let `ci.jobs` hold no counting job: (b) red; give `ci.jobs` a default: red | kalfa/ci/src/Settings.test.ts |
| T1, the types: `Slots.apply` answers `Result<Applied, UnknownClass \| NoSuchBuild>`; `Read.build` is `Read<Build, NoSuchBuild>`; a `RequestId` is an `EntryId` with no mapping; a plain string is no `BuildId`, `PriorityClass` or `JobName`, and an `EntryId` is no `BuildId`; `BuildRequest` takes `jobs` left out or non-empty, and `jobs: []` and `jobs: undefined` do not compile | type | type | type `BuildId` as `EntryId`: the `EntryId` line compiles, red; make `jobs` `Schema.optional`: the `undefined` line compiles, red | kalfa/ci/src/Values.types.test.ts |
| T2, the settings' types: `Values` has exactly `classes`, `slots`, `jobs`, `conflicts`; a literal of those, a variable typed `Values` and a value with a widened `number` for `slots` compile where `Values` is asked; a plain `number` slot count and a missing `jobs` do not | type | type | widen `slots` to `number` in `Values`: red; make `jobs` optional: red | kalfa/ci/src/Values.types.test.ts |
| T3, the errors' types: `CiRefused["reason"]` is exactly `AdmissionRefused \| TooBig \| IdReused`; `CiUnavailable["reason"]` is exactly `Unreachable \| StorageFailed \| BadRow \| HostError \| RevisionConflict`; `cause` is typed as each one's reason; `Effect.catchReason("CiRefused", "IdReused", ...)` compiles | type | type | add `BadEntry` to `CiRefused`'s reason: red; drop the `cause` line: the cause line fails, red | kalfa/ci/src/Values.types.test.ts |
| E1, the errors at run time: a `CiUnavailable` and a `CiRefused` made with each reason have that reason as their JavaScript `cause`, and print it | test | scenario: one error of each reason, by hand; the reasons are a fixed list | drop `override readonly cause`: red | kalfa/ci/src/Fact.test.ts |
| P1, the manifest: private; dependencies `@kalfa/config`, `@kalfa/git` and `@kalfa/ledger` as `workspace:*` and no other `@kalfa/` package; peer `effect`, optional peers `@effect/vitest` and `vitest`; exports `.`, `./DocsOnly`, `./DocsOnly.test-support` and `./package.json` in slice 1, `./memory` and `./test` added in slice 2, each a file | test | scenario: the package's own manifest at head | add `@kalfa/github`: red; drop `./DocsOnly`: red | kalfa/ci/src/Package.test.ts |
| L1, the rank: `kalfa-ci` is a layer row at layer 2 importing `kalfa-git`, `kalfa-config` and `kalfa-ledger` (and `next-vitest` only if a test-support file imports it), `kalfa/ci/src` is a root, the boundary row imports the same, `kalfa/ci` leaves the known gaps, and the layers test pins `"kalfa-ci": 2` with its reason | test | pinned: the two rule files at head | write layer 1: red; leave `kalfa/ci` in the known gaps: red; add `kalfa-github` to the boundary row: red | oxlint-plugins/layers.test.ts |
| L2, imports: the core imports no `@kalfa/github`, `@kalfa/codehost`, Telemetry or Node module, held by `pnpm lint:layers` and `lint:boundaries` through L1's rows; `DocsOnly.ts` imports nothing at all, so CI's changes job still runs it before any install | lint | lint | import `@kalfa/codehost` in `Slots.ts`: lint red; import `effect` in `DocsOnly.ts`: lint red | .oxlintrc.json |

### Laws, slice 2

| Law | Kind (lint, type or test?) | Generator | Plant | Where |
|---|---|---|---|---|
| H1, a repeated start starts one build: after `start` of one build 1 to 5 times, `list` holds it once and `changes` reported `HostRunning` for it once. 100 runs | test | Effect Arbitrary: hosts | start a new build on each call: (s) red | kalfa/ci/src/BuildHostTest.ts |
| H2, holds: `holds` answers true exactly for the commits held, a commit held later included | test | Effect Arbitrary: hosts | answer true for every commit: (t) red; read the held list only at layer build: (t) red | kalfa/ci/src/BuildHostTest.ts |
| H3, list and changes: `list(since)` gives each build changed at or after `since` once, as it is now; a subscriber sees every change after it joined, in order, once; a cancel of a running build reports `HostCanceled`. 100 runs | test | Effect Arbitrary: hosts | compare `since` with `>`: (u) red; replay older changes to a late subscriber: (v) red; report a cancel as `HostEnded`: (w) red | kalfa/ci/src/BuildHostTest.ts |
| H4, the memory host passes the suite, and its controls: `fail` makes each named call fail with the error given and answer again with none; `calls` lists each call in order; (2026-11-29 amendment, awaiting the lead's signature: a `start` of a build the host holds under another commit dies, naming the build and both commits, and a `start` of it under the same commit is still found) | test | scenario: the suite run on `@kalfa/ci/memory`, and each control once; one build started under commit `c1`, then under `c2`, then under `c1` | make `fail` ignore `changes`: red; drop the commit check in `start`, so the second commit is found: red | kalfa/ci/src/MemoryBuildHost.test.ts |
| C1, ask and read: a request of a held commit answers `buildFor(id)`; `get` answers `Waiting` while slots are full, `Running` once admitted, and `Passed` or `Failed` after the host's `end`, with the next waiting build admitted then; a request that names no jobs runs the setting's jobs. 100 runs | test | Effect Arbitrary: histories | skip the admit round after an ending: (d) red; start the asked jobs when none are named as an empty list: (c) red | kalfa/ci/src/CI.test.ts |
| C2, one id, one build: a repeat with an equal ask answers the same build, writes nothing, and calls no host; a repeat that changes the commit, the class or the jobs fails `CiRefused` with `IdReused`; jobs named in another order or with a repeat equal the setting's order; (2026-11-29 amendment, awaiting the lead's signature: a repeat through a layer whose settings flip an asked job's `counts` fails `CiRefused` with `IdReused` and writes nothing, D3). 100 runs | test | Effect Arbitrary: asks | compare only the commit: (k) red; keep jobs as asked, unsorted: (j) red; compare job names only, not `counts` (`CI.ts:119`): (z) red | kalfa/ci/src/CI.test.ts |
| C3, refused asks: an unknown job fails `UnknownJob`, an unknown class `UnknownClass` (a job checked first when both are wrong), a commit not held `NoSuchCommit`; none writes an entry, and only `NoSuchCommit` called `holds`; `holds` failing fails `CiUnavailable` with that `HostError` for a new id and is never called for a known one. 100 runs | test | Effect Arbitrary: asks | call `holds` before the class check: (l) red; call `holds` on every request: (m) red; append before `holds`: (m) red | kalfa/ci/src/CI.test.ts |
| C4, the round: under 1 to `conflicts - 1` competing appends CI reads again and admits only what the slots allow, never more running than `slots`; at `conflicts` in a row it fails `CiUnavailable` whose reason is `RevisionConflict`; every `Admitted` CI wrote named the expected revision of the head it read; (2026-11-29 amendment, awaiting the lead's signature: conflicts split across admits that land never add up to the bound: a call that meets `conflicts` or more in all, but fewer than `conflicts` in each stretch, answers its build id). 100 runs | test | Effect Arbitrary: ledgers | append the admit with no expected revision: (n) red; retry without reading again: (n) red; retry with no bound: (o) red; count conflicts across admits, not in a row (drop `conflicts = 0`, `CI.ts:243`): (n) red | kalfa/ci/src/CI.test.ts |
| C5, start after the append: the host's `start` of a build is called only after its `Admitted` entry is kept, and a refused or failed admit append calls no `start` | test | Effect Arbitrary: ledgers | start before the append: (q) red | kalfa/ci/src/CI.test.ts |
| C6, the Ledger's failures and refusals: each failure of (p) on read or append fails `request` and `get` as `CiUnavailable` with that failure as reason and cause; each refusal of (q) fails `request` as `CiRefused` with it as reason and cause; no Ledger class is at the top of an error; a `BadEntry` is a defect. 100 runs | test | Effect Arbitrary: ledgers | map `BadRow` to `CiRefused`: (p) red; let `TooBig` through untouched: (q) red | kalfa/ci/src/CI.test.ts |
| C7, a broken stream: each entry of (r) that CI cannot use fails `request` and `get` as `CiUnavailable` whose reason is a `BadRow`; an entry of a type CI does not know is skipped; (2026-11-29 amendment, awaiting the lead's signature: and the head CI reads moves past it: with such an entry at the head, the next admit lands first time, with the skipped entry's revision as its expected revision) | test | Effect Arbitrary: ledgers | skip an undecodable `Requested`: (r) red; fail on an unknown type: (r) red; keep the head where it was when an entry is skipped (`CI.ts:155` answers `folded`): (r) red | kalfa/ci/src/CI.test.ts |
| C8, one repository per layer: two layers for two repositories over one ledger (2026-11-29 amendment, awaiting the lead's signature: and one host each, the same request id drawn in both and different ones; it was "and one host") each admit their own build into their one slot, each host is asked to start only its own repository's commit, and neither layer sees the other's | test | Effect Arbitrary: places | write every repository to one stream `ci`: (x) red; count the slots of every repository together: (x) red | kalfa/ci/src/CI.test.ts |
| C9, restart: a new CI layer over the same ledger answers every `get` as the old one did, and its `Slots` is `Equal` | test | Effect Arbitrary: histories | keep a build's state in the layer, outside the stream: (c) red | kalfa/ci/src/CI.test.ts |
| C10, the fiber: an ending of a build that is not running is not written; the same ending reported twice is kept once; a `changes` failure logs one warning and leaves `request` and `get` working; (2026-11-29 amendment, awaiting the lead's signature: an ending of a build CI holds as waiting, or a second ending with another report of an ended build, writes nothing, logs no warning, and leaves `get` answering as before, the ended build with its first report) | test | Effect Arbitrary: endings | write `Ended` for any host build: (h) red; die on a `changes` failure: red; drop the `Running` check, so `Ended` is written for any build on record (`CI.ts:333`): (y) red | kalfa/ci/src/CI.test.ts |
| S1, spans: under a tracer held in memory, each call and host step makes its span from the Spans table, with exactly those attribute keys, `error.type` on a failure, and no body, job list or setting value in any attribute. 100 runs | test | Effect Arbitrary: asks | name the request span `ci.ask`: red; put the job list in `ci.start`: (i) red | kalfa/ci/src/CI.test.ts |
| T4, the service's types: `request`'s error is exactly `UnknownClass \| UnknownJob \| NoSuchCommit \| CiRefused \| CiUnavailable`; `get(Read.build(id))` is `Effect<Build, NoSuchBuild \| CiUnavailable>`; `CI.layer` is `Layer<CI, never, BuildHost \| Ledger>`, and a layer that gives the memory `Ledger` satisfies it | type | type | add `IdReused` to `request`'s error: red; require `Ledger` and `MemoryBuildHost`: red | kalfa/ci/src/CI.types.test.ts |

2026-11-29, plan, amendment signed by the lead: rows changed for the fix round, each a widened statement
and one more plant, no law dropped: H4 (the memory host's commit check, fault 1), C2 (class (z), `CI.ts:119`), C4
(class (n) widened, `CI.ts:243`), C7 (class (r) widened, `CI.ts:155`), C8 (class (x) narrowed to one host each, fault
1) and C10 (class (y), `CI.ts:333`). The review planted each of the four `CI.ts` deletions in a scratch copy and all 11
laws of `kalfa/ci/src/CI.test.ts` stayed green; each new plant above is that deletion. The tests step writes these
first, sees each plant red, and the build adds the memory host's commit check and the three doc sentences. No product
line in `CI.ts` changes: its four checks are right, only unpinned.

2026-11-29, tests, on C9: the law checks that every `get` answers as before after a restart. Its `Slots` `Equal` part waits
for a public read of the fold, such as 2157's `Read.slots`; no read is added only for the test.

The tests step adds one override to `.oxlintrc.json` for `kalfa/ci/src/DocsOnly.ts`: oxlint's `no-restricted-imports`
refusing every import, with the reason beside it (CI's changes job runs the file before any install).

No law is host-only: every one runs on the memory ledger and the memory host, on every pull request. No
`.integration.` file is added; the real host is ticket 2164's.

## Is this a setting?

- Classes, their rank, the slot count, the jobs and which count, the conflict bound: yes, the `ci` group above.
- The repository: no, a layer argument. The layer is made for one repository (protocol ruling 8), and the app that
  builds it knows which; a setting could name a repository the app does not run.
- The stream name `ci/<repository>` and the entry names `build`, `admitted`, `ended`: no. They are part of the stored
  shape; a setting on one copy would hide the other copy's entries.
- First in, first out within a class: no, the glossary's **Admission** rule.
- How the fiber waits after a failed round: no wait in this ticket; 2159 decides retries.

## What fact is lost if it is not recorded now

- **Which jobs a build ran and which counted** (D3): recorded in `Requested`. Without it a settings change rewrites old
  verdicts.
- **What the host said about each job:** kept whole in `Ended.jobs`, though only the counting ones decide the verdict.
- **When each fact arrived:** the Ledger's `arrivedAt`, kept by the Ledger. 2159 reads it for `list(since)`.
- **Who asked:** not recorded. No caller identity reaches CI in this ticket; 2158's canceler is the first who-field,
  and Identity's stamp on the entry's metadata (2084) carries the asker for every entry once it lands.

## Files

| File | Owner | Slice | Product lines expected | Change |
|---|---|---|---|---|
| kalfa/ci/src/Build.ts | build | 1 | 60 | new: ids, class, job, repository, `BuildRequest`, the four build states |
| kalfa/ci/src/Errors.ts | build | 1 | 60 | new: the seven errors |
| kalfa/ci/src/Fact.ts | build | 1 | 45 | new: the three fact Schemas, `Fact`, `toEntry`, `fromEntry` |
| kalfa/ci/src/Slots.ts | build | 1 | 110 | new: `Slots`, `Applied`, `Start`, `apply`, `admit`, `build` |
| kalfa/ci/src/Read.ts | build | 1 | 25 | new: `Read`, `Read.build` |
| kalfa/ci/src/Settings.ts | build | 1 | 60 | new: the four settings, `all`, `Values` |
| kalfa/ci/src/index.ts | build | 1 and 2 | 30 | new: the root entry point; slice 2 adds `BuildHost` and `CI` |
| kalfa/ci/src/BuildHost.ts | build | 2 | 45 | new: the seam and the three host build classes |
| kalfa/ci/src/MemoryBuildHost.ts | build | 2 | 110 | new: `@kalfa/ci/memory` |
| kalfa/ci/src/CI.ts | build | 2 | 160 | new: the service, `layer`, the rounds, the fiber, the spans |
| kalfa/ci/src/DocsOnly.ts | build | 1 | 0 | no change; named so its owner is plain |
| kalfa/ci/README.md | build | 1 and 2 | docs | the core: calls, facts and ids, the round, errors and the `BadRow` retry warning (1870), settings, spans; the "no dependencies" line now says `DocsOnly.ts` imports nothing |
| kalfa/ci/GLOSSARY.md | build | 1 | docs | the new terms under `## New names` |
| kalfa/AGENTS.md | build | 1 | docs | the rank sentence |
| kalfa/ci/package.json | tests | 1 and 2 | tests | dependencies, peers and exports as P1 |
| pnpm-lock.yaml | tests | 1 | tests | the importer's new workspace links, written by one `pnpm install --offline` |
| layer-rules.json | tests | 1 | tests | L1: the `kalfa-ci` row at layer 2 and the root `kalfa/ci/src` |
| boundary-rules.json | tests | 1 | tests | L1: the row's imports |
| oxlint-plugins/layers.test.ts | tests | 1 | tests | L1: `"kalfa-ci": 2` with its reason; `kalfa/ci` out of the known gaps |
| .oxlintrc.json | tests | 1 | tests | L2: `DocsOnly.ts` imports nothing |
| package.json | tests | 1 | tests | no change: the root already depends on `@kalfa/ci` |
| kalfa/ledger/src/Ledger.test-support.ts | tests | 1 | tests | no change: its tracer held in memory and `ChatRefused` are the models the CI test support copies |
| kalfa/ci/src/CI.test-support.ts | tests | 1 and 2 | tests | the generators, the tracer, the Ledger wrappers; from 2026-11-29 only CI's own: `Watched`, the span and log recorder, plays, and classes (j) to (r), (x) to (z) |
| kalfa/ci/src/BuildHost.test-support.ts | tests | 2 | tests | 2026-11-29: the host scenes (s) to (w), `changeFor`, `SEED`, `eventually`, and the commit, job and build-id helpers they use; it imports only `Build.ts`, `BuildHost.ts` and `effect` |
| kalfa/ci/src/Settings.test-support.ts | tests | 1 | tests | 2026-11-29: settings classes (a) and (b), `toToml` and the started-values helpers |
| kalfa/ci/src/Slots.test-support.ts | tests | 1 | tests | 2026-11-29: histories (c) to (e), endings (f) to (h), `missed`, `fold`, `observe`, and asks (i) |
| kalfa/ci/src/Slots.test.ts | tests | 1 | tests | A1 to A5 |
| kalfa/ci/src/Fact.test.ts | tests | 1 | tests | A6, E1 |
| kalfa/ci/src/Settings.test.ts | tests | 1 | tests | A7 |
| kalfa/ci/src/Values.types.test.ts | tests | 1 | tests | T1 to T3 |
| kalfa/ci/src/Package.test.ts | tests | 1 and 2 | tests | P1 |
| kalfa/ci/src/BuildHostTest.ts | tests | 2 | tests | new: the `/test` entry point, `Subject` and `suite`, H1 to H3 |
| kalfa/ci/src/MemoryBuildHost.test.ts | tests | 2 | tests | H4 |
| kalfa/ci/src/CI.test.ts | tests | 2 | tests | C1 to C10, S1 |
| kalfa/ci/src/CI.types.test.ts | tests | 2 | tests | T4 |

2026-11-29, plan, amendment signed by the lead: the fix round touches only files above. Build:
`kalfa/ci/src/BuildHost.ts` (the one-repository sentence), `kalfa/ci/src/MemoryBuildHost.ts` (the sentence and the
commit check, about 6 lines) and `kalfa/ci/README.md` (two sentences). Tests: `kalfa/ci/src/CI.test-support.ts`
(classes (n), (r), (x), (y), (z)), `kalfa/ci/src/CI.test.ts` (C2, C4, C7, C8, C10) and
`kalfa/ci/src/MemoryBuildHost.test.ts` (H4). `kalfa/ci/src/CI.ts` and `kalfa/ci/src/BuildHostTest.ts` do not change.

## Existing tools

- `kalfa/ci/src/Build.ts`: searched `@kalfa/ledger` (`EntryId`, `EntryName`, `child`: used), `@kalfa/git/CommitId`
  (used), `@kalfa/codehost`'s `RepositoryPath` (CI may not import Code hosting; a five-line brand instead) and
  `Schema.TaggedClass` (used).
- `kalfa/ci/src/Errors.ts`: searched `kalfa/ledger/src/Errors.ts` (the refusal and failure classes: used as reasons),
  `ChatRefused` in `kalfa/ledger/src/Ledger.test-support.ts` (the wrapper with `override readonly cause`: followed) and
  `kalfa/codehost/src/Errors.ts` (host errors with no cause: followed, D5).
- `kalfa/ci/src/Fact.ts`: searched the Ledger's `NewEntry` and `Entry` (used), `Schema.toCodecJson` (used to make a
  body JSON) and `Schema.TaggedStruct` (used).
- `kalfa/ci/src/Slots.ts`: searched `@demlik/tea`'s fold helpers in `node_modules/@demlik/tea/AGENTS.md` (an
  event-sourced store for a tea machine; not used, as `Slots` is no machine and the core may not import tea),
  `Data.Class` (used, for `Equal`), `Result` (used) and `HashMap` (not used: arrival order matters).
- `kalfa/ci/src/Read.ts`: searched `kalfa/codehost/src/Read.ts` (a class with a `#` member and static constructors:
  followed, with a second type parameter for the error).
- `kalfa/ci/src/Settings.ts`: searched `kalfa/codehost/src/Settings.ts` and `kalfa/github/src/Settings.ts`
  (`Setting.make`, `all`, `Values`: followed).
- `kalfa/ci/src/index.ts`: searched `kalfa/codehost/src/index.ts` (namespaced re-exports: followed).
- `kalfa/ci/src/BuildHost.ts`: searched `kalfa/codehost/src/CodeHost.ts` (a `Context.Service` port: followed) and
  Effect's `Workflow` (a durable run on its own engine; a model only).
- `kalfa/ci/src/MemoryBuildHost.ts`: searched `kalfa/codehost/src/MemoryHost.ts` (a held value with controls on their
  own service, `Ref.modify`: followed) and Effect's `PubSub` (used for `changes`).
- `kalfa/ci/src/CI.ts`: searched `kalfa/codehost/src/CodeHost.ts`'s `make` (one `Effect.fn` span per call: followed),
  `Effect.forkScoped` (used for the fiber), `Effect.catchTag` (used to sort Ledger errors) and today's
  `next/packages/libfabrika/src/ci/` (read as a map; not imported).

## Calls taken

- `CI.layer` takes the settings' values and fails with nothing (85%). Every kalfa package so far takes checked values
  (`CodeHost.make`, `GitHubLive.layer`), and `@kalfa/config` has no `ConfigError`; the app's group fails at start. The
  ticket's `Layer<CI, ConfigError, ...>` was a guess in an untyped sketch, and this is what reading it against the code
  says: wrong as written.
- `CI.layer` requires `Ledger`, not `RemoteLedger` (85%). `RemoteLedger` is ticket 2086, open and not a blocker; main's
  `Ledger` is exactly `append` and `read`, so CI needs nothing more, and switching the tag when 2086 lands is one line.
- `Requested` is appended with no expected revision (80%). It chooses nothing, and the Ledger's id rule already gives one
  build for one id; only admits are conditional, as decision 0090 asks of a choice.
- `holds` is called once per call, before the append, never for a known id (90%), the 1893 answer as written.
- `UnknownJob` is checked before `UnknownClass` (80%). Jobs resolve from the settings before the Ledger read; the class is
  checked by `Slots`, one source for it.
- Named jobs are kept in the setting's order with no repeats (80%), so a repeat that names the same set is the same ask.
- `Slots.apply` of an admit of a build that is not waiting, or an ending of one that is not running, is `NoSuchBuild`
  (80%): no waiting or running build of that id. The ticket gives `apply` only two errors.
- An ending another than the first for the same build is `IdReused` at the Ledger, and CI keeps the first (85%): an
  ending never changes.
- `ci.jobs` must hold a job that counts (80%), so no build passes with nothing checked. 2026-11-29, plan, amendment
  awaiting the lead's signature: the reason is wrong as written. The setting holds a counting job, but a request may
  name only jobs that do not count, and that build passes whatever they do (D7). The call stands; its reason does not.
- 2026-11-29, plan, amendment signed by the lead: a host serves one repository, and the memory host dies on a
  `start` of a known build under another commit (85%), The host seam.
- `HostCanceled` is in `HostBuild` now and the core skips it (80%): the memory host's `cancel` must report something,
  and 2158 gives it meaning.
- "Fact" is CI's word for one thing that happened to a build (80%), as the ticket and decision 0061 use it. The Ledger's
  glossary avoids "fact" for its own **Entry**; in CI's context the fact is what is said, and the entry is where it is
  kept.
- The six doubts at the top: 75%, 70%, 75%, 75%, 75%, 70%.

## Validation

- The tests step runs its new files by path, then `pnpm format` and `pnpm lint`. It does not run the changed-tests
  command or a typecheck: the lead does.
- The build runs the same narrow files, `pnpm format` and `pnpm lint`. The lead runs the changed tests and the typecheck
  once at the end, outside any box; CI runs the rest.

## Size

1. Slice 1, the pure core: 390 lines (`Slots.ts` 110, `Build.ts` 60, `Errors.ts` 60, `Settings.ts` 60, `Fact.ts` 45,
   `index.ts` 30, `Read.ts` 25), plus the manifest, the rule rows, the lockfile and the laws on `Slots` alone.
2. Slice 2, the host and CI: 318 lines (`CI.ts` 160, `MemoryBuildHost.ts` 110, `BuildHost.ts` 45, `index.ts` 3), plus
   `BuildHostTest.ts` and the laws over the memory ledger and host.

About 708 product lines in all, about 6 agent hours across the two slices, 70% sure. The doubt is slice 2's laws that
wait for the fiber and inject conflicts (C1, C4, C10), likely sent back once, and slice 1's type laws, likely sent back
once. Budget basis: the Code hosting and Ledger plans priced slices of 200 to 400 lines at about $8 to $14 a step.
Slice 1 at about $12, $10 and $8: $30. Slice 2 at about $14, $12 and $8: $34. Two likely send-backs at about $10: $20.

2026-11-29, plan, amendment signed by the lead: the fix round is this plan amendment, the tests step, the
build (about 6 product lines in `MemoryBuildHost.ts` and three doc sentences) and the review. It is one of the two
send-backs the estimate already prices, so the estimate stays.

Estimate: 8 steps, $84

## New names

- `cicd.pipeline.run.id`, `cicd.pipeline.run.state`, `cicd.pipeline.result`, `vcs.ref.head.revision`, `error.type`:
  OpenTelemetry's, read in the installed semantic conventions 1.43.0. `kalfa.ci.*`: decision 0063's form.
- `expectedRevision`, `RevisionConflict`, `IdReused`, `TooBig`, `AdmissionRefused`, `Unreachable`, `StorageFailed`,
  `BadRow`: the Ledger's. `CiUnavailable`, `CiRefused`: 1870's form.
- `CI`, `BuildHost`, `Slots`, `Read`, `request`, `get`, `holds`, `start`, `cancel`, `list`, `changes`, `HostError`,
  `UnknownClass`, `UnknownJob`, `NoSuchCommit`, `NoSuchBuild`, `Applied`, `apply`, `BuildRequest`, `RequestId`:
  the protocol's and the ticket's.
- Code names: `admit`, `buildFor`, `toEntry`, `fromEntry`, `Start`, `Work`, `Job`, `JobName`, `Repository`, `hold`,
  `end`, `fail`, `calls`, `Subject`, `suite`, `at`, `counts`.
- 2026-11-29, plan, amendment signed by the lead: code names the build exported that this list did not have.
  None is a domain word, so the glossary gains nothing.
  - `Call` (`kalfa/ci/src/MemoryBuildHost.ts`): the names of `BuildHost`'s calls, as the memory host's `fail` and
    `calls` take them.
  - `Asked` (`kalfa/ci/src/MemoryBuildHost.ts`): one call the memory host was asked, which call and what about.
  - `SuiteOptions` (`kalfa/ci/src/BuildHostTest.ts`): how many drawn scenes each host law checks, and its time limit.
  - `lawsRun` (`kalfa/ci/src/BuildHostTest.ts`): the ids of a suite's laws that ran to their end, so a runner's own
    file checks that each one ran.
  - `LAWS` (`kalfa/ci/src/BuildHostTest.ts`): the ids of the laws every host suite holds, `H1` to `H3`.
- 2026-11-29, build: code names the build used that this list did not have. `Report`, the Schema of what the host said
  of each job (a glossary word, below). `Classes`, `SlotCount`, `Jobs` and `ConflictLimit`, the Schemas of the four
  `ci` settings' values.
- New domain words, for `kalfa/ci/GLOSSARY.md`:
  - **Fact**: one thing that happened to a build, as CI keeps it, each one Ledger entry: a build request came, a build
    was admitted, the host said a build ended. _Avoid_: event, record, entry (the Ledger's word for where it is kept).
  - **Build id**: CI's own name for one build, built from its request id, by which the host finds or starts it.
    _Avoid_: run id, build key, job id.
  - **Host build**: what the host says about one build now: running, ended with each job's verdict, or canceled.
    _Avoid_: run, workflow run, host status.
  - **Job verdict**: whether one job passed or failed. Only the jobs that count decide the build's verdict.
    _Avoid_: job result, job status, conclusion.
  - **Work**: what CI must ask of the host after a fact is kept, such as starting a build. _Avoid_: command, effect,
    action, task.
  - **Report** (2026-11-29, build): what the host said of each job of one build when it ended, each job's name with its
    job verdict. _Avoid_: results, summary, check runs.

## Records

- `kalfa/ci/GLOSSARY.md` gains the five terms above.
- `kalfa/AGENTS.md`'s import order gains: CI (`@kalfa/ci`) imports Source control, Configuration and the Ledger, and
  ranks above them.
- `kalfa/ci/README.md` records the calls, the facts and their id sources, the round, the errors and that a caller who
  retries checks the reason first, since a retry never helps after `BadRow` (1870), the settings and the spans.
- 2026-11-29, plan, amendment signed by the lead: `kalfa/ci/README.md` also says that a host serves one
  repository (The host seam), and that until 2157 a request naming only jobs that do not count passes whatever they do
  (D7).
- No decision record: every rule here is the protocol's, 0061's, 0083's, 0090's, 1864's, 1870's or 1893's. The finding
  that `CI.layer` fails with nothing goes on the protocol issue as a comment from the lead, if it agrees.

## What this cannot tell us

- Nothing here was built or type-checked. Whether `Data.Class` with a method and `Read<out A, out E>` with a `#` member
  type-check under TypeScript 7 as sketched, the tests step finds out first; the ticket's riskiest guess is only half
  answered until then.
- Whether two copies of CI never both admit into the last slot: C4 shows CI reads again on a conflict, on one process.
  The law with two copies is 2159's.
- A start that fails after its admit is kept leaves the build running in CI and not on the host until 2159's restart
  rule; this ticket only fails the call.
- Whether a real host's `changes` loses a change between the layer's build and the fiber's subscribe: the memory host
  subscribes at build; GitHub's is 2167's.
- Whether five slots and ten conflicts are good numbers (D6).
- OpenTelemetry's page was not fetched; the names come from the installed package, whose `cicd` names are marked
  experimental there.
- 2026-11-29, plan, amendment signed by the lead: whether a host other than the memory host is ever shared
  by mistake. Only the memory host fails loudly on it; another host relies on the seam's doc. And whether the mutation
  guard finds more unpinned checks: it could not run at review (no Docker), so the four above are the review's hand
  plants, not a full sweep.

## Open questions

None.

Every doubt above picks how the code does what the protocol and the rulings it cites already say, so the lead's read
settles it, and none goes to the owner.

## Findings

None outside this task.
