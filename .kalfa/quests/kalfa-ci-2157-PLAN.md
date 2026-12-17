# Plan: @kalfa/ci, wait for a verdict, watch a read, and the numbered endings (ticket 2157)

This is the kalfa packages (`kalfa/`), today's tooling: not `next/` and not the frozen `packages/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2157. Its parent is CI's protocol,
https://github.com/kamp-us/tea-fabrika/issues/1756 (decision 1802), with the owner's answers on its gaps from
https://github.com/kamp-us/tea-fabrika/issues/1893. Its blockers are closed: 2156 landed as
https://github.com/kamp-us/tea-fabrika/pull/2722 (plan `.kalfa/quests/kalfa-ci-2156-PLAN.md`), and 2086 put
`RemoteLedger.wait` on main. Words: `kalfa/ci/GLOSSARY.md`; new words are under `## New names`.

The work stays inside `kalfa/ci`, outside any GitHub host (2164 comes after). Waiting and watching are Effect's own
`Stream` tools over the Ledger's `wait`; no hand-written polling loop and no timer.

```ts
// The whole idea, a sketch against main bd45e6be and Effect 4.1.3; not type-checked.
import { CI, Read } from "@kalfa/ci";

// 1. One line for a caller that only wants the answer, shaped like Effect's Workflow.execute (it needs CI, as execute needs WorkflowEngine).
const verdict = CI.verdict({ commit, class: "main" }, RequestId("land-41"));
//    Effect<Passed | Failed, BuildCanceled | UnknownClass | UnknownJob | NothingCounts | NoSuchCommit | CiRefused | CiUnavailable, CI>

// 2. A state page follows any read: the answer now, then each answer that differs from the last.
const page = Stream.unwrap(Effect.map(CI.CI.asEffect(), (ci) => ci.watch(Read.slots))); // Stream<Slots, CiUnavailable>

// 3. The watch-main job reads every ending once, numbered 1, 2, 3 ... with no gaps, and resumes after the number it saved.
const main = ci.endings(Option.some(EndingNumber.make(41))); // Stream<Numbered, CiUnavailable>: 42, 43, ...

// Inside, all three ride one stream of folds:
//   fold now -> ledger.wait(stream, head) -> read after head -> step each entry -> fold -> wait ...   (Stream.unfold)
//   watch   = folds |> answer the read   |> Stream.changes
//   endings = folds |> slots.endings(n)  |> Stream.mapAccum (the last number given)
//   verdict = request |> watch(Read.build) |> first ending |> Canceled fails BuildCanceled
```

## Doubts, read first

Each is a call this plan builds on, under 80% sure, with what settles it.

- **D1. A build canceled on the host is kept here, as a person's cancel (70%).** The ticket asks that `verdict` fail
  with `BuildCanceled`, that `endings` give canceled ones, and that a canceled build never counts as passed or failed.
  On main no build can be canceled: the fiber skips `HostCanceled`, and `cancel` is 2158's. Three ways were weighed:
  (a) the fiber keeps a host's cancel of a running build as a `Canceled` fact with canceler `person`; (b) define
  `Canceled` with no writer, and have the laws write the fact to the Ledger by hand; (c) leave canceled to 2158 and
  fail the ticket's lines. This plan takes (a). It is the smallest real source, and it is exactly 2158's rule "a host
  ending of canceled with no cancel entry of CI's is a person's cancel" (on main CI writes no cancel, so every host
  cancel is a person's). Its cost: that one line of 2158 lands here, and 2158 widens the `canceler` list and adds CI's
  own cancel entry. (b) leaves code nothing runs. Settles it: the lead (Q2).
- **D2. A request whose jobs hold none that counts is refused with a new error, `NothingCounts` (70%).** This is the
  deferred D7 from 2156 (the ticket's comment). See Q1: it changes `request`'s error union and the ticket's list for
  `verdict`, so the owner may pick the other fix instead. The build can start on this lean; the other fix touches only
  `Slots.build`, `NothingCounts` and four laws.
- **D3. The canceled ending is kept under the same entry id as a passed or failed one, `child("ended", build)` (80%).**
  So the Ledger itself keeps at most one ending per build: a second one of either kind is `IdReused`, and CI keeps the
  first, as it already does for two reports. An ending never changes (glossary, **Ending**). The cost: the id word
  `ended` also names a canceled ending. Nothing was ever stored outside memory, so no data is lost either way.
- **D4. An ending's number is counted in the fold, never stored (75%).** The n-th ending kept on `ci/<repository>` is
  number n. The stream is append-only and holds one ending per build (D3), so a number never changes. The design
  reference allows deriving: the facts are on the Ledger, and the count rebuilds from them. Settles it: 2159, if
  catch-up ever writes endings out of order (it appends too, so order is still the stream's).

## What changes, in one paragraph

`@kalfa/ci` gains three calls over the facts 2156 keeps. `watch(read)` gives a read's answer now and then each one
that differs. `endings(after)` gives every ending once, numbered from 1 with no gaps, and resumes after a saved number.
`CI.verdict(ask, id)` asks for a build and waits for its verdict. Under them sits one stream of folds: it folds the
stream, then waits for it to grow with the Ledger's `wait`, reads only what is new and folds it in. The pure core grows
too: a fourth build state `Canceled` (and its fact), `Ending`, `Verdict`, `EndingNumber`, `Read.slots`, and
`slots.endings(after)`. The fiber keeps a host's cancel of a running build (D1). A request whose jobs hold none that
counts is refused (D2). Out of scope, each its own ticket: CI's own `cancel` and the asker canceler (2158), catch-up and
two copies (2159), the GitHub host (2164 on).

## Searched first

- `rg -il "verdict|canceled|cancel"`, `rg -il "watch|subscribe|live"` and `rg -il "numbered|no gaps|resume after|cursor|checkpoint"`
  over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` and each `GLOSSARY.md`. Read:
  decision 1802 (each thing that happens is one entry: "a cancel was sent, the host said a build ended"), 1889, 0090,
  2350 and 0095 (a merge gate reads a verdict, the reason D2 must be settled), the patterns
  `effect-state-and-time.md` (a repeat is a `Schedule`, never a `forever` with `sleep`),
  `effect-tests-run-in-it-effect.md`, `effect-pure-domain-returns-result.md`, and the Ledger's glossary (**Revision**
  counts from 1 with no gaps; **Wait** avoids "watch", "poll", which is the Ledger's context, not CI's).
- The protocol's sketch (1756, the resolving comment) is the shape this plan follows: `watch: <A, E>(read) => Stream<A, E | CiUnavailable>`,
  `endings: (after: Option<EndingNumber>) => Stream<Ending, CiUnavailable>`, `Build = Waiting | Running | Passed | Failed | Canceled`,
  `Verdict = Passed | Failed`, `Ending = Verdict | Canceled`, `Read.slots: Read<Slots, never>`. Its `IdReused` is
  2156's `CiRefused` with that reason.
- Sibling tickets read: 2158 (cancel, the canceler list, "a person's cancel"), 2159 (catch-up), 2164 (GitHub). None
  has a plan on main.
- Code read on main: every file in `kalfa/ci/src`, `kalfa/ledger/src/Ledger.ts` (`wait` ends only when it is
  interrupted, fails only with a `Failure`), and Effect 4.1.3's `Stream.ts` (`unfold`, `mapAccum`, `changes`,
  `changesWith`, `runHead`, `filter`, `withSpan`, `tapError`), `Equal.ts` (structural for arrays, plain objects and
  `Data.Class`), and `workflow/Workflow.ts` (`execute(payload) => Effect<Success, Error, WorkflowEngine>`). The
  installed OpenTelemetry semantic conventions 1.43.0 give `cicd.pipeline.result` the value `cancellation`.

## How others do it

- **Elm:** a watch is a subscription (`Sub`): the program says what it wants to hear about, and the runtime tells it
  each time that changes. `Slots` stays Elm's `update`; `endings(after)` is one more pure query on it.
- **Erlang/OTP:** a process that wants to follow a value monitors it and is sent a message on each change; it never
  loops to ask. Here the Ledger's `wait` is the message.
- **Effect:** `SubscriptionRef.changes` gives the value now, then every change: the same rule as `watch`.
  `Stream.changes` drops an answer equal to the last (`Equal.equals`). `Workflow.execute(payload)` answers the
  workflow's result and needs `WorkflowEngine` in its requirements; `CI.verdict(ask, id)` answers the verdict and needs
  `CI`. `Stream.fromEffectSchedule` exists for polling; this plan needs no `Schedule`, since `wait` answers when the
  stream grows rather than on a timer.
- **Kubernetes:** list, then watch from the list's `resourceVersion`, and a watcher that restarts resumes from the
  version it saved. `endings(after)` is that, with a number of CI's own that has no gaps.
- **EventStoreDB/KurrentDB catch-up subscriptions and Kafka consumer offsets:** a reader saves the position it reached
  and subscribes again from it; the store keeps the order. Here the number is counted over CI's own stream, so foreign
  entries and seats leave no gaps (the Ledger's revision would).
- **"Nothing to test" is not a pass:** Bazel exits with code 4 when `bazel test` matches no test, and pytest exits with
  code 5 when it collects none. From memory, not fetched. D2 follows them by refusing before the build exists.

## The shape

### Values (slice 1)

```ts
// kalfa/ci/src/Build.ts, added, a sketch.
export const Canceler = Schema.Literal("person"); // 2158 widens it: "asker"; later "preempt", "floor", "triage"
export type Canceler = typeof Canceler.Type;

export class Canceled extends Schema.TaggedClass<Canceled, { readonly brand: unique symbol }>()(
  "Canceled",
  {
    ...fields,
    canceler: Canceler,
  },
) {}
export type Build = Waiting | Running | Passed | Failed | Canceled;
export type Verdict = Passed | Failed;
export type Ending = Passed | Failed | Canceled;

export const EndingNumber = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)).pipe(
  Schema.brand("@kalfa/ci/EndingNumber"),
);
export class Numbered extends Schema.Class<Numbered, { readonly brand: unique symbol }>(
  "@kalfa/ci/Numbered",
)({
  number: EndingNumber,
  ending: Schema.Union([Passed, Failed, Canceled]),
}) {}
```

### Errors (slice 1)

```ts
// kalfa/ci/src/Errors.ts, added, a sketch. Each a Schema.TaggedError with the brand, as the others are.
BuildCanceled { build: BuildId, canceler: Canceler }        // verdict's answer for a canceled build: it has no verdict
NothingCounts { jobs: Schema.NonEmptyArray(JobName) }       // D2: the asked jobs, none of which counts
```

### The facts (slice 1)

```ts
// kalfa/ci/src/Fact.ts, added, a sketch.
export const Canceled = Schema.TaggedStruct("Canceled", { build: BuildId, canceler: Canceler });
export const Fact = Schema.Union([Requested, Seated, Ended, Canceled]);
// Requested's `jobs` gains a check: at least one job counts (D2). A stored Requested with none does not decode, so on CI's stream it is a BadRow.
```

| Entry type | Entry id                                          | Source (1864)                                 | A repeat                                                                                                                                                |
| ---------- | ------------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Canceled` | `child("ended", build)`, the same as `Ended` (D3) | built from Ledger facts and the host's change | the same cancel again is a resend; an `Ended` and a `Canceled` of one build, or two of either with other bodies, are `IdReused`, and CI keeps the first |

`toEntry` and `fromEntry` follow the table; `fromEntry`'s own-id check already compares against `toEntry`'s id, so it
needs no new rule.

### Slots and Read (slice 1)

```ts
// kalfa/ci/src/Slots.ts, a sketch of what changes.
type Tracked = Data.TaggedEnum<{
  Waiting: { asked }; Running: { asked }; Ended: { asked; report }
  Canceled: { asked; canceler }                             // new
}>
export class Slots extends Data.Class<{ classes; slots; builds; endings: ReadonlyArray<BuildId> }> {   // `endings`: new, in the order kept
  apply(fact: Fact): Result.Result<Applied, UnknownClass | NoSuchBuild>
  //   Canceled of a running build    -> canceled, its slot free, no work; its build joins `endings`
  //   Canceled of any other build    -> NoSuchBuild
  //   Ended of a running build       -> as today, and its build joins `endings`
  endings(after: number): ReadonlyArray<Numbered>           // each ending after `after`, numbered after + 1, after + 2, ...
}

// kalfa/ci/src/Read.ts, added.
static readonly slots: Read<Slots, never>                   // the fold itself
```

`Read` also gains a private field with its span attributes, set by each constructor: `{ "kalfa.ci.read": "build",
"cicd.pipeline.run.id": id }` for `Read.build(id)` and `{ "kalfa.ci.read": "slots" }` for `Read.slots`. A `Read` is
still made only by its constructors.

### CI (slice 2)

```ts
// kalfa/ci/src/CI.ts, a sketch of what changes.
export class CI extends Context.Service<CI, {
  readonly request: (ask, id) => Effect.Effect<BuildId, UnknownClass | UnknownJob | NothingCounts | NoSuchCommit | CiRefused | CiUnavailable>
  readonly get:     <A, E>(read: Read<A, E>) => Effect.Effect<A, E | CiUnavailable>
  readonly watch:   <A, E>(read: Read<A, E>) => Stream.Stream<A, E | CiUnavailable>
  readonly endings: (after: Option.Option<EndingNumber>) => Stream.Stream<Numbered, CiUnavailable>
}>()("@kalfa/ci/CI") {}

export const verdict: (ask: BuildRequest, id: RequestId) =>
  Effect.Effect<Verdict, BuildCanceled | UnknownClass | UnknownJob | NothingCounts | NoSuchCommit | CiRefused | CiUnavailable, CI>

// Inside the layer:
const grow = (from: Folded): Effect.Effect<Folded, CiUnavailable> =>   // read after from.head, step each entry: today's fold, from a start
  ledger.read(stream, from.head).pipe(/* as today's fold, reduced from `from` */)
const fold = grow(start)                                               // `get` and `request` use it as today

const folds: Stream.Stream<Folded, CiUnavailable> = Stream.unfold(Option.none<Folded>(), (last) =>
  Option.match(last, {
    onNone: () => fold,                                                // the answer now
    onSome: (folded) => ledger.wait(stream, folded.head).pipe(
      Effect.mapError((error) => new CiUnavailable({ reason: error })),
      Effect.andThen(grow(folded))),                                   // then each time the stream grows
  }).pipe(Effect.map((folded) => [folded, Option.some(folded)] as const)))

const watch = <A, E>(read: Read<A, E>) => folds.pipe(
  Stream.mapEffect((folded) => Effect.fromResult(read.answer(folded.slots))),
  Stream.changes,
  taggedStream,                                                        // error.type on the span, as `tagged` does for an Effect
  Stream.withSpan("ci.watch", { attributes: read.attributes }))

const endings = (after: Option.Option<EndingNumber>) => folds.pipe(
  Stream.mapAccum(() => Option.getOrElse(after, () => 0), (seen, folded) => {
    const items = folded.slots.endings(seen)
    return [seen + items.length, items] as const
  }),
  taggedStream,
  Stream.withSpan("ci.endings", { attributes: Option.match(after, { onNone: () => ({}), onSome: (n) => ({ "kalfa.ci.after": n }) }) }))

// Module level, beside the service.
export const verdict = Effect.fn("ci.verdict")(function* (ask: BuildRequest, id: RequestId) {
  const ci = yield* CI
  const build = yield* ci.request(ask, id)                             // its spans and errors as today, plus NothingCounts
  const ending = yield* ci.watch(Read.build(build)).pipe(
    Stream.filter(isEnding), Stream.runHead,
    Effect.catchTag("NoSuchBuild", Effect.die))                        // request just kept it: CI's own bug
  // `watch` never ends by itself, so `runHead` is never none; none is a defect.
  // Canceled -> fail BuildCanceled { build, canceler }; Passed | Failed -> answer it. Annotate run id and result.
})
```

The rest, in order:

1. `resolve` (today's job step in `request`) refuses a job list with none that counts: `NothingCounts` with the asked
   names, before the read, so it writes nothing and calls no host. A request that names no jobs takes the setting's,
   which always holds one that counts (2156's `ci.jobs` rule), so it is never refused.
2. The fiber keeps `HostCanceled` of a build CI holds as running: it appends `Canceled { build, canceler: "person" }`
   under `child("ended", build)` with no expected revision (it chooses nothing), then runs the seating rounds, so the
   freed slot seats the next build. A `HostCanceled` of any other build is skipped, as `HostEnded` is.
3. `KNOWN` gains `"Canceled"`, so a foreign `Canceled` CI cannot decode is a `BadRow`, as for the other three.
4. `standing` (the `ci.get` span) gains `Canceled -> cicd.pipeline.result: cancellation`; `Match.exhaustive` makes the
   compiler ask for it.
5. `watch` and `endings` never retry: a read or wait failure ends the stream with `CiUnavailable`, as the ticket asks.
   A caller that wants to go on retries with a named `Schedule` (`Stream.retry`), and `endings` resumes after the last
   number it saw, so a retry loses nothing.

Both new streams are cold: each reader gets its own reads and waits. A reader that stops interrupts its `wait`, which
the Ledger allows ("It ends otherwise only when its caller interrupts it").

### Spans

| Span         | Attributes                                                                                                                                                                 |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ci.verdict` | `vcs.ref.head.revision`, `kalfa.ci.request`, `kalfa.ci.class`; `cicd.pipeline.run.id` once known; `cicd.pipeline.result` `success`, `failure` or `cancellation` at the end |
| `ci.watch`   | `kalfa.ci.read` (`build` or `slots`); `cicd.pipeline.run.id` for a build read                                                                                              |
| `ci.endings` | `kalfa.ci.after`, the saved number, left out for none                                                                                                                      |
| `ci.get`     | as today, plus `cicd.pipeline.result` `cancellation`                                                                                                                       |

Each failed span has `error.type`, the failure's tag. `ci.verdict` is the parent of the `ci.request` span it makes and
of its `ci.watch`. No job list, body or setting value is an attribute, by 2156's rule. A `BuildCanceled` is a failure,
so its span has `error.type` `BuildCanceled` and `cicd.pipeline.result` `cancellation`.

## One value traced: a verdict, then a resumed reader

Settings: classes `["fix", "main", "normal"]`, slots 1, jobs `[{ check, counts: true }, { lint, counts: false }]`.
The host holds `c1` and `c2`. The stream `ci/r` is empty.

1. `CI.verdict({ commit: c1, class: "main" }, "land-41")`. `request` keeps `Requested` at revision 1 and `Seated` at 2,
   starts the build, and answers `build:land-41`.
2. `watch(Read.build(build:land-41))`: `fold` reads revisions 1 and 2 and answers `Running`. Not an ending, so
   `Stream.filter` drops it. `wait(ci/r, 2)` waits.
3. A second caller asks `request({ commit: c2, class: "fix" }, "fix-7")`: `Requested` at 3. The slot is full, so no
   seat. `wait` answers 3; `grow` reads revision 3 alone; `Read.build(build:land-41)` still answers `Running`, and
   `Stream.changes` drops it.
4. The host ends `build:land-41` with `{ check: "passed", lint: "failed" }`. The fiber keeps `Ended` at 4, and its
   round seats `build:fix-7` at 5. The watch's `grow` reads 4 and 5 (or 4, then 5): the answer is `Passed`, an ending.
   `verdict` answers `Passed`; its span has `cicd.pipeline.result: success`.
5. The watch-main job reads `endings(Option.none())`: `fold` gives `slots.endings(0)`, which is
   `[Numbered { number: 1, ending: Passed(build:land-41) }]`. It saves 1, and stops.
6. A person cancels `build:fix-7` on the host. The fiber sees `HostCanceled` of a running build and keeps
   `Canceled { build: build:fix-7, canceler: "person" }` under `ended:build:fix-7` at revision 6.
7. The job comes back with `endings(Option.some(1))`: `slots.endings(1)` is
   `[Numbered { number: 2, ending: Canceled(build:fix-7, person) }]`. No gap, no repeat.
8. `CI.verdict({ commit: c2, class: "fix" }, "fix-7")` now: `request` finds the equal `Requested` and answers the
   build; the watch's first answer is `Canceled`; `verdict` fails `BuildCanceled { build: build:fix-7, canceler: "person" }`.
9. `CI.verdict({ commit: c1, class: "main", jobs: ["lint"] }, "lint-only")` fails `NothingCounts { jobs: ["lint"] }`,
   writes nothing, calls no host.

## Generators

Each lives in the test support of the module whose law reads it (decision 2563), as 2156's do, and each law draws its
whole class. The letters go on from 2156's (a) to (aa); a class aimed at one check passes every check before it.

- `Slots.test-support.ts`, endings in order: (ab) histories where builds end in an order other than the one they were
  asked in, endings and cancels mixed, with requests and seats between them, 0 to 12 endings; (ac) a cancel of a
  running build, and a cancel of a waiting, an ended, a canceled and an unknown build, each after a valid history; (ad)
  `after` of 0, of each number reached, of the last, and of one past the last.
- `Slots.test-support.ts`, facts: (ae) a `Requested` whose jobs hold none that counts, one job and several.
- `CI.test-support.ts`, asks: (af) asks that name only jobs that do not count, one and several, against asks that name
  them with one that counts, for a new and a known request id.
- `CI.test-support.ts`, watching: (ag) a watcher that joins before any fact, in the middle and after the last, with a
  run of facts between its answers that does not change the read's answer (another build's request for a
  `Read.build`) and one that does; (ah) a `wait` and a `read` that fail with each of `Unreachable`, `StorageFailed`
  and `BadRow`, before the first answer and after some; (ai) a foreign entry of type `Canceled` CI cannot decode,
  appended while a watch waits.
- `CI.test-support.ts`, endings: (aj) a reader that stops after a drawn number of items and comes back with
  `Option.some` of the last number it got, against one reader that never stops, over the same played history, with
  endings kept before it joins and while it reads; (ak) the host reports a cancel and an end of one build in both
  orders, and the same cancel twice.

The `watchedLedger` wrapper's `Trouble` gains `wait?: Failure`, so (ah) reaches `wait`. No law waits on real time: a law
forks the reader, plays the history, and reads again after `Effect.yieldNow` at most 100 times, as 2156's laws do.

## Laws

Run caps as 2156's: 100 to 200 runs under `it.effect`, in memory; a law over 10 s lowers its runs, never its classes.
"Plant" is the wrong rule in product code that turns the law red; the agent sees each red before the build commit
(decision 0096).

### Laws, slice 1

| Law                                                                                                                                                                                                                                                                                                                                             | Kind (lint, type or test?) | Generator                      | Plant                                                                                                                                                   | Where                             |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| A8, numbered endings: after any history, `slots.endings(n)` gives the endings kept after the n-th, numbered n + 1 on with no gap, in the order their facts were applied; the items of one number are `Equal` after every later fact; the count is the number of ended and canceled builds. 200 runs                                             | test                       | endings in order (ab), (ad)    | number endings in request order, from `builds`: (ab) red; leave canceled builds out of `endings`: (ab) red; give the n-th again for `after` n: (ad) red | kalfa/ci/src/Slots.test.ts        |
| A9, canceled: `apply` of a `Canceled` of a running build gives `Canceled` with its canceler, frees its slot (`seat()` gives the next waiting build) and asks no work; of a waiting, ended, canceled or unknown build it is `NoSuchBuild` and leaves the value as it was; `Read.build` of it is `Canceled`, never `Passed` or `Failed`. 200 runs | test                       | (ac), histories (c)            | answer a canceled build as `Failed`: (ac) red; keep its slot taken: (ac) red; let a cancel of a waiting build pass: (ac) red                            | kalfa/ci/src/Slots.test.ts        |
| A10, `Read.slots`: its answer is the fold it is given, `Equal` to it, and never fails. 100 runs                                                                                                                                                                                                                                                 | test                       | histories (c)                  | answer `Slots.empty` of the fold's settings: (c) red                                                                                                    | kalfa/ci/src/Slots.test.ts        |
| A6, amended: `Canceled` round-trips through `toEntry` and `fromEntry`, with type `Canceled` and id `child("ended", build)`; a `Requested` whose jobs hold none that counts does not decode and cannot be made. 200 runs                                                                                                                         | test                       | asks (i), (ae)                 | key `Canceled` under `child("canceled", build)`: red; drop the counting check on `Requested`: (ae) red                                                  | kalfa/ci/src/Fact.test.ts         |
| A4, amended: the replay law's histories now hold cancels, and folds stay `Equal` through the memory ledger                                                                                                                                                                                                                                      | test                       | histories (c), (ab)            | keep `endings` in a `HashSet`: (ab) red                                                                                                                 | kalfa/ci/src/Slots.test.ts        |
| T1, amended: `Build` is exactly the five states; `Verdict` is `Passed \| Failed` and `Ending` is `Passed \| Failed \| Canceled`; `Read.slots` is `Read<Slots, never>`; a plain `number` is no `EndingNumber`; `Canceler` takes `"person"` and no other text                                                                                     | type                       | none: a type law has no inputs | type `Read.slots` as `Read<Slots, NoSuchBuild>`: red; put `Canceled` in `Verdict`: red                                                                  | kalfa/ci/src/Values.types.test.ts |
| T3, amended: `BuildCanceled` and `NothingCounts` are their own classes, at the top of an error, and neither is a reason of `CiRefused` or `CiUnavailable`                                                                                                                                                                                       | type                       | none                           | make `NothingCounts` a reason of `CiRefused`: red                                                                                                       | kalfa/ci/src/Values.types.test.ts |

### Laws, slice 2

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Kind (lint, type or test?) | Generator                       | Plant                                                                                                                                                                       | Where                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| W1, watch: for a played history and a watcher joining at a drawn point, the answers a watch of `Read.build(b)` and of `Read.slots` gave are exactly the answers `get` would give at each head from the join on, with each one equal to the one before dropped; the first is the answer at the join, before the stream grows. 100 runs                                                                                                                         | test                       | (ag), histories (c)             | drop `Stream.changes`: (ag) red; give nothing until the stream first grows: (ag) red; `grow` from `Slots.empty` after each wait, so earlier facts are lost: (ag) red        | kalfa/ci/src/CI.test.ts       |
| W2, watch's errors: a watch of `Read.build` of a build not on record fails `NoSuchBuild` first; each failure of `read` or `wait` ends the watch as `CiUnavailable` with that failure as reason; a foreign `Canceled` it cannot decode ends it as `CiUnavailable` with `BadRow`; no other error comes out. 100 runs                                                                                                                                            | test                       | (ah), (ai)                      | retry `wait` inside the stream: (ah) red; skip an undecodable `Canceled`: (ai) red                                                                                          | kalfa/ci/src/CI.test.ts       |
| W3, `Read.slots` changes: a watch of `Read.slots` gives a new `Slots` as builds are asked for, seated, end and are canceled, each `Equal` to `get(Read.slots)` at that head                                                                                                                                                                                                                                                                                   | test                       | histories (c), (ab)             | answer `Read.slots` from the layer's first fold: (ab) red                                                                                                                   | kalfa/ci/src/CI.test.ts       |
| C9, amended: a new layer over the same ledger answers every `get` as the old one did, and its `get(Read.slots)` is `Equal` to the old one's (the deferred C9 from 2156)                                                                                                                                                                                                                                                                                       | test                       | histories (c), (ab)             | keep the fold's settings out of `Slots`, read from the layer instead: red; stamp each fold with the time: red                                                               | kalfa/ci/src/CI.test.ts       |
| V1, verdict: for each played history, `CI.verdict` of a new request answers `Passed` or `Failed` exactly as `get` answers the build once it ends, never before its ending is kept; of a build canceled on the host it fails `BuildCanceled` with that build and canceler `person`; asked again under the same id after the ending, it answers the same. 100 runs                                                                                              | test                       | histories (c), (ak)             | answer the first answer of the watch, `Running`: (c) red; answer `Failed` for a canceled build: (ak) red; read the verdict from the host's change, not the Ledger: (ak) red | kalfa/ci/src/CI.test.ts       |
| V2, verdict passes refusals through: each refusal of 2156's C3 and C6 (unknown job, unknown class, commit not held, `CiRefused`, `CiUnavailable`) is `verdict`'s failure, unchanged; a `NoSuchBuild` never comes out of it                                                                                                                                                                                                                                    | test                       | asks (l), (m), ledgers (p), (q) | map `UnknownJob` to `CiUnavailable`: (l) red                                                                                                                                | kalfa/ci/src/CI.test.ts       |
| V3, nothing counts (D2): a request, and a verdict, whose jobs hold none that counts fails `NothingCounts` with the asked names, writes nothing and calls no host, for a new id and a known one; one counting job among them is asked as today. 100 runs                                                                                                                                                                                                       | test                       | (af)                            | let such a request through (2156's D7): (af) red; check after the read, so a known id answers its build: (af) red                                                           | kalfa/ci/src/CI.test.ts       |
| N1, endings: over a played history, `endings(none)` gives each ending once, numbered 1 to k with no gap, in the order kept; `endings(some(n))` gives exactly those after n; a reader that stops and resumes after its last number sees what a reader that never stopped saw; an ending kept while it reads arrives. 100 runs                                                                                                                                  | test                       | (aj), (ab)                      | number by the Ledger's revision, so seats leave gaps: (aj) red; resume at n, not after it: (aj) red; give every ending of each fold again, with no running count: (aj) red  | kalfa/ci/src/CI.test.ts       |
| N2, an ending never changes: two readers at different times give equal items for equal numbers; a second ending of one build, either kind and in either order, changes no item and writes nothing new. 100 runs                                                                                                                                                                                                                                               | test                       | (ak)                            | key `Canceled` under its own id, so an end after a cancel lands too: (ak) red; let the later ending replace the first in `Slots`: (ak) red                                  | kalfa/ci/src/CI.test.ts       |
| N3, endings' errors: each failure of `read` or `wait` ends `endings` as `CiUnavailable` with it as reason; no other error comes out                                                                                                                                                                                                                                                                                                                           | test                       | (ah)                            | retry `wait` inside the stream: (ah) red                                                                                                                                    | kalfa/ci/src/CI.test.ts       |
| C10, amended: the fiber keeps a host's cancel of a running build as `Canceled` by `person` and seats the next waiting build; a cancel of a build that is not running writes nothing and logs no warning; the same cancel twice is kept once                                                                                                                                                                                                                   | test                       | (ak), endings (y)               | keep a cancel of any build on record: (ak) red; skip the round after a cancel: (ak) red                                                                                     | kalfa/ci/src/CI.test.ts       |
| S2, spans: `ci.verdict`, `ci.watch` and `ci.endings` each have exactly the attribute keys of the Spans table, `error.type` on a failure, and no body, job list or setting value; `ci.get` of a canceled build has `cicd.pipeline.result` `cancellation`; `ci.verdict` is the parent of its `ci.request`. 100 runs                                                                                                                                             | test                       | asks (i), (ak)                  | name the span `ci.wait`: red; put the job list on `ci.verdict`: (i) red; leave `error.type` off a failed watch: (ah) red                                                    | kalfa/ci/src/CI.test.ts       |
| T5, the service's types: `watch(Read.build(id))` is `Stream<Build, NoSuchBuild \| CiUnavailable>` and `watch(Read.slots)` is `Stream<Slots, CiUnavailable>`; `endings` takes `Option<EndingNumber>` and is `Stream<Numbered, CiUnavailable>`; `CI.verdict` is exactly `Effect<Verdict, BuildCanceled \| UnknownClass \| UnknownJob \| NothingCounts \| NoSuchCommit \| CiRefused \| CiUnavailable, CI>`; `request`'s error gains `NothingCounts` (T4 amended) | type                       | none                            | let `NoSuchBuild` into `verdict`'s error: red; type `endings`' `after` as `number`: red                                                                                     | kalfa/ci/src/CI.types.test.ts |

The ticket's "a test watches `Read.slots` change as builds are admitted and end" is W3. No law is host-only: every one
runs on the memory ledger and the memory host. No `.integration.` file is added.

The 2156 laws that fold by hand (`foldEntries` in `CI.test-support.ts`) learn the type `Canceled`, and the history
generators may draw cancels; each 2156 law keeps its plants.

## Is this a setting?

- Whether a canceled build counts: no, the glossary's **Verdict** and **Canceled**.
- Whether a job list with none that counts is refused: no, it is the same rule `ci.jobs` already holds (2156), applied
  to a request.
- Where endings are numbered from: no, the stored order of CI's own stream.
- How long a watch or a verdict waits: no setting and no timeout in CI. A caller bounds it with `Effect.timeout`, as
  the Ledger's `wait` says of itself.

## What fact is lost if it is not recorded now

- **Who canceled:** the `Canceled` fact keeps `canceler`, written when the host says it. The host never says who
  (2158's ticket), so a later reader could not tell.
- **The order endings were kept in:** the Ledger keeps it; the number is counted from it (D4), so nothing new is stored.
- **When a reader read:** nothing; a reader keeps its own last number.

## Files

| File                               | Slice   | Product lines expected | Change                                                                                                                        |
| ---------------------------------- | ------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| kalfa/ci/src/Build.ts              | 1       | 35                     | `Canceler`, `Canceled`, `Build` with it, `Verdict`, `Ending`, `EndingNumber`, `Numbered`                                      |
| kalfa/ci/src/Errors.ts             | 1       | 20                     | `BuildCanceled`, `NothingCounts`                                                                                              |
| kalfa/ci/src/Fact.ts               | 1       | 20                     | the `Canceled` fact under `child("ended", build)`; the counting check on `Requested`                                          |
| kalfa/ci/src/Slots.ts              | 1       | 45                     | a canceled tracked build, the `endings` list, `apply` of `Canceled`, `endings(after)`                                         |
| kalfa/ci/src/Read.ts               | 1       | 15                     | `Read.slots`, the span attributes field                                                                                       |
| kalfa/ci/src/CI.ts                 | 2       | 110                    | `grow`, `folds`, `watch`, `endings`, `verdict`, `NothingCounts` in `resolve`, the fiber's `HostCanceled`, `KNOWN`, `standing` |
| kalfa/ci/src/index.ts              | 1       | 2                      | doc lines name `watch`, `endings` and `verdict`                                                                               |
| kalfa/ci/README.md                 | 1 and 2 | docs                   | the three calls, `Canceled` and its id, the numbering, the spans, D7's line replaced by the refusal                           |
| kalfa/ci/GLOSSARY.md               | 1       | docs                   | the new terms under `## New names`                                                                                            |
| kalfa/ci/src/Slots.test-support.ts | 1       | tests                  | (ab) to (ae); cancels in the histories                                                                                        |
| kalfa/ci/src/Slots.test.ts         | 1       | tests                  | A8 to A10, A4 amended                                                                                                         |
| kalfa/ci/src/Fact.test.ts          | 1       | tests                  | A6 amended                                                                                                                    |
| kalfa/ci/src/Values.types.test.ts  | 1       | tests                  | T1 and T3 amended                                                                                                             |
| kalfa/ci/src/CI.test-support.ts    | 2       | tests                  | (af) to (ak), `Trouble.wait`, `foldEntries` learns `Canceled`, a fork-and-collect helper for streams                          |
| kalfa/ci/src/CI.test.ts            | 2       | tests                  | W1 to W3, V1 to V3, N1 to N3, C9 and C10 amended, S2                                                                          |
| kalfa/ci/src/CI.types.test.ts      | 2       | tests                  | T5, T4 amended                                                                                                                |

No manifest, lockfile or rule-file change: no new dependency and no new import. `BuildHost`, the memory host and
`@kalfa/ci/test` do not change.

## Existing tools

- `CI.ts`: `RemoteLedger.wait` (used: it answers when the stream grows, so no `Schedule` and no poll),
  `Stream.unfold`, `Stream.mapEffect`, `Stream.changes`, `Stream.mapAccum`, `Stream.filter`, `Stream.runHead`,
  `Stream.tapError`, `Stream.withSpan` (used); `Stream.fromEffectSchedule` and `SubscriptionRef` (not used: one polls,
  and the other would keep state in the layer, which C9 forbids).
- `Slots.ts`: `Data.taggedEnum` (used, one more case), `Equal` (used, structural on the `endings` array).
- `Build.ts`: `Schema.Int` with `isGreaterThanOrEqualTo` and a brand (used, as `SlotCount` is in `Settings.ts`).
- `verdict`: Effect's `Workflow.execute` (its shape followed, not imported: CI is no workflow engine).

## Calls taken

- `verdict` is a module function that needs `CI`, not a method on the service (90%): the protocol's `CI.verdict(ask, id)`
  with `CI` in its requirements, and `index.ts` exports the module as `CI`, so the line reads as the ticket writes it.
- `watch` and `endings` share one stream of folds, made fresh for each reader (85%): cold streams need no fiber, no
  `PubSub` and no state in the layer, and a reader that stops costs nothing.
- `grow` folds only what is new after a wait (85%): `get` keeps its whole fold; a watch over a long stream reads each
  entry once.
- A `NoSuchBuild` inside `verdict` is a defect (85%): `request` has just kept the build.
- The ending's number lives in a `Numbered` value beside the ending, not as a field on `Passed`, `Failed` and
  `Canceled` (80%): a build's state does not change when it is numbered, and `get` never answers a number.
- `EndingNumber` starts at 1 and `after: none` means from the start (85%), as a Ledger revision does.
- The `ci.watch` attributes come from the `Read` (80%), since only the read knows whether it is about one build.
- `Canceler` holds only `"person"` here (80%): a canceler this ticket cannot write is 2158's to add, and a literal list
  widens with no stored data lost.

## Validation

The laws-and-build agent runs, per AGENTS.md: `pnpm format`, then `pnpm lint`, then
`nice -n 15 pnpm exec vitest run <each changed test file>` while it works, `nice -n 15 pnpm exec turbo run test --filter=@kalfa/ci`
per slice, and at the end `nice -n 15 pnpm exec turbo run test typecheck --affected` and `pnpm check`. The laws commit
comes first, with each plant seen red in a scratch copy; then the build commit (decision 0096).

## Size

1. Slice 1, the pure core: about 135 product lines (`Slots.ts` 45, `Build.ts` 35, `Errors.ts` 20, `Fact.ts` 20,
   `Read.ts` 15), plus A8 to A10 and the amended A4, A6, T1 and T3. It lands whole: `CI.ts` compiles once
   `standing` and `KNOWN` learn `Canceled`, two lines it takes in this slice, and nothing yet writes a cancel.
2. Slice 2, the calls: about 110 product lines in `CI.ts`, plus W1 to W3, V1 to V3, N1 to N3, S2, T5 and the amended
   C9, C10 and T4. It lands whole on slice 1.

About 245 product lines and about 3 agent hours (70%). The doubt is the stream laws: W1 and N1 fork a reader and play a
history around it, a shape the 2156 laws do not have yet.

## New names

- OpenTelemetry's: `cicd.pipeline.result` `cancellation`, read in the installed semantic conventions 1.43.0.
  `kalfa.ci.read`, `kalfa.ci.after`: decision 1807's form.
- The protocol's and the ticket's: `verdict`, `watch`, `endings`, `Read.slots`, `Verdict`, `Ending`, `EndingNumber`,
  `Canceled`, `BuildCanceled`.
- Code names: `Canceler`, `Numbered`, `NothingCounts`, `grow`, `folds`.
- New domain words, for `kalfa/ci/GLOSSARY.md`:
  - **Ending number**: an ending's place among one repository's endings, counting up from 1 with no gaps. A reader
    saves the last one it read and asks for the endings after it. _Avoid_: offset, cursor, sequence, revision (the
    Ledger's word, which counts every entry).
  - **Canceler**: what stopped a canceled build: a person, and with later tickets the asker, a preempt, the floor or
    triage. _Avoid_: by, canceled by, actor, source.
  - **Watch**: following a read: its answer now, then each answer that differs from the last. _Avoid_: subscribe,
    poll, listen, stream (as the word).

## Records

- `kalfa/ci/GLOSSARY.md` gains the three terms above. **Canceled** says a canceled build keeps its canceler (it does);
  **Verdict** stands as written.
- `kalfa/ci/README.md`: `watch`, `endings` and `verdict` with one example each; the `Canceled` fact and its id; that
  endings are numbered from CI's own stream with no gaps; that neither stream retries and a caller retries with a
  `Schedule` and resumes after its last number; the spans; and the line "until the verdict ticket 2157, a request naming
  only jobs that do not count passes" replaced by the `NothingCounts` rule.
- No decision record: each rule is the protocol's, the glossary's or 2156's settings rule applied to a request. If the
  owner picks the other D2 fix, that is still no record: it is cheap to change while nothing is stored.

## What this cannot tell us

- Nothing here was type-checked. The `Stream.unfold` and `Stream.mapAccum` shapes are read from the installed
  `Stream.ts`, not run.
- Whether two copies of CI could both keep an ending of one build: D3 makes the Ledger refuse the second, which shows on
  one process only; two copies are 2159's.
- Whether a real host reports a person's cancel as `HostCanceled` and a time limit as an ending with a failed job: the
  memory host does; GitHub's is 2164's.
- What a reader sees across a CI restart: a reader holds no state in the layer, so it resumes after its number; but no
  law runs a reader across a layer that stops under it.
- How a long-lived watch costs on a stream of many thousand entries: it reads each entry once, but `get` and `request`
  still fold the whole stream on every call, as 2156 built them.

## Open questions

1. **Q1 (owner).** A build asking only for jobs that don't count: refuse at ask (`NothingCounts`), or let it run and
   answer `Failed`? Lean: refuse (70%). Why: the build that could never mean anything never exists, the glossary's
   **Passed** and **Failed** stay true as written, and it is the same rule `ci.jobs` already holds. Cost: one more
   error in `request` and `verdict`, past the ticket's list. The other fix answers `Failed` when every job passed,
   which the glossary's **Failed** does not say.
2. **Q2 (lead, not owner).** Take 2158's "host cancel with no CI cancel = person's cancel" line here (D1)? Lean: yes
   (70%). Why: the ticket's canceled lines need a real source, and this one is that rule exactly. Cost: 2158's ticket
   loses one line and widens `Canceler`. No: 2158 lands first, or the canceled laws write facts by hand.

## Findings

- 2158's acceptance line "A host ending of canceled with no cancel entry of CI's is a person's cancel" is built here if
  Q2 is yes; its ticket text then needs that line marked done
  (https://github.com/kamp-us/tea-fabrika/issues/2158). Not edited by this plan.
- `kalfa/ci/src/CI.ts`'s seating `rounds` is a `while (true)` loop with a hand counter for the conflict bound. It is
  bounded and correct, and the `Schedule` pattern (`effect-state-and-time.md`) is scoped to `next/` host code, so it is
  not wrong; a `Schedule.recurs(values.conflicts)` with `Effect.repeat` until no seat would name the policy. Left as it
  is; noted only because this ticket's brief asks waiting and watching to use Effect's own tools.
- The protocol's sketch in https://github.com/kamp-us/tea-fabrika/issues/1756 still lists `IdReused` in `request` and
  `verdict`, and `CI.layer` needing `Ledger` and failing with `ConfigError`; 2156 settled each (`CiRefused`,
  `RemoteLedger`, `never`). The ticket's own list follows 2156, so nothing here depends on the old sketch.
