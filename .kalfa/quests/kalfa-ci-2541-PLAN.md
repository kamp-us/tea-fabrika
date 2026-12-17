# Plan: @kalfa/ci/github, a change in the join's own second (ticket 2541)

This is the kalfa packages (`kalfa/`): `@kalfa/ci`'s entry point `@kalfa/ci/github`. It is not `next/` and not today's
frozen tooling. The ticket is https://github.com/kamp-us/tea-fabrika/issues/2541, found in the review of 2164
(https://github.com/kamp-us/tea-fabrika/pull/2494#issuecomment-7250960468). Its parent is CI's protocol,
https://github.com/kamp-us/tea-fabrika/issues/1756.

The code it fixes exists only on branch `fabrikalfa/kalfa-ci-github-2164` (pull request
https://github.com/kamp-us/tea-fabrika/pull/2795, not merged yet). This branch, `fabrikalfa/kalfa-ci-github-2541`, is
cut from it, so this pull request goes on top of 2795 and lands after it.

## Doubt, read first: replay or miss is the owner's call

**The owner picks, and this plan builds my lean, the replay (80%).** No decision settles it. The seam promises both
halves: `BuildHost.changes` says "every change after the reader joined", and H3 (v) in `kalfa/ci/src/BuildHostTest.ts`
says "a late subscriber sees no change from before it joined" (2156's approved plan, line 293: "every change after the
subscriber joined, in order, once"). GitHub writes times in whole seconds, so in the join's own second the host cannot
keep both. One half has to give, and nothing on record says which.

The question, yes or no: **When a reader joins inside a second, should the GitHub host report every run GitHub changed
in that second, even one that changed just before the join (yes, a replay), rather than drop one that changed just
after it (no, keep today's miss)?**

- **Yes, replay (my lean, 80%).** The rule moves from "updated before the join, to the millisecond" to "updated before
  the join's whole second". Nothing is missed any more, whatever the first poll meets. Cost: about 5 product lines.
  The GitHub host then keeps H3 (v)'s "nothing from before the join" only to the second, so G7 (the shared suite on
  this host) joins its readers on a whole second. Why I lean this way: the only reader, CI's fiber, already takes an
  equal resend as a no-op. An ending of a build CI no longer holds as running writes nothing (`kalfa/ci/src/CI.ts`,
  `ended`). A second ending under the same id is the same Ledger entry (`kalfa/ci/src/Fact.ts`, header; 2157's law
  N2). A `HostRunning` is ignored. A missed ending, by contrast, leaves a build running in CI with its slot held and
  its `verdict` waiting for ever. Why not higher: 2159's catch-up through `list(since)` may cover the reachable case (a
  restart) anyway, and the owner may want the seam's "once" kept strict until a host proves it cannot.
- **No, keep the miss.** No product change, one law that draws the miss, and one sentence in the README. Cost: a
  reader that joins inside a second can lose a change of a build it did not start since the join, when the change
  lands after the join and before its first poll that answers. This happens on any first poll, not only a failed one
  (see the traced value).

The rest of this plan builds "yes". `## If the owner says no` gives the other build.

## What changes, in one paragraph

On the reader's first poll that answers, a run whose `updated_at` falls in the join's own whole second (or later) is
reported as it is now. Today only a run updated at or after the join to the millisecond is. A run updated in an earlier
second is still the baseline, never reported. Nothing else in `changes` moves: a build this host started since the join
is still told by the host's own clock (`startedSince`), and every poll after the first still compares each run with
what the reader saw before. A join exactly on a whole second (`.000`) is the same rule with nothing before it in that
second but the join's own millisecond. A law, G13, draws all of this. G7's wrapper joins the shared suite's readers on a
whole second.

## Searched first

- `rg -il "replay|resend|idempot|at least once|whole second"` over `.kalfa/decisions`, `.kalfa/glossary`,
  `.kalfa/patterns`, `.kalfa/runbooks`: hits on decisions 1802 and 1889 (CI's facts on the Ledger; a restart replays
  the entries, and the host's start finds or starts by build id). Neither says what a host's `changes` owes a late
  reader. The rest are about other packages.
- 2156's plan (`.kalfa/quests/kalfa-ci-2156-PLAN.md`): line 293 sets `changes` as "every change after the subscriber
  joined, in order, once"; line 210 says the same `Ended` again is a resend; H3's plant for (v) is "replay older
  changes to a late subscriber".
- 2157's plan: N2, "a second ending of one build, either kind and in either order, changes no item and writes nothing
  new"; `Canceled` shares `Ended`'s id.
- 2164's plan, "The follow-ups, 2541 and 2542": the reader keeps its join time, the host keeps each build's first start
  by its own clock, "so the choice 2541 asks for (replay or miss) is one rule in the first poll's baseline". This plan
  is that one rule.
- `kalfa/ci/src/CI.ts`, the fiber: `HostRunning` is ignored; `ended` folds, and returns with no write unless the build
  is `Running`; the append uses `toEntry(fact).id`, `child("ended", build)`.
- Ticket 2159 (open): on start, CI asks the host with `list(since)` what ended while it was down. That catch-up has to
  take equal resends too, since `list` repeats endings CI may already hold.
- Real GitHub, through `gh api repos/kamp-us/tea-fabrika/actions/runs?per_page=3`: `created_at`, `updated_at` and
  `run_started_at` are all whole seconds (`2026-11-30T10:45:07Z`). GitHub's REST API gives no finer time on a run or
  a job.
- Effect 4.1.3 (the lockfile's version): `DateTime.startOf(self, "second")` sets the milliseconds to 0
  (`effect/src/internal/dateTime.ts`, `startOfDate`). That is the one helper this needs.

## How others do it

- **Kubernetes, list then watch.** A watch resumes from a resource version, and a client's informer may deliver an
  object again (a relist, a periodic resync). Handlers are written level-triggered, so a repeat is harmless and a gap
  is not. (https://kubernetes.io/docs/reference/using-api/api-concepts/#efficient-detection-of-changes, from memory,
  not fetched.) Our host has no resource version, only `updated_at`; the replay is the same trade, a repeat over a gap.
- **Incremental sync on a coarse cursor (Stitch, Singer taps).** Key-based incremental replication asks for rows with
  the key `>=` the saved bookmark, so rows at the bookmark come again, and the destination dedupes. The docs call this
  at-least-once. (Stitch docs, "Key-based Incremental Replication", from memory, not fetched.) Floor the join to the
  second and ask `>=` is this exact move.
- **Erlang/OTP.** Delivery between processes is at most once, and a design that must not lose a message resends and
  makes the receiver idempotent. CI's fiber is that idempotent receiver already: the Ledger id `child("ended", build)`
  and the `Running` check. (https://www.erlang.org/doc/system/reference_manual.html, "Message sending", from memory.)
- **Elm.** The choice "is this run new to this reader?" is a pure function of the join time, the run and what the
  reader saw. It stays one expression in `changes`; no new module is worth it for one line.

## The shape

```ts
// kalfa/ci/src/github/GitHubBuildHost.ts, inside `changes`. A sketch against Effect 4.1.3; not type-checked.
Stream.unwrap(
  Effect.map(DateTime.now, (joinedAt) => {
    // GitHub writes a run's times to the whole second, so a run updated in the join's own second may have changed just
    // before the join or just after it. The reader is told it: a repeat of a change it never saw is an equal resend,
    // a lost one is a build CI holds as running for ever (ticket 2541).
    const joinSecond = DateTime.startOf(joinedAt, "second");
    // ...
    if (!joined && !startedSince && DateTime.isLessThan(run.updated_at, joinSecond)) {
      // baseline, as today
    } else {
      // read and report, as today
    }
    // On the first poll that answers, beside `kalfa.ci.github.runs` and `kalfa.ci.github.reported`:
    //   "kalfa.ci.github.join_second": how many runs it reported whose updated_at is the join's own second.
  }),
);
```

- `startedSince` keeps comparing the host's own start time with `joinedAt` to the millisecond. Both come from the
  host's clock, so that comparison is exact. G9 holds it with its class "a start that finds a run ended in an earlier
  second" (added in the review's fix round): G9's other classes start the build in the join's own second, which the
  replay reports anyway.
- The module doc and the `changes` comment say the rule in one sentence each. The comment at `let joined` changes from
  "a run that changed at or after it is a change the reader must see" to "a run that changed in its second or after".
- The span attribute is new and is recorded wide (design reference, "Record wide, read later"): how often the first
  poll meets the ambiguous second is the one number that tells us later whether the replay ever fires. It is a count,
  never a run id or anything GitHub wrote.
- No setting: the second is GitHub's precision, not a choice.
- No new type, no new error, no change to `BuildHost.ts`, `BuildHostTest.ts` or the core.

### Why G7 changes, and BuildHostTest.ts does not

G7 runs the shared suite on this host with a 1 ms poll, from 1.000 s on the test's clock, so H3's whole scene lives in
one second. Its late subscriber joins inside that second, after moves of the same second. Under the replay those moves
are reported to it, and H3 (v) ("its first change is one of its own probes") goes red. That is the trade the owner
says yes to, not a bug.

So `suiteHost` in `GitHubBuildHost.ci.test.ts` wraps `changes` as it already wraps `start` and `cancel`: before the
reader's stream starts, the test's clock moves to the next whole second (by 0 when it is on one already). H3 (v) then
checks what this host can tell: nothing from an earlier second reaches a late reader. G13 draws the join inside a
second. The suite stays the seam's, unedited, and the wrapper's comment names 2541.

```ts
// GitHubBuildHost.ci.test.ts, in suiteHost's BuildHost.of. A sketch.
// GitHub's times are whole seconds, so this host tells a change from before a join only to the second, and reports
// every run of the join's own second (ticket 2541, G13). The suite's readers join on a whole second, so H3 (v) checks
// what the host can tell.
changes: Stream.unwrap(
  Effect.as(
    Effect.flatMap(Clock.currentTimeMillis, (now) => TestClock.adjust(Duration.millis((1000 - (now % 1000)) % 1000))),
    inner.changes,
  ),
),
```

The writer checks one thing early: the wrapper's clock move runs in the reader's own fiber, so `subscribe`'s first
probe may start before it and be missed. That probe is then baseline, and `subscribe` starts another; H3 already takes
a missed first probe. If H1 or H3 goes red for another reason, stop and report: the wrapper must not change what the
suite checks.

## One value traced

The build `b` was started by the process before a restart and is running on GitHub. CI's new layer starts its reader.

1. The reader's stream starts at 12:00:00.400 by the host's clock: `joinedAt` is that, `joinSecond` is 12:00:00.000.
2. The first poll asks for the runs at once. GitHub answers 500 (or the answer is slow, and GitHub reads its runs at
   12:00:00.800). The poll waits; `joined` stays false.
3. At 12:00:00.700 `b`'s run ends `success`. GitHub writes `updated_at` = `2026-11-30T12:00:00Z`.
4. Next poll, 12:00:30.400, answers. `b`'s key is new to this reader. `b` was not started since the join (the old
   process started it), so `startedSince` is false. Today: `12:00:00 < 12:00:00.400`, baseline, never reported, and
   CI holds `b` running for ever. With this plan: `12:00:00` is not before `12:00:00.000`, so the host reads its jobs
   and reports `HostEnded(b)`. The span says `kalfa.ci.github.join_second: 1`.
5. CI's fiber folds: `b` is `Running`, so it appends `Ended` under `child("ended", b)` and runs the seating rounds.
6. Had `b` ended at 12:00:00.200 instead, before the join, and the old process already kept that ending: step 4
   reports it all the same, and in step 5 the fold says `b` is not running, so nothing is written.
7. Had `b` ended at 11:59:59.900: `11:59:59 < 12:00:00.000`, baseline, not reported, as today.

## Generators

New, in `GitHubBuildHost.test-support.ts`, one texture `joinSecondTexture`:

- **(y) Where the reader joins in its second:** exactly on a whole second (`.000`, the ticket's edge), and inside one
  at a drawn millisecond from 1 to 998. Every run checks both.
- **(z) When the build changes, against the join:** in the second before the join's (a drawn millisecond); in the
  join's own second before the join (a drawn millisecond from the second's start up to the join; on a `.000` join
  that is the join's own millisecond, before the stream starts); in the join's own second after the join, while the
  first poll fails (a drawn millisecond after the join, before the next second); in the next second. Every run checks
  all four. The two middle classes pass the `ours` check and `startedSince`'s check (the build is not started since
  the join) and reach the new comparison; the first and last bracket it.
- **(z2) Which build, and which change:** a build this host started before the join, and a run on CI's branch the host
  never started (a run from before a restart, added to the stand-in), each changing by an ending (`success` or
  `failure`, drawn verdicts) or from `queued` to running. Every run checks all four.
- **(z3) What the first poll meets:** a 500, a dropped connection, or a failed login over an outage, drawn (as
  `repeatTexture`'s `trouble`).

The shared suite's own generators (s) to (w) are reused unchanged for G7.

## Laws

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                  | Kind | Inputs               | Plant: the wrong product rule that turns it red                                                                                                                                                                                                                                                                                                                                                                                                                    | File                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------- |
| G13 the join's own second: a reader whose first poll fails is told, once and as it is now, a build changed in its join's second, before or after the join, and in the next second; it is told nothing of one changed in the second before; on a join exactly on a whole second this holds the same, with the join's own millisecond as the only time before it; the first poll's span counts the runs of the join's second. 100 runs | test | (y), (z), (z2), (z3) | compare `updated_at` with the join to the millisecond (today's code): (z) "after the join" red, and inside a second (z) "before the join" red; floor the instant 1 ms before the join, so a join on a whole second replays the second before: (y) `.000` with (z) "the second before" red; cut a second earlier (`joinSecond` minus 1 s): (z) "the second before" red; count every run reported, not only the join second's: (z) "the next second" red on the span | `kalfa/ci/src/github/GitHubBuildHost.changes.test.ts` |
| G7 amended: the shared suite on this host, its readers joining on a whole second; every law of it runs to its end                                                                                                                                                                                                                                                                                                                    | test | (s) to (w)           | cut a second earlier, so moves of the second before a whole-second join reach a late reader: H3 (v) red                                                                                                                                                                                                                                                                                                                                                            | `kalfa/ci/src/github/GitHubBuildHost.ci.test.ts`      |
| G3, G4, G6, G9, G12 unchanged and green                                                                                                                                                                                                                                                                                                                                                                                              | test | as today             | as today                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `kalfa/ci/src/github/GitHubBuildHost.changes.test.ts` |
| The README sentence                                                                                                                                                                                                                                                                                                                                                                                                                  | lint | none: prose          | none                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `kalfa/ci/README.md`                                  |

How G13 runs, so the writer need not guess. For each (y) × (z) × (z2), one fresh `world` (like G9's loop):

1. Before the scene: make `b` (start it with `startAs: "queued"` for the running change, `"in_progress"` for the
   ending; or `standIn.add` a run on `ciBranch(b)` for the never-started class), then `tick` so its run is old.
2. Move the test's clock to a base second `S` (a whole second well after the start), plus what (z) and (y) need.
3. "The second before": `standIn.move` at `S − 1 s + drawn`, then clock to the join. "Before the join": clock to
   `S + drawn` (drawn at most the join's millisecond), move, then clock to the join (by 0 at the join's own
   millisecond).
4. `standIn.fail(ListRuns, (z3))`, then `reader` (it returns once the failed first poll was sent).
5. "After the join": clock to `S + drawn` (after the join, inside `S`), then move. "The next second": clock to
   `S + 1 s + drawn`, then move.
6. `tick` three times, read what the reader saw of `b`.

Want: "the second before" gives nothing; the other three give exactly one change of `b`, `HostRunning` or `HostEnded`
with the drawn verdicts, as `Translate.hostBuild` says of the run then. The first answered poll's span
(`ci.github.list`, through `watching`'s tracer as G4 reads spans) has `kalfa.ci.github.join_second` 1 for the two
middle classes and 0 for the others.

No host-only law: the stand-in GitHub is the whole of what this needs, since the rule reads only `updated_at` and the
test's clock.

## Files

| File                                                  | What changes                                                                                                                                                                  | Product lines expected   |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `kalfa/ci/src/github/GitHubBuildHost.ts`              | `joinSecond`, the baseline compares with it, the span attribute, the comments and the module doc's sentence                                                                   | 5 to 8                   |
| `kalfa/ci/src/github/GitHubBuildHost.test-support.ts` | `joinSecondTexture`, (y) to (z3)                                                                                                                                              | 0 (about 20 test lines)  |
| `kalfa/ci/src/github/GitHubBuildHost.changes.test.ts` | G13                                                                                                                                                                           | 0 (about 120 test lines) |
| `kalfa/ci/src/github/GitHubBuildHost.ci.test.ts`      | `suiteHost` wraps `changes` to join on a whole second, with its comment                                                                                                       | 0 (about 10 test lines)  |
| `kalfa/ci/README.md`                                  | the "Changes" bullet: a reader is told every run GitHub changed in its join's own second, since GitHub's times are whole seconds; one it saw change before that second, never | 2 to 3 lines of prose    |

Not touched: `kalfa/ci/src/BuildHostTest.ts`, `kalfa/ci/src/BuildHost.ts`, `kalfa/ci/src/CI.ts`, `Translate.ts`
(2542 is there and stays its own ticket).

Checks: `pnpm format`, `pnpm lint`, the three github test files by path, then
`nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/ci`.

## Size

1. One slice, landing whole: the rule, its span count, G13, G7's wrapper and the README sentence. About 1 to 2 agent
   hours; the risk is G7's wrapper (see "Why G7 changes").

## New names

None for `kalfa/ci/GLOSSARY.md`: "the join's own second" is plain prose, and no caller sees a new word. The span
attribute `kalfa.ci.github.join_second` sits beside `kalfa.ci.github.runs` and `kalfa.ci.github.reported`.

## If the owner says no

Keep the code. G13 keeps its generators and draws the miss instead: "the join's second, before the join" gives nothing;
"after the join, while the first poll fails" gives nothing (the miss, now drawn and named); "the next second" gives one;
a `.000` join with a change in its own millisecond gives one (the equal resend the ticket names). Plant: floor the join
to its second: (z) "before the join" red. No span attribute, no G7 wrapper. The README and the `changes` comment say a
reader may miss a change of a build it did not start, in its join's own second, before its first poll answers. Size:
about 1 agent hour, 0 product lines but comments.

## What this cannot tell us

- Whether GitHub truncates or rounds to the second. The replay misses nothing either way (a change after the join is
  written no earlier than the join's second), and under rounding it repeats a little more. The miss option's window
  moves with it.
- How far the host's clock is from GitHub's. The rule compares the two. See Findings.
- Whether G7's wrapper changes nothing else H1 to H3 check: reasoned, not run.
- Whether the replay ever fires in real use: the span count says, once something reads it.
- Nothing here was type-checked or run.

## Open questions

1. Replay the join's own second (yes, 80%) or keep the miss (no)?

## Findings

- **The miss is wider than the ticket says.** The ticket names a failed first poll. The first poll that answers at
  once has the same window: `joinedAt` is read when the stream starts, and GitHub reads its runs when the request
  arrives, a round trip later. A change of a build not started since the join, in that gap and in the join's second,
  is baseline. Proof: `changes` in `GitHubBuildHost.ts` reads `DateTime.now` once, then calls `ListRuns`; the stand-in
  cannot draw this, since it answers with the clock still. The replay closes both; the miss option keeps both.
- **The ticket's "nobody today" holds only until a restart.** A new layer's reader is a late reader for every build
  the old process started: `startedSince` is false for them. A build that ends in the join's second after a restart is
  lost today. Nothing runs `@kalfa/ci/github` in use yet, and 2159's `list(since)` catch-up would likely cover it.
- **Clock skew, outside the ticket.** The host compares its own clock (`joinedAt`) with GitHub's (`updated_at`). If the
  host's clock runs ahead of GitHub's by d, a change in the first d after the join reads as before it, whatever this
  ticket picks. No ticket covers it. Proof: the comparison in `changes`; no margin is applied.
