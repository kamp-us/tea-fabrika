# Plan: revoke an access grant the core refused (ticket 2711)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2711, found in the review of
https://github.com/kamp-us/tea-fabrika/pull/2701. Its blocker, https://github.com/kamp-us/tea-fabrika/issues/2662, is
closed (decision 2731, merged in https://github.com/kamp-us/tea-fabrika/pull/2725). Version: today's tooling,
`kalfa/codehost` only, no `next/` file. Checked against main at `1496de7`. Installed: effect 4.1.3 (patched),
`@octokit/openapi-types` 29.0.1 (`pnpm-lock.yaml`). One pull request; it says `Closes #2711`.

**Decided by the lead:** the revoke's outcome goes on the span only, not into `GrantRefused` (call 6); N9 skips N8 (call 9);
call 4 is approved.

```ts
// Today. The core refuses an answer; the adapter never hears it.
const answer = yield * host.give(asked); // GitHub made a token, live for up to an hour
return yield * check(ask, answer, bounds); // GrantRefused "wider": the secret is dropped, the token stays live

// After. An answer carries its own revoke; the core runs it when it refuses the answer.
export interface Answer {
  readonly account: HostAccount.HostAccount;
  readonly repositories: "all" | ReadonlyArray<RepositoryPath>;
  readonly actions: ReadonlyArray<Action>;
  readonly expires: DateTime.Utc;
  readonly secret: Redacted.Redacted<string>;
  /** Ends this answer's secret at the host. The core runs it once when it refuses the answer, and never on a grant. */
  readonly revoke: Effect.Effect<void, HostUnavailable | HostRefused | HostUnreadable>;
}

return yield * check(ask, answer, bounds).pipe(Effect.onError(() => revoked(answer.revoke)));
// On GitHub, revoke is DELETE /installation/token, sent with the token itself.
```

## The answer

- **Call 1, 85%: the adapter hands back a revoke inside its answer, and the core runs it on a refusal.** This is the
  ticket's lean. The revoke is an `Effect` field on `Answer`, built by the adapter over what it alone knows (on GitHub,
  the token and the `GitHub` service it was sent with). Why this shape and not a `revoke(secret)` function beside
  `give` in `make`'s host argument: a revoke in the answer can only end the answer it came with, and a host whose revoke
  needs more than the secret still fits. GitLab, for one, revokes a project token by its id
  (`DELETE /projects/:id/access_tokens/:token_id`), not by the secret. A required field also means no adapter can
  forget it: T13 holds that at compile time. Cost: every place that builds an `Answer` gains one line (four places,
  listed in Files).
- **Call 2, 90%: `Effect.onError`, not `tapError` or `ensuring`.** `onError` runs on a failure and on an interrupt of
  the effect it wraps, and its finalizer is not interrupted (`effect/src/Effect.ts`, `onError`, "The provided effect will
  not be interrupted"). `ensuring` would revoke given grants too. **Corrected after review:** `onError` wraps only
  `check`, so it covers an interrupt during the check, not one after `give` answers and before `check` starts. There the
  revoke is skipped and the token stays live; the same gap sits between GitHub's token call and its inner `onError`.
  Ticketed as https://github.com/kamp-us/tea-fabrika/issues/2981.
- **Call 3, 90%: a revoke never changes the outcome.** A refused grant fails with the very `GrantRefused` it fails with
  today, whether the revoke worked or not. The revoke's outcome is recorded on the `codehost.grant` span:
  `kalfa.codehost.grant.revoked` (`true` or `false`) and, when `false`, `kalfa.codehost.grant.revoke.error` (the
  error's `_tag`). No retry: `AccessGrants` never retries (README, "One span for each grant"), and the token dies on its
  own within the hour. A defect in an adapter's revoke stays a defect: it is a fault in the adapter.
- **Call 4, 80%: the GitHub adapter also revokes the token on its own failures after the token step.** Today, if the
  token answer is read but then refused by the adapter (permissions it cannot read, the path in another letter case, a
  failed or unreadable bot user step), the token stays live the same way. The ticket's principle, "a live credential we
  asked for and did not use", covers these cases too, and the route and the helper are the same. The doubt (20%): it is
  one step past the ticket's words. It is about 6 product lines, all in `give`. The error stays as it is today; the
  revoke's outcome is not annotated by the adapter (its `github.call` span already carries the status), so N7's
  attribute set is the core's alone.
- **Call 5, 85%: GitHub's 401 on the revoke counts as done.** `DELETE /installation/token` answers 204
  (`@octokit/openapi-types` 29.0.1, `apps/revoke-installation-access-token`, read). A 401 means GitHub no longer takes
  the token, which is the goal. Any other failure maps through `readError` as a read's does
  (`kalfa/codehost/src/github/Client.ts:92`).
- **Call 6, decided by the lead: the outcome goes on the span only, not into `GrantRefused`.** Decision 1807 says each
  finished span is a Ledger entry and every trace is kept by default, so the span already puts the outcome on the Ledger.
  No field is added to `GrantRefused`: its Schema, its JSON (N6 pins its keys) and the record fabrikalfa keeps
  (https://github.com/kamp-us/tea-fabrika/pull/2879, `GrantFailed`) stay as they are.
- **Call 7, 90%: not a setting.** Asked "is this a setting?": no. No case wants a refused credential left live, so a
  `codehost.grant.revoke = false` would only be a way to be wrong.
- **Call 8, 90%: the revoke runs in line, before the refusal returns.** It costs one round trip, only on a refusal. A
  forked revoke would outlive the span and leave fibers in tests.
- **Call 9, 85% (mine): law ids.** Main's highest grant ids: N0 to N7 in the shared suite, and N8 is already GitHub's
  scenario test (`kalfa/codehost/src/github/Grants.test.ts:84`). So the new shared law is **N9**, and `GRANT_LAWS`
  becomes N0 to N7 and N9. Core laws end at G10 (`AccessGrant.test.ts:414`): new **G11**. GitHub's P laws end at P5:
  new **P6**. Type laws: `T7` is used twice on main and `T12` is the highest (`CodeHost.types.test.ts:520`): new
  **T13**. None of these is in the open pull requests 2935 (T7), 2926 (V12) or 2924 (GA1, H2, K1, T12, V4, V5).
- **Call 10, 85% (mine): the route lives in `kalfa/codehost/src/github/Routes.ts`,** beside `User`, which is also sent
  with the new token. `@kalfa/github` stays untouched; the client "keeps no token it gives... what the token means to
  the caller is the caller's work" (`kalfa/github/src/AccessToken.ts`, header).

## What I read

- `kalfa/codehost/src/AccessGrant.ts` whole: `Answer` (178-184), `Give` (191), `check` (235-294), `make` (313-353).
- `kalfa/codehost/src/AccessGrantTest.ts` whole (N0 to N7, `GrantSubject`, `GRANT_LAWS`).
- `kalfa/codehost/src/MemoryHost.ts` access section (99-124, 648-767).
- `kalfa/codehost/src/github/CodeHostGitHub.ts` whole, `Routes.ts` head and `User`, `Client.ts` (`readError`).
- `kalfa/codehost/src/github/Grants.test-support.ts` whole (the fake, `stepFailures`, `STEPS`), `Grants.test.ts` head,
  P3, P4, P5.
- `kalfa/codehost/src/AccessGrant.test.ts` head and G5, `AccessGrant.test-support.ts` (`answerOf`, `countingGive`,
  `granted`), `AccessGrant.types.test.ts` T7, `MemoryHost.test.ts` M5 and the grant subject, `ContextMap.test.ts` 80-86.
- `kalfa/github/src/GitHub.ts` (`route`, `call`, `prepare`, `read`: a route with no `success` reads a 2xx as nothing),
  `kalfa/github/src/internal/Check.ts` (a route whose only 2xx has no body takes no `success` and no `bodiless`),
  `kalfa/github/src/AccessToken.ts`.
- `kalfa/codehost/README.md` grant sections (188-230, 521-575), `kalfa/codehost/GLOSSARY.md` "Access".
- `node_modules/effect/AGENTS.md` (resources section) and `Effect.onError`, `Effect.ignore`, `Effect.matchEffect`,
  `Effect.catchReason` in effect 4.1.3's `src/Effect.ts`.
- The open pull requests on the package: https://github.com/kamp-us/tea-fabrika/pull/2935,
  https://github.com/kamp-us/tea-fabrika/pull/2926, https://github.com/kamp-us/tea-fabrika/pull/2924, and
  https://github.com/kamp-us/tea-fabrika/pull/2879 (a user of `/github` grants).

### Settled notes searched

`rg -il "revoke|revocation"`, `rg -il "access grant|installation token|GrantRefused"` over `.kalfa/decisions`,
`.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` and `kalfa/codehost/GLOSSARY.md`. Bearing on this:

- **2731** (a grant records what the host really opens): the record carries what the host made; this plan keeps
  `GrantRefused.answered` as it is and adds the revoke's outcome to the span.
- **2655** (the App logs in with `@octokit/auth-app`): the check and the record sit at the grant step, which is where
  the revoke runs.
- **The glossary's "Expires"** lists _revoked_ as a word to avoid for running out of time. A new entry, **Revoke**,
  says what revoking is, so the two stay apart.
- 1830, 1853, 1911, 0022 use "revoke" for Identity's keys, another context. No conflict.

## How others do it

- **Erlang/OTP:** a resource has one owner; when the owner gives it up or exits, the resource is closed (a port or
  socket closes with its owning process). Here the core is the would-be owner. When it refuses the answer, nobody owns
  the token, so it is closed then, not left to time out.
- **Effect 4.1.3:** `Effect.acquireRelease` and `Effect.onError` are the tools for "release what you acquired if what
  follows fails". A scope is the wrong fit: on success the grant must stay live past the call, and a scope left open
  forever is worse than a finalizer on the failure path. `onError` is exactly "on failure or interrupt, run this, and
  do not interrupt it".
- **GitHub:** "Revoke an installation access token", `DELETE /installation/token`, "revokes the installation token
  you're using to authenticate", 204 on success (read in `@octokit/openapi-types` 29.0.1).
- **OAuth 2.0, RFC 7009 (Token Revocation):** a client revokes a token it no longer needs, so an abandoned token is not
  a live credential. Cited from memory, not read this session.
- **HashiCorp Vault leases:** a secret is a lease, and revoking the lease ends the credential before its time. Cited
  from memory. AWS STS is the counter-example: a session token cannot be revoked one by one, which is why a revoke
  belongs to the adapter, and a host that has none answers `Effect.void` on purpose.

## The shape

### Core, `kalfa/codehost/src/AccessGrant.ts` (a sketch; names as built)

```ts
export interface Answer {
  // ...the five fields as today...
  /** Ends this answer's secret at the host. The core runs it once when it refuses the answer, and never on a grant. */
  readonly revoke: Effect.Effect<void, HostUnavailable | HostRefused | HostUnreadable>;
}

// A refused answer's revoke, run once. Its outcome goes on the span and never changes the refusal.
const revoked = (revoke: Answer["revoke"]) =>
  Effect.matchEffect(revoke, {
    onSuccess: () => Effect.annotateCurrentSpan({ "kalfa.codehost.grant.revoked": true }),
    onFailure: (error) =>
      Effect.annotateCurrentSpan({
        "kalfa.codehost.grant.revoked": false,
        "kalfa.codehost.grant.revoke.error": error._tag,
      }),
  });

// In make, the last line:
return (
  yield *
  check(ask, answer, { gives, asked, lasts, wider: settings.wider }).pipe(
    // On a refusal, or an interrupt while the check runs, never on a grant (an interrupt before it: issue 2981).
    Effect.onError(() => revoked(answer.revoke)),
  )
);
```

`check`, `Ask`, `Given`, `AccessGrant` and `GrantRefused` do not change. The header comment and `make`'s doc gain one
sentence each. About +15 product lines in this file, all in `Answer`, one new helper and `make`'s last line, away from
`Ask` (the lines https://github.com/kamp-us/tea-fabrika/pull/2926 edits).

### GitHub, `kalfa/codehost/src/github/`

```ts
// Routes.ts
/** Ends the installation token it is sent with. GitHub answers 204 with no body. */
export const RevokeToken = GitHub.route("DELETE /installation/token");

// CodeHostGitHub.ts
/** Ends a token GitHub gave, sent with the token itself. GitHub's 401 says it already takes the token no more: done too. */
const revoke = (github: GitHub.GitHub["Service"], token: Redacted.Redacted<string>): AccessGrant.Answer["revoke"] =>
  GitHub.call(RevokeToken, {}, { token }).pipe(
    Effect.catchReason("GitHubError", "ClientError", (reason, error) =>
      reason.status === 401 ? Effect.void : Effect.fail(error),
    ),
    Effect.mapError(readError),
    Effect.provideService(GitHub.GitHub, github),
  );

const give = (github) => (asked) =>
  Effect.gen(function* () {
    const installation = /* as today */;
    const answer = /* the token call, as today */;
    const end = revoke(github, answer.token);

    // Every step after the token: a failure here leaves a token nobody holds, so it is revoked, and the error stays as it is.
    return yield* Effect.gen(function* () {
      const actions = /* as today */;
      const repositories = /* as today */;
      const bot = /* as today */;
      const account = /* as today */;

      return { account, repositories, actions, expires: answer.expires_at, secret: answer.token, revoke: end };
    }).pipe(Effect.onError(() => Effect.ignore(end)));
  }).pipe(Effect.provideService(GitHub.GitHub, github));
```

### Memory host, `kalfa/codehost/src/MemoryHost.ts`

```ts
export interface Access {
  // ...as today...
  /** Every secret revoked so far, in order, so a test can see each one. */
  readonly revoked: ReadonlyArray<Redacted.Redacted<string>>;
}

/** Keeps a secret the host was asked to revoke, after the ones before it. A second revoke of one secret is kept twice. */
export const revoke = (host: Host, secret: Redacted.Redacted<string>): Host =>
  withAccess(host, { revoked: [...host.access.revoked, secret] });

// give takes the revoke beside the secret, as the layer hands both in, and stays pure.
export const give = (host, asked, at, secret, ending: AccessGrant.Answer["revoke"]) => /* ...as today, plus revoke: ending */;

// In grants: ending = Effect.orDie(here(update((now) => Result.succeed(revoke(now, secret)))))
```

`empty` starts `revoked: []`. The memory revoke never fails, and it keeps a second revoke of the same secret, so a core
that revokes twice is seen.

### The shared suite, `kalfa/codehost/src/AccessGrantTest.ts`

```ts
export interface GrantSubject<R> {
  // ...host, fail, secrets as today...
  /** Every secret this host has revoked so far, in order. */
  readonly revoked: Effect.Effect<ReadonlyArray<Redacted.Redacted<string>>, never, R>;
}

export const GRANT_LAWS = ["N0", "N1", "N2", "N3", "N4", "N5", "N6", "N7", "N9"];
```

The GitHub fake (`Grants.test-support.ts`) gains `revoked` in `Faked`, answers `DELETE /installation/token` with 204
and an empty body when the request's `auth` is a `Token` it handed out and has not revoked (and keeps it in `revoked`),
and with 401 otherwise. `GET /users/{username}` answers 401 for a revoked token too, as GitHub does. `grantSubject`
gains `revoked: Effect.map(held, (now) => now.revoked)`. It exports `REVOKE_ROUTE`.

## One value traced through

World: repository `Ab/c-1`, ask (b) of `["comment", "push"]`, `codehost.grant.wider = false`, GitHub fake seeded to open
`["comment", "push", "read"]` (class (w)).

1. `make` reads `gives(["push", "comment"]) = ["push", "comment"]`, checks the proof, takes `asked` from the clock.
2. `give`: installation, then the token call; GitHub answers token `ghs_7x9` with `contents: write`, `issues: write`,
   the five read permissions and `metadata: read`. The fake keeps `ghs_7x9` in `handed`. `end` is built over it.
3. The bot step with `ghs_7x9` answers `a-test-app[bot]`. `give` answers `{ ..., actions: [read, push, comment],
   secret: ghs_7x9, revoke: end }`.
4. `check`: same repository, nothing narrower, `read` is outside what the host gives and `wider` is false: the span gets
   `kalfa.codehost.grant.refused: "wider"` and `check` fails `GrantRefused wider`.
5. `onError` runs `revoked(end)`: the fake gets `DELETE /installation/token` with `Auth.Token(ghs_7x9)`, answers 204
   and keeps `ghs_7x9` in `revoked`. The span gets `kalfa.codehost.grant.revoked: true`.
6. The caller gets the same `GrantRefused wider` as today. The fake holds `handed = revoked = [ghs_7x9]`; sent is the
   three grant steps, then the revoke.

With `wider = true` instead, step 4 gives a grant, `onError` does not run, `revoked = []`, and only three requests go.

## Generators

Every class runs over `grantScene` / `grantWorld` (`AccessGrant.test-support.ts`), 100 runs, `SEED`, as the grant laws
do today. Classes already there and reused: (a) to (c) the asks, (e) an exact answer, (w) one action wider, (n) one
asked action less, (n0) no action, (t0) a host time of zero, (t1) a shorter host time, (x) a repository not installed,
(f) the three host troubles, (g) and (l) on a coarse stand-in host, the token answers (k1) to (k11), and the client
failures (f1) to (f9).

New classes:

- **(rv0) to (rv3), how the revoke ends,** on the stand-in `give` of `AccessGrant.test.ts`: (rv0) it succeeds, (rv1)
  it fails `HostUnavailable`, (rv2) it fails `HostRefused denied`, (rv3) it fails `HostUnreadable`. Each runs with each
  core refusal: (r) another repository (G6's answer of `world.sibling`), (n), (w) with `wider` false, (t0). They pass
  every check before the revoke and reach the matching on the revoke's outcome.
- **(ac0), a bot user with id 0,** on the GitHub fake: the user route's Schema (`Schema.Int`) takes it, and
  `HostAccount`'s `AccountId` (above 0) refuses it, `HostUnreadable`. It passes the route decode and reaches the account
  check, the last step after the token.
- **(rt), the revoke route broken,** on the GitHub fake: `stepFailures(REVOKE_ROUTE, until)`, (f1) to (f9) at
  `DELETE /installation/token`, with the fake's own 401 for a token it does not hold. They reach `revoke`'s 401 match
  and its `readError`.
- **(pt), every failure after the token step,** on the GitHub fake: (k4), (k5), (k6) (`HostUnreadable`), (k9) the path
  in another letter case (`HostRefused letter_case`), (f1) to (f9) at the user step, and (ac0). Every one of these
  hands out a token and then fails inside `give`.

## Laws

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Kind | Generated inputs                                                                 | Plant (the wrong product rule that turns it red)                                                                                                                                                                                                                                                                                                                                        |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **N9, new** (`AccessGrantTest.ts`, every adapter): "N9 revoke: each answer the core refuses, (w) wider false, (n), (n0) and (t0), is revoked once, with the very secret the host handed out, and fails with the same GrantRefused; a grant, (e), (t1) and (w) wider true, revokes nothing; a host trouble (f) hands out and revokes nothing". Per case on a new host: `outcome(answer)` equals the `refusal(...)` N2 to N4 expect; `subject.revoked` equals `subject.secrets` (one secret, the same) for a refusal, and is `[]` for a grant and for (f)                                                          | test | Yes: (b) and (c) of `grantScene`, the classes named                              | The core never runs `revoke` (every refused case red). `Effect.ensuring` in place of `onError` ((e) red). The core runs it twice ((w) red: two entries). Memory's `ending` revokes a new secret, not the one handed ((w) red). GitHub's `revoke` sent with the App's login, not the token (the fake answers 401, `revoked` stays `[]`: red). GitHub answers `revoke: Effect.void` (red) |
| **N7, changed** (`AccessGrantTest.ts`): on a `GrantRefused` the span also holds `kalfa.codehost.grant.revoked` = `"true"`, and no other case holds it or `kalfa.codehost.grant.revoke.error`. Title gains "and on a refusal whether its secret was revoked"                                                                                                                                                                                                                                                                                                                                                      | test | As today                                                                         | Annotate `revoked` on a grant ((e) red). Annotate it on a host's own refusal, (x) or (f) (red). Leave the annotation out ((w) refused red)                                                                                                                                                                                                                                              |
| **N6, unchanged text**: the revoke's request and span now run inside each refused case, so N6 also covers them                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | test | As today                                                                         | Annotate the revoked secret, or put it in the revoke's error: red                                                                                                                                                                                                                                                                                                                       |
| **G11, new** (`AccessGrant.test.ts`, core on a stand-in): "G11 a refused answer's revoke: under each refusal, (r), (n), (w) and (t0), make runs the answer's revoke exactly once, after give, and fails with the very GrantRefused it fails with when the revoke succeeds, however the revoke ends, (rv0) to (rv3); the span says revoked true, or false with the revoke's error tag; a grant, (e), (g), (l) and (w) wider true, never runs it and its span has neither key; a give that fails, (f), has no answer to revoke". A counting revoke keeps an ordered log beside `countingGive`'s                    | test | Yes: (a) and (b), each refusal by each of (rv0) to (rv3), the grant classes, (f) | Map the revoke's failure into the grant's error ((rv1) red). Let it die with `Effect.orDie` ((rv1) red: a defect). Run the revoke before `check`, on every answer ((e) red). `tapError` in place of `onError`: stays green, see "What this plan cannot tell". Annotate `revoke.error` on (rv0) (red)                                                                                    |
| **P6, new** (`github/Grants.test.ts`): "P6 test: a refused grant, (w) wider false, sends a fourth request, DELETE /installation/token, with the very token GitHub gave and no params or body, and GitHub takes the token no more; each failure after the token step, (pt), revokes that token once and fails with the same error as before; a failure at the installation or token step revokes nothing; a revoke GitHub answers 401 counts as revoked, and each other failure of it, (rt), leaves the refusal and the error as they are and marks the span revoked false with the error the plan's table names" | test | Yes: (b) of `grantScene`, (pt), (rt), (f1) to (f9) at the first two steps        | Revoke with `Auth.Login` (the shape line red). Skip `onError` in `give` ((pt) red). Revoke before the bot step (N1 red: the user step gets 401). Map 401 to a failure ((rt) 401 red). Map a 5xx on the revoke to `HostRefused` ((rt) 500 red). Let a failed revoke replace `letter_case` ((pt) (k9) with (rt) red)                                                                      |
| **P4, changed** (`github/Grants.test.ts`): "no later step is sent" compares the sent routes with `DELETE /installation/token` filtered out; P6 owns the revoke. Text unchanged                                                                                                                                                                                                                                                                                                                                                                                                                                   | test | As today                                                                         | As today                                                                                                                                                                                                                                                                                                                                                                                |
| **M5, changed** (`MemoryHost.test.ts`): `revoke` leaves the host it was given as it was and keeps the secret after the ones before it; `give` answers the revoke it is handed; `shownAccess` shows `revoked`. Title gains "revoke" in its list of controls                                                                                                                                                                                                                                                                                                                                                       | test | As today                                                                         | Change `revoked` in place (red). Drop earlier revoked secrets (red). `give` answers `Effect.void` in place of the revoke it is handed (red)                                                                                                                                                                                                                                             |
| **T13, new** (`AccessGrant.types.test.ts`): "T13 type: an Answer needs a revoke, one that fails only with the three host failures and needs no service; an answer with no revoke, a revoke that needs a service, or one that may fail GrantRefused does not compile"                                                                                                                                                                                                                                                                                                                                             | type | No: a type has no inputs to draw                                                 | Make `revoke` optional (the no-revoke line compiles). Give it `R = any`, or `GrantError` as its error (those lines compile)                                                                                                                                                                                                                                                             |
| **N8 and M2 scenarios, unchanged**: they compare with `GRANT_LAWS`, which now holds N9, so a suite that skips N9 turns them red                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | test | No: scenario                                                                     | Leave N9 out of the suite's body (red)                                                                                                                                                                                                                                                                                                                                                  |

No lint law: whether a revoke runs is a run-time fact no rule reads.

## Files

| File                                               | What changes                                                                                                                                                                                                                      | Product lines expected   |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `kalfa/codehost/src/AccessGrant.ts`                | `Answer.revoke`; `revoked` helper; `make`'s last line; one sentence in the header and in `make`'s doc                                                                                                                             | about +15                |
| `kalfa/codehost/src/MemoryHost.ts`                 | `Access.revoked`, `empty`, `revoke`, `give`'s fifth argument, `grants` hands it in                                                                                                                                                | about +15                |
| `kalfa/codehost/src/github/Routes.ts`              | `RevokeToken`                                                                                                                                                                                                                     | about +6                 |
| `kalfa/codehost/src/github/CodeHostGitHub.ts`      | `revoke`; `give` wraps the steps after the token in `onError`; `grants`' doc names the fourth request                                                                                                                             | about +25                |
| `kalfa/codehost/src/AccessGrantTest.ts`            | `GrantSubject.revoked`, N9, N7's keys, `GRANT_LAWS`, header comment                                                                                                                                                               | 0 (about +90 test lines) |
| `kalfa/codehost/src/AccessGrant.test.ts`           | G11; `plainAnswer` takes `Omit<Answer, "secret" \| "revoke">`                                                                                                                                                                     | 0 (about +150)           |
| `kalfa/codehost/src/AccessGrant.test-support.ts`   | `answerOf` takes a revoke (default `Effect.void`); a counting revoke                                                                                                                                                              | 0 (about +20)            |
| `kalfa/codehost/src/AccessGrant.types.test.ts`     | T13, at the end (https://github.com/kamp-us/tea-fabrika/pull/2935 edits T7 in the same file)                                                                                                                                      | 0 (about +25)            |
| `kalfa/codehost/src/github/Grants.test-support.ts` | `Faked.revoked`, the revoke route, 401 for a revoked token on the user route, `REVOKE_ROUTE`, `grantSubject.revoked`, `grantOf`'s answer gains `revoke`                                                                           | 0 (about +40)            |
| `kalfa/codehost/src/github/Grants.test.ts`         | P6; P4's filter; header comment                                                                                                                                                                                                   | 0 (about +160)           |
| `kalfa/codehost/src/MemoryHost.test.ts`            | M5; the grant subject's `revoked`                                                                                                                                                                                                 | 0 (about +20)            |
| `kalfa/codehost/src/ContextMap.test.ts`            | none: its `give` only fails, so it builds no `Answer`                                                                                                                                                                             | 0                        |
| `kalfa/codehost/README.md`                         | the rule bullet: a refused answer is revoked; the span bullet: the two keys; GitHub: the fourth request, and the line "A refused or failed grant leaves its token live" says what is still left live (an unreadable token answer) | 0 (about +8)             |
| `kalfa/codehost/GLOSSARY.md`                       | **Revoke**, under "Access"                                                                                                                                                                                                        | 0 (+4)                   |

### Overlap with other lanes

- https://github.com/kamp-us/tea-fabrika/pull/2926 edits `Ask` (lines 65-100) in `AccessGrant.ts`; this plan edits
  `Answer` (172-184) and `make` (313-353). Line drift only.
- https://github.com/kamp-us/tea-fabrika/pull/2935 edits `AccessGrant.types.test.ts` T7; T13 goes at the end.
- https://github.com/kamp-us/tea-fabrika/pull/2924 adds two lines to `Routes.ts` near `Account`; `RevokeToken` goes
  after `User`. Line drift only.
- https://github.com/kamp-us/tea-fabrika/pull/2879 uses `/github` grants through its own wire fake. After this change, a
  refused grant there sends `DELETE /installation/token`; if its fake does not answer that route, the revoke fails, the
  span says so, and the refusal is unchanged (call 3). Its laws that count requests on a refused grant may need the
  route added. Worth a line to that lane.

## Size

One pull request, about 1.5 agent hours, in this order, each slice landing whole and green:

1. Laws first, red on main: N9, N7's change, G11, P6, P4's filter, M5's change, T13, the fake's revoke route and the
   subject's `revoked`.
2. The core and the memory host: `Answer.revoke`, `revoked`, `make`, and `MemoryHost`'s `revoke` and `give`. N9 on
   `/memory`, G11, M5 and T13 turn green.
3. The GitHub adapter: `RevokeToken`, `revoke`, `give`'s `onError`. N9 on GitHub and P6 turn green. Then README and
   GLOSSARY.

## Glossary

For `kalfa/codehost/GLOSSARY.md`, under "Access", after **Expires**:

**Revoke**:
To end an access grant's secret at the host before it expires, so the host takes it no more. The core revokes every
answer it refuses, at once; a grant it gives is not revoked here.
_Avoid_: cancel, delete, invalidate, expire, kill

## What this plan cannot tell

- **Corrected after review: a law can see the interrupt gap.** The review interrupted a grant whose uninterruptible
  `give` sleeps 1 s and then answers (w) with `wider` false, at 500 ms: the log was `["answered"]`, so no revoke ran. No
  law of this plan draws that case; the fix and its law are https://github.com/kamp-us/tea-fabrika/issues/2981.
- **A token answer GitHub sends but this side cannot decode is still left live.** (k10) "expires soon": GitHub made the
  token, and the client refuses the whole answer, so the token is never read and cannot be revoked. P5 proves a token
  was handed out in each of these cases. See Findings.
- **A token made while the call was interrupted mid-request** is never seen, so never revoked.
- **A token read and then interrupted before the revoke's step starts** is left live (between `give` and `check`, and
  between GitHub's token call and the steps after it). https://github.com/kamp-us/tea-fabrika/issues/2981.
- **No real GitHub run.** The 204 and 401 come from GitHub's description and the fake. A run against the real API
  would show it (the `CodeHostGitHub.try.integration.test.ts` style), but that needs the App's key and the owner's
  account, and is not planned here.
- **A grant that was given and then not used** stays live until it expires. Revoking a grant when its holder is done
  is another feature (a scoped grant), not this ticket.

## Open questions

None left. Both were answered by the lead:

1. Revoke outcome: span only. Decision 1807 puts every finished span on the Ledger, so no `GrantRefused` field.
2. N9 skips N8: fine. Law ids only need to be unique.

## Findings

- **Two laws are named T7.** `kalfa/codehost/src/CodeHost.types.test.ts:495` ("T7 type: a write holds no key...") and
  `kalfa/codehost/src/AccessGrant.types.test.ts:121` ("T7 type: a grant gives an AccessGrant..."). A plant note or a
  review that names "T7" points at two laws. https://github.com/kamp-us/tea-fabrika/pull/2935 edits the second one.
- **A token answer that fails to decode leaves a live token.** `kalfa/github/src/AccessToken.ts` decodes the whole
  answer in one Schema, so when any field is wrong (`expires_at: "soon"`, Grants.test.ts P5's (k10) cases), the token
  GitHub made is never read, and `withoutAnswer` (`CodeHostGitHub.ts:302`) drops it on purpose. Reading the token
  first, Redacted, and then the rest would let the adapter revoke it. That is a change to `@kalfa/github`'s decoding,
  so it needs its own ticket.
