# Plan: @kalfa/github fails with RateLimited, read from GitHub's headers (ticket 2677)

This is the kalfa packages (`kalfa/`), today's tooling. It is not `next/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2677, found while planning
https://github.com/kamp-us/tea-fabrika/issues/1969. The pull request says `Closes #2677`. One pull request, two slices.

```ts
// The whole idea, a sketch. GitHub answers 403 with x-ratelimit-remaining: 0. Today that is a ClientError and the reset
// time is lost. After this ticket the GitHub service itself fails:
GitHub.call(GetRepo, { params: { owner: "o", repo: "r" } });
// Effect fails with RateLimited {
//   operation: "GET /repos/{owner}/{repo}",
//   limit: "primary",
//   until: DateTime.Utc from x-ratelimit-reset,
//   resource: "core",                          // from x-ratelimit-resource, there only when GitHub sent it
// }
// The client does not wait and does not send again. Waiting is ticket 1949's.
// @kalfa/codehost/github stops reading GitHub's message text: RateLimited -> HostUnavailable, every ClientError -> HostRefused.
```

## Doubts, read first

- **A bare 429 is a rate limit, 80%.** Octokit's rule lets a 429 with no limit header and no "secondary rate" message
  fall through as a plain error. This plan makes every 429 a `RateLimited` (`secondary`, one minute), because RFC 6585
  defines 429 as "Too Many Requests", GitHub's docs only send 429 for rate limits, Effect's `HttpClient.isTransientResponse`
  counts every 429, and `@kalfa/codehost/github` treats every 429 as a rate limit today (dropping that would turn a 429
  from `HostUnavailable` into `HostRefused`). This pushes back on the brief, which listed Octokit's rule alone.
- **The fake runs the same rule, 75%.** The brief said the fake need not. The plan finds two reasons it should:
  `TestGitHub.refuse` says "a test sees the `ClientError` a caller would" and accepts status 429, which the live client
  now never gives as a `ClientError`; and law F3 promises "the fake and the live client agree". The cost is about 6
  lines in `TestGitHub.ts`. If the lead says no, slice 2 drops the fake change, F3's new cases, and the codehost classes
  use hand-built `failing` layers instead.

## What changes, in one paragraph

A new pure module, `kalfa/github/src/internal/limit.ts`, reads a reply and says whether it is a rate limit, which
kind, until when and for which resource. The live client's `send` (`kalfa/github/src/GitHubLive.ts:107-110`) runs it
after it reads the body, with the time from Effect's `Clock` (`DateTime.now`), and fails with the existing
`GitHub.RateLimited` (`kalfa/github/src/GitHub.ts:331`) when it says so. The fake's `send`
(`kalfa/github/src/TestGitHub.ts:200-210`) runs the same rule. `call` is untouched: a 403 or 429 that is not a limit
stays a `ClientError`. `internal/login.ts` is untouched: it already passes `RateLimited` through as it is (lines 69-75),
so an App or installation login that hits a limit fails the Layer with `RateLimited`, as `GitHubLive.ts:49` already
documents. `@kalfa/codehost/github` deletes `isRateLimit` (`kalfa/codehost/src/github/CodeHostGitHub.ts:97-102`).

## Searched first

- `rg -il "rate.limit|ratelimited|retry-after"` and `"retries|backoff"` over `.kalfa/decisions`, `.kalfa/glossary`,
  `.kalfa/patterns`, `.kalfa/runbooks`. Hits read:
  - Decision 1797 (`.kalfa/decisions/1797-a-vendor-client-names-no-operation.md`): rate-limit waits and retries sit
    behind the client's three calls, the same for every operation. This plan puts the detection there, under `send`.
  - `.kalfa/patterns/effect-reach-for-what-ships.md` and `effect-state-and-time.md` (both `next/`-scoped, the spirit
    applies): use what Effect ships before a hand parser; time comes from `Clock` or `DateTime.now`, so a law runs on
    `TestClock`.
- Earlier plans: `.kalfa/quests/kalfa-github-operation-PLAN.md:116` puts "rate-limit waits and anything that makes a
  `RateLimited`" in https://github.com/kamp-us/tea-fabrika/issues/1949. `kalfa-github-token-PLAN.md:347` says a 403 or
  429 stays a `ClientError` until 1949. `github-app-login-PLAN.md:117` says `RateLimited` passes through the login as it
  is. `codehost-github-read-PLAN.md:54` chose the message-text check at 70% because the client gave no `RateLimited`.
- Ticket 1949 (open) wants the client to wait by itself, with a `github.longest-wait` setting. This ticket is the half
  of 1949 that reads the limit. 1949 keeps the wait, the setting and the span.
- `.kalfa/glossary/GLOSSARY-MAP.md:92`: GitHub is not a context, so `@kalfa/github` has no glossary.

## How others do it

- **Octokit**, `@octokit/plugin-throttling` 11.0.5, `dist-src/index.js` lines 101-146 (read from the npm tarball for
  this plan; the lead read the same file). Only status 403 or 429. Secondary when `error.message` matches
  `/\bsecondary rate\b/i`, waiting `Number(retry-after) || 60` seconds (`fallbackSecondaryRateRetryAfter: 60`, line 59).
  Else primary when `x-ratelimit-remaining === "0"` (or a GraphQL `errors[].type === "RATE_LIMITED"`), waiting until
  `x-ratelimit-reset` (epoch seconds) plus one second, "so we retry after the reset time". Anything else is not a limit.
- **GitHub's docs**, https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api, "Exceeding the rate
  limit" (as the lead read it): primary is 403 or 429 with `x-ratelimit-remaining: 0`; wait until `x-ratelimit-reset`.
  Secondary is 403 or 429 with a secondary message; wait `retry-after` seconds if present, else until
  `x-ratelimit-reset` if remaining is 0, else at least one minute.
- **Effect** 4.1.3, `node_modules/effect/ai-docs/src/52_graphql/50_errors-and-retries.ts`: GitHub's secondary limits are
  "403 or 429 with `retry-after`"; a primary limit "can come without `retry-after`, with `x-ratelimit-remaining: 0`"; wait
  for `retryAfter` when set, else until `x-ratelimit-reset`, else one minute. `HttpClient.isTransientResponse`
  (`dist/http/HttpClient.js:1380`) counts every 429. Effect ships the `Retry-After` parser: `Headers.parseRetryAfter`
  (whole seconds or any RFC 9110 HTTP date) and `Headers.retryAfterDelay(value, nowMillis)`, which never goes negative
  (`dist/http/Headers.js:522-578`). `effect/http` is unstable, and `unstableApiUsage` is off for `kalfa/`
  (`tsconfig.base.json:24`, its `error` override at line 311 covers other folders only).
- **Elm and Erlang/OTP** have no HTTP rate-limit rule of their own. The OTP idea that fits: the client reports a fact as a
  value and a supervisor or caller decides to wait. That is this ticket: no wait, no retry.

## The shape

### `kalfa/github/src/internal/limit.ts` (new, a sketch)

```ts
import { DateTime, Duration, Effect, Option, Result, Schema } from "effect";
import { Headers } from "effect/http";

import * as GitHub from "../GitHub.ts";
import * as wire from "./wire.ts";

/** What a reply says about a rate limit: which one, until when, and the resource GitHub named. */
export interface Limit {
  readonly limit: "primary" | "secondary";
  readonly until: DateTime.Utc;
  readonly resource?: string;
}

// Octokit's own test, @octokit/plugin-throttling 11.0.5 dist-src/index.js:111.
const SECONDARY = /\bsecondary rate\b/i;

// GitHub's docs: "wait for at least one minute". Octokit's fallbackSecondaryRateRetryAfter is 60 seconds. Not a setting:
// it is GitHub's number, not ours to tune; 1949's longest-wait is the setting.
const FALLBACK = Duration.minutes(1);

// x-ratelimit-reset: whole epoch seconds, not negative.
const Reset = Schema.FiniteFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0));

/** Whether a reply is a rate limit, read from its status, headers and message. Pure: `now` is handed in. */
export const read = (reply: GitHub.Reply, now: DateTime.Utc): Option.Option<Limit> => {
  /* the rule below */
};

/** The reply as it is, or RateLimited when `read` says so, at the Clock's time. */
export const pass = (
  operation: string,
  reply: GitHub.Reply,
): Effect.Effect<GitHub.Reply, GitHub.RateLimited> =>
  Effect.map(DateTime.now, (now) => read(reply, now)).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.succeed(reply),
        onSome: (held) => Effect.fail(new GitHub.RateLimited({ operation, ...held })),
      }),
    ),
  );
```

### The rule `read` follows

Each name is a fact read from the reply. A time that cannot be made (a value past what `DateTime.make` holds) is no
time, never a throw: build each with `DateTime.make` (an `Option`), never `DateTime.makeUnsafe`.

| Fact            | Read as                                                                                                        |
| --------------- | -------------------------------------------------------------------------------------------------------------- |
| `status`        | the reply's status                                                                                             |
| `secondaryText` | `wire.errorBody(body).message` matches `SECONDARY`                                                             |
| `spent`         | header `x-ratelimit-remaining` is exactly `"0"` (Octokit's test)                                               |
| `reset`         | header `x-ratelimit-reset` decoded by `Reset`, times 1000, made a `DateTime`; the later of it and `now`        |
| `retryAfter`    | header `retry-after` read by `Headers.parseRetryAfter`; `now` plus `Headers.retryAfterDelay(value, now in ms)` |
| `resource`      | header `x-ratelimit-resource` when it is not empty                                                             |

1. `status` is not 403 and not 429: none.
2. The limit, the first that holds: `secondaryText` gives `secondary`; `spent` gives `primary`; `retryAfter` is some
   gives `secondary`; `status` is 429 gives `secondary`. None holds: none (the reply goes on to `call`, a `ClientError`).
3. `until`, the docs' order for each:
   - `primary`: `reset`, else `retryAfter`, else `now + FALLBACK`.
   - `secondary`: `retryAfter`, else `reset` when `spent`, else `now + FALLBACK`.
4. `resource` is there only when GitHub sent one (`RateLimited.resource` is `optionalKey`).

Calls this rule makes, each one line:

- `until` is the reset itself, not reset plus one second as Octokit waits. `until` records what GitHub said; the margin
  belongs to the waiter, 1949. 75%.
- A reset or a `retry-after` date already past gives `until = now`, so `until` is never before the reply. 80%.
- A `retry-after` that does not parse (`soon`, `-5`, `1.5`) is no `retry-after`. It does not make a plain 403 a limit.
- No text of the primary limit's message is read: a 403 that says "API rate limit exceeded" with no `spent` header is a
  `ClientError`. The ticket says "read from the headers", and Octokit reads the same. 85%.
- Octokit's GraphQL `RATE_LIMITED` errors test is left out: this client has no GraphQL yet (ticket 1952).

### `GitHubLive.ts` (changes lines 108-110)

```ts
const body = yield * response.text.pipe(Effect.mapError(unavailable));

return (
  yield * limit.pass(request.route, { status: response.status, headers: response.headers, body })
);
```

The header doc gains one sentence: a 403 or 429 that GitHub marks as a rate limit fails as `RateLimited`, read from
its headers, and the client never waits or sends again.

### `TestGitHub.ts` (changes `layer`'s `send`)

```ts
send: (request) => {
  const found = answers.find((each) => each.route === request.route);

  return found === undefined
    ? Effect.die(`no fake answer covers ${request.route}: ...`)
    : limit.pass(request.route, found.reply(request));
},
```

`refuse`'s doc says a 403 or 429 that GitHub would mark a rate limit fails as `RateLimited`, as the live client does.

### `GitHub.ts` (docs only)

`RateLimited`'s doc block gains a **Details** section: the live client and the fake give it for a 403 or 429 that
GitHub marks as a rate limit; `limit` and `until` follow the rule above in one paragraph; `resource` is
`x-ratelimit-resource`; no service waits. No field changes, so no type law changes.

### `kalfa/codehost/src/github/CodeHostGitHub.ts` (deletes lines 97-102, changes line 111)

```ts
ClientError: () => new HostRefused({}),
```

`RateLimited: () => new HostUnavailable({})` (line 107) stays. The layer's doc (line 160) stays true.

## One value traced: a repository read after the core limit is spent

The clock reads 2026-11-30T12:00:00Z (epoch 1796040000).

1. `GitHub.call(GetRepo, { params: { owner: "o", repo: "r" } })` encodes the request and calls `send`.
2. The live `send` gets 403, headers `x-ratelimit-remaining: 0`, `x-ratelimit-reset: 1796041800`,
   `x-ratelimit-resource: core`, body `{"message":"API rate limit exceeded for 203.0.113.9."}`.
3. `limit.pass("GET /repos/{owner}/{repo}", reply)` reads `DateTime.now`: 12:00:00Z.
4. `read`: status 403, so on. `secondaryText` is false (the message names no secondary rate). `spent` is true: `primary`.
5. `until` for primary: `reset` is 1796041800 s, 12:30:00Z, later than now: 12:30:00Z.
6. `resource` is `core`.
7. `send` fails with `RateLimited { operation: "GET /repos/{owner}/{repo}", limit: "primary", until: 12:30:00Z,
   resource: "core" }`. `call` never reads the reply, so there is no `ClientError` and no `http.response.status_code`
   on the span (see Findings).
8. In `@kalfa/codehost/github`, `readError` maps it to `HostUnavailable`.

The same reply without `x-ratelimit-remaining`: step 4 finds no limit, `send` gives the reply, and `call` fails with
`ClientError` 403 whose `message` is GitHub's. Codehost maps that to `HostRefused`.

A secondary one: 403, `retry-after: 30`, body "You have exceeded a secondary rate limit.": `secondary`, until
12:00:30Z, no resource.

## What fact is lost if not recorded now

Nothing new is stored: `RateLimited` is an error, not a record. The reset time, which today's `ClientError` drops, is
what this ticket keeps. The span keeps less than it could (Findings, 1).

## Generators

Each class is a list of named cases, as `GitHubLive.test-support.ts` writes them (`"s: ..."`), built from drawn values:
`now` (whole seconds, 0 to 4 000 000 000, set with `TestClock.setTime`), `wait` (1 to 86 400 seconds), `marker`
(`word`), the status (403 or 429, both in every run). Letters k to v are taken in this package's laws, so these start
at `s` and skip `u` and `v`.

- **(s) the limits GitHub sends.** Primary: `spent` with a reset. Secondary by message: each of GitHub's texts, "You have
  exceeded a secondary rate limit. Please wait a few minutes before you try again." and "...secondary rate limit..."
  with `marker` around it. Secondary by `retry-after` alone, no message. A bare 429 with an empty body and with a JSON
  body that names no limit. Each on 403 and 429 where it applies.
- **(t) the wait each gives.** `retry-after` in seconds (`wait`); `retry-after` as an IMF-fixdate, an RFC 850 date and an
  asctime date (`now + wait`); `reset` when spent; the one-minute fallback (secondary text, nothing else); a reset and a
  `retry-after` date already past; primary with both `reset` and `retry-after` (reset wins); secondary with both and
  spent (`retry-after` wins); secondary text with spent and a reset and no `retry-after` (reset wins).
- **(w) headers that pass the status check and the limit check, then cannot give a time.** Spent with `reset` missing,
  `soon`, `1.5`, `-5`, empty, and `99999999999999999999` (past `DateTime`'s range); secondary text with `retry-after` as
  `soon`, `-5`, `1.5`, empty and `99999999999999999999`. Each falls to the next step of its order, never dies.
- **(x) not a limit.** A 403 with a drawn message and `x-ratelimit-remaining` absent or `1` to `4999`, no `retry-after`;
  a 403 whose message is the primary limit's own text, "API rate limit exceeded for installation ID `marker`.", with no
  `spent` header; a 403 with an unparsable `retry-after` and nothing else. Then the limit's own signs on other statuses:
  200, 201, 304, 401, 404, 422, 500 and 502, each with `spent`, a reset, `retry-after: 30` and the secondary text. Each
  passes as the reply it was.
- **(y) the resource.** `core`, `search`, `graphql`, `integration_manifest`, `code_search`, `marker`; absent; empty.
- **(z) the message.** "secondary rate" in odd case (`SECONDARY RATE`, `Secondary Rate`), inside a longer text, at the
  start and the end; and near misses that are not a limit on their own: `secondaryrate`, `secondary-rate`,
  `secondary rates`, `a secondary ratelimit`, and the text in `documentation_url` instead of `message`.
- **(lim-login) the login's check hits a limit.** The App's `GET /app` and an installation's token route, each answered
  with an (s) case.

## Laws

| Law                                                                                                                                                                                                                                                                                                                                                                            | Kind              | Inputs                                                                                         | Plant: the wrong rule that turns it red                                                                                                                                                                                                                                                                                                                                                                                                                                                         | File                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| H12, a limit is RateLimited: over `GitHubLive.layer` on the stand-in `fetch`, `send` and `call` with each (s) and (y) case fail with `RateLimited` whose `operation` is the request's route text, `limit` is the class's, and `resource` is the header's exactly when one was sent and not empty; never a `ClientError`, never a defect; the stand-in saw one request. 40 runs | test              | Effect Arbitrary: (s), (y), `now`, `wait`, `marker`                                            | Octokit's rule alone, no `retry-after` step and no bare 429: (s)'s `retry-after`-alone and bare-429 cases give `ClientError`, red; `operation: request.path`: red; read `x-ratelimit-used` as the resource: (y) red; always set `resource` (`""` when absent): (y)'s absent case red                                                                                                                                                                                                            | kalfa/github/src/GitHubLive.test.ts                                              |
| H13, the wait: for each (t) and (w) case, `until` is the time the rule's order gives, from the drawn `now` on `TestClock`; no case dies. 40 runs                                                                                                                                                                                                                               | test              | Effect Arbitrary: (t), (w), `now`, `wait`                                                      | fallback of 0 seconds: (t)'s fallback red; read the reset as milliseconds: red; primary takes `retry-after` first: (t)'s both-headers primary red; secondary skips the reset step: (t)'s spent secondary red; `Number(retry-after) \|\| 60` as Octokit writes it: (t)'s date forms give 60 s, red; `DateTime.makeUnsafe` for the reset: (w)'s huge reset dies, red; `Date.now()` in place of `DateTime.now`: every `until` is off the drawn `now`, red; no clamp to `now`: (t)'s past cases red | kalfa/github/src/GitHubLive.test.ts                                              |
| H14, not a limit: each (x) and (z) near-miss case gives, through `send`, the reply as the stand-in made it (status, headers, body, as H6 reads them) and, through `call` on a 4xx, the `ClientError` it gave before this ticket; each (z) hit is `secondary`                                                                                                                   | test              | Effect Arbitrary: (x), (z), `marker`                                                           | check the headers before the status: (x)'s 200 with `spent` fails, red; read "API rate limit exceeded" in the message: (x)'s text-only 403 is `RateLimited`, red; `SECONDARY = /secondary/i`: (z)'s near misses are limits, red; read the whole body for the text: (z)'s `documentation_url` case red; drop the `i` flag: (z)'s odd case red                                                                                                                                                    | kalfa/github/src/GitHubLive.test.ts                                              |
| H15, a limit at the login check: an App or installation `GitHubLive.layer` whose check is answered with each (s) case fails to build with `RateLimited` (operation `GET /app` or the token route), never `LoginFailed`                                                                                                                                                         | test              | Effect Arbitrary: (lim-login), the drawn App id and installation id of `Login.test-support.ts` | in `login.ts`'s `asLoginFailure`, wrap `RateLimited` as `LoginFailed`: red. Seen red once by hand and undone, so `login.ts` ends unchanged (2700's lane)                                                                                                                                                                                                                                                                                                                                        | kalfa/github/src/GitHubLive.test.ts                                              |
| F3, the fake and the live client agree: the three cases of today, plus a primary 403, a secondary 403 by `retry-after`, and a bare `GitHubTest.refuse(GetRepo, { status: 429 })`, each through the fake and through the live Layer at the same `TestClock` time, give equal outcomes (a `RateLimited` compared encoded)                                                        | test              | Effect Arbitrary: `drawn10` as today, plus `now` and `wait`                                    | keep the fake's plain `Effect.succeed(found.reply(request))`: the three new cases disagree, red                                                                                                                                                                                                                                                                                                                                                                                                 | kalfa/github/src/GitHubLive.test.ts                                              |
| H5 (codehost), the errors: the 23 classes of today become 24. The primary 403 class carries `x-ratelimit-remaining: 0` and a reset; the secondary 403 and the 429 stay as they are; all three come through the fake as `RateLimited` and give `HostUnavailable`. New class: "ClientError 403 with the primary limit's text and no headers", `HostRefused` on both reads        | test              | Effect Arbitrary: `failures`, as today                                                         | keep `isRateLimit`: the new class gives `HostUnavailable`, red; map `RateLimited` to `HostRefused`: the three classes red, as today                                                                                                                                                                                                                                                                                                                                                             | kalfa/codehost/src/github/CodeHostGitHub.test.ts, CodeHostGitHub.test-support.ts |
| I1, I2, the real GitHub: the skip helper `limited` becomes `Predicate.isTagged(error, "RateLimited")`; the laws skip when GitHub's anonymous limit is spent, as before. Their plants stay as written in the file                                                                                                                                                               | test, integration | vector, as today                                                                               | no plant is new: a spent limit cannot be made on demand from CI. The no-`user-agent` 403 has no limit header, so I1's "skip on every 403" plant still goes red                                                                                                                                                                                                                                                                                                                                  | kalfa/github/src/GitHubLive.integration.test.ts                                  |

**Lint, type or test?** Every law is a test: the rule reads values at run time. No type changes (`RateLimited` keeps its
fields), and no shape of code needs a lint rule. README and doc edits need only `pnpm lint`.

**Generated or not?** Every new law draws `now`, `wait` and `marker`; the classes are lists so every case is in every
run, as `GitHubLive.test-support.ts:1-3` says. I1 and I2 stay vectors: they read the real GitHub.

**Why no stand-in for I1:** none is needed. H12 to H15 prove the rule on the stand-in `fetch`; I1 only skips better.

**Existing laws that must stay green, checked by the builder:** H6 draws statuses 200, 404, 422 and 500 only, so it
never meets the rule. `TestGitHub.test.ts` C10 refuses 400 to 499 with no limit header and a `word` message, which
holds no space, so it never says "secondary rate" and 429 is not in its list. `Login.test-support.ts:404`'s 403
refusal has no limit header and a `word` message. `Pages.test.ts`'s RateLimited case uses its own service.

## Files

| File                                                     | Owner | Product lines expected | Change                                                                                                                                                                              |
| -------------------------------------------------------- | ----- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| kalfa/github/src/internal/limit.ts                       | build | 60                     | new: `Limit`, `read`, `pass`                                                                                                                                                        |
| kalfa/github/src/GitHubLive.ts                           | build | 4                      | `send` ends in `limit.pass`; one doc sentence                                                                                                                                       |
| kalfa/github/src/TestGitHub.ts                           | build | 4                      | `layer`'s `send` ends in `limit.pass`; `refuse`'s doc                                                                                                                               |
| kalfa/github/src/GitHub.ts                               | build | 0 (12 doc)             | `RateLimited`'s doc block                                                                                                                                                           |
| kalfa/github/README.md                                   | build | 0 (10 prose)           | "Errors": the `ClientError` bullet loses "a rate limit answer is a `ClientError` too"; a `RateLimited` bullet with the rule; "Test a caller": `refuse` with 429 fails `RateLimited` |
| kalfa/github/src/GitHubLive.test-support.ts              | laws  | 0 (130 test)           | classes (s), (t), (w), (x), (y), (z), (lim-login)                                                                                                                                   |
| kalfa/github/src/GitHubLive.test.ts                      | laws  | 0 (220 test)           | H12 to H15; F3's three new cases                                                                                                                                                    |
| kalfa/github/src/GitHubLive.integration.test.ts          | laws  | 0 (6 test)             | `limited` reads the tag; the header comment says so                                                                                                                                 |
| kalfa/codehost/src/github/CodeHostGitHub.ts              | build | -7                     | `isRateLimit` gone; `ClientError` is `HostRefused`                                                                                                                                  |
| kalfa/codehost/src/github/CodeHostGitHub.test-support.ts | laws  | 0 (15 test)            | a raw reply with headers; the primary class gets them; one new class; `CLIENT_FAILURE_CLASSES = 24`                                                                                 |
| kalfa/codehost/src/github/CodeHostGitHub.test.ts         | laws  | 0 (3 test)             | H5's plant comment                                                                                                                                                                  |
| kalfa/codehost/README.md                                 | build | 0 (2 prose)            | the error table loses the message-text row; `RateLimited` keeps its row                                                                                                             |

`kalfa/github/src/internal/login.ts` is not in the diff. In `kalfa/codehost` only the rate-limit lines move, so the
1967 and 2663 lanes meet no conflict outside `readError` and the classes at test-support lines 530-603.

## Size

1. **The rule and the live client.** `internal/limit.ts`, `GitHubLive.ts`, `GitHub.ts`'s doc, the github README's
   "Errors", laws H12 to H15, the integration skip. Lands whole: codehost still has its own text check, so nothing
   breaks. About 1.5 agent hours.
2. **The fake and codehost.** `TestGitHub.ts`, F3's cases, the README's "Test a caller", and every codehost file. Lands
   whole after slice 1: with the fake giving `RateLimited`, codehost's text check has nothing left to catch. About 1
   agent hour.

## New names

- `limit.read`, `limit.pass`, `Limit`: internal, not exported from the package, so no glossary entry. GitHub is not a
  context (`.kalfa/glossary/GLOSSARY-MAP.md:92`).
- No new word for a caller. `RateLimited`, `limit`, `until` and `resource` exist. _Avoid_ for the README: "throttled",
  "backoff", "retry" (nothing retries here).

## Validation

`pnpm format`, `pnpm lint`, then `nice -n 15 pnpm exec vitest run kalfa/github/src/GitHubLive.test.ts
kalfa/github/src/TestGitHub.test.ts kalfa/codehost/src/github/CodeHostGitHub.test.ts --maxWorkers=3`, then
`turbo run test --affected`, `pnpm check`, `pnpm typecheck`. The integration file runs in CI only.

## What this cannot tell us

- Whether GitHub ever sends a 403 secondary limit with no message and no `retry-after`. The docs say it sends one or the
  other; if not, such a reply stays a `ClientError` 403 and codehost calls it `HostRefused`.
- Whether GitHub Enterprise Server writes the same headers and texts. The docs read are for github.com.
- The real limit replies are not replayed here: no law can make GitHub spend a limit on demand. The classes copy the
  docs' header names and the texts quoted in Octokit's and Effect's sources, not a captured reply.

## Open questions

None for the owner. Two calls for the lead, at the top: a bare 429 is a limit (80%), and the fake runs the rule (75%).

## Findings

1. **A rate-limited call's span loses its status code.** `call` annotates `http.response.status_code` only after `send`
   gives a reply (`kalfa/github/src/GitHub.ts:528-530`). After this ticket a limit fails inside `send`, so the
   `github.call` span shows the failure but not 403 or 429. Ticket 1949 already asks "the wait shows in the call's span";
   the status belongs there too. Not fixed here.
2. **Octokit waits one second past the reset; this client reports the reset itself.** Octokit's comment cites GitHub's
   docs ("retry after the reset time"). 1949's wait should add that margin.
3. **`.kalfa/quests/kalfa-github-token-PLAN.md:347`** and **`codehost-github-read-PLAN.md:54`** describe the message-text
   check as current. They are records of their time; the README and code are the current word after this ticket.
