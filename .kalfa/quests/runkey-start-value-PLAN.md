# Plan: @kalfa/ci/github, a law pins the value of a run's start time in `runKey` (ticket 2938)

This is the kalfa packages (`kalfa/`): `@kalfa/ci`'s entry point `@kalfa/ci/github`. It is not `next/` and not today's
frozen tooling. The ticket is https://github.com/kamp-us/tea-fabrika/issues/2938, part of CI's protocol,
https://github.com/kamp-us/tea-fabrika/issues/1756. It was found in the review of
https://github.com/kamp-us/tea-fabrika/issues/2542 (pull request https://github.com/kamp-us/tea-fabrika/pull/2830,
merged as `bb2a952`). Words: `kalfa/ci/GLOSSARY.md`.

**The answer: a law-only change, no product line moves.** `runKey` in `kalfa/ci/src/github/GitHubBuildHost.ts` already
keys on the value of `run_started_at`. The gap is in G14: its class (ab) only ever adds or drops the start time, so a key
that reads "is it there" (`"-"` or `"+"`) passes as well as one that reads the time. The fix gives the stand-in a way to
move a run's start alone, and gives (ab) one such move, at a drawn poll where GitHub sends the start and nothing touches
the run.

```ts
// The whole idea, a sketch against Effect 4.1.3; not type-checked.
// GitHubBuildHost.test-support.ts, the stand-in's controls, beside `touch`:
/** Changes only the newest push run's start on a branch, to now: no new attempt and no new `updated_at`. GitHub never does this alone; ... */
readonly moveStart: (branch: string) => Effect.Effect<void>;
moveStart: (branch) =>
  Effect.map(stamp, (at) => {
    newest(branch).started = at;
  }),

// runningTexture, class (ab), one new draw:
startMovesAt: between(1, RUNNING_POLLS - 2), // mapped in G14 past switchAt, so it never lands on the switch's poll
```

## The call, read first

**The law changes, the code does not (95%).** The ticket asks for exactly this: "class (ab) of G14 draws a second
change, a new `run_started_at` value with no touch, and the plant above turns G14 red." `runKey`'s doc comment already
says "a start time that moves alone too", and its code formats the time. Nothing for the owner.

**A new stand-in control, `moveStart`, in `GitHubBuildHost.test-support.ts` (90%).** The brief allows the stand-in "only
if needed". It is needed: no control today changes a run's `started` without also moving something `runKey` already
reads. `touch` moves `updated_at`, `rerun` moves `run_attempt` and `updated_at` and ends the run, `add` makes a new run
with a new id (and `runKey` is kept per run id), and `runs` hands back copies. The 10% doubt: a lead who wants zero
support changes could have the test reach the run through a new `add` instead, but then it is a different run, and the
law would not test what the ticket names.

## How others do it

- **A change key reads values, not presence.** HTTP's entity tag is the industry's change key for "did this thing
  change since I last looked": RFC 9110, section 8.8.3, says a strong validator changes whenever the representation's
  data changes. A key built from whether a field is present is weaker than that: it misses an edit that keeps the field.
  Kubernetes' watch keys on `resourceVersion`, which every write moves, for the same reason. `runKey` is our hand-rolled
  validator over GitHub's run, since GitHub's list of runs gives no ETag per run.
- **A law is judged by the wrong program it catches.** John Hughes, "How to Specify It!" (TFP 2019), judges each
  QuickCheck property by the bugged versions it catches; mutation testing (PIT, Stryker) does the same by machine. Our
  plants are those bugged versions, named by hand. This ticket adds the input class that catches one plant no class
  caught before.
- **No Elm or Erlang/OTP angle.** This is a poll's change detection over HTTP, not an update loop or a process tree.

## Searched first

- `rg -il "run_started_at|runKey|start time"` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`,
  `.kalfa/runbooks`: no hit. `.kalfa/research/rtfm-monorepo-audit.md` hits on "start time" in an unrelated sense.
- `.kalfa/quests/kalfa-ci-2542-PLAN.md`: G14's design, classes (aa) to (ac), and the stand-in's `startTimes` switch.
  This plan amends (ab) and keeps the rest.
- `kalfa/ci/GLOSSARY.md`: no word here is a domain word; the new names are test-support names only.
- Open work in `@kalfa/ci`: https://github.com/kamp-us/tea-fabrika/issues/2937 (a shared law for `list` and `changes`
  across hosts) and https://github.com/kamp-us/tea-fabrika/issues/2804 (settings). Neither has an open pull request
  today. See "Overlap" below.

## The code as it stands (main, after `bb2a952`)

- `GitHubBuildHost.ts` line 46: `runKey` joins `status`, `conclusion`, `updated_at`, `run_attempt ?? 1`, and
  `run_started_at` as an ISO time, or `-` when GitHub sends none.
- The poll in `changes` keeps one key per run id. A run whose key did not change is never read again. A run whose key
  changed is read, and reported when `inWords` (tag, time, verdicts) differs from the last report.
- `Translate.hostBuild` dates a running run `run_started_at ?? created_at`, so a new start value is a new `at`, so a new
  report.
- G14's (ab): one re-run (attempt 2) on CI's branch the host never started, created `earlier` seconds before its start;
  `startTimes` stops (or starts) sending its start at poll `switchAt`. That switch is the only change of the start G14
  makes, and it always changes presence. So the plant `run_started_at === undefined ? "-" : "+"` keeps every law green,
  as the ticket says.

## The shape

### The stand-in: `moveStart`

One control beside `touch`, in `StandIn`'s service type and in `standIn`'s `StandIn.of({...})`:

```ts
// A sketch.
/**
 * Changes only the newest push run's start on a branch, to now: no new attempt and no new `updated_at`. GitHub never does this alone (a re-run
 * moves all three); it lets a law tell a key that reads the start's value from one that reads only whether it is there.
 */
readonly moveStart: (branch: string) => Effect.Effect<void>;
```

It stamps with the test's clock, as `touch` does. Whether the stand-in sends the start is still `startTimes`' call: a
moved start that is not sent changes nothing on the wire.

### Class (ab), amended

`runningTexture` gains one draw, `startMovesAt: between(1, RUNNING_POLLS - 2)`. G14 maps it past the switch:

```ts
// A sketch, in G14.
const moveAt = drawn.startMovesAt >= drawn.switchAt ? drawn.startMovesAt + 1 : drawn.startMovesAt;
// moveAt is in 1 .. RUNNING_POLLS - 1 and never equals switchAt.
```

Why each bound:

- **Never at `switchAt`.** At the switch the start's presence changes, so even the plant's key changes and the run is
  read. The move must be a value change alone.
- **Never at poll 0.** In loop pass 0 the clock can still read the join's instant (no touch rounds), and the (ab) run
  started at the join. A move then would stamp the same whole second, which is no change. From pass 1 on the clock is at
  least 10 seconds past the join.
- **No touch of (ab) in pass `moveAt`.** A touch moves `updated_at`, which `runKey` reads, so the run is read anyway
  and the plant hides. In that pass, (ab)'s touch count (index 0 of `runningAt`) is 0; the (aa) builds keep their drawn
  touches. One helper in G14 reads a touch count: `touchesAt(poll, index)`, 0 for `(moveAt, 0)`, else the drawn count.
- **Where in the pass.** After the touch rounds, before the clock moves the rest of the way to the poll, so the poll
  right after sees the move and nothing else of (ab).

Which loop pass sees it: GitHub sends the start before `switchAt` in the `sendsStart = true` pass, and from `switchAt` on
in the `false` pass. So a move before the switch is seen in the `true` pass, and one after it in the `false` pass. Every
draw is seen in exactly one pass. In the other pass the move is hidden, and the law checks that a hidden move changes
nothing.

### (ab)'s final expected time, read from the stand-in

Today G14 computes it: `sendsStart ? joinedMillis - drawn.earlier * 1000 : joinedMillis`. With a move, the `false`
pass can end at the moved start. Read it from `standIn.runs` instead, as (aa)'s check already reads `created`:

```ts
// A sketch.
const rerun = runs.find((run) => run.head_branch === ciBranch(restarted));
want: `HostRunning ${wholeSecondAt(sendsStart ? (rerun?.created ?? 0) : (rerun?.started ?? rerun?.created ?? 0))}`,
```

At the end, GitHub sends the start in the `false` pass only (it switched on), so that pass expects the start as the
stand-in holds it, and the `true` pass expects the creation.

## One value traced

The `false` pass (GitHub sends no start at first), `switchAt = 2`, `startMovesAt = 3`, so `moveAt = 4`. Join at 03:00:00.
(ab) was created at 02:30:00, started at 03:00:00, updated at 03:00:00.

1. Join, baseline poll: (ab) has no start on the wire, key `in_progress null 03:00:00 2 -`. Updated in the join's
   second, so read: `HostRunning at 02:30:00` (creation), reported.
2. Pass 2, the switch: GitHub now sends `run_started_at: 03:00:00`. Key `... 2 03:00:00`, changed, read:
   `HostRunning at 03:00:00`, reported. With the plant: `"-"` to `"+"`, changed too, same report.
3. Pass 4, no touch of (ab), then `moveStart` at 03:00:40 (four passes of 10 seconds). The poll at 03:00:50 sees
   `run_started_at: 03:00:40`, nothing else moved.
   - Today's code: key `... 2 03:00:40`, changed, read: `HostRunning at 03:00:40`, reported. `list(join)` reads the same
     run fresh: `HostRunning at 03:00:40`. The "after poll 4" check matches.
   - The plant: key `... 2 +`, the same as at step 2. Not read, not reported. `changes`' newest report stays at
     03:00:00, `list(join)` says 03:00:40: "after poll 4" is red, and so is the final "(ab) reported again at its new
     time" check.
4. After the last touch: the final check wants `HostRunning at 03:00:40`, read from the stand-in's `started`.

## Generators

Each is an Effect `Arbitrary` in `GitHubBuildHost.test-support.ts`, drawn by `it.effect.prop` with
`BuildHost.test-support.ts`'s `SEED`, 100 runs (`RUNS`). The letters stay as 2542 set them; no new letter.

- (aa) unchanged.
- (ab) **amended**: as today (a re-run the host never started, created 60 to 7,200 seconds before its start, its start
  sent or not from `switchAt`), and one move of its start's value alone, with no touch, at `moveAt`: in
  `1 .. RUNNING_POLLS - 1`, never `switchAt`. This is the class that passes every earlier part of the key (same status,
  conclusion, `updated_at`, attempt, and the start present on both sides) and reaches the start's value.
- (ac) **amended in one spot**: (ab)'s touch count in pass `moveAt` is 0. Everything else as drawn.

`runningTexture`'s doc comment says the new (ab) draw and the (ac) exception.

## Laws

| Law                                                                                                                                                              | Kind | Generator                | Plant: the wrong product rule that turns it red                                                                                                                                                                                                                                                                                                                          | Where                                                 |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------- |
| G14 **amended**: as today, and a running build whose start time moves alone, with no touch, is reported again at its new time. Title gains that clause. 100 runs | test | running (aa), (ab), (ac) | as today: date by `updated_at` with no start: (ac) red; leave the time out of `inWords`: (ab) red; answer none for a running run with no start: (aa) red; leave `run_started_at` out of `runKey`: (ab) red. **New**: key on whether the start is there, `run.run_started_at === undefined ? "-" : "+"`: (ab)'s move red, in the pass where the start is sent at `moveAt` | `kalfa/ci/src/github/GitHubBuildHost.changes.test.ts` |
| G3, G4, G6, G9, G12, G13 unchanged and green                                                                                                                     | test | as today                 | as today                                                                                                                                                                                                                                                                                                                                                                 | as today                                              |

Lint, type or test: a test. The rule is about which values a key reads; no lint rule or type sees it.

Both plants of `runKey` are seen red by hand before the law is committed: the new one, and the old "leave
`run_started_at` out" one, which (ab) must still catch. Then the product code is put back and G14 is green, with no
product change.

Why no host-only (`*.integration.test.ts`) law: the stand-in already speaks GitHub's wire shape, and real GitHub never
moves a start alone, so no real run could show it.

## Is this a setting?

No. What a change key reads has one right answer: every field the translation reads.

## What fact is lost if it is not recorded now

None. This adds a test input; nothing is written anywhere.

## Files

| File                                                  | What changes                                                                                                                          | Product lines expected  |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `kalfa/ci/src/github/GitHubBuildHost.test-support.ts` | `moveStart` in `StandIn`'s type (doc + signature) and in `standIn` (4 lines); `startMovesAt` in `runningTexture`, and its doc comment | 0 (about 10 test lines) |
| `kalfa/ci/src/github/GitHubBuildHost.changes.test.ts` | G14: the plant comment, the title clause, `moveAt` and `touchesAt`, the move in its pass, (ab)'s final want read from the stand-in    | 0 (about 15 test lines) |

Not touched: `GitHubBuildHost.ts` (its `runKey` and comment are already right), `Translate.ts`, `kalfa/ci/README.md`,
`kalfa/ci/GLOSSARY.md`, `BuildHostTest.ts`.

Checks: `pnpm format`, `pnpm lint`, then
`nice -n 15 pnpm exec vitest run kalfa/ci/src/github/GitHubBuildHost.changes.test.ts kalfa/ci/src/github/GitHubBuildHost.test.ts`,
then `nice -n 15 pnpm exec turbo run test typecheck --affected` once at the end.

### Overlap

- https://github.com/kamp-us/tea-fabrika/issues/2937 adds a shared law to `kalfa/ci/src/BuildHostTest.ts` and a
  sentence to `kalfa/ci/src/BuildHost.ts`. It may also touch G14 or the stand-in, if it moves G14's checks into the
  shared suite. No rule clashes: this plan only adds an input class. If both edit G14's body, whichever lands second
  rebases; the (ab) move stays with the github host either way, since only that host has a `runKey`.
- https://github.com/kamp-us/tea-fabrika/issues/2804 is about settings' JSON Schema; `Settings.ts` is not touched here.

## Size

1. One pull request, one slice, under an agent hour: the stand-in control, the (ab) draw, G14 amended, both plants seen
   red by hand. About 25 test lines, 0 product lines. It lands whole.

## New names

No domain words. Two test-support names: `moveStart` (the stand-in control, beside `touch` and `move`) and
`startMovesAt` (the drawn poll). They stay in test support and do not go in `kalfa/ci/GLOSSARY.md`.

## What this cannot tell us

- Whether any GitHub moves a run's start with no other change. None was seen; per the ticket it reaches nobody today
  and the reviewer put it at 30% that it matters. The law guards the key against a later edit, not a live bug.
- Nothing here was built or run; the sketches are against main at `bb2a952` and Effect 4.1.3. The claim that every
  draw is red under the new plant in exactly one pass comes from reading the loop, not from a run.

## Open questions

None for the owner.

## Findings

None outside the ticket.
