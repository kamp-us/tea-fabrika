# Plan: @kalfa/ci/github, one running build carries one time in `list` and `changes` (ticket 2542)

This is the kalfa packages (`kalfa/`): `@kalfa/ci`'s entry point `@kalfa/ci/github`. It is not `next/` and not today's
frozen tooling. The ticket is https://github.com/kamp-us/tea-fabrika/issues/2542, part of CI's protocol,
https://github.com/kamp-us/tea-fabrika/issues/1756. The code it fixes exists only on branch
`fabrikalfa/kalfa-ci-github-2164` (pull request https://github.com/kamp-us/tea-fabrika/pull/2795, not merged), and this
branch is cut from it. Words: `kalfa/ci/GLOSSARY.md`.

```ts
// The whole idea, a sketch against Effect 4.1.3; not type-checked.
// Translate.hostBuild, the one place that dates a running build (2164's plan, "The follow-ups, 2541 and 2542"):
if (run.status === "in_progress") {
  return Option.some(new HostRunning({ build, at: run.run_started_at ?? run.created_at })); // was `?? run.updated_at`
}
// GitHubBuildHost.inWords, what `changes` compares: a running build's time is compared again, like every other tag's.
```

## The call, read first

**When GitHub sends no `run_started_at`, a running build is dated by the run's `created_at` (85%).** Not a question for
the owner: the seam already says what the time means, and this only picks which GitHub field carries it.

- `kalfa/ci/src/BuildHost.ts` says `HostRunning` is "running, from `at`": the time the build started running, a fact that
  does not move while it runs. The memory host stamps it once, at `start` (`MemoryBuildHost.ts`, `put(new HostRunning({
  build, at: yield* DateTime.now }))`), and never again while the build runs.
- `updated_at` moves every time GitHub touches the run, so it is not "from `at`". `created_at` never moves, and GitHub
  always sends it (it is required in GitHub's OpenAPI schema, `@octokit/openapi-types` 29.0.1, `workflow-run`).
- On real runs, GitHub's own `run_started_at` _is_ `created_at` on a first attempt (see "What GitHub sends" below). So
  the fallback gives the same time GitHub would have sent.
- Could the owner say no without walking back a note? The two other answers each break one: answer nothing for such a
  run (it breaks `list`'s "each build whose last change is at or after `since`", since a running build would vanish), or
  keep `updated_at` and report the build again each time it moves (it breaks "running, from `at`"). So this is not a
  question.

The 15% doubt: a person's re-run of a run (attempt 2 or later) that GitHub sends with no `run_started_at` is dated by
the first attempt's creation. CI never reads that time today (its fiber ignores `HostRunning`, `kalfa/ci/src/CI.ts`),
and a re-run is not a new build to CI (glossary, "New build"; 2164's law R3), so nothing reads the wrong value.

The ticket said "decide in 2159". 2159 (https://github.com/kamp-us/tea-fabrika/issues/2159, restart and catch-up) is
open and not built; it will be the first reader of `list` against `changes`. Deciding here, where the time is made, lets
2159 read one rule instead of choosing one.

## What GitHub sends

Read with `gh api` REST on this repository's runs, on 2026-11-30 (GraphQL is refused in this session; other repositories
are not reachable from it):

- **1,500 runs, none without `run_started_at`.** The newest 1,000 (`/actions/runs?per_page=100`, pages 1 to 10: 984
  `completed`, 16 `in_progress`) and 500 older ones (pages 20, 40, 60, 80, 100, back to 2026-11-11). Every event
  (`push`, `pull_request`, `merge_group`, `pull_request_target`).
- **On every first attempt, `run_started_at` equals `created_at`,** to the second. That holds even for a run that waited
  for a runner: push run 46398205091 was created and "started" at 10:15:00, and its first job started at 10:33:39,
  1,119 seconds later. So GitHub's start time is the run's creation, not when a runner took it.
- **On a re-run, they differ:** run 43502565184, attempt 2, created 20:32:56, `run_started_at` 21:39:17. GitHub's own
  words: "The start time of the latest run. Resets on re-run." (`@octokit/openapi-types` 29.0.1).
- GitHub's schema marks `run_started_at` optional (`run_started_at?: string`) and `created_at` required.

So a running run with no `run_started_at` was never seen. The case is real only in that GitHub's schema allows it (an
older GitHub Enterprise Server is the likely source, a guess). 2164's stand-in says "as GitHub sends some"; no run here
backs that. The fix is still worth it: it costs one field, and it makes the time a pure function of fields that never
move while a run runs, which is what the new law holds.

## The bug, as the code stands

On `fabrikalfa/kalfa-ci-github-2164`:

- `kalfa/ci/src/github/Translate.ts`, `hostBuild`: `in_progress` answers `HostRunning { at: run.run_started_at ?? at }`
  where `at = run.updated_at`.
- `kalfa/ci/src/github/GitHubBuildHost.ts`, `inWords`: what `changes` compares leaves a running build's time out, "a run
  GitHub sends with no `run_started_at` is dated by its `updated_at`, which moves while it runs".
- So with no `run_started_at`, `changes` reports `HostRunning` once, dated by the `updated_at` of the poll that saw it,
  and never again; `list(since)` later dates the same build by the newest `updated_at`. Two times for one build.

## How others do it

- **GitHub** keeps a run's start apart from its last change: `created_at`, `run_started_at` ("resets on re-run") and
  `updated_at` are three fields. Only the first two are start times.
- **Kubernetes** API conventions
  (https://github.com/kubernetes/community/blob/master/contributors/devel/sig-architecture/api-conventions.md, "Typical
  status properties"): a condition carries `lastTransitionTime`, "the last time the condition transitioned from one
  status to another. This should be when the underlying condition changed." A status's time is when it began, never
  when it was last looked at. `HostRunning.at` is that time; `updated_at` is the "last looked at" time.
- **Elm** keeps no derived time in the model: the view is a pure function of the model. Here, the host's answer is a
  pure function of the run (`Translate.hostBuild`), and both `list` and `changes` go through it. The fix keeps that, and
  makes the function's answer stable for a running run.
- Erlang/OTP has nothing closer: this is a host's translation, not coordination.

No helper is needed: `DateTime` from Effect 4.1.3 (the lockfile's `effect@4.1.3`) already reads and compares the times.

## Searched first

`rg -il` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks`, `kalfa/ci/GLOSSARY.md` and
the CI plans, for "run_started_at", "HostRunning", "running build", "started at", "running, from":

- `kalfa/ci/src/BuildHost.ts`: `HostRunning` is "running, from `at`". The call above rests on it.
- `kalfa/ci/README.md` line 107: each host build carries "the time `at`"; nothing more.
- `.kalfa/quests/kalfa-ci-2156-PLAN.md`: `HostRunning { build, at }`, and H1 counts reports, not times.
- `.kalfa/quests/kalfa-ci-2164-PLAN.md`: the translation row `HostRunning { at: run_started_at ?? updated_at }` (line
  245), R1 and G3 as built, and "The follow-ups, 2541 and 2542": `Translate.hostBuild` stays the one place that dates a
  `HostRunning`.
- `.kalfa/quests/kalfa-ci-2157-PLAN.md`: nothing on a running build's time.
- `.kalfa/decisions/1819-...`: a hit on "running" about holds; not this.
- No decision and no glossary entry says which GitHub field dates a running build.

## The shape

No new type, no new error, no change to the core (`BuildHost.ts`, `BuildHostTest.ts`, `CI.ts`).

```ts
// kalfa/ci/src/github/Routes.ts, Run. A sketch.
export const Run = Schema.Struct({
  id: Schema.Int,
  head_branch: Schema.NullOr(Schema.String),
  head_sha: Schema.String,
  status: Schema.NullOr(Schema.String),
  conclusion: Schema.NullOr(Schema.String),
  created_at: Schema.DateTimeUtcFromString, // new: required, as GitHub's schema has it
  updated_at: Schema.DateTimeUtcFromString,
  run_started_at: Schema.optionalKey(Schema.DateTimeUtcFromString),
  run_attempt: Schema.optionalKey(Schema.Int),
});
```

```ts
// kalfa/ci/src/github/Translate.ts, hostBuild. A sketch.
// A running build is running from GitHub's start of its latest attempt, or from the run's creation when GitHub sends
// no start: on a first attempt GitHub's start is its creation. Neither moves while the run runs, so every read of one
// running build gives one time.
if (run.status === "in_progress") {
  return Option.some(new HostRunning({ build, at: run.run_started_at ?? run.created_at }));
}
// Endings and cancels keep `at = run.updated_at`: a completed run's `updated_at` is when it ended.
```

```ts
// kalfa/ci/src/github/GitHubBuildHost.ts, inWords. A sketch.
/** A host build as plain words, to tell whether a run says something new: its tag, its time, and for an ending each job's verdict by name. */
const inWords = (build: HostBuild): string =>
  [
    build._tag,
    DateTime.formatIso(build.at),
    ...(Predicate.isTagged(build, "HostEnded")
      ? Object.entries(build.jobs)
          .toSorted(([a], [b]) => (a < b ? -1 : 1))
          .flat()
      : []),
  ].join(" ");
```

Why `inWords` changes too (80%): the law says `list` and `changes` give one time. If the translated time of a running
run ever moves (a re-run attempt whose `run_started_at` GitHub starts or stops sending, or any later change to
`Translate`), `list` gives the new time at once; `changes` gives it only if it compares the time. The old reason to leave
it out (`updated_at` moves) is gone with the fix. The cost: a moved time is reported again as a `HostRunning`, which CI
ignores today. The other way, leave `inWords` as is, keeps the two in step only while `Translate`'s time never moves; the
new law's class (ab) shows the gap.

`updated_at` still drives two things, unchanged: `runKey` (a run whose `updated_at` moved is read again) and `list`'s
filter (`updated_at >= since`). Both ask "did the run change", which `updated_at` answers.

### The stand-in, made to send what GitHub sends

`kalfa/ci/src/github/GitHubBuildHost.test-support.ts` today sets `started` when a run moves to `in_progress` (line 370:
`started: status === "in_progress" ? now : undefined`; line 556: `run.started ?? at`). GitHub sets it at creation. So:

- A run made by a branch push gets `started: now`, the same as `created`, in every status, and sends it while queued.
- `move` no longer sets `started`.
- `rerun` sets `started` to the re-run's time (GitHub's "resets on re-run").
- The `sendsStart` option's comment, "as GitHub sends some", becomes "as GitHub's schema allows": no real run backs
  the old words (see "What GitHub sends").
- A new control, `startTimes(send: boolean)`, turns sending `run_started_at` on or off from now on, beside the world's
  `sendsStart` setting, so one run can lose or gain it mid-scene (class (ab)).

With that, a first attempt's `HostRunning.at` is its creation time whether or not the stand-in sends `run_started_at`,
as on GitHub. G3's expected `HostRunning` time changes from the move time to the build's start time (the time of the
step that called `start`).

## One value traced: a build that runs while GitHub touches it

The stand-in sends no `run_started_at`. Polls every 30 s.

1. 12:00:00.400: `start(land-41, c1, [ci-required])`. `CreateRef`; run 900 made, `queued`, `created_at` 12:00:00Z.
2. Poll at 12:00:30: run 900 `queued`. `Translate`: none. Nothing reported.
3. 12:00:41: run 900 goes `in_progress`, `updated_at` 12:00:41Z.
4. Poll at 12:01:00: `runKey` changed, read: `HostRunning { land-41, at: 12:00:00Z }` (`created_at`). Reported.
   Before the fix: `at: 12:00:41Z`.
5. 12:01:12: a job step ends; GitHub moves `updated_at` to 12:01:12Z.
6. Poll at 12:01:30: `runKey` changed, read: `HostRunning { at: 12:00:00Z }`. Same words, nothing reported.
7. 12:01:40: `list(12:00:00Z)`: run 900 updated 12:01:12 >= since, read: `HostRunning { at: 12:00:00Z }`. The same as
   step 4. Before the fix: `12:01:12Z`, while `changes` had said `12:00:41Z`.
8. With `run_started_at` sent, every step gives 12:00:00Z too: GitHub sends `run_started_at = created_at` on a first
   attempt.

## Generators

Each is an Effect `Arbitrary`, in the test support of the module whose laws draw it. 2164 used (a) to (x) ((s) to (w) are
2156's host scenes) and 2541 (https://github.com/kamp-us/tea-fabrika/pull/2825) takes (y), (z), (z2) and (z3), so the
new ones here are (e2), (aa), (ab) and (ac).

- `runs` (`Translate.test-support.ts`), **changed**: (e) as today, and every wire run now carries `created_at`. (e2)
  **new**: `created_at` against the start, by attempt: on attempt 1 equal to the drawn start; on attempts 2 and 3 a drawn
  1 to 7,200 seconds before it; each with and without `run_started_at` (the texture's `startedKnown`). This is the class
  that tells `created_at` from `run_started_at`, and both from `updated_at` (an hour after the start, as today).
- `polls` (`GitHubBuildHost.test-support.ts`), **unchanged texture**: (m) and (n) as today; only G3's expected time
  moves (see the stand-in above).
- `running` (`GitHubBuildHost.test-support.ts`), **new**, `runningTexture`:
  - (aa) 1 to 3 builds started through the host, queued, and each moved to `in_progress` at a drawn later poll (1 to 3
    polls after its start), so `created_at`, the move and `updated_at` all differ; the world sends `run_started_at` or
    not (both, every run).
  - (ab) one run on CI's branch from before a restart (added to the stand-in, not started by this host), attempt 2,
    `in_progress`, created a drawn 60 to 7,200 seconds before its `run_started_at`; at a drawn poll the stand-in stops
    sending `run_started_at` (or starts, when the world sent none), so its translated time moves while it runs. No real
    run was seen doing this; it stands for any reason the time could move, and it is the only class that reaches
    `inWords`' time.
  - (ac) 0 to 3 `touch`es of each running build between polls, and always one more after the last poll and before `list`
    is read, so `list` sees a newer `updated_at` than any poll did.
  - The reader joins before the first start, so it sees every change.

No law waits on real time: polls run on `TestClock`, and the stand-in writes every time to the whole second.

## Laws

Every property law runs 100 runs under `it.effect.prop` with `BuildHost.test-support.ts`'s `SEED`, as 2164's do. Each
plant is first seen red by hand.

| Law                                                                                                                                                                                                                                                                                                                                             | Kind | Generator                | Plant: the wrong product rule that turns it red                                                                                                                                                                                                                                                          | Where                                                 |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| R1 amended: as today, and a running run answers `HostRunning` at `run_started_at` when GitHub sends it, else at `created_at`; never at `updated_at`                                                                                                                                                                                             | test | runs (e), (e2)           | date by `updated_at` when there is no `run_started_at` (today's code): (e) red; read `created_at` even when `run_started_at` is sent: (e2) attempt 2 red; read `run_started_at ?? created_at` for an ending too: (e) red                                                                                 | `kalfa/ci/src/github/Translate.test.ts`               |
| G3 amended: as today, with each `HostRunning` expected at its build's start time, with and without `run_started_at`                                                                                                                                                                                                                             | test | polls (m), (n)           | as today, but "compare a running build's time" is now the rule, not a plant; new plant: date by `updated_at` when there is no `run_started_at`: (m) `touch` red, since the time now counts                                                                                                               | `kalfa/ci/src/github/GitHubBuildHost.changes.test.ts` |
| G14 **new**, one time for one running build: after every poll, and after the last `touch`, for each build whose newest report on `changes` is `HostRunning`, `list(join)` holds that build as `HostRunning` with the same `at`; for a first attempt that `at` is the run's `created_at`, whether GitHub sends `run_started_at` or not. 100 runs | test | running (aa), (ab), (ac) | date by `updated_at` when there is no `run_started_at`: (ac) the touch before `list` red; leave a running build's time out of `inWords` (today's code): (ab) red; answer none for a running run with no `run_started_at`, as for a queued one: (aa) with no start red, since `list` then lacks the build | `kalfa/ci/src/github/GitHubBuildHost.changes.test.ts` |
| G4, G6, G7, G9, G12 and R2, R3 unchanged and green                                                                                                                                                                                                                                                                                              | test | as today                 | as today                                                                                                                                                                                                                                                                                                 | as today                                              |

Lint, type or test: all three laws are tests. The rule is about values GitHub sends, so no lint rule or type can see it.
A type can hold one part: `created_at` is required in `Routes.Run`, so `Translate` cannot read a missing one; T1 needs no
change.

Why G14 is a host law here, not a shared law in `kalfa/ci/src/BuildHostTest.ts`: the brief keeps this ticket in the
github entry point, and the memory host cannot break it (it stamps once). See Findings for 2159.

How G14 runs, so the writer need not guess: one `world` per (aa) × sends-start, plus the (ab) run added before the
reader joins. The reader joins; then the drawn steps run, one `tick` (one poll) each: starts, moves to `in_progress`,
touches, the (ab) switch. After each `tick`, read what the reader saw; for each build whose last report is
`HostRunning`, call `list(join)` and compare that build's entry by tag and `at`. After the last `tick`, `touch` every
running build once more, call `list(join)` again and compare again. For each (aa) build, also compare `at` with the
creation time the stand-in holds.

## Is this a setting?

No. Which GitHub field holds a start time has one right answer per GitHub's schema; a setting would only let it be wrong.

## What fact is lost if it is not recorded now

None. `HostRunning` is not written to the Ledger (CI ignores it, `kalfa/ci/src/CI.ts`), and GitHub keeps all three times.
Nothing written before this fix carries the wrong time.

## Files

| File                                                  | What changes                                                                                                                                                                                         | Product lines expected   |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `kalfa/ci/src/github/Routes.ts`                       | `Run` gains `created_at`, required                                                                                                                                                                   | 1                        |
| `kalfa/ci/src/github/Translate.ts`                    | a running run is dated `run_started_at ?? created_at`; the function's doc says why                                                                                                                   | 2 to 4                   |
| `kalfa/ci/src/github/GitHubBuildHost.ts`              | `inWords` compares every tag's time; its doc comment rewritten                                                                                                                                       | 3 to 5                   |
| `kalfa/ci/README.md`                                  | the GitHub host's list gains a **Running.** bullet: running from GitHub's start, or the run's creation when it sends none; the time never moves while it runs, so `list` and `changes` give the same | 0 (2 to 3 prose lines)   |
| `kalfa/ci/src/github/Translate.test-support.ts`       | `WireRun.created_at`; (e2) in `runTexture`; R1's expected time                                                                                                                                       | 0 (about 15 test lines)  |
| `kalfa/ci/src/github/Translate.test.ts`               | R1's title and plant comment                                                                                                                                                                         | 0 (about 5 test lines)   |
| `kalfa/ci/src/github/GitHubBuildHost.test-support.ts` | the stand-in's `started` as GitHub sets it, `rerun` resets it, `startTimes` control, `runningTexture` (aa) to (ac)                                                                                   | 0 (about 40 test lines)  |
| `kalfa/ci/src/github/GitHubBuildHost.changes.test.ts` | G3's expected time and plant comment; G14                                                                                                                                                            | 0 (about 110 test lines) |

Not touched: `kalfa/ci/src/BuildHost.ts`, `BuildHostTest.ts`, `MemoryBuildHost.ts`, `CI.ts`, `Branch.ts`,
`Settings.ts`, `kalfa/ci/GLOSSARY.md`, the vectors (they already hold `created_at`).

Checks: `pnpm format`, `pnpm lint`, then
`nice -n 15 pnpm exec vitest run kalfa/ci/src/github/Translate.test.ts kalfa/ci/src/github/GitHubBuildHost.changes.test.ts kalfa/ci/src/github/GitHubBuildHost.test.ts kalfa/ci/src/github/GitHubBuildHost.ci.test.ts`,
then `nice -n 15 pnpm exec turbo run test typecheck --affected` once at the end.

### Overlap with 2541

2541 (https://github.com/kamp-us/tea-fabrika/pull/2825, plan `.kalfa/quests/kalfa-ci-2541-PLAN.md` on branch
`fabrikalfa/kalfa-ci-github-2541`) has only its plan pushed so far. It changes the first poll's baseline in `changes`,
adds law G13 and generators (y) to (z3), and a README sentence. So:

- **No clash in rules, one expected time to move.** This plan changes `inWords`, `runKey` and `Translate`, never the
  baseline. But 2541's G13 builds its expected `HostRunning` by hand, at the time the run moved to running
  (`GitHubBuildHost.changes.test.ts` on the 2541 branch), not through `Translate.hostBuild`. Whichever lands second
  dates that case by the run's creation.
- **Textual neighbors to merge by hand, small:** both add a law and a texture at the ends of `GitHubBuildHost.changes.test.ts`
  and `GitHubBuildHost.test-support.ts`, and both touch `kalfa/ci/README.md`'s GitHub host section and
  `GitHubBuildHost.ts`'s comments. Names do not collide: this plan takes G14 and (e2), (aa) to (ac).
- Whichever lands second rebases on the other; neither waits.

## Size

1. One pull request, one slice, about one agent hour: the three product files (6 to 10 lines), the README bullet, the
   stand-in change, R1 and G3 amended, G14 new. It lands whole: the stand-in change and G3's new expected time must land
   with the `Translate` change, or G3 goes red.

## New names

None. "Running, from `at`" is the seam's own wording; `created_at` and `run_started_at` are GitHub's field names and stay
inside the github entry point.

## What this cannot tell us

- Whether any GitHub ever sends a running run with no `run_started_at`. 1,500 runs of one repository on github.com
  never did; other repositories and GitHub Enterprise Server were not reachable from here.
- Whether `run_started_at = created_at` holds for every first attempt everywhere. It held for every first attempt read,
  including a run whose first job waited 1,119 seconds.
- What a re-run with no `run_started_at` should carry. This plan dates it by the first attempt's creation; nothing reads
  it today.
- Nothing here was built or type-checked; the sketches are against the 2164 branch and Effect 4.1.3.

## Open questions

None for the owner. The one call (`created_at`, 85%) picks how the code does what `BuildHost.ts` already says. The second
call (`inWords` compares a running build's time, 80%) is the lead's to read the other way if it wants the old rule kept.

## Findings

- **No shared law holds `list` and `changes` to one time, for any host.** `kalfa/ci/src/BuildHostTest.ts` H1 counts
  `HostRunning` reports and H3 checks `list` and `changes` give each build, but neither compares a running build's `at`
  across the two. And `BuildHost.ts` says "running, from `at`" without saying `at` never moves while the build runs.
  2159, the first reader of `list` against `changes`, is the natural home for both: a sentence on the seam and a shared H
  law over every host. Not done here: the brief keeps this ticket in the github entry point.
