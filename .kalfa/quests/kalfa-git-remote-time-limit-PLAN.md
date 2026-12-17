Approved by the lead agent, builds ticket 2375, a fetch has its own required limits.remote; body 1fe6d606c7fb
Plancheck-Version: 3

# Plan: @kalfa/git, a call that reaches a remote has its own time limit (ticket 2375)

This is the kalfa packages (`kalfa/`), the `@kalfa/git` package, new work. It is not today's frozen version and not
`next/`. The ticket is https://github.com/kamp-us/tea-fabrika/issues/2375, part of
https://github.com/kamp-us/tea-fabrika/issues/1938, so the pull request says `Closes #2375` and `Refs #1938`. One pull
request, from main.

```ts
// The whole idea, a sketch. Today every call, fetch included, is cut at limits.time ("10 seconds" in the README).
// After: fetch is cut at limits.remote; every other call keeps limits.time.
export const make = (raw: Raw, settings: Settings.Settings): Repository["Service"] => {
  const limitedBy =
    (after: Duration.Duration) =>
    <A, E, R>(call: Effect.Effect<A, E, R>) =>
      Effect.timeoutOrElse(call, {
        duration: after,
        orElse: () => Effect.fail(new TimedOut({ after })),
      });
  const limited = limitedBy(Settings.timeLimit(settings)); // every local call, as today
  const remoteLimited = limitedBy(Settings.remoteLimit(settings)); // fetch now, push later
  // ...
  // fetch: remoteLimited(remoteUrl, slot.ask, raw.fetch), then uninterruptible(stow), as today
};
```

```toml
[limits]
time = "10 seconds"
remote = "10 minutes" # new, required, no default
kill = "5 seconds"
```

## Doubts, read first

- **A limit on the whole call, not a stall limit: 85%.** The ticket asks for a whole-call limit, and that is the
  smallest change that stops a good first fetch being cut at 10 seconds. The industry's usual answer for a big transfer
  is a stall limit as well: git's own `http.lowSpeedLimit` with `http.lowSpeedTime` ends a transfer that moves too few
  bytes for too long, and curl has `--speed-limit` with `--speed-time` beside `--max-time`. A whole-call limit still
  has to be sized for the biggest fetch an app expects. What would change this: an app whose fetch sizes vary so much
  that no one number fits. Then a stall limit is a second, later ticket. It is not in this plan.
- **The slot's answer counts against `limits.remote`, not `limits.time`: 90%.** Today one limit covers `remoteUrl`, the
  slot's `ask` and the adapter's read, so a slow filler still ends (the comment in `make.fetch` says so). The whole
  fetch is "a call that reaches a remote", so the whole of it moves under the new limit. Splitting it (the URL and the
  slot under `limits.time`, the transfer under `limits.remote`) would add two `TimedOut` causes to one call for no
  caller's gain.

## Records read

- `AGENTS.md`, `next/AGENTS.md` (not this package's rules, but read), and in `kalfa/git/`: `README.md` (Fetch and
  Settings sections), `GLOSSARY.md` (Fetch, Stow), `src/Settings.ts`, `src/Repository.ts` (`TimedOut`, `Fetched`,
  `Raw`, `make`, `make.fetch`), `src/ProcessRepository.ts` (`layer`, its own `open` time limit, the fetch folder),
  `src/MemoryRepository.ts` (`layer` calls `make`), and these laws: G5 in `Values.test.ts`, T5 in
  `Values.types.test.ts`, `limitsArb` in `History.test-support.ts`, `settings` in `Repository.test-support.ts`, F14,
  F19 and F20 in `ProcessFetch.test.ts`, F18 in `FetchStow.test.ts`, F21 in `Fetch.test-support.ts`, and P3, P3k and
  P3g in `ProcessRepository.test.ts`.
- The ticket, https://github.com/kamp-us/tea-fabrika/issues/2375, and how fetch's limit works today:
  https://github.com/kamp-us/tea-fabrika/pull/2365 (fetch, F14's bound) and
  https://github.com/kamp-us/tea-fabrika/pull/2386 (the stow runs outside the limit).
- Earlier plans: `.kalfa/quests/kalfa-git-kill-wait-PLAN.md` (how `limits.kill` became a required setting with no
  default, its `killWait` decode that names the key, and laws P3g, G5 and T5, which this plan copies in shape),
  `.kalfa/quests/kalfa-git-fetch-cut-short-PLAN.md` and `.kalfa/quests/kalfa-git-fetch-credential-PLAN.md` (slice 2's
  outline, for the file overlap below).
- Settled search: `rg -il` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns` and `.kalfa/runbooks` for
  "time limit", "timeout", "remote limit" and "kill wait". Hits: decision 0071 (a wait with a time limit is a setting),
  decision 0065 (a process's own timers), and `.kalfa/patterns/effect-state-and-time.md` ("a limit is a
  `Context.Reference` with a default"). That pattern does not apply here: this package's rule, in `Settings.ts`'s header
  and the README, is that every limit is a required setting with no default, and the kill-wait plan kept that rule at
  the lead's signing. Nothing settled says a remote call shares the local limit.
- Installed versions from the lockfile: `effect` 4.1.3 (patched), `@effect/vitest` 4.1.3, `vitest` 5.0.5. The calls
  used, `Effect.timeoutOrElse({ duration, orElse })`, `Schema.DurationFromString` and `Schema.decodeUnknownSync`, are
  already used in this package against that version.

## How others do it

- **Erlang/OTP:** `gen_server:call/3` takes a timeout per call (default 5000 ms), and a caller passes a longer one for a
  call it knows is slow. `httpc:request/4` takes `timeout` for the whole request and `connect_timeout` apart from it.
  So a call that leaves the machine gets its own number. (From memory, not fetched.)
- **git:** `git fetch` has no whole-call time limit at all. Its HTTP transport has `http.lowSpeedLimit` and
  `http.lowSpeedTime`, a stall limit (https://git-scm.com/docs/git-config, the `http.*` keys; not fetched for this
  plan). JGit's `--timeout` is per transport too. (From memory.)
- **curl and Go:** curl splits `--connect-timeout` from `--max-time`; Go's `http.Client.Timeout` covers one whole
  exchange and is set per client, apart from any local deadline. (From memory, not fetched.)
- **Effect:** `Effect.timeoutOrElse` around the call, the tool `make` already uses. Nothing new.
- **Elm:** `Http.request` takes a `timeout : Maybe Float` per request, so a slow request names its own. (From memory.)

All of them give a remote call its own number, apart from local work. That is this plan's shape.

## The shape

```ts
// kalfa/git/src/Settings.ts, a sketch.
export const Limits = Schema.Struct({
  commits: Count,
  refs: Count,
  bytes: Count,
  files: Count,
  diff: Count,
  blob: Count,
  time: TimeText,
  // The longest one call that reaches a remote may take: fetch now, push later. Required, as the others are.
  remote: TimeText,
  kill: TimeText,
});

/**
 * The remote limit as a length of time, decoded from its text. It decodes inside a `{ limits: { remote } }` shape, as
 * `killWait` does, so a missing or bad value fails with an error that names `limits.remote`.
 */
export const remoteLimit = (settings: Settings): Duration.Duration =>
  Schema.decodeUnknownSync(
    Schema.Struct({ limits: Schema.Struct({ remote: Schema.DurationFromString }) }),
  )(settings).limits.remote;
```

```ts
// kalfa/git/src/Repository.ts, a sketch of make. Both limits are decoded once, at the top, so a hand-built settings
// value with no remote, or a remote that is no duration, throws when an adapter's layer calls make, naming limits.remote.
const limitedBy =
  (after: Duration.Duration) =>
  <A, E, R>(call: Effect.Effect<A, E, R>): Effect.Effect<A, E | TimedOut, R> =>
    Effect.timeoutOrElse(call, {
      duration: after,
      orElse: () => Effect.fail(new TimedOut({ after })),
    });
const limited = limitedBy(Settings.timeLimit(settings));
const remoteLimited = limitedBy(Settings.remoteLimit(settings));

// make.fetch: the one change is `limited(` becoming `remoteLimited(` around remoteUrl, slot.ask and raw.fetch.
// The stow stays outside any limit, with interrupts held off, as https://github.com/kamp-us/tea-fabrika/pull/2386 left it.
```

`TimedOut` keeps its one field, `after`. A fetch that runs out of time fails `TimedOut { after: <limits.remote> }`, and
any other call `TimedOut { after: <limits.time> }`. Its doc becomes "A call took longer than its time limit:
`limits.remote` for a call that reaches a remote, `limits.time` for every other call. `after` is that limit." A second
field naming which limit (as `TooMany` has `limit`) was weighed: a caller already knows which call it made, so no, 85%.

`ProcessRepository.ts` does not change. Its own `open` (`git version`, `rev-parse --git-dir` at layer build) is local and
keeps `limits.time`. The fetch folder's removal stays bounded by `limits.kill`. No adapter changes: the limit lives only
in `make`, which both adapters call.

The types this gives (`exactOptionalPropertyTypes` is on in the repo's base tsconfig):

| Way the value is typed                                | `limits.remote` is                                            |
| ----------------------------------------------------- | ------------------------------------------------------------- |
| `Settings.Settings`, the decoded `Type`               | `string`, required                                            |
| `typeof Settings.Settings.Encoded`, what an app gives | `string`, required; a missing key or `undefined` does not fit |
| `Settings.remoteLimit`'s answer                       | `Duration.Duration`                                           |

A value an app builds by hand and never decodes can hold `remote: "ten"` or, cast, no `remote`. The type cannot stop
that, so the run-time guard is the decode at the top of `make`. Law L2 holds it.

Text that changes with the code:

- `Settings.ts`: the `Limits` doc gains `remote` ("the longest one call that reaches a remote may take: `fetch`"), and
  `time`'s sentence loses "except that a fetch's stow is never cut", which moves to `remote`. The header names
  `remoteLimit` beside `timeLimit`.
- `Repository.ts`: `TimedOut`'s doc (above); the service doc's `fetch` paragraph says "a few renames past
  `limits.remote` at most"; `make`'s doc says it stops a call at `limits.time` and a fetch at `limits.remote`.
- `README.md`: the Settings example gains `remote = "10 minutes"`, and its text says what `remote` is. The Fetch
  section's "Git" bullet says "The remote limit covers the call up to the stow" and "A call ends within `limits.remote`
  plus two `limits.kill` waits plus the stow".
- `GLOSSARY.md`: no change. Stow's "No time limit and no interrupt cuts it" stays true.

## One value traced through

1. An app gives `{ limits: { ..., time: "10 seconds", remote: "10 minutes", kill: "5 seconds" }, committer }`.
2. `Schema.decodeUnknownSync(Settings.Settings)` keeps `remote: "10 minutes"` as given.
3. `ProcessRepository.layer` runs `git version` under 10 seconds, then calls `make`, which decodes both limits:
   `limited` holds 10 seconds and `remoteLimited` holds 10 minutes.
4. `repo.readRefs(under)` runs under `limited`. A `for-each-ref` that hangs is cut at 10 seconds:
   `TimedOut { after: 10 seconds }`.
5. `repo.fetch({ remote, under })` runs `remoteUrl`, the slot's `ask` and the transfer under `remoteLimited`. A first
   fetch of a big repository that takes 4 minutes answers. Before this change it failed `TimedOut` at 10 seconds.
6. A transfer that hangs is cut at 10 minutes: `TimedOut { after: 10 minutes }`. A git that ignores the first signal is
   killed 5 seconds later, and the folder's removal waits at most 5 seconds more, so the call ends by 10 minutes 10
   seconds, as F14 says.
7. A transfer that answers at 9 minutes 59 seconds goes on to the stow, which no limit cuts, and the call answers the
   refs a few renames later.

## Generators

For L1 (each run draws a base `t` of 1 to 1800 seconds and a gap `g` of 1 to 1800 seconds, and runs both orders):

- (a) the remote limit above the time limit: `time = t`, `remote = t + g`.
- (b) the remote limit below the time limit: `remote = t`, `time = t + g`.
- (c) the calls `make` composes from several raw calls under one limit of their own: `rangePatchId`, `readText` and
  `rebase`, beside the calls that wrap one raw call.
- (d) a fetch that hangs in `remoteUrl`.
- (e) a fetch that hangs in the slot's `ask`: a `Credentials` layer whose filler never answers.
- (f) a fetch that hangs in the adapter's read (`raw.fetch`).

For L2:

- (g) a `Settings.Settings` value built by hand and cast, with no `remote` key.
- (h) one with `remote: "ten"`.

For F14, which draws `remote` where it drew `time`:

- (i) a time limit below the remote limit: `time = "1 second"` against a drawn `remote` of 2 to 3600 seconds.
- (j) a time limit above the remote limit: `time = remote + 1 hour`.

For G5:

- (k) a `remote` that passes `Schema.String` and fails the duration check: every entry of `NOT_A_TIME`, and the
  negative of a drawn good one.

## Laws

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Kind                                                          | Generator                                                                 | Plant                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Test file                                                            |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| L1, the two limits: on `Repository.make` over a stand-in `Raw` whose every call is `Effect.never`, with `settings({ time, remote })` for (a) and for (b). Each local call (`readCommit`, `readRefs`, `walk`, `mergeBases`, `isAncestor`, `patchId`, `rangePatchId`, `readFile`, `readText`, `diff`, `editTree`, `writeCommit`, `moveRef`, `mergeTrees`, `rebase`), given inputs that pass `make`'s own checks, is forked detached: after `TestClock.adjust(time - 1 ms)` it has not ended; after 1 ms more it has failed `TimedOut` whose `after` equals `limits.time`. `fetch`, hung at (d), (e) and (f) in turn: after `adjust(remote - 1 ms)` it has not ended; after 1 ms more it has failed `TimedOut` whose `after` equals `limits.remote`, and the stow never ran. The law counts every call and every hold it reached. 50 runs, seed 119120 | test (`it.effect.prop`, `TestClock`)                          | Effect Arbitrary: Arbitrary.all                                           | keep `limited` (time) on `fetch`: ends at `time`, (a) and (b) red; `Duration.min(time, remote)` on fetch: (a) red; `Duration.max(time, remote)`: (b) red; give every call `remoteLimited`: each local call red in (a) and (b); give `rebase` (or `rangePatchId`) `remoteLimited`: (c) red; run `remoteUrl` under `limited` and only `raw.fetch` under `remoteLimited`: (d) red in both orders; ask the slot outside any limit: (e) never ends, the law's own guard reds it and it never hangs; fail fetch with `TimedOut { after: time }`: (f) red on the `after` check | kalfa/git/src/TimeLimits.test.ts                                     |
| L2, the guard: a `Settings.Settings` value built by hand and never decoded, (g) with no `remote` (cast) and (h) with `remote: "ten"`: `Repository.make(raw, bad)` throws an error whose text names `limits.remote`, and building the memory adapter's `layer` with it dies with the same text. A good value builds both                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | test (`it.effect`)                                            | scenario: `settings()` spread by hand, `remote` removed or set to `"ten"` | (g) catch the decode in `make` and fall back to `limits.time`: make builds with no `remote`, red; (h) decode the bare text (`Schema.decodeUnknownSync(Schema.DurationFromString)(settings.limits.remote)`): the error does not name `limits.remote`, red; decode `remote` lazily inside `fetch`: make builds, red at both                                                                                                                                                                                                                                               | kalfa/git/src/TimeLimits.test.ts                                     |
| G5, the settings, now with `remote`: every drawn limit set decodes with a drawn `remote` and keeps it as given; with `remote` left out it is refused; each bad `remote` (k) is refused; the other eight keys are each still refused when missing; `{ limits: {} }` and no `limits` are still refused. 100 runs, seed 119120                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | test (`it.prop`), `limitsArb` gains `remote: durationTextArb` | Effect Arbitrary: limitsArb                                               | give `remote` a default (`Schema.withDecodingDefaultKey`): a missing `remote` decodes, red; (k) declare `remote` as plain `Schema.String`: `"ten"` decodes, red; leave `remote` out of `Limits`: the drawn `remote` is not kept, red                                                                                                                                                                                                                                                                                                                                    | kalfa/git/src/Values.test.ts                                         |
| T6, the types of `remote`: `Settings.Settings["limits"]["remote"]` is exactly `string` and required (a decoded value without it does not compile); the encoded form requires it too, and `remote: undefined` there does not compile; `Settings.remoteLimit` answers `Duration.Duration`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | type (`expectTypeOf` and `@ts-expect-error`)                  | type                                                                      | declare it `Schema.optionalKey(TimeText)`: the first `@ts-expect-error` goes unused, red; give it `withDecodingDefaultKey`: the encoded one goes unused, red; declare it `Schema.DurationFromString`: the decoded type is no `string`, red                                                                                                                                                                                                                                                                                                                              | kalfa/git/src/Values.types.test.ts                                   |
| F14, its bound follows the new setting: the law draws `remote` (2 to 3600 seconds) where it drew `time`, with the kill wait below it as now, and sets `time` by (i) and by (j) in turn. In both TimedOut endings, after `adjust(remote - 1 ms)` the call has not ended; then it ends within `limits.remote` plus two `limits.kill` waits and the stow, as today. Its title and messages say `limits.remote`. Every other ending and removal is checked as today. 50 runs, seed 119120                                                                                                                                                                                                                                                                                                                                                               | test (`it.effect.prop`, `TestClock`)                          | Effect Arbitrary: Arbitrary.all                                           | fetch keeps `limited` (time): (i) the call has ended 1 ms before `remote`, red; (j) it has not ended by `remote` plus the waits, red; F14's own plants stay as written                                                                                                                                                                                                                                                                                                                                                                                                  | kalfa/git/src/ProcessFetch.test.ts                                   |
| F18, F19, F20 and F21 keep their laws and set `remote` where they set `time`, so the limit their clock moves by is the one fetch keeps. No assertion changes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | test (as today)                                               | Effect Arbitrary: Arbitrary.all                                           | their own plants stay as written; with `time` left in place, F18's and F19's "the limit fires in the read" holds go red once fetch moves to `remoteLimited`, which is how the tests step shows the key move is needed                                                                                                                                                                                                                                                                                                                                                   | kalfa/git/src/FetchStow.test.ts, kalfa/git/src/Fetch.test-support.ts |

Lint, type or test? L1, L2, G5 and F14 are behavior, so tests. T6 is a shape the compiler checks, so type. No law is a
lint rule: "fetch takes the remote limit" is one call site in one file, which L1 holds better than a source scan.

The test helper `settings()` in `Repository.test-support.ts` gains `remote?: string`, default `"10 minutes"`. The default
differs from `time`'s `"10 seconds"` on purpose: a fetch law that moves the clock by the wrong limit then fails loudly
instead of passing by luck. It is exported through `/test`, so an outside adapter's laws get the same default.

No law is host-only. Nothing here needs a real git, a real signal or launchd: L1 and L2 run on a stand-in `Raw`, F14 on
the stand-in spawner. No `.integration.` file changes; the real-git suite calls F21 from `Fetch.test-support.ts`, so it
takes the key move with no edit of its own and runs in CI.

## Files

| File                                              | Change                                                                                       | Owner | Product lines expected |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------- | ----- | ---------------------- |
| kalfa/git/src/Settings.ts                         | `Limits` gains `remote`, required; `remoteLimit`; doc comments                               | build | 14                     |
| kalfa/git/src/Repository.ts                       | `make`: `limitedBy`, `remoteLimited`, fetch takes it; docs of `TimedOut`, `fetch` and `make` | build | 10                     |
| kalfa/git/README.md                               | Settings example and text; Fetch section's two sentences on the limit                        | build | docs                   |
| kalfa/git/src/TimeLimits.test.ts                  | new: L1 and L2                                                                               | tests | tests                  |
| kalfa/git/src/Values.test.ts                      | G5 gains `remote`                                                                            | tests | tests                  |
| kalfa/git/src/Values.types.test.ts                | T6                                                                                           | tests | tests                  |
| kalfa/git/src/History.test-support.ts             | `limitsArb` gains `remote`                                                                   | tests | tests                  |
| kalfa/git/src/Repository.test-support.ts          | `settings()` gains `remote`, default `"10 minutes"`                                          | tests | tests                  |
| kalfa/git/src/ProcessFetch.test.ts                | F14 draws `remote`, (i) and (j); F19 and F20 set `remote`                                    | tests | tests                  |
| kalfa/git/src/FetchStow.test.ts                   | F18 sets `remote`                                                                            | tests | tests                  |
| kalfa/git/src/Fetch.test-support.ts               | F21 sets `remote`                                                                            | tests | tests                  |
| .kalfa/quests/kalfa-git-remote-time-limit-PLAN.md | this plan                                                                                    | lead  | docs                   |

No glossary change: `remote` is a setting key, as `kill` was, not a new domain word, and "Remote" is already in
`kalfa/git/GLOSSARY.md`. No new package, so no lockfile change and no new layer rule. `ProcessRepository.ts` and
`MemoryRepository.ts` do not change.

## Who lands first

The plan for slice 2 of https://github.com/kamp-us/tea-fabrika/issues/1938 (the credential reaches git) starts in
parallel on `fabrikalfa/kalfa-git-fetch-credential-2`. That branch did not exist on the remote when this plan was
written, so this list is from slice 2's outline in `.kalfa/quests/kalfa-git-fetch-credential-PLAN.md`, which names the
transfer's environment, the URL rule and the scrub of `FetchFailed.stderr`.

| Shared file                                            | This plan                                                            | Slice 2, likely                                                  |
| ------------------------------------------------------ | -------------------------------------------------------------------- | ---------------------------------------------------------------- |
| kalfa/git/src/Settings.ts, kalfa/git/src/Repository.ts | `Limits`, `remoteLimit`; `make`'s limit lines and three doc comments | unlikely: the credential is handed in `raw.fetch`, not in `make` |
| kalfa/git/README.md                                    | Settings section; two sentences of the Fetch "Git" bullet            | the Fetch section (askpass, `http://` to loopback)               |
| kalfa/git/src/ProcessFetch.test.ts                     | F14, F19 and F20's settings lines                                    | new laws on the transfer's env and the scrub                     |
| kalfa/git/src/Fetch.test-support.ts                    | F21's settings line                                                  | maybe new carrier laws                                           |
| kalfa/git/src/Repository.test-support.ts               | `settings()` gains a key                                             | only if slice 2 adds a limit                                     |
| everything else here                                   | this plan's alone                                                    | not named in slice 2's outline                                   |

Slice 2 changes `ProcessRepository.ts` and `Remote.ts`; this plan changes neither. The overlaps are a few lines each,
in different hunks. This plan is smaller and touches fewer shared lines, so either order works; if this lands first,
slice 2's new fetch laws set `remote` from the start. 75% that the overlap is small enough to resolve by hand in a few
minutes; what would change it is slice 2 rewriting F14 or the README's Fetch bullet whole.

## Existing tools

- `Settings.remoteLimit`, a new function in `kalfa/git/src/Settings.ts`: searched `kalfa/git/src` for a decode of
  duration text and found `timeLimit` (bare decode, reads `time`) and `killWait` (decode inside a shape, names
  `limits.kill`). `remoteLimit` is `killWait`'s twin for `remote`. A shared `durationAt(key)` was weighed: three
  one-line functions read plainer than one that takes a key, and each error must name its own key, so no, 80%.
- `limitedBy`, a new function inside `make` in `kalfa/git/src/Repository.ts`: searched `Repository.ts` and the package
  for a timeout wrapper and found only `make`'s own `limited`. `limitedBy` is `limited` with its duration as a
  parameter, so `limited` and `remoteLimited` are both made from it. Effect has no "timeout failing with my error"
  beyond `Effect.timeoutOrElse`, which it uses.
- The duration check: the existing `TimeText` in `Settings.ts`, reused as it is.
- L1's clock and stand-in: `settle` and the stand-in `Raw` in `FetchStow.test.ts`, and `TestClock` from
  `effect/testing`. L1's file defines its own `settle` the same way (it is local in each file today) and an all-`never`
  `Raw`.

## Is this a setting?

- The remote limit: yes, this pull request, required with no default like every other Git limit.
- A stall limit for transfers: not in this plan (see the doubt at the top).
- Push's limit: push is not built. When it is, it takes `remoteLimited`, so no new setting.

## New names

- `limits.remote`: the ticket's own name. Named for the place the call reaches, beside `time` and `kill` in `[limits]`.
  `transfer` and `network` were weighed; `remote` is git's word for the other side (https://git-scm.com/docs/git-remote).
- `Settings.remoteLimit`: decodes it, named as `timeLimit` is.
- `limitedBy`, `remoteLimited`: local names inside `make`, named after the existing `limited`.

## Validation

- tests step: each law file alone, `nice -n 15 pnpm exec vitest run kalfa/git/src/TimeLimits.test.ts`, then
  `Values.test.ts`, `Values.types.test.ts`, `ProcessFetch.test.ts`, `FetchStow.test.ts` and `Fetch.test.ts` the same
  way, each red for the reason its row says before the build. Each plant by hand, undone.
- build step: the same files green, then `pnpm format` and `pnpm lint`.
- The lead runs `--changed origin/main` and `pnpm typecheck` once, outside the box; the real-git suite runs in CI.

## Size

1. Slice 1, a remote call has its own limit: 24 lines of product code (Settings.ts 14, Repository.ts 10), the README's
   Settings and Fetch text, and about 230 lines of laws (L1 130, L2 40, G5 8, T6 20, F14 20, the key moves 10). 85%
   sure of the size.

Steps: tests (Sonnet), build (Sonnet), one review (Opus), and one likely send-back, priced at about $8 a step on list
prices for a change this small.

Estimate: 4 steps, $32

## What this cannot tell us

- That 10 minutes, or any number, fits a real first fetch. The README's example is a guess; the app sizes it.
- That a real transfer is cut at `limits.remote`. L1 and F14 run on stand-ins; the real-git suite times out a hung
  fetch only through F21's holds, which move the clock and run no real network.
- Whether a stall limit is needed. Nothing here measures how real fetches stall.

## Calls taken

- `limits.remote` is required, with no default, like every other Git limit: 95%. The ticket says so, and the package's
  rule is the same.
- The whole fetch, the slot's answer included, is under `limits.remote`: 90% (the doubt at the top).
- A whole-call limit, no stall limit now: 85% (the doubt at the top).
- `TimedOut` gets no field naming which limit: 85%.
- The guard is the decode at the top of `make`, which every adapter's layer calls, not a decode in each adapter: 90%.
  One place, and a bad value fails at build.
- L1 and L2 go in a new `TimeLimits.test.ts` on `make` over a stand-in `Raw`, not in `ProcessRepository.test.ts`: 80%.
  The limit lives in `make`, so a stand-in `Raw` proves it for every adapter at once; P3 already holds that the process
  adapter's local calls are cut at `limits.time`.
- The test helper's `remote` default differs from `time`'s: 80%. It makes a fetch law that moves the clock by the wrong
  limit fail loudly.
- README example `remote = "10 minutes"`: 70%. It is example text, not a default; any value an app gives works.

## Open questions

None.

## Findings

1. `Settings.timeLimit` (`kalfa/git/src/Settings.ts`, lines 70 to 71) decodes the bare text,
   `Schema.decodeSync(Schema.DurationFromString)(settings.limits.time)`, so a hand-built settings value with no `time`
   throws an error that does not name `limits.time`, unlike `killWait` (and `remoteLimit` after this plan). It is
   outside this ticket. A one-line fix in the same shape as `killWait`, with a P3g-style law; a ticket if the lead
   wants it.
