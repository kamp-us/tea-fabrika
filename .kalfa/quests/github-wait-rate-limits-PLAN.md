# Plan: @kalfa/github waits out rate limits (ticket 1949)

This is the kalfa packages (`kalfa/`), today's tooling. It is not `next/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/1949, under https://github.com/kamp-us/tea-fabrika/issues/1753. Branch
`fabrikalfa/github-wait-rate-limits`. The pull request says `Closes #1949`. One pull request, two slices.

It builds on https://github.com/kamp-us/tea-fabrika/pull/2706 (`RateLimited` read from the reply, `internal/limit.ts`,
plan `.kalfa/quests/kalfa-github-rate-limited-PLAN.md`) and https://github.com/kamp-us/tea-fabrika/pull/2707 (auth-app's
two login retries, plan `.kalfa/quests/auth-app-retries-PLAN.md`). It does not touch `kalfa/github/src/Login.ts` or
`kalfa/github/src/internal/login.ts`, which https://github.com/kamp-us/tea-fabrika/pull/2725 is in.

**Said plainly first.** Today a rate limit fails the call with `RateLimited` at once. After this ticket the client waits
until the time GitHub gave, plus one second, and sends the same request again. It gives up and fails with `RateLimited`
only when the waiting would run past the new setting `github.longest-wait` (default `15 minutes`). The wait lives in one
shared helper in `internal/limit.ts`, which both the live client and the fake run: the live client around the service its
login gives, the fake around its own `send`. (Amended in fix round 1 of https://github.com/kamp-us/tea-fabrika/pull/2730:
the plan first put the live wait in the wire, under the login; see "Where the wait lives".) The `github.call` span shows the status code, the limit, and how many times and how long the call waited.

```ts
// The whole idea, a sketch. internal/limit.ts.
const MARGIN = Duration.seconds(1); // Octokit: "Add one second so we retry _after_ the reset time"

/** When to send again: one second past the time GitHub gave. */
export const wake = (held: GitHub.RateLimited): DateTime.Utc =>
  DateTime.addDuration(held.until, MARGIN);

/** Sends once, then again after each rate limit, while all the waiting stays within `longest`. */
export const sending = (
  operation: string,
  once: Effect.Effect<GitHub.Reply, GitHub.GitHubError>,
  longest: Duration.Duration,
) =>
  once.pipe(
    Effect.tap((reply) => noted(operation, reply)), // the status and the limit go on the span
    Effect.flatMap((reply) => pass(operation, reply)), // today's rule: a limit fails as RateLimited
    Effect.retry(waits(longest)), // wait until wake, while all the waiting stays within longest
  );

// As built (fix round 1): `sending(send, longest)` takes the whole send, `pass` included.
// GitHubLive.ts: { ...service, send: (request) => limit.sending(service.send(request), longest) }, around what logIn gives
// TestGitHub.ts: limit.sending(Effect.sync(() => found.reply(request)).pipe(Effect.flatMap(pass)), longest)
```

## Doubts, read first

- **The fake waits by default, as the live client does, 70%.** `GitHubTest.layer` takes a new option `longestWait`
  with the setting's default, 15 minutes, as `poll` already takes the setting's default. Why: the fake's job is to stand
  where the live Layer goes, and the brief asks that both behave the same. Cost: a caller's test that refuses with a 429
  now waits on `TestClock`, so it hangs (TestClock warns after a second) unless it moves the clock or passes
  `longestWait: "0 seconds"`. In this repo that is three lines in `kalfa/codehost`'s test-support, in this pull request.
  The other way: the fake defaults to `0 seconds` (never waits unless asked). That keeps every caller's test as it is,
  but then the fake and the live client differ by default. Flipping it costs one line and one law case.
- **The limit is on all waiting in one request, not on each wait, 75%.** The ticket says "a wait longer than
  `github.longest-wait` fails at once". This plan reads "the wait" as how long one request waits in all, from its first
  limit to its last resend. Why: a request that is limited again after each wait would otherwise loop for ever, each
  wait under the limit. GitHub warns that it may ban an integration that keeps sending while limited. Octokit leaves the
  count to the caller's handler (its README's example retries once). A total keeps the one setting and needs no count.
  A single wait past the limit still fails at once, with no sleep.

## How others do it

- **Octokit**, `@octokit/plugin-throttling` 11.0.5, `dist-src/index.js` lines 101-146 (read from the npm tarball for this
  plan). On 403 or 429 only. Secondary: wait `Number(retry-after) || 60` seconds. Primary: wait
  `max(ceil((reset * 1000 - Date.now()) / 1000) + 1, 0)` seconds, with the comment "Add one second so we retry _after_ the
  reset time", citing GitHub's docs. Whether to retry, and how many times, is the caller's `onRateLimit` and
  `onSecondaryRateLimit`; the README's example retries once (`if (retryCount < 1) return true`). Octokit also queues
  every request through Bottleneck, so many calls share one limiter.
- **GitHub's docs**, https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api, "Exceeding the rate
  limit" (as cited in the 2677 plan): primary, wait until `x-ratelimit-reset`; secondary, wait `retry-after` seconds,
  else until the reset when none remain, else at least one minute. "If you continue to make requests while rate limited,
  your integration may be banned."
- **Effect** 4.1.3 (`pnpm-lock.yaml`), `node_modules/effect/ai-docs/src/52_graphql/50_errors-and-retries.ts`: Effect's own
  GitHub example. A `Schedule` with `Schedule.setInputType<Error>()` and `Schedule.modifyDelay(({ input, now }) => ...)`
  that waits for `retryAfter`, else until `x-ratelimit-reset` minus `now`, else one minute, run with
  `Effect.retry(effect, { schedule, while, times })`. It says "don't retry with a plain backoff", and that a paged read
  retries inside each request, "because `Stream.retry` starts again from the first page". Read in the installed source:
  `Effect.retry` steps the schedule with each failure as its `input` and fails with the last one when the schedule is done
  (`dist/internal/schedule.js` lines 22-34); `Schedule.while` stops a schedule on its full metadata, delay included,
  before the sleep (`dist/Schedule.js` lines 947-958, exported as `while`); the metadata's `now`, `start` and `elapsed`
  come from `Clock` (`toStepWithMetadata`, lines 215-226), so a law runs on `TestClock`.
- **The repo's own way**: `.kalfa/patterns/effect-state-and-time.md` and `effect-reach-for-what-ships.md` (both written
  for `next/`, the rule fits): a retry is a named `Schedule` with `Effect.retry`, never a loop with `sleep`; time comes
  from `Clock`. `internal/login.ts` (2707) does its 401 resend with `Effect.repeat` and a named `Schedule`.
- **Elm and Erlang/OTP** have no HTTP rate-limit rule. The OTP idea that fits: the process that owns the connection holds
  the timer and resends; its caller sees only the final answer or the give-up. Here that is the service's `send`.

## What is settled, and what it decides here

Searched `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` for `rate.limit|ratelimited|retry-after|longest-wait|longest wait`
and `retries|backoff|Schedule|wait out`. Read every hit.

- **Decision 1797** (`.kalfa/decisions/1797-a-vendor-client-names-no-operation.md`): "rate-limit waits, retries ... is the
  same for every operation and sits behind the three calls." So the wait is in the client, not in each caller's service.
- **Decision 1981** (`.kalfa/decisions/1981-a-settings-value-is-plain-data.md`) and the ticket's second comment:
  `github.longest-wait` is text such as `"15 minutes"`, checked with `Schema.DurationFromString` when the file is read and
  decoded with the same schema where the package reads it. `github.poll-interval` is the model (`Settings.ts`).
- **The 2677 plan's calls that this ticket picks up**: `until` is GitHub's time with no margin, and "the margin belongs
  to the waiter, 1949" (its Findings 2); the span loses its status code on a limit (its Findings 1, and the ticket's
  third comment).
- **Is this a setting?** `longest-wait` is one, by the ticket. The one-second margin is not: it is Octokit's number for
  GitHub's rounding, not ours to tune, as the one-minute fallback in `limit.ts` already says of itself.
- `.kalfa/glossary/GLOSSARY-MAP.md:92`: GitHub is not a context, so `@kalfa/github` has no glossary.

## Where the wait lives, and why

Three places were possible. The plan chose the third; fix round 1 moved the live client's wait one step up (below).

1. **In each caller's service** (codehost and the rest): rejected by decision 1797. Every caller would write it again.
2. **In `call` and `pages`, around `github.send` in `GitHub.ts`'s `read`.** This needs the longest wait inside `call`,
   which knows only the `GitHub` service. So the service would gain a `longestWait` field, and every value of the
   service must carry it, which includes the two services `internal/login.ts` builds (`withToken`, `withApp`): that file
   is off limits. It also waits twice for one login: the installation's token ask is itself a `GitHub.call` under the
   outer call's `send`, so a limited token ask would wait its full budget, fail, and the outer `call` would wait again.
   And it would wait around any hand-made `GitHub` service a test builds.
3. **In the wire, at the one place each HTTP request is sent and read: where `limit.pass` runs today**, in
   `GitHubLive.ts`'s `send` and `TestGitHub.ts`'s `send`. Both call one helper, `limit.sending`, so the rule is written
   once and the two cannot drift, as `limit.pass` already does. The login sits above the wire, so each HTTP request,
   the token ask's included, waits once and never twice, and `internal/login.ts` is not touched. `pages` reads each page
   through `call`'s `read`, so a limited page waits and resends that page only, never the pages before it, as Effect's
   doc asks. Each request runs inside its `github.call` span, so the helper annotates that span. 85%.

**As built, after fix round 1.** The wire was wrong for one case: `asInstallation` in `internal/login.ts` fetches the token
once, so a resend from the wire reused a token that could expire during the wait (a token 50 minutes old, a reset 12
minutes out, a 401 after the wait). So the live wire's `send` is back to one exchange and `limit.pass`, and `GitHubLive.ts`
wraps the service `logIn` returns: `send: (request) => limit.sending(service.send(request), longest)`. Each resend runs the
login's send again, so auth-app hands a new token when the old one expired. A limited token ask during a call comes back as
`RateLimited` (`asLoginFailure` keeps the tag) and is waited out once, by the outer call, in its span. The cost: the Layer's
own login check at build (`GET /app` or the token ask) is below the wait, so a limit there fails the Layer with
`RateLimited` at once. The fake keeps its wait around its own `send`. `internal/login.ts` is still not touched.

## The shape

### `kalfa/github/src/Settings.ts` (new setting)

```ts
/**
 * A length of time from 0 up, as `15 minutes`: not negative, not `Infinity`.
 *
 * @category models
 */
export const LongestWait = Schema.String.check(
  Schema.makeFilter(
    (text: string) =>
      Option.exists(
        Schema.decodeUnknownOption(Schema.DurationFromString)(text),
        (length) => Duration.isFinite(length) && !Duration.isNegative(length),
      ) || "a length of time from 0 up, as 15 minutes",
  ),
).pipe(Schema.brand("@kalfa/github/LongestWait"));

/** `github.longest-wait`, how long one request may wait out GitHub's rate limits before it fails with RateLimited. */
export const longestWait = Setting.make("github.longest-wait", LongestWait).pipe(
  Setting.withDefault(LongestWait.make("15 minutes")),
  Setting.withDescription(
    "How long one request may wait out GitHub's rate limits before it fails with RateLimited: 15 minutes, or 0 seconds to never wait.",
  ),
);

export const all = [apiUrl, pollInterval, redirects, longestWait] as const;

export type Values = Pick<
  SettingGroup.Values<typeof all>,
  "apiUrl" | "pollInterval" | "redirects" | "longestWait"
>;
```

Calls, each one line:

- `0 seconds` is allowed and means "never wait": every limit fails at once, as today.
- A negative length and `Infinity` are refused. `Schema.DurationFromString` takes both (checked in the installed
  4.1.3: `"-5 seconds"` and `"Infinity"` decode). `Infinity` would let a request wait for ever.
- `Duration.isNegative`, `Duration.isFinite`, `Duration.sum`, `Duration.isLessThanOrEqualTo` and `DateTime.addDuration`
  are in 4.1.3's `Duration.d.ts` and `DateTime.d.ts` (checked for this plan).

### `kalfa/github/src/internal/limit.ts` (adds `wake`, `waits`, `sending`; `read` and `pass` stay)

A sketch. The names are the plan's; the builder checks each Effect API against 4.1.3.

```ts
// Octokit's margin, @octokit/plugin-throttling 11.0.5 dist-src/index.js:126: "Add one second so we retry _after_ the reset
// time". On every limit, not only the primary's: retry-after is whole seconds too, and one more second never sends early.
const MARGIN = Duration.seconds(1);

/** When to send again: one second past the time GitHub gave. */
export const wake = (held: GitHub.RateLimited): DateTime.Utc => DateTime.addDuration(held.until, MARGIN);

type Failure = GitHub.GitHubError | GitHub.RateLimited;

/**
 * The waits of one request: until each limit's `wake`, while the time from the first limit to the next send stays within
 * `longest`. Any failure that is not a limit, and a wait that would pass `longest`, ends it with no sleep.
 */
const waits = (longest: Duration.Duration) =>
  Schedule.forever.pipe(
    Schedule.setInputType<Failure>(),
    Schedule.modifyDelay(({ input, now }) =>
      Effect.succeed(
        Predicate.isTagged(input, "RateLimited")
          ? Duration.millis(Math.max(0, DateTime.toEpochMillis(wake(input)) - now))
          : Duration.zero,
      ),
    ),
    Schedule.while(
      ({ input, elapsed, duration }) =>
        Predicate.isTagged(input, "RateLimited") &&
        Duration.isLessThanOrEqualTo(Duration.sum(Duration.millis(elapsed), duration), longest),
    ),
    // Runs only for a wait that happens: `attempt` is how many so far.
    Schedule.tap(({ attempt, elapsed, duration }) =>
      Effect.annotateCurrentSpan({
        "kalfa.github.waits": attempt,
        "kalfa.github.waited": elapsed + Duration.toMillis(duration),
      }),
    ),
  );

/** What the span keeps of a limited reply: its status, the limit, until when, and the resource. */
const noted = (operation: string, reply: GitHub.Reply) => /* annotate http.response.status_code, kalfa.github.limit,
  kalfa.github.until (ISO text), kalfa.github.resource when there, for a reply `read` calls a limit; nothing otherwise */;

/** Sends once, and again after each rate limit GitHub names, while all the waiting stays within `longest`. */
export const sending = (
  operation: string,
  once: Effect.Effect<GitHub.Reply, GitHub.GitHubError>,
  longest: Duration.Duration,
): Effect.Effect<GitHub.Reply, Failure> =>
  once.pipe(
    Effect.tap((reply) => noted(operation, reply)),
    Effect.flatMap((reply) => pass(operation, reply)),
    Effect.retry(waits(longest)),
  );
```

What each part decides:

- **The margin is on every limit, 80%.** Octokit adds it to the primary wait only. `RateLimited` does not say which
  header `until` came from, and a wait one second longer never breaks GitHub's rule, where one second short can.
- **`until` stays GitHub's time.** The `RateLimited` a caller gets after giving up is the last one read, as `pass` made
  it, with no margin in it.
- **Only `RateLimited` waits.** A `GitHubError` (an `Unavailable`, a `ServerError` that `read` makes later, an
  `Undecodable` input) is never sent again here: the schedule's `while` ends it on the first failure.
- **Each try reads its own reply.** `once` is an Effect, so the live client makes a new HTTP request and the fake calls
  its answer again on each try (so a fake answer with a counter can answer "limited, then fine").
- **A write is sent again too, 85%.** A 403 or 429 rate limit means GitHub did not carry it out. Octokit resends writes
  the same way.
- **No shared limiter.** Two calls that are both limited each wait on their own. Octokit's Bottleneck queue is not
  copied (see "What this cannot tell us").
- **`waited`** is the time from the first limit to the planned resend, in milliseconds, from the schedule's own
  `elapsed` (the request time between waits is in it). It is "how long this request was held up", which is what the
  ticket's "the wait shows in the call's span" asks. The OpenTelemetry attribute `http.request.resend_count` is not
  used: it counts every resend for any reason, and the login's 401 resends are counted apart, in `kalfa.github.retries`.

### `kalfa/github/src/GitHubLive.ts` (`send`'s last lines)

```ts
const longest = Schema.decodeSync(Schema.DurationFromString)(options.settings.longestWait);
// ...inside send, after the token check, which stays outside the retry:
const once = exchange(client.execute(built)).pipe(
  Effect.mapError(unavailable),
  Effect.flatMap((response) =>
    response.text.pipe(
      Effect.mapError(unavailable),
      Effect.map((body) => ({ status: response.status, headers: response.headers, body })),
    ),
  ),
);

return yield * limit.sending(request.route, once, longest);
```

As built (fix round 1), `send` ends in `limit.pass` as before, and the wait wraps the service:
`return { ...service, send: (request) => limit.sending(service.send(request), longest) }`.

The header doc and `layer`'s doc gain one sentence each: a rate limit is waited out, and the call fails with
`RateLimited` only when the waiting would pass `github.longest-wait`.

### `kalfa/github/src/TestGitHub.ts` (`layer`'s options and `send`)

```ts
export const layer = (
  answers: ReadonlyArray<Answer>,
  options?: { readonly poll?: Duration.Input; readonly longestWait?: Duration.Input },
): Layer.Layer<GitHub.GitHub> => {
  const longest = Duration.fromInputUnsafe(options?.longestWait ?? LONGEST_WAIT); // "15 minutes", the setting's default

  return Layer.succeed(GitHub.GitHub, {
    send: (request) => {
      const found = answers.find((each) => each.route === request.route);

      return found === undefined
        ? Effect.die(`no fake answer covers ${request.route}: ...`)
        : limit.sending(
            request.route,
            Effect.sync(() => found.reply(request)),
            longest,
          );
    },
    poll: Duration.fromInputUnsafe(options?.poll ?? POLL),
  });
};
```

`refuse`'s and `layer`'s docs say: a reply GitHub would mark as a rate limit is waited out on the Clock, as the live
client does, and fails as `RateLimited` only past `longestWait` (15 minutes by default; `"0 seconds"` fails at once).
`Effect.sync` keeps today's behavior for an answer that throws (a page past the end): it dies, naming the route.

### `kalfa/github/src/GitHub.ts` (docs only)

- `RateLimited`: "No service waits or sends again" becomes: the live client and the fake wait until one second past
  `until` and send again, and fail with it only when the waiting would pass `github.longest-wait`; `until` is GitHub's
  time, with no margin.
- `GitHub` service: `send` waits out a rate limit when the service is the live client or the fake; a hand-made service
  need not.
- `call`: the span list gains `kalfa.github.waits` and `kalfa.github.waited`, there only when the request waited, and
  `http.response.status_code` is there for a rate-limited reply too.

No type changes in `GitHub.ts`: `RateLimited` keeps its fields, and the `GitHub` service keeps its shape.

## One value traced: a repository read after the core limit is spent

`github.longest-wait` is `15 minutes`. The clock reads 2026-11-30T12:00:00Z.

1. `GitHub.call(GetRepo, { params: { owner: "o", repo: "r" } })` opens the `github.call` span and calls `send`.
2. The live `send` checks the token, then runs `limit.sending("GET /repos/{owner}/{repo}", once, 15 minutes)`.
3. `once` gets 403 with `x-ratelimit-remaining: 0`, `x-ratelimit-reset` at 12:10:00Z, `x-ratelimit-resource: core`.
4. `noted` sets on the span `http.response.status_code: 403`, `kalfa.github.limit: "primary"`,
   `kalfa.github.until: "2026-11-30T12:10:00.000Z"`, `kalfa.github.resource: "core"`.
5. `pass` fails with `RateLimited { limit: "primary", until: 12:10:00Z, resource: "core" }`.
6. `Effect.retry` steps `waits`: `wake` is 12:10:01Z, the delay is 601 s, `elapsed` is 0, and 601 s is within 900 s.
   The tap sets `kalfa.github.waits: 1`, `kalfa.github.waited: 601000`. The fiber sleeps on the Clock.
7. At 12:10:01Z `once` runs again: a new request, the same path, query, headers and body. GitHub answers 200.
8. `send` gives the reply to `read`, which sets `http.response.status_code: 200` and decodes it. The call succeeds.

The same reply with the reset at 12:20:00Z: at step 6 the delay is 1201 s, past 900 s, so the schedule ends with no
sleep and the call fails at once with step 5's `RateLimited`. The span holds `http.response.status_code: 403` and the
limit, and no `kalfa.github.waits`.

A second limit: at step 7 GitHub answers 429 with no `retry-after` and no message. `until` is 12:11:01Z (one minute),
`wake` 12:11:02Z, the delay 61 s, and `elapsed` is 601 s: 662 s is within 900 s, so it waits again (`waits: 2`,
`waited: 662000`). A third limit at 12:11:02Z with a one-minute fallback would reach 723 s and wait; one with
`retry-after: 300` would reach 963 s and fail.

An installation login, as built (fix round 1): the outer call's `send` asks auth-app for a token, whose own `GitHub.call`
of the token route reaches the wire and fails with `RateLimited` at once. That failure comes back through the login as
`RateLimited`, and the outer call waits it out once, in its own span, then runs the login's send again: a new token ask,
then the request. At the Layer's build, the check's limit fails the Layer at once.

## What fact is lost if not recorded now

Nothing is stored: a wait is not a record. The span is the record, and this ticket adds what a waited call would
otherwise lose: the status of the limited reply, which limit, until when, for which resource, how many waits and how
long. No attribute holds a path, a query, a header value beyond these, or a token.

## Generators

Each class is a list of named cases built from drawn values, as `GitHubLive.test-support.ts` writes them
(`"s: ..."`), so every case is in every run. The draws: `now` (whole seconds, as `limitDraws`), `wait` (1 to 86 400 s),
`longest` (0 to 3 600 s, whole seconds, plus the setting's default), `marker` (`word`). Every single letter is taken in
this package's laws, so these ids are two letters.

- **(aa) a limit, then an answer.** Each `limits` case of 2677 (primary, secondary by text, by `retry-after`, a bare 429),
  with `until` drawn within `longest - 1 s`, then a 200 with a repository; then a 404 (`ClientError` after the wait), and
  an exchange that fails (`Unavailable` after the wait). A reset already past (`until = now`, wake one second out).
- **(ab) past the limit.** `wake - now` is `longest + 1 ms`, `longest + 1 s`, and an hour past; `until - now` is
  `longest - 500 ms` (only the margin pushes it past); `longest` is 0 with each (aa) limit.
- **(ac) the edge.** `wake - now` is exactly `longest`: it waits.
- **(ad) a chain.** Two limits then a 200, total within `longest`; two limits where the second wait alone fits but the
  total does not (fails with the second `RateLimited` after one wait); a primary then a secondary; three one-minute
  secondaries with `longest` at 3 minutes 3 seconds (all three wait) and at 3 minutes 2 seconds (the third fails).
- **(ae) not a limit, so no resend.** A 403 with no limit header, a 500, an exchange that fails, and a token that no
  header can carry (refused before the retry: zero requests).
- **(af) where the request comes from.** `call`; `pages` with the limit on page k of n (2 to 4), the pages before k not
  asked again; a POST with a payload, sent again with the same body; a route of `auth: "none"`; an installation login
  whose check at build (the token route) is limited, so the Layer fails at once with `RateLimited` (as built, fix round 1).
- **(ah) above the login (fix round 1).** An installation token 50 to 58 minutes old meets a primary limit 12 minutes out;
  an hour on, the token ask a call needs is limited.
- **(ag) the setting's texts.** Good: `15 minutes`, `0 seconds`, `90 seconds`, `1.5 minutes`, `1 hour`, and
  `<amount> <unit>` drawn as S1 draws poll-interval. Bad: `-5 seconds`, `Infinity`, `-Infinity`, `soon`, empty, `15`,
  `fifteen minutes`, and `marker`.

## Laws

Each runs on `TestClock` with `TestClock.setTime(now)`. A wait law forks the call, moves the clock with
`TestClock.adjust`, and counts what the stand-in (live) or the answer (fake) saw. The W laws run every case through the
live Layer on the stand-in `fetch` and through the fake, with the same settings, and compare the two.

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Kind | Inputs                                                           | Plant: the wrong rule that turns it red                                                                                                                                                                                                                                                                                                                                                                             | File                                      |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| W1, waits, then sends again: for each (aa) case, at `wake - 1 ms` one request was seen, at `wake` two; the second request equals the first (method, path, query, headers, body); the call's outcome is what the second reply gives; live and fake give equal outcomes and counts. 40 runs                                                                                                                                                                                                       | test | Effect Arbitrary: (aa), `now`, `wait`, `longest`, `marker`       | no margin: the second request comes at `until`, one second early, red; wait `retry-after` from the header, not `until`: the past-reset case resends at once, red; the retry only in `GitHubLive.ts`: the fake gives `RateLimited`, red; `Date.now()` for the delay: the clock moves nothing, red; build the request inside `once` from a new token check: no plant, the token check is outside `once` by the sketch | kalfa/github/src/GitHubLive.test.ts       |
| W2, past the limit fails at once: each (ab) case fails with the first reply's `RateLimited` (`operation`, `limit`, `until`, `resource` equal to what `pass` gives), one request, and the call ends without the clock moving                                                                                                                                                                                                                                                                     | test | Effect Arbitrary: (ab), `now`, `longest`                         | compare `until - now` (no margin) with `longest`: the `longest - 500 ms` case waits, red; sleep first, check after: the call does not end without the clock, red; put the margin into `until`: the `until` of the failure is a second late, red                                                                                                                                                                     | kalfa/github/src/GitHubLive.test.ts       |
| W3, the edge waits: (ac) waits and resends at exactly `wake`                                                                                                                                                                                                                                                                                                                                                                                                                                    | test | Effect Arbitrary: (ac), `now`, `longest`                         | `<` in place of `<=`: red                                                                                                                                                                                                                                                                                                                                                                                           | kalfa/github/src/GitHubLive.test.ts       |
| W4, the limit is on all the waiting: each (ad) case gives the waits and the outcome its row names                                                                                                                                                                                                                                                                                                                                                                                               | test | Effect Arbitrary: (ad), `now`, `marker`                          | the limit on each wait alone: "the second alone fits" waits, red; `times: 1`: the two-waits cases fail after one, red; `elapsed` left out of the check: the three-minute cases wait three times at 3 m 2 s, red                                                                                                                                                                                                     | kalfa/github/src/GitHubLive.test.ts       |
| W5, nothing else is resent: each (ae) case gives the failure it gave before this ticket and the request count it gave (one, or zero for the bad token)                                                                                                                                                                                                                                                                                                                                          | test | Effect Arbitrary: (ae), `marker`                                 | `Effect.retry` with no `while` on the tag: the 500 and the failed exchange are resent, red; the token check inside `once`: still zero requests, no red, so no plant claims it                                                                                                                                                                                                                                       | kalfa/github/src/GitHubLive.test.ts       |
| W6, the span: for a call that waited, the `github.call` span has `kalfa.github.waits` (the count), `kalfa.github.waited` (ms), `http.response.status_code` of the last reply; for a call that gave up, the limited reply's status code and `kalfa.github.limit`, `kalfa.github.until`, `kalfa.github.resource` (when sent) and no `waits`; for a call that never met a limit, none of the `kalfa.github` wait keys. No span holds the path, the query or the token (H4's check, on these spans) | test | Effect Arbitrary: (aa), (ab), and a plain 200                    | the status set only in `read`: the given-up case has no status, red; `waits: 0` on every call: the plain case has it, red; `noted` sets the path: H4's check red                                                                                                                                                                                                                                                    | kalfa/github/src/GitHubLive.test.ts       |
| W7, where it waits: each (af) case resends only the limited request; `pages` gives all n pages, and pages 1 to k - 1 were asked once each; the POST's second body equals its first; the installation Layer's check at build does not wait: one ask, and the Layer fails with the token route's `RateLimited`                                                                                                                                                                                    | test | Effect Arbitrary: (af), the drawn ids of `Login.test-support.ts` | `Stream.retry` on `pages` in place of the wire: pages before k asked twice, red; the wait around `call` in `GitHub.ts`: the pages are not waited, red; the wait in the wire, under the login: the check at build waits, red                                                                                                                                                                                         | kalfa/github/src/GitHubLive.test.ts       |
| W8 (fix round 1), the wait is above the login: (a) a token that expires during the wait is replaced, and the resend carries the new one; (b) a limited token ask during a call waits once, in the call's span, then a new ask and the request succeed                                                                                                                                                                                                                                           | test | Effect Arbitrary: (ah), the drawn ids of `Login.test-support.ts` | the wait in the wire, under the login: (a) one token ask, red; (b) the wait in the token route's span, red                                                                                                                                                                                                                                                                                                          | kalfa/github/src/GitHubLive.test.ts       |
| S1 (extended), the setting: `longestWait` is `github.longest-wait`, defaults to `15 minutes`, has a description, takes each (ag) good text and refuses each bad one with a message that holds no part of the text; S2: the group's defaults hold it                                                                                                                                                                                                                                             | test | Effect Arbitrary: (ag), as S1 draws                              | PollInterval's check (parses only): `-5 seconds` and `Infinity` pass, red; the text in the message: `marker` shows, red; left out of `all`: S2 red                                                                                                                                                                                                                                                                  | kalfa/github/src/Settings.test.ts         |
| T19 (extended), the type: `GitHubLive.layer` takes `longestWait` only as a `LongestWait`; a plain text does not compile; `Values` has the four keys                                                                                                                                                                                                                                                                                                                                             | type | none: types                                                      | `Values` without `longestWait`: the shape check red; `longestWait: string`: the plain-text line compiles, red                                                                                                                                                                                                                                                                                                       | kalfa/github/src/GitHubLive.types.test.ts |
| T13 (extended), the fake's options: `GitHubTest.layer(answers, { longestWait: "0 seconds" })` compiles and is a `Layer<GitHub>`                                                                                                                                                                                                                                                                                                                                                                 | type | none: types                                                      | the option left out: red                                                                                                                                                                                                                                                                                                                                                                                            | kalfa/github/src/TestGitHub.types.test.ts |

**Lint, type or test?** The wait reads values at run time, so W1 to W7 and S1 are tests. The setting's shape at the
Layer is a type law. No shape of code needs a new lint rule.

**Existing laws that change, and why they keep their meaning.** H12 to H15 and F3 say "a limit is read from the reply
and fails as `RateLimited`". They keep that meaning with `longestWait: "0 seconds"`: `liveSettings` in
`GitHubLive.test-support.ts` gets a `longestWait` option, default `"0 seconds"`, and F3's fake gets the same option. The
integration file uses `liveSettings({})`, so I1 and I2 still skip at once on a spent limit and never wait in CI.
`kalfa/codehost`'s `CodeHostGitHub.test-support.ts` builds the fake at three places that meet limits (the `replying`
helpers at lines 517-520 and 932-935, and the comment cell at line 857): each passes `{ longestWait: "0 seconds" }`, so
its classes still say "a limit the client gave up on is `HostUnavailable`". `Pages.test.ts`'s `RateLimited` case uses
its own service and does not change.

**Why no stand-in is short:** none is. The stand-in `fetch` of `GitHubLive.test.ts` answers each request from a script,
so a scripted "limited, then fine" proves the wait without the network. No law needs a host.

## Files

| File                                                     | Owner | Product lines expected | Change                                                                                                                                                                                       |
| -------------------------------------------------------- | ----- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| kalfa/github/src/Settings.ts                             | build | 25                     | `LongestWait`, `longestWait`, `all`, `Values`                                                                                                                                                |
| kalfa/github/src/internal/limit.ts                       | build | 45                     | `MARGIN`, `wake`, `waits`, `noted`, `sending`                                                                                                                                                |
| kalfa/github/src/GitHubLive.ts                           | build | 8                      | decode the setting; `send` ends in `limit.sending`; two doc sentences                                                                                                                        |
| kalfa/github/src/TestGitHub.ts                           | build | 8                      | `longestWait` option; `send` ends in `limit.sending`; docs                                                                                                                                   |
| kalfa/github/src/GitHub.ts                               | build | 0 (12 doc)             | `RateLimited`, `GitHub` and `call` docs                                                                                                                                                      |
| kalfa/github/README.md                                   | build | 0 (20 prose)           | "Errors": the `RateLimited` bullet loses "Nothing waits or sends again" and says how it waits; "The span": the new keys; "Call the real GitHub": the setting; "Test a caller": `longestWait` |
| kalfa/github/src/GitHubLive.test-support.ts              | laws  | 0 (120 test)           | classes (aa) to (af); `liveSettings` takes `longestWait`                                                                                                                                     |
| kalfa/github/src/GitHubLive.test.ts                      | laws  | 0 (300 test)           | W1 to W7; F3's fake gets `longestWait: "0 seconds"`                                                                                                                                          |
| kalfa/github/src/Settings.test.ts                        | laws  | 0 (40 test)            | S1 and S2 for `longestWait`, class (ag)                                                                                                                                                      |
| kalfa/github/src/GitHubLive.types.test.ts                | laws  | 0 (8 test)             | T19's settings and shape                                                                                                                                                                     |
| kalfa/github/src/TestGitHub.types.test.ts                | laws  | 0 (3 test)             | T13's option                                                                                                                                                                                 |
| kalfa/codehost/src/github/CodeHostGitHub.test-support.ts | laws  | 0 (3 test)             | three fakes pass `longestWait: "0 seconds"`                                                                                                                                                  |

`kalfa/github/src/Login.ts` and `kalfa/github/src/internal/login.ts` are not in the diff. https://github.com/kamp-us/tea-fabrika/pull/2725
also adds to `kalfa/github/README.md` (24 lines, its own section as of today), so a merge there is text only.

## Size

1. **The setting.** `Settings.ts`, S1 and S2, T19, the README's settings bullet. Lands whole: nothing reads the value
   yet, and every existing law passes with the new key in `liveSettings` and the types test. About 1 agent hour.
2. **The wait.** `limit.ts`, `GitHubLive.ts`, `TestGitHub.ts`, the `GitHub.ts` docs, the rest of the README, W1 to W7,
   T13, `liveSettings`' default, F3's option, and the three codehost lines. Lands whole and only whole: the fake starts
   waiting in the same commit that tells codehost's tests not to. About 3 agent hours.

## New names

No glossary entry: GitHub is not a context (`.kalfa/glossary/GLOSSARY-MAP.md:92`), and `wake`, `waits`, `noted` and
`sending` are internal. For the README and the docs, one caller's word:

- **longest wait**: how long one request may wait out GitHub's rate limits, in all, before it fails with
  `RateLimited`. _Avoid_: timeout (that is how long one request may take), max retries, backoff (nothing backs off: the
  wait is GitHub's own time).

## Validation

`pnpm format`, `pnpm lint`, then `nice -n 15 pnpm exec vitest run kalfa/github/src/GitHubLive.test.ts
kalfa/github/src/Settings.test.ts kalfa/github/src/TestGitHub.test.ts kalfa/codehost/src/github/CodeHostGitHub.test.ts`,
then `nice -n 15 pnpm exec turbo run test typecheck --affected` and `pnpm check`. The integration file runs in CI only.

## What this cannot tell us

- Whether GitHub's reset time and our clock agree. The wait is `until` minus our `now`; a clock that runs behind
  GitHub's by more than the one-second margin resends early and is limited again (and then waits again, within the
  budget). auth-app's clock-skew fix reads GitHub's `date` header for JWTs only; this plan does not use it for waits.
- Whether many calls limited at once pile on GitHub when they all wake. Each call waits on its own; Octokit's shared
  queue (Bottleneck) is not copied. With the same `until`, all wake at the same second.
- Whether 15 minutes is the right default: it is the ticket's number. GitHub's primary window is one hour, so a spent
  primary limit near the start of its hour still fails at once.
- No law can make GitHub spend a limit on demand, so the waits are proven on the stand-in and the fake, not on GitHub.

## Open questions

None for the owner. Two calls for the lead, at the top: the fake waits by default (70%), and the limit is on all of one
request's waiting (75%).

## Findings

1. **`github.poll-interval` takes a negative length and `Infinity`.** `PollInterval` in `kalfa/github/src/Settings.ts`
   checks only that `Schema.DurationFromString` parses the text, and in effect 4.1.3 `"-5 seconds"` and `"Infinity"` both
   parse (checked by hand for this plan). A watch that polls every -5 seconds asks GitHub as fast as it can. Not fixed
   here; `LongestWait`'s check is the one to copy.
2. **The 2677 plan's Findings 1 and 2** (the span's status code, Octokit's extra second) are closed by this ticket.
