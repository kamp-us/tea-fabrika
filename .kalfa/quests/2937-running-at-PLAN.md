# Plan: @kalfa/ci, a shared law holds `list` and `changes` to one time for a running build (ticket 2937)

This is the kalfa packages (`kalfa/`), `@kalfa/ci` and its `/test` entry point. It is not `next/` and not today's
frozen app. Ticket: https://github.com/kamp-us/tea-fabrika/issues/2937, part of
https://github.com/kamp-us/tea-fabrika/issues/1756. It follows 2542's plan
([`kalfa-ci-2542-PLAN.md`](./kalfa-ci-2542-PLAN.md)), which fixed the GitHub host and added G14, a GitHub-only law.

Two other lanes work in `@kalfa/ci` now: https://github.com/kamp-us/tea-fabrika/issues/2938 (G14's class (ab), in
`kalfa/ci/src/github/GitHubBuildHost.changes.test.ts`) and https://github.com/kamp-us/tea-fabrika/issues/2804
(Settings). This plan touches neither file and adds no GitHub-only law.

## The call, read first

**The new law is H5, in the shared suite, and the `Subject` grows one member, `progress` (80%).** H5 says: while a
build runs, every reading of it, on `changes` and on `list`, at any moment, gives one `at`, and that `at` is when its
first `start` ran. To test "nothing the build does while it runs moves its time" on every host, the suite needs a way
to make a running build do something that is not an ending. The `Subject` already has `hold` and `end` for the same
reason: they are what the system that runs builds does on its own. `progress(build)` is the third.

- Why not fold it into H3: H3 already compares `list` with the last change seen, but once, at the scene's end, and with
  no progress at all. A host that writes a running build's time again on progress, or on a repeated start, passes H3.
  The lead said "a shared law", and a law per idea keeps each plant's red clear.
- Why `H5`, not `H4`: `H4` is taken. `kalfa/ci/src/MemoryBuildHost.test.ts` uses it for the memory host's own laws.
  `LAWS` on main is `["H1", "H2", "H3"]` (checked on `origin/main`, 7a6484f). It becomes `["H1", "H2", "H3", "H5"]`.
- The memory runner's `progress` is `() => Effect.void`: the memory host keeps nothing of a build's progress, so there
  is nothing to note. No new control on `MemoryBuildHost` (75%: a control that only exists so a plant has a home is
  dead code. The memory host's plants for H5 are in `start` and `list`, which it has already).
- The GitHub runner's `progress` is the stand-in's `touch` (a change of the run's `updated_at` alone), then one poll.
  That is exactly the move G14's (ac) uses, so H5 reaches the GitHub bug 2542 fixed from the shared suite too.

**`BuildHost.ts` words (80%).** `HostRunning`'s doc says `at` is when the build started, that it does not move while
the build runs (no progress, no repeated start, no passing time), and that `list` and `changes` give the same `at`.
One way it may move: when the host learns the build started again, as on a GitHub re-run, and then `changes` reports
it again at the new time. That exception is what G14's (ab) holds today
(`kalfa/ci/src/github/GitHubBuildHost.changes.test.ts`, "a running build whose time moves is reported again at its
new time"), so the words must leave room for it or they contradict a green law. The 20% doubt: the ticket's
"does not move while it runs" reads stricter. The lead can drop the exception sentence only if G14's (ab) is dropped
too.

## How others do it

- **Kubernetes list-then-watch.** client-go's Reflector lists, then watches from the list's `resourceVersion`
  (https://github.com/kubernetes/client-go, `tools/cache/reflector.go`, `ListAndWatch`). It works only because a list
  and a watch say the same thing of the same object. 2159's restart is that same shape: catch up with `list`, then
  follow `changes`. Not re-read for this plan; cited from the known design.
- **Kubernetes status times** (API conventions, cited and read in 2542's plan): `lastTransitionTime` is "when the
  underlying condition changed", never when it was last looked at. `HostRunning.at` is that kind of time.
- **GitHub** keeps `created_at` and `run_started_at` ("resets on re-run") apart from `updated_at` (2542's plan, read
  from `@octokit/openapi-types` 29.0.1). A touch moves only `updated_at`. That is why `progress` is the move to test.
- **Elm**: a time is read once, as a command's answer, and kept in the model; the view never reads the clock. The
  memory host stamps `at` once in `start` (`DateTime.now`) and `list` reads state, which is that shape.
- **Erlang/OTP** has nothing closer: this is a host's contract, not coordination.

No helper is needed: Effect 4.1.3's `DateTime` (`startOf`, `isGreaterThanOrEqualTo`, `formatIso`) and `TestClock`
already do every time step the law takes. The suite's own `subscribe`, `drained` and `eventually` are reused as they are.

## Searched first

`rg -il "HostRunning|running build|build host" .kalfa/decisions .kalfa/glossary .kalfa/patterns .kalfa/runbooks`, and
`rg -il "start time|from \`at\`|list and changes"` over the same. The first gave two hits, both read; the second none.

- `.kalfa/decisions/1802-ci-keeps-its-builds-on-the-ledger.md`: CI keeps its builds on the Ledger. Nothing on a
  running build's time.
- `.kalfa/decisions/1819-...`: about `holds`. Not this.
- `kalfa/ci/GLOSSARY.md`, "Host build": "running, ended with each job's verdict, or canceled". No time rule.
- `kalfa/ci/README.md` line 107: each host build carries "the time `at`"; line 115 says what a `Subject` gives.
- `.kalfa/quests/kalfa-ci-2542-PLAN.md`: running is dated by `run_started_at ?? created_at`, and `inWords` compares a
  running build's time. This plan rests on both.

## The shape

```ts
// BuildHost.ts: words only, no code change.
/**
 * The host says a build is running, from `at`: when it started.
 *
 * **Details**
 *
 * `at` does not move while the build runs: no progress, no repeated `start` and no passing time moves it, and `list`
 * and `changes` give the same `at`. It moves only when the host learns the build started again, as on a GitHub re-run;
 * `changes` then reports the build again at the new time.
 */
export class HostRunning ... // unchanged

// BuildHostTest.ts: the Subject gains one member.
export interface Subject<R> {
  readonly host: (held: ReadonlyArray<CommitId>) => Layer.Layer<BuildHost | R>;
  readonly hold: (commit: CommitId) => Effect.Effect<void, never, R>;
  readonly end: (build: BuildId, jobs: Report) => Effect.Effect<void, never, R>;
  /** The host notes progress on a running build without ending it, as a job ending or a rewrite of its record would. */
  readonly progress: (build: BuildId) => Effect.Effect<void, never, R>;
}

export const LAWS: ReadonlyArray<string> = ["H1", "H2", "H3", "H5"];
```

A sketch of the scene, in `BuildHost.test-support.ts` beside `hostScene`:

```ts
/** One move of a running scene: start a build (new, or one running again), note progress, end one, or read. */
type RunningMove =
  | { readonly kind: "start"; readonly build: BuildId; readonly again: boolean }
  | { readonly kind: "progress"; readonly build: BuildId }
  | { readonly kind: "end"; readonly build: BuildId; readonly jobs: Report };

export interface RunningScene {
  readonly held: ReadonlyArray<CommitId>;
  readonly commit: CommitId;
  readonly jobs: Arr.NonEmptyReadonlyArray<JobName>;
  readonly moves: ReadonlyArray<RunningMove>;
  /** How long the clock moves before each move, in milliseconds: 0 to 50, so some fall in one second and some cross it. */
  readonly gaps: ReadonlyArray<number>;
  /** The move before which the clock first moves to the next whole second, then by its gap: a progress move. */
  readonly crossing: number;
  readonly probe: (index: number) => BuildId;
}

export const runningHostTexture: Arbitrary.Arbitrary<...>; // pool, ids, rolls, gaps, verdicts, as hostTexture draws them
export const runningHostScene: (texture: RunningHostTexture) => RunningScene;
```

H5, as the test runs it:

1. Make a host, move the clock 1,000 ms, `subscribe` (it joins on its first probe).
2. For each move: move the clock by its gap, do it (`host.start`, `subject.progress`, `subject.end`), noting the clock
   just before and just after each first `start`.
3. After each move, read: `drained` (one more probe, so every change so far has reached the reader), then
   `list(epoch)`, then for each build the reader's newest report gives as `HostRunning`, `list(at)`.
4. Check, at every read, for every build whose newest report on `changes` is `HostRunning` (probes included):
   - `changes` reported it running exactly once (one `at`, here called `t`);
   - `list(epoch)` and `list(t)` each hold it once, as `HostRunning` at `t`;
   - `t` is the same at every read of the scene;
   - for a scene build, `t` is at or after the start of the second its first `start` was called in, and at or before
     the clock when that `start` returned. GitHub writes times to the whole second, so the lower bound is the second,
     not the millisecond (2542's plan, "What GitHub sends").

A build the scene ended is not checked after its ending; H3 holds endings.

## One value traced: a build that runs while the host notes progress

Memory host. The clock is at 1,000 ms after the join. Move 1: gap 0, `start(b0)`. The host stamps
`HostRunning { b0, at: 1,000 }` and the reader gets it. Read 1: `changes` gave b0 once at 1,000; `list(epoch)` and
`list(1,000)` give b0 at 1,000. Move 2: gap 1,700 ms, `progress(b0)` (memory: nothing). Read 2 at 2,700: same `t`,
same lists. Move 3: gap 900 ms, `start(b0)` again (found, nothing new). Read 3 at 3,600: same. Plant (an): `start`
writes b0's state again at 3,600 without telling readers. Read 3: `list` says 3,600, `changes` said 1,000: red.

GitHub host, same scene. `start(b0)` pushes CI's branch; the stand-in makes a run created at 1,000 (the second
`00:00:01Z`), and the suite runner moves one 1 ms poll. The reader is told `HostRunning` at `00:00:01Z`. `progress(b0)`
at 2,700 is `touch`: `updated_at` becomes `00:00:02Z`, then one poll. `runKey` sees a change, reads the run, and
`inWords` gives the same words, so nothing is reported. `list(epoch)` reads `run_started_at ?? created_at`:
`00:00:01Z`. Plant (al): date a running run by `updated_at`. Read 2: `list` says `00:00:02Z`: red.

## Generators

All in `kalfa/ci/src/BuildHost.test-support.ts`, drawn by `runningHostTexture` and walked by `runningHostScene` against a
model of which builds run. The names carry `Host` because the GitHub test support already exports a `runningTexture`.
The letters go on from the last one used in `@kalfa/ci` (`(ak)`).

- **(al) progress on a running build.** 1 to 3 `progress` moves of a running build, each after a clock move, between
  reads. Every scene has at least one, of a build that runs across a later read. Passes `start`'s find (the build is
  known) and reaches the time `list` gives after a change that is not an ending.
- **(am) reads across time.** Gaps of 0 to 50 ms before each move, so a read falls in the start's own millisecond
  (gap 0), in its second, and sometimes in a later one. One progress move per scene (`RunningScene.crossing`) first
  moves the clock to the next whole second, so every scene has a running build read in a later whole second than its
  start. The gaps are short because the GitHub host polls once each millisecond of the test's clock: gaps of up to
  2,500 ms made H5 on GitHub run past its 60 s timeout. Reaches a `list` that dates by the clock at the read, or by the
  second it was read in.
- **(an) a repeated start of a running build after time passed.** A `start` of a build already running, after a gap
  of at least 1 ms, in every scene. Passes `start`'s commit check (same commit, as `hostScene` keeps it) and reaches
  a host that writes the build's time again when it finds it.

The scene also starts 2 to 4 builds and ends 0 to 2 of them (drawn verdicts), so the set of running builds changes
between reads; that is shared texture, not a class.

## Laws

| Law                             | Kind                                                     | Inputs                                         | Says                                                                                                                                                                                                                                                               | Plant: the wrong rule in product code that turns it red                                                                                                                                                                                                                                                                              |
| ------------------------------- | -------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| H5 one time for a running build | test, `kalfa/ci/src/BuildHostTest.ts`, run on both hosts | generated, `runningHostTexture`, 100 runs each | At every read, each build the reader last saw as `HostRunning` was reported running once, `list(epoch)` and `list(at)` hold it at that same `at`, the `at` never moves, and it lies in the second its first start was called in, no later than that start returned | (al) GitHub: `Translate.hostBuild` dates a running run by `updated_at`: red on G7. (am) memory: `list` answers a running build as `HostRunning` at `DateTime.now`: red. (an) memory: `start` of a running build writes `HostRunning` at `DateTime.now` into state without publishing it: red (H1 stays green, it compares tags only) |
| H4 tally                        | test, existing, `MemoryBuildHost.test.ts`                | scenario, as today                             | Every law of `LAWS` ran on the memory host                                                                                                                                                                                                                         | Leave the `suite` call out: red (unchanged)                                                                                                                                                                                                                                                                                          |
| G7 tally                        | test, existing, `GitHubBuildHost.ci.test.ts`             | scenario, as today                             | Every law of `LAWS` ran on the GitHub host                                                                                                                                                                                                                         | Unchanged                                                                                                                                                                                                                                                                                                                            |

`progress` is a required member, so a runner that leaves it out does not compile; that is the type doing its job, not a law with a plant.

No integration file: both hosts run in memory, the GitHub one over its stand-in, on every pull request.

The plants for (am) and (an) go in the memory host because its `start` and `list` are the product code that dates a
build there. The plant for (al) goes in the GitHub host because only it has progress that could move a time. Each plant
is tried once by the builder, by hand, and reverted.

## Files

| File                                             | What changes                                                                                                                 | Product lines expected    |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| `kalfa/ci/src/BuildHost.ts`                      | `HostRunning`'s doc: the words in "The shape"                                                                                | 0 (doc, about 8 lines)    |
| `kalfa/ci/src/BuildHostTest.ts`                  | header comment names H5 and (al) to (an); `Subject.progress`; `LAWS`; H5                                                     | 0 (test, about 120 lines) |
| `kalfa/ci/src/BuildHost.test-support.ts`         | `runningHostTexture`, `RunningScene`, `runningHostScene`                                                                     | 0 (test, about 80 lines)  |
| `kalfa/ci/src/MemoryBuildHost.test.ts`           | `progress: () => Effect.void`, with why                                                                                      | 0 (test, 2 lines)         |
| `kalfa/ci/src/github/GitHubBuildHost.ci.test.ts` | `progress`: `standIn.touch(ciBranch(build))`, then one `SUITE_POLL`; G7's plant comment names H5 (al)                        | 0 (test, about 6 lines)   |
| `kalfa/ci/README.md`                             | line 107: a running build's `at` is its start and does not move; line 115: a `Subject` also says how the host notes progress | 0 (prose, 3 lines)        |
| `kalfa/ci/GLOSSARY.md`                           | "Host build": one sentence, see "New words"                                                                                  | 0 (prose, 1 line)         |

No product logic is expected to change: both hosts should pass H5 as built (the memory host stamps once in `start`;
the GitHub host passed G14 after 2542). If H5 is red on a host as built, that is a real bug: the builder fixes it in
that host, the smallest fix, and says so in the pull request.

## Size

1. One pull request, one slice: the doc, the generator, H5, both runners, README and glossary. About 210 test lines,
   10 prose lines, no product logic. About 1.5 agent hours, most of it the GitHub run's speed: H5 reads `list` twice
   per build per move, and each GitHub `list` reads each run's jobs. If G7 passes 60 s per law, cut the scene to 8
   moves before cutting runs.

Checks: `nice -n 15 pnpm exec vitest run kalfa/ci/src/MemoryBuildHost.test.ts kalfa/ci/src/github/GitHubBuildHost.ci.test.ts`
while working, then `nice -n 15 pnpm exec turbo run test typecheck --affected`, `pnpm lint` and `pnpm check`.

## New words

No new term. "Host build" in `kalfa/ci/GLOSSARY.md` gains one sentence: "A running build carries the time it started,
which does not move while it runs." Its `_Avoid_` line gains "last seen, updated time" for that time.

`progress` is a `Subject` member, a plain verb-noun a host author reads in code; it needs no glossary entry.

## What this cannot tell us

- H5 holds a host to one time per running build. It does not say the time is the true start on the real system: the
  GitHub host is checked over a stand-in, and the "whole second" bound trusts 2542's reading of real runs.
- It reads one subscriber that joined before every build started. A reader that joins while a build runs sees no
  `HostRunning` for it on `changes`; for such a build only `list` speaks, and H5 checks nothing of it beyond what
  `list` says twice. 2159's restart is that reader; its own plan should name a law for it.
- The exception for a re-run is held only by G14's (ab), GitHub-only. The memory host cannot re-run.
- The shared suite no longer reads a running build 2 or more seconds after its start. A fault that dates a run again
  only after 2 s leaves H5 green; on the GitHub host the GitHub-only laws G3, G13 and G14 still catch it.

## Open questions

None for the owner. Each call above picks how the code does what `BuildHost.ts`, the ticket and 2542's plan already
say.

## Findings

- **GitHub's `list(since)` can give a running build whose last change is before `since`.** `BuildHost.ts` says `list`
  gives "each build whose last change is at or after `since`". The GitHub host filters on the run's `updated_at`
  (`kalfa/ci/src/github/GitHubBuildHost.ts`, the `list` effect: `DateTime.isGreaterThanOrEqualTo(run.updated_at,
  since)`), while it dates a running build by `run_started_at ?? created_at`. So after a touch, `list(since)` with
  `since` past the build's `at` still gives the build, at an `at` before `since`. H3's (u) check (`BuildHostTest.ts`,
  "list since ... gives each build changed at or after it once") would be red on GitHub if its scene had progress; it
  has none, so it is green. For 2159's catch-up an extra build is harmless when dated the same, so the likely fix is
  the contract's words ("at least each build ..."), not the host. H5 checks only `list(epoch)` and `list(at)`, both
  sides of which the contract and the host agree on, so it stays out of this.
