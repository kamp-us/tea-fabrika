# Plan: revoke the installation login's own token when its answer fails to decode (ticket 3000)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/3000, found while planning
https://github.com/kamp-us/tea-fabrika/issues/2943 (`.kalfa/quests/2943-revoke-undecoded-token-PLAN.md`, Findings). Version:
today's tooling, `kalfa/github` and one import in `kalfa/codehost`, no `next/` file. Checked against main at `c4777c4`, which holds
both sibling fixes: https://github.com/kamp-us/tea-fabrika/pull/3002 (2943, `Issued` and `read`) and
https://github.com/kamp-us/tea-fabrika/pull/3007 (2981, interrupts). Installed: effect 4.1.3 (patched), `@octokit/auth-app` 8.3.1
(`pnpm-lock.yaml`). One pull request; it says `Closes #3000`.

```ts
// Today (kalfa/github/src/internal/login.ts, auth-app's `request`). The token is read, then `read` fails: nobody ends it.
Effect.flatMap(({ installation_id, ...narrowed }) => GitHub.call(AccessToken, { params: { installation_id }, payload: narrowed })),
Effect.flatMap(read),                                   // fails Undecodable: auth-app never gets the token, and it stays live an hour
Effect.flatMap((answer) => Schema.encodeEffect(Answer)(answer).pipe(Effect.orDie)),

// After. Every step after the token is guarded by its revoke, as the codehost adapter's `give` is.
Effect.flatMap(({ installation_id, ...narrowed }) => GitHub.call(AccessToken, { params: { installation_id }, payload: narrowed })),
Effect.flatMap((issued) =>
  read(issued).pipe(
    Effect.flatMap((answer) => Schema.encodeEffect(Answer)(answer).pipe(Effect.orDie)),
    Effect.onError(() => Effect.ignore(GitHub.call(RevokeToken, {}, { token: issued.token }))),
  ),
),
```

## The answer

- **Call 1, 80%: `RevokeToken` moves into `@kalfa/github/AccessToken`, beside the token ask.** The ticket's lean. One declaration of
  `DELETE /installation/token`, used by the login and by `@kalfa/codehost/github`, which imports it from there and drops its own
  (`kalfa/codehost/src/github/Routes.ts:111`). Why there: `AccessToken` is already the one GitHub operation the client declares itself,
  for the same reason (the login needs it, 1954); the revoke is its pair. The doubt (20%): GLOSSARY-MAP says "the client names no
  operation". `AccessToken` already broke that line on purpose, and this adds its pair, not a new kind. Rejected: a private route in
  `login.ts` beside codehost's own. Smaller (no codehost change), but two declarations of one endpoint, which 2943's plan rejected for
  `AccessToken` ("two routes for one endpoint would drift").
- **Call 2, 90%: the login revokes in the same shape as 2943's adapter.** The token is held once `GitHub.call(AccessToken)` succeeds.
  Every step after it (`read`, the write-back for auth-app) runs under `Effect.onError(() => Effect.ignore(revoke))`. That is
  `kalfa/codehost/src/github/CodeHostGitHub.ts` `give`, lines after `const end`. No `restore` dance (2981): auth-app's `request` runs
  in its own fiber through `Effect.runPromiseExitWith`, and `asking` hands auth-app's Promise no abort signal, so nothing interrupts it.
- **Call 3, 90%: the login's error does not change.** `LoginFailed { login: "installation", cause: Undecodable }` with no failure under
  it, as L5 and L5b hold. `Effect.ignore` keeps the revoke's own failure (401, 404, 5xx, no answer) out of it. The revoke's outcome is on
  its own `github.call` span, as in 2711 and 2943. No new span key.
- **Call 4, 90%: the revoke goes with the issued token, as a per-call token.** `GitHub.call(RevokeToken, {}, { token: issued.token })`
  gives `Auth.Token`, which `withApp`'s service sends straight to the wire. Not as the login: an installation login's `Login` auth would
  ask auth-app for a token again, from inside auth-app's own ask.
- **Call 5, 90%: no 401 rule here.** Codehost's `revoke` reads GitHub's 401 as done because its outcome lands on the grant span. The
  login ignores every outcome, so the rule would change nothing. Codehost's `revoke` helper stays where it is.
- **Call 6, 90%: a token that is not text revokes nothing.** As in 2943: the call itself fails, and there is no token to send.
- **Call 7, 90%: not a setting.** Nobody wants a token they cannot use left live.
- **Call 8, 85% (mine): law ids and files.** `kalfa/github`'s L laws run L1 to L10 and L5b (searched every file); no open pull request
  touches `kalfa/github`. The new law is **L11**. `Login.test.ts` sits exactly at its `max-lines` cap (1324, `.oxlintrc.json:147`, a
  list that only shrinks), so L11 goes in a new `kalfa/github/src/Revoke.test.ts`, named like codehost's, and L5's one changed line
  must leave `Login.test.ts` at 1324 lines or fewer.
- **Call 9, 75% (mine): the (ud) and (ut) classes move to `Login.test-support.ts`.** T22 defines them inside `AccessToken.test.ts`;
  L11 needs the same eight and four. One definition keeps "(ud3)" meaning one thing in both laws. `AccessToken.test.ts` imports them;
  T22's text and assertions do not change. Cost: about 30 lines moved. The other way, a copy in the new file, costs nothing to move
  and lets the two lists drift.

## What I read

- `kalfa/github/src/internal/login.ts` whole: `request` (156-175), `asking` (84-95), `asLoginFailure` (56-81), `installationToken`,
  the service's `send` (263-272).
- `kalfa/github/src/AccessToken.ts` whole (`Issued`, `read`, `Answer`, `AccessToken`, after 3002).
- `kalfa/codehost/src/github/Routes.ts` (`RevokeToken`, 106-111), `CodeHostGitHub.ts` imports and 355-435 (`revoke`, `give`, `grants`).
- `kalfa/github/src/Login.test.ts` header, L5 (279-391), L5b (397-493), L7's use of `refusals` (606-615);
  `Login.test-support.ts` 140-365 (the fake, `FakeOptions` with `routeReply` and `unanswered`, `observe`) and `refusals` (514-555).
- `kalfa/github/src/AccessToken.test.ts` head and T22 (211-260), its classes (176-210).
- `kalfa/github/src/TestGitHub.ts`: a request no answer covers dies (line 221). So the fake must answer the revoke, or every law
  that reaches it dies; `Effect.ignore` does not catch a defect.
- `kalfa/github/src/Login.integration.test.ts` W8 and `login-worker.test-support.ts`: their token answers read, so no revoke.
- `GitHubLive.test.ts` token answers (1350, 2309): all read; no revoke reached.
- `kalfa/github/README.md` "Errors" (`LoginFailed`) and "Log in as the App", "A narrowed token of your own";
  `kalfa/codehost/README.md` 576-590.
- `.kalfa/quests/2943-revoke-undecoded-token-PLAN.md`, `.kalfa/quests/2981-revoke-on-interrupt-PLAN.md`.
- `.oxlintrc.json` `max-lines` overrides (145-147).
- Open pull requests: https://github.com/kamp-us/tea-fabrika/pull/3003 (2955) touches only `kalfa/codehost/src/AccessGrant.types.test.ts`
  and its plan; https://github.com/kamp-us/tea-fabrika/pull/2879 and the rest touch neither package's files below.

### Settled notes searched

`rg -il "revoke"`, `rg -il "installation token|auth-app"`, `rg -il "leak|token.*live"` over `.kalfa/decisions`, `.kalfa/glossary`,
`.kalfa/patterns`, `.kalfa/runbooks`. Bearing on this:

- **2655** (the App logs in with `@octokit/auth-app`): auth-app asks and keeps the token; we only answer its `request`. Kept: the revoke
  sits inside that `request`, and auth-app is not changed or wrapped.
- **1746** (a vendor client is its own package): `@kalfa/github` speaks GitHub's words. `RevokeToken` is GitHub's word.
- **GLOSSARY-MAP** ("GitHub is not a context ... The client names no operation"): see call 1's doubt.
- 0022, 1830, 1853, 1911 use "revoke" for Identity's keys, another context. No conflict.

## How others do it

- **Erlang/OTP:** a resource has one owner, and the owner closes it when it cannot hand it on. The login's `request` owns the token
  from the moment it reads it; when it cannot hand it to auth-app, it closes it. Cited from memory.
- **Effect 4.1.3:** `Effect.onError` runs its cleanup on any failure or interrupt of the guarded effect, and the outcome stays the
  original one. Already the shape in `CodeHostGitHub.ts` `give`; read there, not in effect's source this session.
- **OAuth 2.0, RFC 7009:** a client revokes a token it will not use. GitHub's `DELETE /installation/token` is that, sent with the
  token itself, answered 204. Cited from memory, as in 2711's and 2943's plans.

## The shape

### `kalfa/github/src/AccessToken.ts` (a sketch)

```ts
/**
 * Ends the installation token it is sent with, before it expires: `DELETE /installation/token`, sent with that token as the call's
 * own. GitHub answers 204 with no body, and 401 for a token it takes no more.
 *
 * @category routes
 */
export const RevokeToken = GitHub.route("DELETE /installation/token");
```

The header comment gains one sentence: `RevokeToken` ends a token the caller will not use.

### `kalfa/github/src/internal/login.ts` (a sketch)

```ts
import { AccessToken, Answer, read, RevokeToken } from "../AccessToken.ts";

Effect.flatMap(({ installation_id, ...narrowed }) =>
  GitHub.call(AccessToken, { params: { installation_id }, payload: narrowed }),
),
// The token is held from here. A step after it that fails ends it, since auth-app will never get it; the login fails as before.
Effect.flatMap((issued) =>
  read(issued).pipe(
    // auth-app reads GitHub's JSON, so the answer is written back into it.
    Effect.flatMap((answer) => Schema.encodeEffect(Answer)(answer).pipe(Effect.orDie)),
    Effect.onError(() => Effect.ignore(GitHub.call(RevokeToken, {}, { token: issued.token }))),
  ),
),
Effect.provideService(GitHub.GitHub, service),
```

The comment above `request` gains: "a token whose answer does not read is ended before the Promise rejects".

### `kalfa/codehost`

`CodeHostGitHub.ts`: `RevokeToken` comes from `@kalfa/github/AccessToken` (one import moves). `Routes.ts`: `RevokeToken` and its doc
go. Nothing else changes; P6 holds that the revoke still sends `DELETE /installation/token` with the token.

## One value traced through

World: installation login, draw `appId: 5`, key pair 0, marker `m4rk`; the fake's token route answers 201
`{ token: "ghs_m4rk", permissions: {...}, repository_selection: "all" }` (class (ud3), `expires_at` absent).

1. `GitHubLive.layer` builds; `withApp` runs the check: `installationToken(login, TOKEN_ROUTE)` asks auth-app.
2. auth-app signs a JWT and calls `request(route, payload)`. `Asked` decodes `{ installation_id }`.
3. `GitHub.call(AccessToken)` sends the token route with the JWT; the fake answers the body above. `Issued` reads: `token` is
   `Redacted("ghs_m4rk")`, the rest kept unread. The `github.call` span ends ok, 201.
4. `read(issued)` fails `GitHubError { operation: TOKEN_ROUTE, reason: Undecodable { side: "answer" } }`.
5. `onError` runs: `GitHub.call(RevokeToken, {}, { token })` → `Auth.Token` → the wire sends `DELETE /installation/token` with
   `ghs_m4rk`. The fake answers 204. Its `github.call` span ends ok.
6. The fiber's exit is the failure of step 4; `request` throws `Refused(cause)`; auth-app's Promise rejects; `asking` maps it with
   `asLoginFailure`: `LoginFailed { login: "installation", cause: Undecodable { side, message } }`, no failure under it.
7. The Layer fails with that. The fake saw `[TOKEN_ROUTE, "DELETE /installation/token"]`, the second with `ghs_m4rk`.

Today, step 5 does not happen: the fake sees only the token route, and `ghs_m4rk` stays live.

## Generators

Every class runs over L5's `drawn` (`Login.test-support.ts`), 10 runs, `SEED`, through the fake's existing `tokenReply`, `routeReply`
and `unanswered` hooks. Tokens are the fake's drawn `ghs_<marker>` text, never a real one. The base answer is `tokenOk`'s body with
`token: ghs_<marker>`.

Moved from `AccessToken.test.ts` to `Login.test-support.ts`, unchanged in meaning (call 9):

- **(ud1) to (ud8), a detail that does not read while the token does:** `expires_at` `"soon"`, `""`, absent, `5`;
  `repository_selection: "some"`; `repositories` a string; one repository with `id: "1"`; `single_file: 7`. Each passes `Issued` and
  reaches `read`, the step the revoke guards.
- **(ut1) to (ut4), a token that is not text:** `token` absent, `7`, `null`, `{ held: <token> }`. Each fails `GitHub.call(AccessToken)`
  before any token is held.

New:

- **(rt1) to (rt4), how the login's revoke ends,** by `routeReply` / `unanswered` on `DELETE /installation/token`: (rt1) 401, (rt2)
  404, (rt3) 500, (rt4) no answer. Each passes the token step and `read`'s failure and reaches the `Effect.ignore`.
- **(ok), a readable answer:** `tokenOk` itself. It passes every step and reaches the guard's success side.

Not drawn: a rate-limited revoke. The fake's wire does not wait, and a wait under the test clock would only test the wire, not this
rule.

## Laws

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Kind | Generated inputs                                                                                 | Plant (the wrong product rule that turns it red)                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **L11, new** (`kalfa/github/src/Revoke.test.ts`): "L11 test: an installation login whose token answer has a token but a detail that does not read, (ud1) to (ud8), sends DELETE /installation/token once, right after the ask, with that very token as its own and no body, and fails as L5 says, LoginFailed { login: installation, cause: Undecodable } with no failure under it; however that revoke ends, (rt1) to (rt4), the failure is the same; an answer whose token is not text, (ut1) to (ut4), and a readable one, (ok), send no revoke; no form of the key or the token shows in an error, a span or a log line". Per case: `seen` routes in order, the revoke's `tokenOf`, the exit's `GitHubError` fields as L5 reads them, `shown(run)` against `secretsOf` | test | Yes: `drawn`, (ud1) to (ud8) by (rt0: 204, the default) and (rt1) to (rt4), (ut1) to (ut4), (ok) | No revoke, today's code ((ud) red: seen is the ask alone). The revoke sent as the login, `GitHub.call(RevokeToken, {})` ((ud) red: it asks auth-app for a token again and is not sent with `ghs_<marker>`). `Effect.ensuring` in place of `onError` ((ok) red: a revoke after a good ask). `Effect.tapError(() => revoke)` without `ignore` ((rt1) to (rt4) red: the login fails with the revoke's error). `onError` wrapped around the call too, revoking with the login's token ((ut) red: a revoke is sent) |
| **L5, one line changed** (`Login.test.ts`): `refusals` entries gain `followedBy`, `[REVOKE_ROUTE]` for "a 201 with no expires_at" and `[]` for the rest; "only the check" becomes `[one.route, ...each.followedBy]`. Title: "and nothing else is sent" becomes "and nothing else is sent but the revoke of a token whose answer does not read". Net 0 lines                                                                                                                                                                                                                                                                                                                                                                                                                | test | As today                                                                                         | As today; and no revoke ("no expires_at" red)                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **L5b, L7, unchanged**: they now reach the revoke through "a 201 with no expires_at" (L5b at a later call, L7 for what shows) and pass because the fake answers it 204                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | test | As today                                                                                         | L7: a revoke span that shows the token (red)                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **T22, unchanged** (`AccessToken.test.ts`): imports (ud) and (ut) from `Login.test-support.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | test | As today                                                                                         | As today                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| **P6, unchanged** (`kalfa/codehost/src/github/Revoke.test.ts`): still holds that the adapter's revoke sends `DELETE /installation/token` with the token, so it holds the route's move                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | test | As today                                                                                         | `RevokeToken` moved with another route text (red)                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

No lint law: whether a token is revoked is a run-time fact no rule reads. No type law: the route's shape is held by P6 and L11 sending
it. Host-only: none; the fake stands in for GitHub, as in L1 to L10.

## Files

| File                                          | What changes                                                                                                                                                                                               | Product lines expected |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `kalfa/github/src/AccessToken.ts`             | `RevokeToken` and its doc; one header sentence                                                                                                                                                             | +9                     |
| `kalfa/github/src/internal/login.ts`          | the guarded block in `request`; import; one comment line                                                                                                                                                   | about +6, -2           |
| `kalfa/codehost/src/github/CodeHostGitHub.ts` | `RevokeToken` imported from `@kalfa/github/AccessToken`                                                                                                                                                    | +1, -1                 |
| `kalfa/codehost/src/github/Routes.ts`         | `RevokeToken` and its doc go                                                                                                                                                                               | -7                     |
| `kalfa/github/src/Login.test-support.ts`      | `REVOKE_ROUTE`; the fake answers it 204 (`{ status: 204, headers: {}, body: "" }`); `refusals` entries gain `followedBy`; (ud) and (ut) moved in, typed over any JSON object, with `leftOut` and `changed` | 0 (about +40)          |
| `kalfa/github/src/Revoke.test.ts`             | new: L11, header naming it and its plants                                                                                                                                                                  | 0 (about +150)         |
| `kalfa/github/src/Login.test.ts`              | L5's one line and title; must stay at 1324 lines or fewer                                                                                                                                                  | 0 (net 0)              |
| `kalfa/github/src/AccessToken.test.ts`        | (ud), (ut), `leftOut`, `changed` imported, not defined                                                                                                                                                     | 0 (about -30)          |
| `kalfa/github/README.md`                      | "A narrowed token of your own": a bullet for `RevokeToken`. "Log in as the App": a token whose answer does not read is ended at once, and the login fails as before                                        | 0 (about +5)           |

`kalfa/codehost/README.md` and `GLOSSARY.md` do not change: neither names where the route lives.

### Overlap with other lanes

- https://github.com/kamp-us/tea-fabrika/pull/3003 (2955) edits `kalfa/codehost/src/AccessGrant.types.test.ts`. This plan touches no
  `AccessGrant` file or test.
- No open pull request touches `kalfa/github`, `CodeHostGitHub.ts` or `Routes.ts`.

## Size

One pull request, about 1 agent hour, in this order, each slice landing whole and green:

1. Laws first, red on main: the fake's revoke answer, `followedBy`, the moved classes (T22 stays green), L5's line, and L11. L11's (ud)
   cases are red (no revoke); L5 is red on "no expires_at" until the build.
2. The product: `RevokeToken` in `AccessToken.ts`, the guarded block in `login.ts`, codehost's import and `Routes.ts`. L11 and L5 green;
   L5b, L7, T22, P6 stay green.
3. The README lines.

## Glossary

No new word. `@kalfa/github` has no glossary (GLOSSARY-MAP: GitHub is not a context); `RevokeToken`'s doc says what it does.

## What this plan cannot tell

- **A token that is not text stays live,** as after 2943. GitHub's description says `token` is a string.
- **A token auth-app gets and then drops.** After `request` resolves, auth-app 8.3.1 reads `data` and caches it. If it threw there, the
  token would stay live. Not seen in its code path as cited in `login.ts`'s SAFETY note; not re-read this session.
- **A revoke that dies.** `Effect.ignore` ignores failures, not defects. A defect in the revoke would ride along in the login's cause.
  The live wire turns network errors into `Unavailable`, a failure; the same holds in codehost's `give`.
- **No real GitHub run.** The (ud) answers are drawn; GitHub has not been seen sending one. The 204 comes from 2711's reading of GitHub's
  description.

## Open questions

None for the owner. Two for the lead, each with my lean:

1. Route home: `@kalfa/github/AccessToken` (80%) or a private route in `login.ts`?
2. (ud)/(ut) classes: move to support file (75%) or copy into L11's file?

## Findings

None new. The two 2943 Findings stand: this ticket is the first, and the repeated T ids in `kalfa/github` (`T1`, `T20`, `T21`) are
unchanged; L11 adds no repeat.
