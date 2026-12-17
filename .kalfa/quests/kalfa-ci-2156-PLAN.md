# Plan: @kalfa/ci, ask for a build and read it, on a build host held in memory (ticket 2156)

This is the kalfa packages (`kalfa/`), today's tooling: not `next/` and not the frozen `packages/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2156. Its parent is CI's protocol,
https://github.com/kamp-us/tea-fabrika/issues/1756 (decision 1802), with the owner's answers on its gaps in that issue's
last comment (from https://github.com/kamp-us/tea-fabrika/issues/1893). It builds decisions 1889 and 0090 (read, decide,
one conditional append), the entry id ruling https://github.com/kamp-us/tea-fabrika/issues/1864 and the error ruling
https://github.com/kamp-us/tea-fabrika/issues/1870. Its blockers (2082, 1932, 1839) are closed, and so is 2086, which put
`RemoteLedger` on main. Words: `kalfa/ci/GLOSSARY.md`; new words are under `## New names`.

This is the second plan for the ticket. The first lives on branch `fabrikalfa/kalfa-ci-2156` (closed pull request
https://github.com/kamp-us/tea-fabrika/pull/2473), with about 5000 lines of code and laws under `kalfa/ci/src`. Its slice
1 passed review with all 26 plants red; its slice 2 was built, reviewed, sent back once (one host per repository, which
the owner chose) and fixed. Main was squashed since, so the branch shares no history with main. **This plan keeps that
design and says exactly what changes to fit today's main.** The laws-and-build agent starts each file from the old
branch (`git show origin/fabrikalfa/kalfa-ci-2156:<path>`) and applies the changes below; it never merges the branch.

```ts
// The whole idea, a sketch. Read against main and Effect 4.1.3; not type-checked.
import { CI, Read } from "@kalfa/ci";
import * as MemoryBuildHost from "@kalfa/ci/memory";
import * as MemoryLedger from "@kalfa/ledger/memory";

const program = Effect.gen(function* () {
  const ci = yield* CI.CI;
  const build = yield* ci.request({ commit, class: "main" }, RequestId("land-41")); // BuildId "build:land-41"
  const now = yield* ci.get(Read.build(build)); // Waiting | Running | Passed | Failed
  return { build, now };
}); // Effect<..., UnknownClass | UnknownJob | NoSuchCommit | CiRefused | CiUnavailable, CI>

// Inside request, all choosing is one pure value folded from CI's Ledger stream:
//   read -> fold Slots -> slots.seat() : Option<Seated> -> append(Seated, { expectedRevision: head })
//   -> conflict? read again (at most `ci.conflicts` in a row) -> landed? slots.apply(seated).work -> host.start
const live = CI.layer(values, Repository.make("kamp-us/tea-fabrika")).pipe(
  // Layer<CI, never, BuildHost | RemoteLedger>
  Layer.provide([MemoryBuildHost.layer([commit]), MemoryLedger.layer()]),
); // the memory ledger gives RemoteLedger too
```

## Doubts, read first

Each is a call this plan takes and builds on, under 80% sure, with what would settle it. None goes to the owner: each
picks how the code does what the protocol, 1889, 0090, 1864, 1870 and 1893 already say. D1 to D4, D6 and D7 are the
first plan's, still true on today's main; D5 is re-grounded.

- **D1. A run of conflicts past the bound fails as `CiUnavailable` whose `reason` is the last `RevisionConflict`
  (75%).** The ticket lists the reasons as the Ledger's three failures and `HostError`; a conflict is none of them, and a
  fifth error class would be the second error 1870 forbids. Settles it: the review, or 2159's two-copies law.
- **D2. A fact on CI's stream that CI cannot decode, or that `Slots.apply` refuses while folding, fails the call as
  `CiUnavailable` with a `BadRow` CI makes, its cause hidden (70%).** It covers a foreign entry with a CI type, and a
  class dropped from `ci.classes` while builds of it are on record. `BadRow`'s `cause` is `Hidden.Cause`, a
  `Schema.declare` of `Redacted`, so CI makes it with `Redacted.make(cause)` and needs no `@kalfa/diagnostics` import.
- **D3. A request's fact records each job with whether it counts, read from the settings when it is asked (75%).** An
  ending never changes (glossary, **Ending**), so a later `ci.jobs` change must not turn an old Passed into Failed.
- **D4. When `changes` fails, the fiber that writes endings logs a warning and stops (75%).** Reading it again and
  filling the gap from `list(since)` is 2159's.
- **D5. `HostError` carries no cause in this ticket (75%).** Re-grounded: Code hosting's doubt 2451 closed with its host
  errors carrying `cause: Schema.optional(Hidden.Cause)` (`kalfa/codehost/src/Errors.ts:12`). CI cannot copy that: the
  ticket's last line keeps `@kalfa/diagnostics` out of the core. The memory host has no cause to give, and a `HostError`
  is never stored on the Ledger, so adding the field later loses no fact. Settles it: the GitHub host, 2164, which
  either adds the import (a change to the ticket's import line, the lead's call) or gives the cause as `Redacted` with
  a CI-own schema.
- **D6. The defaults: `ci.slots` 5, `ci.conflicts` 10 (70%).** Five is GitHub's merge queue default for builds at
  once, from memory, not fetched. Ten has no source. Settles it: our own `ci.seat` spans with `error.type`
  `RevisionConflict`, once CI runs.
- **D7. A request that names only jobs that do not count passes whatever they do (70%).** The first plan's signed
  amendment sent it to the verdict ticket 2157, and the lead's comment there names it
  (https://github.com/kamp-us/tea-fabrika/issues/2157). This plan keeps it as is: no fitting error exists, and changing
  the verdict rule is 2157's. The README says so in one line.

## What changes, in one paragraph

`@kalfa/ci` gains its core beside `DocsOnly`, in one pull request of two slices. Slice 1 is pure: the values
(`RequestId`, `BuildId`, `BuildRequest`, the four build states), the errors, the three facts CI keeps as Ledger entries
with their exported Schemas, `Slots` with `apply` and `seat`, `Read`, and the `ci` settings group. Its laws run on `Slots`
alone. Slice 2 adds the `BuildHost` seam, the memory host (`@kalfa/ci/memory`), the laws every host passes
(`@kalfa/ci/test`), and the `CI` service with `request` and `get` over `BuildHost` and `RemoteLedger`. The core imports
from kalfa only `@kalfa/git/CommitId`, `@kalfa/config` and `@kalfa/ledger`. `DocsOnly.ts` does not change and still
imports nothing. Out of scope, each its own ticket: `verdict`, `watch`, `Read.slots` and endings (2157), cancel and
`Canceled` (2158), catch-up, the two-copies law and a start healed at restart (2159), preempt (2160), the floor (2161),
triage and host-started builds with the host's gate call (2162, 2163), and every GitHub part (2164 to 2167).

## What changed since the first plan

Each line is a fact on main today, with what it changes here.

1. **`RemoteLedger` is on main** (`kalfa/ledger/src/Ledger.ts`, from 2086): `append` with `{ expectedRevision }`,
   `read`, `wait` and `streams`, and no `transaction`. The full `Ledger` is `RemoteLedger["Service"]` plus
   `transaction`, and a layer that gives the Ledger gives `RemoteLedger` too, as the same service
   (`MemoryLedger.layer(): Layer<Ledger | RemoteLedger>`). So `CI.layer` asks for `RemoteLedger`, as the ticket's
   acceptance line says, and the first plan's call "requires `Ledger`, not `RemoteLedger`" is dropped. CI yields
   `RemoteLedger` and never `Ledger`; it calls only `append` and `read`, never `wait` or `streams`.
2. **`read` may fail with `EmptyTypes`** (`Stream<Entry, EmptyTypes | Failure>`). CI reads with no `types` (it must see
   every entry to know the head revision, the first plan's C7 amendment), so `EmptyTypes` cannot happen and is a defect
   (`Effect.die`), as `BadEntry` is.
3. **`LedgerMiddleware` is on main** (`kalfa/ledger/src/LedgerMiddleware.ts`): a stamp fills a metadata slot on the
   caller's side. CI declares no stamp. A resend compares type and body only, never metadata (`kalfa/ledger/README.md`,
   "The Ledger checks the stamped entry"), so a stamp such as Identity's asker never turns CI's resend into `IdReused`.
   T4 adds one line: a `RemoteLedger` from `LedgerMiddleware.wrapRemote()` satisfies `CI.layer`.
4. **CI says "seating", not "admission"** (glossary commit `ce0cbc89`, https://github.com/kamp-us/tea-fabrika/pull/2683,
   closing 2672): **Seating** avoids "admission, admit (the Ledger's word)". So the fact `Admitted` is `Seated`, its entry
   id is `child("seated", build)`, `Slots.admit()` is `Slots.seat()`, and the span the ticket calls `ci.admit` is
   `ci.seat` (90%: the glossary is newer and settled; the ticket's span name came first). Nothing was ever stored under
   the old names, so the rename loses nothing. The host's gate call `admit` in 1893's answer 3 is 2162's and not here.
5. **The custom tooling is cut** (https://github.com/kamp-us/tea-fabrika/issues/2610): `.oxlintrc.json` is plain oxlint,
   `oxlint-plugins/` is gone, and so is the tests-step and build-step split (decision 0096: one agent writes the laws,
   then the build, in that commit order). The first plan's L1 (`oxlint-plugins/layers.test.ts`) and its `.oxlintrc.json`
   override for `DocsOnly.ts` are dropped. The import rules stay with `pnpm lint:layers` and `pnpm lint:boundaries`,
   which still run `code-graph` over `layer-rules.json` and `boundary-rules.json`. Those are root files: see Q1.
6. **Each module owns its own test support** (decision 2563). The first plan reached this only in a late split; here the
   split is the starting shape (Files).
7. **The `.github/ci/changes.mjs` the README names is gone** (deleted in `322bdc52`, https://github.com/kamp-us/tea-fabrika/pull/2572).
   Nothing outside `kalfa/ci` imports `DocsOnly` today (Findings). `DocsOnly.ts` stays import-free all the same, as the
   brief asks, and the README's line about its user is fixed to say what is true.
8. **Mutation runs in CI** (`.github/workflows/mutation.yaml`): one plain Stryker run on the changed lines. The plants
   below are still each seen red by hand first; Stryker's score is a second look, not a law.

What did not change, read on both trees: `kalfa/config/src/Declaration.ts` and `SettingGroup.ts`,
`kalfa/git/src/CommitId.ts`, `kalfa/ledger/src/Errors.ts`, `EntryId.ts` and `Entry.ts` are byte for byte the same on
main and on the old branch. Effect is still 4.1.3, `@effect/vitest` 4.1.3, `vitest` 5.1.2, `fast-check` 4.10.2,
`typescript` 7.0.2 (`pnpm-workspace.yaml` catalog), and `@opentelemetry/semantic-conventions` 1.43.0, whose
experimental attributes still hold `CICD_PIPELINE_RUN_ID`, `CICD_PIPELINE_RUN_STATE`, `CICD_PIPELINE_RESULT` and
`VCS_REF_HEAD_REVISION`.

## Searched first

- `rg -il "slot|seating|seat |build host|BuildHost" .kalfa/decisions .kalfa/glossary .kalfa/patterns .kalfa/runbooks`,
  `rg -il "expectedRevision|RemoteLedger|conflict"` and `rg -il "admission|request id"`: decisions 1802, 1807, 1878,
  1885, 1889, 0090, the glossary map, the patterns `effect-errors-keep-their-cause.md`,
  `effect-pure-domain-returns-result.md`, `effect-services-and-layers.md`, `effect-state-and-time.md`,
  `effect-swallowed-failures-leave-a-trace.md`, `effect-tests-run-in-it-effect.md` and `a-law-watches-calls-with-a-recorder.md`.
  Each was read; their rules are applied below.
- Decisions since the first plan: the ten that landed between the two plans. 0096 (one agent for laws and build) and 2563 (each package owns its
  parts) touch this plan; the rest do not.
- Open issues 2544 and 2501 (per-package lint and layer rules) are not on main, so 2563's "a kalfa change splits its own
  rows out of the root rule files" does not bite yet; its own consequence line says "once that mechanism is on main".
- Sibling tickets 2157, 2158, 2159 and 2164 are open; their scope lines above are unchanged.

## How others do it

- **Expected-revision append, read again on conflict:** EventStoreDB and KurrentDB's optimistic concurrency, the model
  decision 0090 names. A conflict is an answer; the client reads, decides and appends again. The memory ledger answers a
  resend before it looks at the revision (`kalfa/ledger/src/internal/checks.ts`, `decide`), so two copies that pick the
  same build into a slot both get the first answer.
- **Elm:** `Slots.apply` is Elm's `update`: a total function from a value and a message to a new value and the work to
  do (`Cmd`). The host is the effect runner; `seat` is a pure query on the value.
- **Erlang/OTP:** the fiber that reads the host's `changes` is a process tied to the layer's scope; when its stream fails
  it stops and logs (D4), and 2159 makes it restart, as a supervisor would.
- **Priority queues in CI:** GitHub's merge queue and Buildkite's job priority start higher priority first and first in,
  first out within a priority. From memory, not fetched.
- **Kubernetes:** list, then watch. CI here only watches; 2159 adds the list.

## The shape

The types are the first plan's, with the renames above. Only what differs from the old branch's code is called out.

### Values and errors (slice 1)

```ts
// kalfa/ci/src/Build.ts, a sketch; the old branch's file as it is.
export type RequestId = EntryId                                   // 1864: the caller's id, no format of its own
export const BuildId = EntryId.pipe(Schema.brand("@kalfa/ci/BuildId"))   // made only by `buildFor`
export const buildFor = (request: RequestId): BuildId => BuildId.make(child(EntryName.make("build"), request))
export const PriorityClass = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,62}$/u)).pipe(Schema.brand("@kalfa/ci/PriorityClass"))
export const JobName = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/u)).pipe(Schema.brand("@kalfa/ci/JobName"))
export const JobVerdict = Schema.Literals(["passed", "failed"])
export const Report = Schema.Record(JobName, JobVerdict)          // what the host said of each job
export const Repository = Schema.NonEmptyString.check(Schema.isPattern(/^\S+$/u)).pipe(Schema.brand("@kalfa/ci/Repository"))

export class BuildRequest extends Schema.Class<BuildRequest>("@kalfa/ci/BuildRequest")({
  commit: CommitId, class: PriorityClass, jobs: Schema.optionalKey(Schema.NonEmptyArray(JobName)),
}) {}

const fields = { build: BuildId, commit: CommitId, class: PriorityClass }
export class Waiting extends Schema.TaggedClass<Waiting>()("Waiting", fields) {}
export class Running extends Schema.TaggedClass<Running>()("Running", fields) {}
export class Passed  extends Schema.TaggedClass<Passed>()("Passed",  { ...fields, jobs: Report }) {}
export class Failed  extends Schema.TaggedClass<Failed>()("Failed",  { ...fields, jobs: Report }) {}
export type Build = Waiting | Running | Passed | Failed

// kalfa/ci/src/Errors.ts, a sketch. Each a Schema.TaggedError with the brand, as the Ledger's are.
UnknownClass { class: Schema.String }        UnknownJob { job: Schema.String }
NoSuchCommit { commit: CommitId }            NoSuchBuild { build: BuildId }
HostError {}                                                                     // D5
class CiRefused { reason: Schema.Union([AdmissionRefused, TooBig, IdReused]) }   override readonly cause = this.reason
class CiUnavailable { reason: Schema.Union([Unreachable, StorageFailed, BadRow, HostError, RevisionConflict]) }   // D1
                                                                                 override readonly cause = this.reason
```

`BadEntry` and `EmptyTypes` are defects (`Effect.die`): CI builds every entry and every read itself, so either is CI's
own bug.

### The facts CI keeps, and their entry ids (slice 1)

```ts
// kalfa/ci/src/Fact.ts, a sketch. The entry's `type` is the `_tag`; the body is the rest, encoded with Schema.toCodecJson.
export const Job = Schema.Struct({ name: JobName, counts: Schema.Boolean })                       // D3
export const Requested = Schema.TaggedStruct("Requested", { request: RequestId, commit: CommitId, class: PriorityClass, jobs: Schema.NonEmptyArray(Job) })
export const Seated    = Schema.TaggedStruct("Seated",    { build: BuildId })   // was Admitted on the old branch
export const Ended     = Schema.TaggedStruct("Ended",     { build: BuildId, jobs: Report })
export const Fact = Schema.Union([Requested, Seated, Ended])
export const toEntry: (fact: Fact) => { id: EntryId; entry: NewEntry }
export const fromEntry: (entry: Entry) => Result.Result<Fact, Schema.SchemaError>   // types CI does not know are skipped by the fold
```

The id source of every entry kind CI appends, each one of the three 1864 allows:

| Entry type  | Entry id                 | Source (1864)                                                                | A repeat                                                                                                              |
| ----------- | ------------------------ | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `Requested` | the request id itself    | an id the caller handed in                                                   | same body: the Ledger gives the first answer; another body: `IdReused`                                                |
| `Seated`    | `child("seated", build)` | built only from Ledger facts (the build id comes from the `Requested` entry) | two copies that seat the same build write the same entry; the second gets the first answer, before any revision check |
| `Ended`     | `child("ended", build)`  | built only from Ledger facts and the host's report                           | the same report again is a resend; another report for the same build is `IdReused`, and CI keeps the first            |

A build id is `child("build", request)`, so each act's ids are the act's id plus a fixed name. A 255-character request
id gives hashed children, which `child` already handles (`kalfa/ledger/src/EntryId.ts`). No act of this ticket appends
two entries, and none uses a random id. The stream is `ci/<repository>`.

### Slots (slice 1)

```ts
// kalfa/ci/src/Slots.ts, a sketch. A Data.Class, so two folds of the same facts are Equal.
export class Start extends Schema.TaggedClass<Start>()("Start", {
  build: BuildId,
  commit: CommitId,
  jobs: Schema.NonEmptyArray(JobName),
}) {}
export type Work = Start; // 2158 adds Cancel
export interface Applied {
  readonly slots: Slots;
  readonly work: ReadonlyArray<Work>;
}

export class Slots extends Data.Class<{ classes; slots: number; builds: ReadonlyArray<Tracked> }> {
  static empty(values: Settings.Values): Slots;
  apply(fact: Fact): Result.Result<Applied, UnknownClass | NoSuchBuild>;
  //   Requested of a class the settings do not list   -> UnknownClass
  //   Requested of a build already on record           -> no change, no work
  //   Seated of a build that is not waiting            -> NoSuchBuild
  //   Ended of a build that is not running             -> NoSuchBuild
  //   Seated of a waiting build                        -> running, work [Start(build, commit, job names)]
  seat(): Option.Option<typeof Seated.Type>; // a free slot and a waiting build: the highest class by rank, oldest first within it
  build(id: BuildId): Option.Option<Build>; // Passed when every job that counts is "passed"; a counting job missing is failed
}
```

Rank is the order of `ci.classes`, highest first. Running builds count against `ci.slots`; ended builds do not.

### Read (slice 1)

```ts
// kalfa/ci/src/Read.ts, a sketch. As kalfa/codehost/src/Read.ts: a # member, so only constructors make one.
export class Read<out A, out E> {
  readonly #answer: (slots: Slots) => Result.Result<A, E>;
  answer(slots: Slots): Result.Result<A, E>; // public, so a caller can apply a Read to a fold without CI
  static build(id: BuildId): Read<Build, NoSuchBuild>;
}
```

### Settings (slice 1)

| Setting        | Field       | Schema                                                                              | Default                                              |
| -------------- | ----------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `ci.classes`   | `classes`   | a non-empty list of distinct `PriorityClass`, highest first                         | `["fix", "main", "normal"]`, the glossary's examples |
| `ci.slots`     | `slots`     | a whole number from 1 (`SlotCount`)                                                 | 5 (D6)                                               |
| `ci.jobs`      | `jobs`      | a non-empty list of `{ name, counts }`, distinct names, at least one that counts    | none: required                                       |
| `ci.conflicts` | `conflicts` | a whole number from 1 (`ConflictLimit`): the most conflicts in a row one call takes | 10 (D6)                                              |

Declared with `Setting.make(...).pipe(Setting.withDefault(...), Setting.withDescription(...))` from `@kalfa/config`, as
`kalfa/codehost/src/Settings.ts` does; a group refuses a setting with no description. `all` is the four, and
`Values = Pick<SettingGroup.Values<typeof all>, "classes" | "slots" | "jobs" | "conflicts">`: a group names each value
by the last word of its setting's name (`kalfa/config/src/SettingGroup.ts`, `Field`). Every value is plain data
(decision 1981). The description of `ci.classes` says "seated", not "admitted".

### The host seam and the memory host (slice 2)

```ts
// kalfa/ci/src/BuildHost.ts, a sketch; the old branch's file, with its one-repository doc.
export class HostRunning  extends Schema.TaggedClass<HostRunning>()("HostRunning",   { build: BuildId, at: Schema.DateTimeUtc }) {}
export class HostEnded    extends Schema.TaggedClass<HostEnded>()("HostEnded",       { build: BuildId, at: Schema.DateTimeUtc, jobs: Report }) {}
export class HostCanceled extends Schema.TaggedClass<HostCanceled>()("HostCanceled", { build: BuildId, at: Schema.DateTimeUtc }) {}
export type HostBuild = HostRunning | HostEnded | HostCanceled

// A host serves one repository and one CI: a build id names one build only inside it (the owner's choice on the first plan).
export class BuildHost extends Context.Service<BuildHost, {
  readonly holds:   (commit: CommitId) => Effect.Effect<boolean, HostError>
  readonly start:   (build: BuildId, commit: CommitId, jobs: NonEmptyReadonlyArray<JobName>) => Effect.Effect<void, HostError>  // find or start
  readonly cancel:  (build: HostBuild) => Effect.Effect<void, HostError>
  readonly list:    (since: DateTime.Utc) => Effect.Effect<ReadonlyArray<HostBuild>, HostError>
  readonly changes: Stream.Stream<HostBuild, HostError>
}>()("@kalfa/ci/BuildHost") {}

// kalfa/ci/src/MemoryBuildHost.ts (@kalfa/ci/memory), a sketch. Controls on their own service, never on BuildHost.
export class MemoryBuildHost extends Context.Service<MemoryBuildHost, {
  readonly hold:  (commit: CommitId) => Effect.Effect<void>                         // the host holds it from now on
  readonly end:   (build: BuildId, jobs: Report) => Effect.Effect<void>             // a build it never started dies
  readonly fail:  (call: Call, error: Option.Option<HostError>) => Effect.Effect<void>
  readonly calls: Effect.Effect<ReadonlyArray<Asked>>                               // what was asked, in order
}>()("@kalfa/ci/MemoryBuildHost") {}
export const layer: (held: ReadonlyArray<CommitId>) => Layer.Layer<BuildHost | MemoryBuildHost>
```

`changes` is a `PubSub` subscription: every change after the subscriber joined, in order, once. `list(since)` gives each
build whose last change is at or after `since`, once, as it is now. `at` is Effect's `Clock`. A cancel of a running
build reports `HostCanceled`. A `start` of a build the memory host holds under another commit dies, naming the build and
both commits, as `end` of a build it never started dies. The commit check is the memory host's, not the shared suite's,
so 2164's host is not bound by it.

### CI (slice 2)

```ts
// kalfa/ci/src/CI.ts, a sketch.
export class CI extends Context.Service<CI, {
  readonly request: (ask: BuildRequest, id: RequestId) => Effect.Effect<BuildId, UnknownClass | UnknownJob | NoSuchCommit | CiRefused | CiUnavailable>
  readonly get: <A, E>(read: Read<A, E>) => Effect.Effect<A, E | CiUnavailable>
}>()("@kalfa/ci/CI") {}

// The stream is `ci/<repository>`, so slots are counted for one repository. Scoped: it owns the fiber that reads `changes`.
export const layer: (values: Settings.Values, repository: Repository) => Layer.Layer<CI, never, BuildHost | RemoteLedger>
```

The one code change from the old branch's `CI.ts`, past the renames: `import { RemoteLedger } from "@kalfa/ledger"` and
`yield* RemoteLedger` in place of `Ledger`, and `EmptyTypes` from a read made a defect. The old file's four guarding
checks (the conflict count reset after a seat lands, the head moving past a skipped entry, the `Running` check in the
fiber, the `counts` comparison in a repeat) stay, each pinned by a law below.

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
6. Seating rounds: read, fold, `slots.seat()`; none ends the rounds. Some: append it with `{ expectedRevision }` of the
   head read, in `ci.seat`. A conflict reads again; `ci.conflicts` in a row fails `CiUnavailable` (D1); a seat that
   lands resets the count. Landed: `slots.apply(seated).work` runs on the host, each `Start` in `ci.start`, and a new
   round begins. A `HostError` there fails `CiUnavailable`; the seat stays on record and 2159 heals it at restart.
7. Answer the build id.

`get(read)`, in `Effect.fn("ci.get")`: read, fold, answer `read.answer(slots)`.

The layer forks one fiber in its scope (`Effect.forkScoped`), subscribed to `changes` when the layer is built. For each
`HostEnded` of a build `Slots` holds as running, it appends `Ended` (no expected revision: it chooses nothing) and runs
the seating rounds of step 6. Any other host build is skipped (2158, 2162). A failed round is logged as a warning and
the fiber reads on; a failure of `changes` itself logs one warning and stops the fiber (D4).

### Spans

| Span         | Attributes                                                                                                                   |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `ci.request` | `vcs.ref.head.revision`, `kalfa.ci.request`, `kalfa.ci.class`; `cicd.pipeline.run.id` once known                             |
| `ci.get`     | `cicd.pipeline.run.id`; `cicd.pipeline.run.state` `pending` or `executing`, or `cicd.pipeline.result` `success` or `failure` |
| `ci.seat`    | `cicd.pipeline.run.id`, `vcs.ref.head.revision`, `kalfa.ci.class`, `kalfa.ci.expected_revision`                              |
| `ci.holds`   | `vcs.ref.head.revision`                                                                                                      |
| `ci.start`   | `cicd.pipeline.run.id`, `vcs.ref.head.revision`                                                                              |

Each is `Effect.fn`, so a failure sets the span's error; no job list, body or setting value is an attribute. The core
imports no Telemetry (decision 1807).

## One value traced: a request seated, then passed

Settings: classes `["fix", "main", "normal"]`, slots 1, jobs `[{ check, counts: true }, { lint, counts: false }]`,
conflicts 10. The host holds commit `c1`. The stream `ci/r` is empty. The ledger is `MemoryLedger.layer()`, read as
`RemoteLedger`.

1. `request({ commit: c1, class: "main" }, "land-41")`. Jobs resolve to `[check (counts), lint (does not)]`.
2. Read `ci/r`: nothing; head revision 0. `Slots` is empty. Build `build:land-41` is not on record.
3. `apply(Requested)`: `main` is listed. `holds(c1)`: true.
4. Append `Requested` as entry `land-41`: placed at revision 1.
5. Round: read (head 1), fold: one waiting build. `seat()` gives `Seated { build: build:land-41 }`. Append it as
   `seated:build:land-41` with `{ expectedRevision: 1 }`: placed at 2. `apply` gives work
   `[Start(build:land-41, c1, [check, lint])]`; `start` runs it.
6. Round: read (head 2), fold: one running, slots full; `seat()` is none. Answer `build:land-41`.
7. `get(Read.build(build:land-41))` answers `Running`.
8. The host control `end(build:land-41, { check: "passed", lint: "failed" })`. The fiber sees `HostEnded`, appends
   `Ended` as `ended:build:land-41`, and runs a round: nothing waits.
9. `get` answers `Passed`: `check` counts and passed; `lint` failed and does not count.
10. A second `request({ commit: c1, class: "main" }, "land-41")` reads, finds an equal `Requested`, calls no host, and
    answers `build:land-41`. With `class: "fix"` it fails `CiRefused { reason: IdReused }`.

## Generators

Every generator is an Effect `Arbitrary`. Each lives in the test support of the module whose law reads it (decision
2563). Each law draws its whole class: every run makes one value of every class the law names. A class aimed at one
check passes every check before it. The classes are the first plan's, with its signed widenings folded in.

- `Settings.test-support.ts`, settings: (a) settings the schema takes: 1 to 5 classes, 1 to 4 slots, 1 to 5 jobs with
  any mix of counting and not, at least one counting; (b) settings it refuses: a repeated class, a repeated job, an
  empty list, no job that counts, a slot count or conflict bound of `0`, `-1` or `1.5`.
- `Slots.test-support.ts`, histories: (c) 0 to 40 facts that `Slots` takes: requests of drawn classes (all one class,
  all different, mixed), seats as `seat()` gives them, endings of running builds in a drawn order, with fewer, as many
  and more waiting builds than slots; (d) an ending that frees the last slot while builds of a higher and a lower class
  wait, the lower one asked first; (e) facts `Slots` refuses, each after a valid history: a request of a class not
  listed, a seat of an unknown, a running and an ended build, an ending of an unknown, a waiting and an ended build.
- `Slots.test-support.ts`, endings: (f) every counting job passed and a job that does not count failed; (g) a counting
  job failed; (h) a counting job missing from the host's report.
- `Slots.test-support.ts`, asks: (i) request ids of 1, 60 and 255 characters, holding `:`, `.`, `-` and `_`.
- `CI.test-support.ts`, asks: (j) a repeat with the same ask, with jobs left out against jobs named as the setting lists
  them, and named in another order or with a repeat; (k) a repeat that changes only the commit, only the class, or only
  the jobs; (l) an unknown class, an unknown job, and both; (m) a commit the host does not hold, and `holds` made to
  fail, each for a new request id and for a known one; (z) a known request id asked again through a second CI layer
  over the same ledger and host, whose settings flip one asked job's `counts`, same commit, class and job names, both
  settings still valid.
- `CI.test-support.ts`, ledgers, each a `RemoteLedger` layer around the memory ledger: (n) before CI's conditional
  append, another writer appends a real competing fact (another build's seat into the last slot, or another request) 1
  to `conflicts - 1` times in a row, and, in one call, rivals split across two seats that land, at most `conflicts - 1`
  in each stretch and at least `conflicts` in all; (o) exactly `conflicts` in a row; (p) `read` and `append` failing
  with each of `Unreachable`, `StorageFailed` and `BadRow`; (q) an admission wrapper that refuses with
  `AdmissionRefused`, and a memory ledger whose byte limit a request's entry passes (`TooBig`), each on `Requested` and
  on `Seated`; (r) a foreign entry on CI's stream, each after valid ones: type `Requested` with a body CI cannot decode,
  a `Seated` of an unknown build, an entry of a type CI does not know (skipped), and such an unknown entry appended right
  after CI's own last one, so it is the head CI reads before a seat; (aa) the memory ledger wrapped by
  `LedgerMiddleware.wrapRemote` with one stamp that fills a slot with a value that differs on each call.
- `CI.test-support.ts`, endings: (y) the host reports an ending for a build CI holds as waiting (the law starts it on the
  host itself while CI's slots are full, then ends it), and a second ending, with another report, for a build already
  ended.
- `BuildHost.test-support.ts`, hosts: (s) `start` of one build 1 to 5 times, in turn and at once; (t) `holds` of held and
  not held commits, and of a commit held after the layer was built; (u) `list` with `since` before, at and after each
  build's last change; (v) a subscriber that joins before some changes and after others; (w) a cancel of a running
  build. It imports only `Build.ts`, `BuildHost.ts` and `effect`, so `@kalfa/ci/test` loads none of CI's own support.
- `CI.test-support.ts`, places: (x) two CI layers for two repositories over one memory ledger, each with its own memory
  host and one slot, asking under the same request id in both and under different ones.

No law waits on real time: a law that waits for the fiber reads again after `Effect.yieldNow`, at most 100 times, and the
host's clock is `TestClock` (pattern `effect-tests-run-in-it-effect.md`).

## Laws

Run caps: every property law runs 100 to 200 runs under `it.effect`, in memory. A law over 10 s lowers its runs, never
its classes. Each `*.types.test.ts` builds real values or wraps its lines in a function it never calls, so it also runs
under vitest. "Plant" is the wrong rule in product code that turns the law red; the agent sees each one red before the
build commit (decision 0096).

### Laws, slice 1

| Law                                                                                                                                                                                                                                                                                                                                                                                    | Kind (lint, type or test?) | Generator                                                                          | Plant                                                                                                                                                                         | Where                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| A1, seating: after any history, the running builds number at most `slots`, and no waiting build outranks a running one seated after it; within one class the oldest request is seated first; `seat()` is none exactly when slots are full or nothing waits. 200 runs                                                                                                                   | test                       | histories                                                                          | seat the lowest class first: (c) red; last in, first out within a class: (c) red; ignore the slot count: (c) red; count ended builds as running: (d) red                      | kalfa/ci/src/Slots.test.ts                     |
| A2, refusals: each fact of (e) answers its error (`UnknownClass` or `NoSuchBuild`) and leaves the value as it was; every fact of (c) answers success. 200 runs                                                                                                                                                                                                                         | test                       | histories                                                                          | take a class not listed: (e) red; let a seat of a running build pass as a no-op: (e) red                                                                                      | kalfa/ci/src/Slots.test.ts                     |
| A3, work: `apply` of a seat answers exactly `[Start(build, commit, job names)]`; every other fact answers no work; `apply` never changes the value it was called on. 200 runs                                                                                                                                                                                                          | test                       | histories                                                                          | give `Start` on a request: (c) red; reuse the old value's array and push into it: (c) red                                                                                     | kalfa/ci/src/Slots.test.ts                     |
| A4, replay: folding the same facts twice gives `Equal` values, and so does folding them after `toEntry`, the memory ledger and `fromEntry`. 100 runs                                                                                                                                                                                                                                   | test                       | histories                                                                          | keep waiting builds in a `HashSet`, so order is lost: (c) red; encode `jobs` without `counts`: (c) red                                                                        | kalfa/ci/src/Slots.test.ts                     |
| A5, the verdict: `Read.build` of an ended build answers `Passed` exactly when every counting job is `passed`; a missing counting job is failed; a job that does not count changes nothing; an unknown build answers `NoSuchBuild`; `read.answer(slots)` is what `get` would answer. 200 runs                                                                                           | test                       | endings                                                                            | treat a missing job as passed: (h) red; count every job: (f) red; pass when any counting job passed: (g) red                                                                  | kalfa/ci/src/Slots.test.ts                     |
| A6, the facts: `fromEntry(toEntry(f))` is `f` for every fact; the entry's `type` is the `_tag`, `Requested`, `Seated` or `Ended`, and the body holds no `_tag`; the ids are the request id, `child("seated", build)` and `child("ended", build)`, and `buildFor(id)` is `child("build", id)`, short and hashed. 200 runs                                                               | test                       | asks (i)                                                                           | give `Seated` a random id: (i) red; build the id by plain text joining, so a 255-character request id fails: (i) red; name the entry type `Admitted`: red                     | kalfa/ci/src/Fact.test.ts                      |
| A7, the settings: every value of (a) decodes and every value of (b) is refused with its key named; the defaults are the table's; `ci.jobs` has no default; each setting has a description                                                                                                                                                                                              | test                       | settings                                                                           | refuse a list of five classes or four slots: (a) red; drop the distinct check on classes: (b) red; let `ci.jobs` hold no counting job: (b) red; give `ci.jobs` a default: red | kalfa/ci/src/Settings.test.ts                  |
| T1, the types: `Slots.apply` answers `Result<Applied, UnknownClass \| NoSuchBuild>`; `Read.build` is `Read<Build, NoSuchBuild>`; a `RequestId` is an `EntryId` with no mapping; a plain string is no `BuildId`, `PriorityClass` or `JobName`, and an `EntryId` is no `BuildId`; `BuildRequest` takes `jobs` left out or non-empty, and `jobs: []` and `jobs: undefined` do not compile | type                       | none: a type law has no inputs                                                     | type `BuildId` as `EntryId`: the `EntryId` line compiles, red; make `jobs` `Schema.optional`: the `undefined` line compiles, red                                              | kalfa/ci/src/Values.types.test.ts              |
| T2, the settings' types: `Values` has exactly `classes`, `slots`, `jobs`, `conflicts`; a literal of those and a variable typed `Values` compile where `Values` is asked; a plain `number` slot count and a missing `jobs` do not                                                                                                                                                       | type                       | none                                                                               | widen `slots` to `number` in `Values`: red; make `jobs` optional: red                                                                                                         | kalfa/ci/src/Values.types.test.ts              |
| T3, the errors' types: `CiRefused["reason"]` is exactly `AdmissionRefused \| TooBig \| IdReused`; `CiUnavailable["reason"]` is exactly `Unreachable \| StorageFailed \| BadRow \| HostError \| RevisionConflict`; `cause` is typed as each one's reason; `Effect.catchReason("CiRefused", "IdReused", ...)` compiles                                                                   | type                       | none                                                                               | add `BadEntry` to `CiRefused`'s reason: red; drop the `cause` line: red                                                                                                       | kalfa/ci/src/Values.types.test.ts              |
| E1, the errors at run time: a `CiUnavailable` and a `CiRefused` made with each reason have that reason as their JavaScript `cause`, and print it                                                                                                                                                                                                                                       | test                       | scenario: one error of each reason, by hand; the reasons are a fixed list of eight | drop `override readonly cause`: red                                                                                                                                           | kalfa/ci/src/Fact.test.ts                      |
| P1, the manifest: private; dependencies `@kalfa/config`, `@kalfa/git` and `@kalfa/ledger` as `workspace:*` and no other `@kalfa/` package; peer `effect`, optional peers `@effect/vitest` and `vitest`; exports `.`, `./DocsOnly`, `./DocsOnly.test-support` and `./package.json` in slice 1, `./memory` and `./test` added in slice 2, each a file that exists                        | test                       | scenario: the package's own manifest at head, one value                            | add `@kalfa/github`: red; drop `./DocsOnly`: red                                                                                                                              | kalfa/ci/src/Package.test.ts                   |
| L1, imports: the core imports no `@kalfa/github`, `@kalfa/codehost`, `@kalfa/diagnostics`, Telemetry or Node module, and `DocsOnly.ts` imports nothing at all                                                                                                                                                                                                                          | lint                       | none: `pnpm lint:boundaries` and `pnpm lint:layers` over the rows of Q1            | import `@kalfa/codehost` in `Slots.ts`: lint red; import `effect` in `DocsOnly.ts`: lint red                                                                                  | `boundary-rules.json`, `layer-rules.json` (Q1) |

L1 depends on Q1. Without the root rows, `pnpm lint:boundaries` fails on the first `@kalfa/ledger` import (the
`kalfa-ci` row allows only `next-vitest` today), and nothing holds `DocsOnly.ts` import-free but review. If Q1 is no, L1
is dropped and the gap goes under Findings; no test stands in for it, since a check on the shape of code is a lint rule
(the design reference, "Checks a plan picks").

### Laws, slice 2

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                    | Kind (lint, type or test?) | Generator                                                                                                                | Plant                                                                                                                                                                       | Where                                |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| H1, a repeated start starts one build: after `start` of one build 1 to 5 times, `list` holds it once and `changes` reported `HostRunning` for it once. 100 runs                                                                                                                                                                                                                                                                        | test                       | hosts                                                                                                                    | start a new build on each call: (s) red                                                                                                                                     | kalfa/ci/src/BuildHostTest.ts        |
| H2, holds: `holds` answers true exactly for the commits held, a commit held later included                                                                                                                                                                                                                                                                                                                                             | test                       | hosts                                                                                                                    | answer true for every commit: (t) red; read the held list only at layer build: (t) red                                                                                      | kalfa/ci/src/BuildHostTest.ts        |
| H3, list and changes: `list(since)` gives each build changed at or after `since` once, as it is now; a subscriber sees every change after it joined, in order, once; a cancel of a running build reports `HostCanceled`. 100 runs                                                                                                                                                                                                      | test                       | hosts                                                                                                                    | compare `since` with `>`: (u) red; replay older changes to a late subscriber: (v) red; report a cancel as `HostEnded`: (w) red                                              | kalfa/ci/src/BuildHostTest.ts        |
| H4, the memory host passes the suite, and its controls: `fail` makes each named call fail with the error given and answer again with none; `calls` lists each call in order; a `start` of a build held under another commit dies naming the build and both commits, and a `start` under the same commit is still found                                                                                                                 | test                       | scenario: the suite run on `@kalfa/ci/memory`, each control once, and one build started under `c1`, then `c2`, then `c1` | make `fail` ignore `changes`: red; drop the commit check in `start`: red                                                                                                    | kalfa/ci/src/MemoryBuildHost.test.ts |
| C1, ask and read: a request of a held commit answers `buildFor(id)`; `get` answers `Waiting` while slots are full, `Running` once seated, and `Passed` or `Failed` after the host's `end`, with the next waiting build seated then; a request that names no jobs runs the setting's jobs. 100 runs                                                                                                                                     | test                       | histories                                                                                                                | skip the seating round after an ending: (d) red; start no jobs when none are named: (c) red                                                                                 | kalfa/ci/src/CI.test.ts              |
| C2, one id, one build: a repeat with an equal ask answers the same build, writes nothing, and calls no host; a repeat that changes the commit, the class or the jobs fails `CiRefused` with `IdReused`; jobs named in another order or with a repeat equal the setting's order; a repeat through a layer whose settings flip an asked job's `counts` fails `CiRefused` with `IdReused` and writes nothing (D3). 100 runs               | test                       | asks                                                                                                                     | compare only the commit: (k) red; keep jobs as asked, unsorted: (j) red; compare job names only, not `counts`: (z) red                                                      | kalfa/ci/src/CI.test.ts              |
| C3, refused asks: an unknown job fails `UnknownJob`, an unknown class `UnknownClass` (the job checked first when both are wrong), a commit not held `NoSuchCommit`; none writes an entry, and only `NoSuchCommit` called `holds`; `holds` failing fails `CiUnavailable` with that `HostError` for a new id and is never called for a known one. 100 runs                                                                               | test                       | asks                                                                                                                     | call `holds` before the class check: (l) red; call `holds` on every request: (m) red; append before `holds`: (m) red                                                        | kalfa/ci/src/CI.test.ts              |
| C4, the round: under 1 to `conflicts - 1` competing appends CI reads again and seats only what the slots allow; at `conflicts` in a row it fails `CiUnavailable` whose reason is `RevisionConflict`; every `Seated` CI wrote named the expected revision of the head it read; conflicts split across seats that land never add up to the bound. 100 runs                                                                               | test                       | ledgers                                                                                                                  | append the seat with no expected revision: (n) red; retry without reading again: (n) red; retry with no bound: (o) red; count conflicts across seats, not in a row: (n) red | kalfa/ci/src/CI.test.ts              |
| C5, start after the append: the host's `start` of a build is called only after its `Seated` entry is kept, and a refused or failed seat append calls no `start`                                                                                                                                                                                                                                                                        | test                       | ledgers                                                                                                                  | start before the append: (q) red                                                                                                                                            | kalfa/ci/src/CI.test.ts              |
| C6, the Ledger's failures and refusals: each failure of (p) on read or append fails `request` and `get` as `CiUnavailable` with that failure as reason and cause; each refusal of (q) fails `request` as `CiRefused` with it as reason and cause; no Ledger class is at the top of an error; a `BadEntry` is a defect. 100 runs                                                                                                        | test                       | ledgers                                                                                                                  | map `BadRow` to `CiRefused`: (p) red; let `TooBig` through untouched: (q) red                                                                                               | kalfa/ci/src/CI.test.ts              |
| C7, a broken stream: each entry of (r) that CI cannot use fails `request` and `get` as `CiUnavailable` whose reason is a `BadRow`; an entry of a type CI does not know is skipped, and the head moves past it: with one at the head, the next seat lands first time, with its revision as the expected revision                                                                                                                        | test                       | ledgers                                                                                                                  | skip an undecodable `Requested`: (r) red; fail on an unknown type: (r) red; read with `types` set to CI's three, so the head stays behind: (r) red                          | kalfa/ci/src/CI.test.ts              |
| C8, one repository per layer: two layers for two repositories over one ledger, one host each, the same request id drawn in both and different ones, each seat their own build into their one slot, each host is asked to start only its own repository's commit, and neither layer sees the other's                                                                                                                                    | test                       | places                                                                                                                   | write every repository to one stream `ci`: (x) red; count the slots of every repository together: (x) red                                                                   | kalfa/ci/src/CI.test.ts              |
| C9, restart: a new CI layer over the same ledger answers every `get` as the old one did                                                                                                                                                                                                                                                                                                                                                | test                       | histories                                                                                                                | keep a build's state in the layer, outside the stream: (c) red                                                                                                              | kalfa/ci/src/CI.test.ts              |
| C10, the fiber: an ending of a build that is not running is not written, logs no warning and leaves `get` as it was, the ended build with its first report; the same ending reported twice is kept once; a `changes` failure logs one warning and leaves `request` and `get` working                                                                                                                                                   | test                       | endings                                                                                                                  | write `Ended` for any host build: (h) red; drop the `Running` check: (y) red; die on a `changes` failure: red                                                               | kalfa/ci/src/CI.test.ts              |
| C11, stamps: over a `RemoteLedger` that a stamp wraps, every law above that writes a `Requested` and repeats it still answers the same build, since a resend compares type and body only                                                                                                                                                                                                                                               | test                       | ledgers (aa) with asks (j)                                                                                               | put the stamp's value in the body: (aa) red                                                                                                                                 | kalfa/ci/src/CI.test.ts              |
| S1, spans: under a tracer held in memory, each call and host step makes its span from the Spans table, with exactly those attribute keys, `error.type` on a failure, and no body, job list or setting value in any attribute. 100 runs                                                                                                                                                                                                 | test                       | asks                                                                                                                     | name the seating span `ci.admit`: red; put the job list in `ci.start`: (i) red                                                                                              | kalfa/ci/src/CI.test.ts              |
| T4, the service's types: `request`'s error is exactly `UnknownClass \| UnknownJob \| NoSuchCommit \| CiRefused \| CiUnavailable`; `get(Read.build(id))` is `Effect<Build, NoSuchBuild \| CiUnavailable>`; `CI.layer` is `Layer<CI, never, BuildHost \| RemoteLedger>`; `MemoryLedger.layer()` satisfies it and so does `LedgerMiddleware.wrapRemote()` over it; a layer that gives only `Ledger`'s key without `RemoteLedger` does not | type                       | none                                                                                                                     | add `IdReused` to `request`'s error: red; require `Ledger` in place of `RemoteLedger`: red; require `MemoryBuildHost`: red                                                  | kalfa/ci/src/CI.types.test.ts        |

C11 is new on this plan: it reaches the one new seam on main that touches CI's writes. Its plant is a body that carries
something per call, which a stamp would make differ on each resend.

No law is host-only: every one runs on the memory ledger and the memory host, on every pull request. No
`.integration.` file is added; the real host is 2164's.

## Is this a setting?

- Classes, their rank, the slot count, the jobs and which count, the conflict bound: yes, the `ci` group above.
- The repository: no, a layer argument. The layer is made for one repository (protocol ruling 8, decision 1802: "One
  repository has one CI"); a setting could name a repository the app does not run.
- The stream name `ci/<repository>` and the entry names `build`, `seated`, `ended`: no. They are the stored shape; a
  setting on one copy would hide the other copy's entries.
- First in, first out within a class: no, the glossary's **Seating** rule.
- How the fiber waits after a failed round: no wait in this ticket; 2159 decides retries.

## What fact is lost if it is not recorded now

- **Which jobs a build ran and which counted** (D3): recorded in `Requested`. Without it a settings change rewrites old
  verdicts.
- **What the host said about each job:** kept whole in `Ended.jobs`, though only the counting ones decide the verdict.
- **When each fact arrived:** the Ledger's `arrivedAt`, kept by the Ledger.
- **Who asked:** not in CI's body. Identity's stamp (`LedgerMiddleware`, the `asker` slot) carries it on every entry's
  metadata once an app wraps its Ledger; CI needs no field for it.

## Files

| File                                   | Slice   | Product lines expected | Change                                                                                                                                                                                                                                         |
| -------------------------------------- | ------- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| kalfa/ci/src/Build.ts                  | 1       | 60                     | new, from the old branch: ids, class, job, report, repository, `BuildRequest`, the four build states                                                                                                                                           |
| kalfa/ci/src/Errors.ts                 | 1       | 60                     | new, from the old branch: the seven errors                                                                                                                                                                                                     |
| kalfa/ci/src/Fact.ts                   | 1       | 45                     | new, from the old branch: `Seated` for `Admitted`, entry name `seated`                                                                                                                                                                         |
| kalfa/ci/src/Slots.ts                  | 1       | 110                    | new, from the old branch: `seat` for `admit`, its doc in seating words                                                                                                                                                                         |
| kalfa/ci/src/Read.ts                   | 1       | 25                     | new, from the old branch: `Read`, `answer`, `Read.build`                                                                                                                                                                                       |
| kalfa/ci/src/Settings.ts               | 1       | 60                     | new, from the old branch: the four settings, `all`, `Values`; "seated" in the class description                                                                                                                                                |
| kalfa/ci/src/index.ts                  | 1 and 2 | 30                     | new: the root entry point; slice 2 adds `BuildHost` and `CI`                                                                                                                                                                                   |
| kalfa/ci/src/BuildHost.ts              | 2       | 45                     | new, from the old branch: the seam, the host build classes, the one-repository doc                                                                                                                                                             |
| kalfa/ci/src/MemoryBuildHost.ts        | 2       | 110                    | new, from the old branch: `@kalfa/ci/memory` with the commit check                                                                                                                                                                             |
| kalfa/ci/src/CI.ts                     | 2       | 160                    | new, from the old branch: `RemoteLedger` for `Ledger`, `EmptyTypes` a defect, seating names, span `ci.seat`                                                                                                                                    |
| kalfa/ci/src/DocsOnly.ts               | 1       | 0                      | no change; still imports nothing                                                                                                                                                                                                               |
| kalfa/ci/README.md                     | 1 and 2 | docs                   | the core: calls, facts and ids, the round, errors and the `BadRow` retry warning (1870), settings, spans, one host per repository, D7's line; the `DocsOnly` paragraph says it imports nothing and drops the deleted `changes.mjs` as its user |
| kalfa/ci/GLOSSARY.md                   | 1       | docs                   | the new terms under `## New names`                                                                                                                                                                                                             |
| kalfa/ci/package.json                  | 1 and 2 | manifest               | dependencies, peers and exports as P1; its description names the core beside the classifier                                                                                                                                                    |
| kalfa/ci/src/Settings.test-support.ts  | 1       | tests                  | classes (a), (b)                                                                                                                                                                                                                               |
| kalfa/ci/src/Slots.test-support.ts     | 1       | tests                  | classes (c) to (i)                                                                                                                                                                                                                             |
| kalfa/ci/src/Slots.test.ts             | 1       | tests                  | A1 to A5                                                                                                                                                                                                                                       |
| kalfa/ci/src/Fact.test.ts              | 1       | tests                  | A6, E1                                                                                                                                                                                                                                         |
| kalfa/ci/src/Settings.test.ts          | 1       | tests                  | A7                                                                                                                                                                                                                                             |
| kalfa/ci/src/Values.types.test.ts      | 1       | tests                  | T1 to T3                                                                                                                                                                                                                                       |
| kalfa/ci/src/Package.test.ts           | 1 and 2 | tests                  | P1                                                                                                                                                                                                                                             |
| kalfa/ci/src/BuildHost.test-support.ts | 2       | tests                  | classes (s) to (w); imports only `Build.ts`, `BuildHost.ts` and `effect`                                                                                                                                                                       |
| kalfa/ci/src/BuildHostTest.ts          | 2       | tests                  | the `/test` entry point: `Subject`, `suite`, H1 to H3                                                                                                                                                                                          |
| kalfa/ci/src/MemoryBuildHost.test.ts   | 2       | tests                  | H4                                                                                                                                                                                                                                             |
| kalfa/ci/src/CI.test-support.ts        | 2       | tests                  | classes (j) to (r), (x) to (aa), the span and log recorder, the `RemoteLedger` wrappers                                                                                                                                                        |
| kalfa/ci/src/CI.test.ts                | 2       | tests                  | C1 to C11, S1                                                                                                                                                                                                                                  |
| kalfa/ci/src/CI.types.test.ts          | 2       | tests                  | T4                                                                                                                                                                                                                                             |

Outside `kalfa/ci`, each only if Q1 is yes: `boundary-rules.json` (the `kalfa-ci` row's imports gain `kalfa-git`,
`kalfa-config`, `kalfa-ledger`), `layer-rules.json` (a `kalfa-ci` row at layer 2 over `kalfa/ci/src` importing those
three and `next-vitest`, a `kalfa-ci-docs-only` row at layer 0 over `kalfa/ci/src/DocsOnly.ts` importing nothing, and
`kalfa/ci/src` among the roots), `pnpm-lock.yaml` (the `kalfa/ci` importer's three new workspace links, written by one
`pnpm install --offline`), and `kalfa/AGENTS.md` (one rank sentence: CI imports Source control, Configuration and the
Ledger, and ranks above them). The lockfile change is forced by the manifest; without it `pnpm install --frozen-lockfile`
fails in CI.

## Existing tools

- `Build.ts`: `@kalfa/ledger`'s `EntryId`, `EntryName` and `child` (used); `@kalfa/git/CommitId` (used);
  `@kalfa/codehost`'s `RepositoryPath` (not used: the core may not import Code hosting; a five-line brand instead).
- `Errors.ts`: the Ledger's refusal and failure classes (used as reasons); `kalfa/codehost/src/Errors.ts` (its optional
  `Hidden.Cause` read; not followed, D5).
- `Fact.ts`: the Ledger's `NewEntry` and `Entry` (used), `Schema.toCodecJson` and `Schema.TaggedStruct` (used).
- `Slots.ts`: `@demlik/tea`'s fold helpers (not used: `Slots` is no machine and the core may not import tea),
  `Data.Class` (used, for `Equal`), `Result` (used), `HashMap` (not used: arrival order matters).
- `Read.ts`: `kalfa/codehost/src/Read.ts` (a class with a `#` member and static constructors: followed, with a second
  type parameter for the error).
- `Settings.ts`: `kalfa/codehost/src/Settings.ts` (`Setting.make`, `all`, `Values`: followed).
- `BuildHost.ts`: `kalfa/codehost/src/CodeHost.ts` (a `Context.Service` port: followed).
- `MemoryBuildHost.ts`: `kalfa/codehost/src/MemoryHost.ts` (controls on their own service, `Ref.modify`: followed) and
  Effect's `PubSub` (used for `changes`).
- `CI.ts`: `RemoteLedger` (used), `Effect.fn`, `Effect.forkScoped`, `Effect.catchTag` (used);
  `LedgerMiddleware` (not used by the core; read for C11 and T4).
- `CI.test-support.ts`: the span recorder in `kalfa/ledger/src/Ledger.test-support.ts` (its shape copied, not imported,
  since a package's test support is its own).

## Calls taken

- `CI.layer` takes the settings' values and fails with nothing (85%). The ticket's `Layer<CI, ConfigError, ...>` names
  an error `@kalfa/config` does not have: its group's layer fails with `SettingsError` when the app starts
  (`kalfa/config/src/SettingGroup.ts`, `layer`), and every kalfa package takes checked values (`CodeHost.make`). So
  `CI.layer`'s error is `never`, and T4 says so.
- `CI.layer` requires `RemoteLedger` (95%), the ticket as written, now that 2086 is on main.
- `Requested` is appended with no expected revision (80%): it chooses nothing, and the Ledger's id rule gives one build
  for one id; only seats are conditional, as decision 0090 asks of a choice.
- `holds` is called once per new id, before the append, never for a known id (90%), 1893's answer as written.
- `UnknownJob` is checked before `UnknownClass` (80%): jobs resolve from the settings before the read; the class is
  checked by `Slots`, one source for it.
- Named jobs are kept in the setting's order with no repeats (80%), so a repeat that names the same set is the same ask.
- `Slots.apply` of a seat of a build that is not waiting, or an ending of one that is not running, is `NoSuchBuild`
  (80%). The ticket gives `apply` only two errors.
- Another ending for the same build is `IdReused` at the Ledger, and CI keeps the first (85%): an ending never changes.
- `ci.jobs` must hold a job that counts (80%), so the setting alone never makes every build pass; D7 is the case it
  does not cover.
- A host serves one repository (the owner's choice on the first plan, 2026-11-28), and the memory host dies on a
  `start` of a known build under another commit (85%).
- `HostCanceled` is in `HostBuild` now and the core skips it (80%): the memory host's `cancel` must report something,
  and 2158 gives it meaning.
- Seating words in code: `Seated`, `seat`, `ci.seat` (90%), glossary #2683.
- `EmptyTypes` from a read is a defect (90%): CI never passes `types`.
- One pull request of two slices (80%): the first attempt put both slices on one pull request, and the old code makes
  each slice a port. The lead may split them into two pull requests at the slice line with no change to this plan.
- "Fact" is CI's word for one thing that happened to a build (80%), as the ticket and decision 1802 use it; the entry is
  where it is kept.

## Validation

The laws-and-build agent runs, per AGENTS.md: `pnpm format`, then `pnpm lint`, then
`nice -n 15 pnpm exec vitest run <each new test file>` while it works, `nice -n 15 pnpm exec turbo run test --filter=@kalfa/ci`
per slice, and at the end `nice -n 15 pnpm exec turbo run test typecheck --affected` and `pnpm check`. The laws commit
comes first, with each plant above seen red in a scratch copy; then the build commit.

## Size

1. Slice 1, the pure core: about 390 product lines (`Slots.ts` 110, `Build.ts` 60, `Errors.ts` 60, `Settings.ts` 60,
   `Fact.ts` 45, `index.ts` 30, `Read.ts` 25), plus the manifest and the laws on `Slots` alone. It lands whole: nothing
   imports it yet, and its laws need no host and no CI service.
2. Slice 2, the host and CI: about 320 product lines (`CI.ts` 160, `MemoryBuildHost.ts` 110, `BuildHost.ts` 45,
   `index.ts` 5), plus `BuildHostTest.ts` and the laws over the memory ledger and host. It lands whole on top of slice 1.

About 710 product lines, nearly all ported. About 3 agent hours for both slices (75%): the first attempt took about 6
for writing them fresh, and this is a port with renames, one ledger tag swap, one new law (C11) and the test support
split from the start. The doubt is C1, C4 and C10, which wait for a fiber and inject conflicts, and which the first
attempt sent back once.

## New names

- OpenTelemetry's: `cicd.pipeline.run.id`, `cicd.pipeline.run.state`, `cicd.pipeline.result`, `vcs.ref.head.revision`,
  `error.type`, read in the installed semantic conventions 1.43.0. `kalfa.ci.*`: decision 1807's form.
- The Ledger's: `RemoteLedger`, `expectedRevision`, `RevisionConflict`, `IdReused`, `TooBig`, `AdmissionRefused`,
  `Unreachable`, `StorageFailed`, `BadRow`, `EmptyTypes`. `CiUnavailable`, `CiRefused`: 1870's form.
- The protocol's and the ticket's: `CI`, `BuildHost`, `Slots`, `Read`, `request`, `get`, `holds`, `start`, `cancel`,
  `list`, `changes`, `HostError`, `UnknownClass`, `UnknownJob`, `NoSuchCommit`, `NoSuchBuild`, `Applied`, `apply`,
  `BuildRequest`, `RequestId`.
- Code names: `seat`, `Seated`, `buildFor`, `toEntry`, `fromEntry`, `Start`, `Work`, `Job`, `JobName`, `Report`,
  `Repository`, `hold`, `end`, `fail`, `calls`, `Call`, `Asked`, `Subject`, `suite`, `SuiteOptions`, `lawsRun`, `LAWS`,
  `at`, `counts`, `Classes`, `SlotCount`, `Jobs`, `ConflictLimit`.
- New domain words, for `kalfa/ci/GLOSSARY.md`:
  - **Fact**: one thing that happened to a build, as CI keeps it, each one Ledger entry: a build request came, a build
    was seated, the host said a build ended. _Avoid_: event, record, entry (the Ledger's word for where it is kept).
  - **Build id**: CI's own name for one build, built from its request id, by which the host finds or starts it. It names
    one build only inside one host. _Avoid_: run id, build key, job id.
  - **Build host**: what runs builds for one repository: it finds or starts a build by its build id, ends it, and says
    how it stands. Two repositories never share one. _Avoid_: runner, provider, backend, CI vendor.
  - **Host build**: what the host says about one build now: running, ended with each job's verdict, or canceled.
    _Avoid_: run, workflow run, host status.
  - **Job verdict**: whether one job passed or failed. Only the jobs that count decide the build's verdict.
    _Avoid_: job result, job status, conclusion.
  - **Report**: what the host said of each job of one build when it ended, each job's name with its job verdict.
    _Avoid_: results, summary, check runs.
  - **Work**: what CI must ask of the host after a fact is kept, such as starting a build. _Avoid_: command, effect,
    action, task.

**Build host** is new on this plan: the first plan used the word in its seam's doc and README and never defined it.

## Records

- `kalfa/ci/GLOSSARY.md` gains the seven terms above.
- `kalfa/ci/README.md` records the calls, the facts and their id sources, the round, the errors and that a caller who
  retries checks the reason first, since a retry never helps after `BadRow` (1870), the settings, the spans, that a host
  serves one repository, and that until 2157 a request naming only jobs that do not count passes whatever they do (D7).
- No decision record: every rule here is the protocol's, 1802's, 1889's, 0090's, 1864's, 1870's or 1893's, or the
  owner's one-host choice, which the README and the seam's doc hold.

## What this cannot tell us

- Nothing here was type-checked on main. The old branch's code type-checked against a Ledger with no `RemoteLedger`;
  whether the swap is one line, as read, the build finds out first.
- Whether two copies of CI never both seat into the last slot: C4 shows CI reads again on a conflict, on one process.
  The law with two copies is 2159's.
- A start that fails after its seat is kept leaves the build running in CI and not on the host until 2159's restart
  rule; this ticket only fails the call.
- Whether a real host's `changes` loses a change between the layer's build and the fiber's subscribe: the memory host
  subscribes at build; GitHub's is 2164 to 2167's.
- Whether five slots and ten conflicts are good numbers (D6).
- OpenTelemetry's page was not fetched; the names come from the installed package, where the `cicd` names are marked
  experimental.
- Whether a host other than the memory host is ever shared by mistake: only the memory host fails loudly on it.

## Open questions

1. **Q1 (lead, not owner).** The core cannot land green without four small edits outside `kalfa/ci`, which the brief
   keeps to other lanes: the `kalfa-ci` row in `boundary-rules.json`, two rows and a root in `layer-rules.json`, the
   `kalfa/ci` importer in `pnpm-lock.yaml`, and one rank sentence in `kalfa/AGENTS.md` (Files, the paragraph under the
   table). May this pull request make them? Lean: yes (85%). Each is a few lines that only describe this package, the
   lockfile one is written by pnpm, and decision 2563 asks for exactly these rows until 2501 and 2544 move them beside
   the package. Cost of no: `pnpm lint:boundaries` and the frozen install fail, so the pull request cannot land until
   the owning lane makes the same edits.

No question for the owner: every doubt picks how the code does what the protocol and the rulings it cites already say.

## Findings

- `kalfa/ci/README.md` says the classifier's one user is `.github/ci/changes.mjs` and that `check.yaml` links the
  package before it runs it. That file was deleted in `322bdc52` (https://github.com/kamp-us/tea-fabrika/pull/2572), and
  `rg "DocsOnly|@kalfa/ci"` outside `kalfa/ci` finds only `.github/ci/package.json`'s dependency line, which no file
  there imports. So `DocsOnly` has no user outside its own tests, and the "before any install" reason it is import-free
  no longer has a caller. This plan fixes the README's line (it is this package's own file) and keeps `DocsOnly.ts`
  import-free as asked. Whether `DocsOnly` and `.github/ci/package.json`'s dependency on `@kalfa/ci` should go is
  another lane's call.
- `kalfa/ci/package.json`'s `description` speaks of the lead admin-merging a docs-only pull request; decision 0095 says
  landing relies on CI and the merge queue. The description is rewritten here for the new core, so the old reason goes
  with it.
