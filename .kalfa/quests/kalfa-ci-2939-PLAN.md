# Plan: @kalfa/ci/github, a late reader joins on GitHub's clock, not the host's (ticket 2939)

This is the kalfa packages (`kalfa/`): `@kalfa/ci`'s entry point `@kalfa/ci/github`. It is not `next/` and not today's
frozen app. Ticket: https://github.com/kamp-us/tea-fabrika/issues/2939, part of
https://github.com/kamp-us/tea-fabrika/issues/1756, found in 2541's plan
([`kalfa-ci-2541-PLAN.md`](./kalfa-ci-2541-PLAN.md), Findings, "Clock skew").

## The call, read first

**Read the join time off GitHub's own `date` header, not a look-back margin (85%).** The first poll that answers
already carries GitHub's clock in its `date` header. The reader's join, on GitHub's clock, is that date less how long
the host waited since it joined (measured on the monotonic clock, so it is a length, not a reading of the host's
wall clock). Then `updated_at` and the join are on one clock, whatever the host's clock says.

```ts
// sketch: the whole idea
const joinOnGitHub = (date: DateTime.Utc, waited: Duration.Duration): DateTime.Utc =>
  DateTime.subtractDuration(date, waited);
// first poll: joinSecond = startOf(joinOnGitHub(date, waited), "second"), or startOf(joinedAt) when no date reads
```

Why this and not the margin:

|                    | `date` header (pick)                                                                                       | look-back margin `m`                                                                                                   |
| ------------------ | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Skew it covers     | any size, either way                                                                                       | only up to `m`; past it, the same silent miss                                                                          |
| What it replays    | at most one more second than today, and only when the first answer comes later in its second than the join | every run changed in the `m` before the join, on every join                                                            |
| A number to source | none                                                                                                       | `m` needs a source; none exists for "how wrong is a host's clock" (a tool's default is not a source, design reference) |
| A setting?         | no: nothing to choose                                                                                      | yes, `ci.github.*`, and 2804 is reworking settings now                                                                 |
| H3 (v) on G7       | holds with a one-second gap before the join                                                                | G7's late reader must join `m` after the suite's last move                                                             |
| Data               | records the measured skew on every poll that answers (record wide)                                         | records nothing about the clocks                                                                                       |

Why not higher: the replay widens by up to one second plus the network's one-way time. That is the cost of a
whole-second `date`, and 2541 already ruled a replay harmless (CI takes it as a no-op). The 15% is that the owner might
want no change to the replay window at all; then nothing short of an exact clock does it, so the answer would still be
this rule, with G13's limit written down.

**Not a question for the owner.** 2541 settled the rule: every change after the join is told, a repeat is fine, a
loss is not (`BuildHost.changes`, "Every change after the reader joined"; 2541's plan, the replay). Both options only
pick how the code keeps that rule. The margin breaks it past `m`; the date header keeps it for any skew. The owner
could not pick the margin without walking back "every change after the reader joined". No number is left to choose.

**How the date reaches `changes` (70%, mine to decide).** `GitHub.call` gives only the decoded body
(`kalfa/github/src/GitHub.ts`, `run`, `.value`). The poll's one `ListRuns` call goes through a thin `GitHub` service
that wraps the host's own `github.send` and keeps the `date` header and the monotonic time of the reply that answered.
It stays inside `@kalfa/ci/github`, changes no other package, and reads the reply at the exchange itself, which is the
right place to stamp the receive time. The other way, a new `@kalfa/github` call that returns the reply's date beside
its value, is cleaner once a second reader needs GitHub's time (`list(since)`, see Findings; 2159's catch-up). Not
now: one user, and it would grow another package's surface and laws for one call. The 30%: a reviewer may call the
wrapper a hidden side channel; if so, move it to `@kalfa/github` as its own ticket.

**The monotonic clock for the wait (75%).** Effect 4.1.3's `Clock.monotonicTimeNanos` is "monotonic time for measuring
elapsed" (`node_modules/effect/src/Clock.ts`, header), and Erlang/OTP says the same of `erlang:monotonic_time`. A wall
clock stepped back by NTP between the join and the answer would move the join later and bring the miss back. No law
draws a wall step (see "What this cannot tell us").

## How others do it

- **@octokit/auth-app 8.3.1** reads the reply's `date` header and signs again on GitHub's clock when GitHub refuses a JWT
  for its time (`dist-src/hook.js`, lines 31-40, read in `node_modules/.pnpm/@octokit+auth-app@8.3.1`). Our own client
  does the same for logins (`kalfa/github/src/internal/login.ts`, `skewOf`; ADR 2655). So "GitHub's clock is its
  `date` header" is already this repo's way.
- **HTTP.** RFC 9110 section 6.6.1: an origin server with a clock must send `Date`, in IMF-fixdate, to the whole
  second (https://www.rfc-editor.org/rfc/rfc9110#section-6.6.1, from memory, not fetched). Effect's `DateTime.make`
  reads that text (checked: `DateTime.make("Sun, 06 Nov 1994 08:49:37 GMT")` is `Some`).
- **Cristian's algorithm (1989), NTP.** A client sets its idea of the server's time from a reply's timestamp, bounded
  by the round trip. We take the safe end of that bound: the date was stamped no later than we got it, so
  `date - waited` is never after the true join on GitHub's clock (from memory).
- **AWS SDKs** correct request signing for clock skew from the response's `Date` header (the JavaScript SDK's
  `correctClockSkew`, from memory, not fetched).
- **Kubernetes** avoids the question: a watch resumes from the list's server-issued `resourceVersion`, never a client
  time (https://kubernetes.io/docs/reference/using-api/api-concepts/#efficient-detection-of-changes, from memory).
  GitHub's runs API has no such cursor, so a server time is the nearest we get.
- **Erlang/OTP** "Time and Time Correction" (ERTS user's guide): measure lengths of time on monotonic time, never on
  system time, which can jump (from memory).
- **Elm**: the join on GitHub's clock is a pure function of the reply's date and the wait; it is one expression in
  `changes`, as 2541 kept its rule.

No helper exists or is needed: `DateTime.make`, `DateTime.subtractDuration`, `DateTime.startOf`, `Clock.monotonicTimeNanos`
and `Duration.nanos` (Effect 4.1.3, the lockfile's) do every step.

## Searched first

- `rg -il "clock skew|skew|date header|clock.*ahead|joinedAt|join time"` over `.kalfa/decisions`, `.kalfa/glossary`,
  `.kalfa/patterns`, `.kalfa/runbooks`, `kalfa/ci/GLOSSARY.md`, `kalfa/github/README.md`: hits in ADR 2655 (auth-app
  rebuilds clock skew; we use it) and `kalfa/github/README.md` ("Clock skew", the JWT resend; `kalfa.github.skew` on
  `github.call`). Both read. Nothing settles the poll's join clock.
- 2541's plan, read whole for its replay ruling and Findings. 2937's and 2804's plans and diffs on their branches,
  read for clashes (below).

## Other lanes in @kalfa/ci

- **2937** (https://github.com/kamp-us/tea-fabrika/pull/2983): edits `kalfa/ci/README.md` (lines 104-117, the seam
  table) and `kalfa/ci/src/github/GitHubBuildHost.ci.test.ts` (G7's plant comment and a `progress` member, lines
  77-99). This plan edits the same two files in other places: README's "Changes" bullet and span table (lines
  128-136, 171), and the ci test's `suiteHost` (lines 37-62). Separate hunks; whichever lands second rebases. Its law
  is H5 and its classes (al) to (an).
- **2804** (https://github.com/kamp-us/tea-fabrika/pull/2990): edits `kalfa/ci/src/Settings.ts` and the README's
  settings parts. This plan adds no setting and touches neither.
- **Law name.** On `origin/main` the highest `@kalfa/ci` law is G14 (`git grep` over `kalfa/ci` and the ci plans; G15
  and G16 exist only in `kalfa/transport`, another suite). The new law is **G15**. Classes (ad) to (ak) and (at) are
  taken on main, (al) to (an) by 2937, so the new ones are **(ao) to (as)**.

## The shape

`GitHubBuildHost.ts`, inside `changes` (sketch):

```ts
const changes: Stream.Stream<HostBuild, HostError> = Stream.unwrap(
  Effect.map(Effect.all([DateTime.now, Clock.monotonicTimeNanos]), ([joinedAt, joinedTick]) => {
    // joinedAt stays: `startedSince` compares it with `asked`, both on the host's clock.
    let joined = false;
    let joinSecond = DateTime.startOf(joinedAt, "second"); // until the first answer says GitHub's time
    // ... runKeys, reported, deletes as today

    const poll = Effect.fn("ci.github.list")(
      function* () {
        // ... deletes as today
        let answer:
          | { readonly date: Option.Option<DateTime.Utc>; readonly tick: bigint }
          | undefined;
        const dating = GitHub.GitHub.of({
          send: (request) =>
            Effect.tap(github.send(request), (reply) =>
              Effect.map(Clock.monotonicTimeNanos, (tick) => {
                answer = {
                  date: Option.flatMap(
                    Option.fromUndefinedOr(reply.headers["date"]),
                    DateTime.make,
                  ),
                  tick,
                };
              }),
            ),
          poll: github.poll,
        });
        const { workflow_runs } = yield* GitHub.call(Routes.ListRuns, {
          params: runs,
          query: { event: PUSH, per_page: settings.pageSize },
        }).pipe(Effect.provideService(GitHub.GitHub, dating));

        const date = answer === undefined ? Option.none() : answer.date;
        if (Option.isSome(date) && answer !== undefined) {
          // GitHub's date less our wall clock now: a lower bound of the skew, for the span only.
          yield* Effect.annotateCurrentSpan(
            "kalfa.ci.github.skew",
            DateTime.toEpochMillis(date.value) - DateTime.toEpochMillis(yield* DateTime.now),
          );
        }
        const since = joined
          ? joinSecond
          : Option.match(date, {
              onNone: () => DateTime.startOf(joinedAt, "second"),
              onSome: (at) =>
                DateTime.startOf(
                  DateTime.subtractDuration(at, Duration.nanos(answer!.tick - joinedTick)),
                  "second",
                ),
            });
        // ... the loop as today, comparing with `since` where it compares with `joinSecond`
        // and on success: joined = true; joinSecond = since
      } /* catch as today */,
    );
    // ...
  }),
);
```

- The `!` above is sketch shorthand; the build narrows `answer` without it.
- Only the first poll that answers sets the join. A failed poll moves nothing, as today ("Only a poll that read
  everything moves the reader's state"), so a poll that failed after its `ListRuns` answered sets nothing either.
- `startedSince` does not change: it compares `asked.at` with `joinedAt`, both read on the host's clock.
- The skew goes on **every** poll that answered with a readable date, not only the first: record wide, so drift over
  a long reader shows. It is a whole number of ms, GitHub's date minus the host's wall clock just after the reply, so
  it is the true skew less up to one second (the date's truncation) and less the reply's network time.
- No date, or one that does not read: the join stays on the host's clock, today's rule, and the span has no skew.
  Real GitHub always sends one, so this is for proxies and hand-made services. It does not fail the reader.
- The module doc (lines 1-11) and the comment at lines 293-296 say the join is read on GitHub's clock.

**README** (`kalfa/ci/README.md`, the "Changes" bullet): one sentence, "The reader's join is read on GitHub's clock:
the first answer's `date` less the time since the join, so a host whose clock is off misses nothing; it may also be
told the second before its join's." Span table: `ci.github.list` adds `kalfa.ci.github.skew` (ms GitHub's date is
ahead of the host's clock, on each poll that answered with one).

### G7's wrapper

G7 runs the shared H3 (v), "a late subscriber sees no change from before it joined", on this host, and 2541 made its
readers join on a whole second. With the date rule, if the suite's probes move the clock (1 ms each) before the
reader's first poll answers, the join moves back into the second before, and a move from that second would be told:
H3 (v) red. So `suiteHost`'s `changes` moves the clock to the next whole second **strictly after now, plus one more
second**: `TestClock.adjust(2000 - (now % 1000))`. Then every earlier move is at least one whole second before the
join's second, and nothing the date rule may replay. Its doc comment says why.

### The stand-in's clock (the ticket's "a stand-in clock offset first")

`GitHubBuildHost.test-support.ts`, `StandInOptions`:

```ts
/** GitHub's clock minus the host's, in ms: every time the stand-in stamps and every `date` it sends is this far off the test's clock. 0 by default. */
readonly skew?: number
/** `sent`: each reply carries `date`, GitHub's clock to the whole second, as IMF-fixdate. `none`: no `date`. `unreadable`: a `date` that is not a time. */
readonly dates?: "sent" | "none" | "unreadable"
```

- `stamp` (line 526) adds `skew`. Times a law passes to `add` stay as given: a law that adds a run gives GitHub's time.
- `reply` (line 200) adds `date: new Date(Math.floor((now + skew) / 1000) * 1000).toUTCString()` for `sent`, at the
  time the stand-in answers. The default is `sent` with `skew` 0, so every law runs the new rule.
- With `skew` 0 and a first answer at the join's own millisecond, the date rule gives exactly today's join second
  (`date - waited = floor(join)`), so G3, G4, G6, G9, G12, G13 and G14 stay green unchanged; their readers' first
  answers come at the join's instant or whole 10-second ticks after it. The build runs them to confirm.

## One value traced

The host's clock runs 3 s ahead of GitHub's. A reader joins at host time 103.400 (GitHub's 100.400); a run of a build
this host did not start since the join ends at GitHub's 100.450.

1. Today: `joinSecond` = 103. The run's `updated_at` is `100`. `100 < 103`, not `startedSince`, so it is baseline. The
   ending is never told. CI holds the build running and its slot taken.
2. New: the first `ListRuns` is stamped by GitHub at 100.460, so `date` = `100` (whole second). The host gets it 120 ms
   after it joined, on the monotonic clock.
3. Join on GitHub's clock: `100 - 0.120` = 99.880; its second is `99`.
4. `100 >= 99`, so the run is read (`read` lists its jobs) and `HostEnded` is told once. CI keeps `Ended`.
5. A run that changed in second 99 is told too: a replay, a no-op in CI (2541). Second 98 and before: baseline.
6. The span of that poll has `kalfa.ci.github.skew` = `100.000 - 103.520` = -3520 ms (true -3000; the 520 is the
   truncation and the wait, always on the safe side).

## Generators

All in `GitHubBuildHost.test-support.ts`, as `skewTexture`.

- **(ao) skew**: GitHub's clock minus the host's, ms, from four bands picked evenly: 0; inside a second (±1 to ±999);
  seconds (±1000 to ±59 999, with ±1000 itself drawn); hours (±1 h to ±6 h). Both signs in every band.
- **(ap) where the change lands**, on GitHub's clock against the true join (the host's join plus the skew): just after
  (1 to 999 ms after); in the next whole second; two or more whole seconds before the join's own second (2 to 30 s
  before it).
- **(aq) the first poll**: answers at once, or meets one of G13's troubles (500, dropped connection, failed login over
  an outage) and answers one poll later, so the host waited a whole poll. The change of (ap) "just after" and "next
  second" lands while it waits.
- **(ar) the date**: `sent`, `none` or `unreadable`.
- **(as) the join's millisecond** in its host second, 0 to 999, and which run: one this host never started, ending or
  from queued to running (G13's `WHICHS` rows with `started: false`).

## Laws

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Kind | Inputs                       | Plant (product rule that turns it red)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | File                                                  |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| G15 GitHub's clock: on a stand-in whose clock is off the host's by any amount, either way, a late reader is told once, as it is now, every change GitHub made after the reader joined, whether its first poll answered at once or after a failure; it is never told a change GitHub dated two or more whole seconds before the join's own second; with no `date`, or one that does not read, it keeps reading, joins on its own clock and puts no skew on its spans; each poll that answered with a `date` has `kalfa.ci.github.skew`, at most the true skew and above it less one second. 100 runs | test | (ao), (ap), (aq), (ar), (as) | (1) keep today's join on the host's clock: (ao) host ahead by 1 s or more with (ap) "just after", red. (2) take the first answer's `date` as the join without taking off the wait: (aq) after a failure with (ap) "just after", red. (3) add the wait instead of taking it off, or flip the skew's sign: (ao) seconds or hours with (ap) "just after", red. (4) take a fixed margin more off the join (the margin option, `m` of 5 s): (ap) "two or more seconds before", red. (5) fail or die on a missing date: (ar) `none`, red. (6) put the skew only on the first poll, or as host minus GitHub: red on the span. | `kalfa/ci/src/github/GitHubBuildHost.changes.test.ts` |
| G7 (changed wrapper, same law)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | test | the shared suite's           | the date rule with today's wrapper (join on the next whole second only): H3 (v) can go red when a probe moved the clock before the first answer. Kept as a wrapper change, not a new plant.                                                                                                                                                                                                                                                                                                                                                                                                                            | `kalfa/ci/src/github/GitHubBuildHost.ci.test.ts`      |

Notes on G15:

- Type or lint cannot see a clock; this is a test over generated inputs.
- "Every change after the join" is checked with (ap) "just after" and "next second"; "never two or more seconds
  before" with (ap) "before". The second just before the join's second is left unchecked on purpose: the rule may
  replay it, and 2541 ruled that harmless. Asserting either way would pin the truncation.
- (ao) "inside a second" is what reaches the truncation: a skew that is not whole seconds is where a rule that rounds
  the skew (auth-app rounds to whole seconds for a JWT) would land on the wrong second. Plant (1) does not need it;
  it is there so the law reaches the fractional case at all.
- With (ar) `none` or `unreadable` the law draws (ao) as 0 only: with no date and a real skew the miss is back by
  design, and the law asserts only that the reader keeps reading and is told the "next second" change.
- The span check reads G13's way, with the `watching` tracer from `CI.test-support.ts`.

## Files

| File                                                  | What changes                                                                                                                                               | Product lines expected |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `kalfa/ci/src/github/GitHubBuildHost.ts`              | join on GitHub's clock at the first answer; `dating` wrapper on the poll's `ListRuns`; `kalfa.ci.github.skew`; module doc and the comment at lines 293-296 | ~25                    |
| `kalfa/ci/README.md`                                  | "Changes" bullet: one sentence; span table: the skew attribute                                                                                             | 0 (prose)              |
| `kalfa/ci/src/github/GitHubBuildHost.test-support.ts` | `skew` and `dates` options; `stamp` and `reply` read them; `skewTexture` (ao) to (as); header comment names (ao) to (as) and G15                           | 0 (~45 test)           |
| `kalfa/ci/src/github/GitHubBuildHost.changes.test.ts` | G15; header comment names it                                                                                                                               | 0 (~130 test)          |
| `kalfa/ci/src/github/GitHubBuildHost.ci.test.ts`      | `suiteHost`'s join: one clear second before it; its doc comment                                                                                            | 0 (~4 test)            |

No new export, no setting, no other package. `kalfa/ci/GLOSSARY.md` gets nothing: a caller of `changes` still sees
"every change after the reader joined"; which clock the host reads is the host's business. The span attribute is in
the README's table.

## Size

1. **The stand-in's clock.** `skew` and `dates` on the stand-in, the `date` header on every reply, the texture. No
   product change; every existing law stays green with `skew` 0 and dates sent. Lands whole.
2. **The join on GitHub's clock.** G15 (red first on today's code, by plant (1)), then the product change, G7's
   wrapper, README. Lands whole.

About two agent hours for both; one pull request.

## If the lead overturns the pick

The margin instead: in `changes`, baseline only runs with `updated_at < joinSecond - m`; `m` a new `ci.github.*`
setting (wait for 2804 to land first). G15 then asserts "after the join is told" only for (ao) up to `m`, and plant (4)
is gone. G7's wrapper needs a gap of `m` plus one second. A source for `m` is still owed.

## What this cannot tell us

- A wall-clock step between the join and the first answer: the stand-in has one clock for both sides, so no law draws
  it. The monotonic choice rests on Effect's and OTP's docs, not a red test.
- Whether GitHub truncates or rounds its `date` and `updated_at`. Truncation is reasoned safe. Rounding is safe too if
  both are made the same way (the date can then run up to 0.5 s ahead, and `updated_at` rounds up with it), but that
  is reasoning about GitHub, not a check.
- G13's title says a reader is told nothing of the second before its join's. That holds in G13's scenes because their
  first answers land at the join's millisecond within its second; in general the date rule may replay that second.
  G15 states the general bound. G13's text is left as is, since its scenes still prove it.
- How big real skew is on the machines that will run this: the span says, once something reads it.
- Nothing here was type-checked or run.

## Open questions

None for the owner. For the lead, one call to confirm or overturn:

1. Date header, not margin (85%)? Wrapper in the host, not a new `@kalfa/github` call (70%)?

## Findings

- **`list(since)` has the same clock mix.** It filters `updated_at >= since` (`GitHubBuildHost.ts`, lines 243-245) with
  `since` from the caller's clock. A caller whose clock runs ahead misses changes made just before `since`. The
  `created` look-back (line 238) does not help: it widens which runs are fetched, not the filter. Nothing calls
  `list` with a clock time yet; 2159's catch-up will. Not ticketed. If 2159 reads GitHub's time, that is the moment to
  move the date into `@kalfa/github`.
- **A rate limit's wait mixes clocks too.** `changes` waits from the host's `DateTime.now` until `error.until`
  (`GitHubBuildHost.ts`, lines 399-403), and `@kalfa/github` documents `until` as "GitHub's time, with no margin"
  (`kalfa/github/src/GitHub.ts`, line 333-336; `internal/limit.ts` reads it against `Clock`). A host behind GitHub by
  d waits d too long; one ahead asks again too early and meets the limit again. Not a lost change, only a slow or
  wasted poll. Not ticketed.
