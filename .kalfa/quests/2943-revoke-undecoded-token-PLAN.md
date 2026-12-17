# Plan: revoke a token whose answer fails to decode (ticket 2943)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2943, found while planning
https://github.com/kamp-us/tea-fabrika/issues/2711 (merged as https://github.com/kamp-us/tea-fabrika/pull/2945, commit
`19da791`). Version: today's tooling, `kalfa/github` and `kalfa/codehost`, no `next/` file. Checked against main at `19da791`.
Installed: effect 4.1.3 (patched), `@octokit/auth-app` 8.3.1 (`pnpm-lock.yaml`). One pull request; it says `Closes #2943`.

**Doubt first (call 6, 75%):** the same leak exists on the installation login's own token in `@kalfa/github`
(`kalfa/github/src/internal/login.ts`). This plan keeps that path behaving exactly as today and lists it under Findings for its own
ticket. The lead may want it in this pull request instead.

```ts
// Today. One Schema reads the whole answer, so a bad expires_at loses the token with it.
const answer = yield* GitHub.call(AccessToken, ...);   // fails Undecodable: the token GitHub made is never read
const end = revoke(github, answer.token);              // never reached; the token stays live for up to an hour

// After. The call reads the token alone; the rest is read in a second step, inside the block that revokes.
const issued = yield* GitHub.call(AccessToken, ...);   // { token: Redacted, every other field unknown }
const end = revoke(github, issued.token);
return yield* Effect.gen(function* () {
  const answer = yield* AccessToken.read(issued).pipe(Effect.mapError(readError));   // fails as today: HostUnreadable
  // ...the steps after the token, as today...
}).pipe(Effect.onError(() => Effect.ignore(end)));     // so a bad expires_at now revokes the token
```

## The answer

- **Call 1, 80%: the token route reads the token first, and `read` reads the rest.** `@kalfa/github/AccessToken`'s route keeps its
  name and its request. Its answer Schema becomes `Issued`: `token` as today (`RedactedFromValue(String)`), and each other field
  GitHub sends kept as `unknown`. A new `read(issued)` decodes those fields with the Schema `Answer` uses today and gives the same
  `Answer` value. It fails with the very error the call gives today: `GitHubError { operation: the token route, reason: Undecodable
  { side: "answer" } }`. This is the ticket's lean. It is the known way (Elm's `decodeValue` run twice on one `Value`, Go's
  `json.RawMessage`, below). The doubt (20%): it changes what `GitHub.call(AccessToken)` gives. Only two callers exist, both in this
  repo (`kalfa/codehost/src/github/CodeHostGitHub.ts:384`, `kalfa/github/src/internal/login.ts:162`), and the package is not
  published. Rejected shapes are under "How others do it".
- **Call 2, 90%: the codehost adapter moves the second read inside the block that revokes.** 2711 already wraps every step after the
  token in `Effect.onError(() => Effect.ignore(end))` (`CodeHostGitHub.ts:409`). `read` becomes that block's first step. Nothing else
  of 2711's shape changes: the revoke, its 401 rule, its silence on the grant span, the error the caller gets.
- **Call 3, 90%: the error stays the same.** A detail GitHub sent that does not read is `HostUnreadable` today, holding the client's
  `Undecodable` as its hidden cause (P2, P5). It stays so; only the revoke is new. `read` keeps the `SchemaError` as the
  `Undecodable`'s cause, as `GitHub.call` does for every other route (`kalfa/github/src/GitHub.ts`, `refusedBy`). That cause now holds
  the details only, never the token: `read` hands the decoder the fields without `token`. `withoutAnswer`
  (`CodeHostGitHub.ts:324`) stays, for the call's own failure, whose cause still holds the raw answer.
- **Call 4, 90%: a token that is not text revokes nothing.** If `token` is absent or not a string, there is no token to send.
  The call fails as today, and no revoke request goes.
- **Call 5, 85%: the login path reads through `read` and behaves exactly as today.** `login.ts` gains one `Effect.flatMap(read)`
  before it writes the answer back for auth-app. A bad detail still fails the login with `LoginFailed { cause: Undecodable }` whose
  cause holds nothing of its own (L5 holds that, unchanged).
- **Call 6, 75%: the login's own leaked token is not fixed here.** See the doubt at the top and Findings. Why: it is the service's own
  login, asked by auth-app inside a Promise, and the revoke route lives in `@kalfa/codehost` (2711's call 10). Fixing it moves the route
  into `@kalfa/github` and adds a revoke inside auth-app's `request`. That is a separate change with its own laws.
- **Call 7, 85%: the `github.call` span of the token route now ends ok on a bad detail.** The call itself read what it needed. The
  failure shows on the `codehost.grant` span as `HostUnreadable`, as today. No new span attribute: 2711 kept the adapter's own revoke
  off the grant span (P6 holds `{}`), and this plan follows that.
- **Call 8, 90%: not a setting.** Asked "is this a setting?": no. Nobody wants a token they cannot use left live.
- **Call 9, 85% (mine): law ids.** `kalfa/github` already uses T1 to T21 (with repeats, see Findings). The new law there is **T22**.
  In `kalfa/codehost`, P6 is the revoke law; it widens rather than a new P7, since the new classes are more cases of "a failure after
  the token step".

## What I read

- `kalfa/github/src/AccessToken.ts` whole, `AccessToken.test.ts` whole (T1 to T3), `GitHub.ts` (`route`, `refuse`, `refusedBy`,
  `prepare`, `read`, `run`, `call`, `Undecodable`, `GitHubError`), `internal/Check.ts` (`Walk`, `FitsAnswer`: a field read as
  `unknown` passes), `internal/login.ts` (`asLoginFailure`, `withApp`), `Login.test.ts` L5 and `Login.test-support.ts` `refusals`,
  `Package.test.ts` P1 (pins entry points, not members), `kalfa/github/README.md` "A narrowed token of your own".
- `kalfa/codehost/src/github/CodeHostGitHub.ts` whole, `Client.ts` (`readError`), `Grants.test-support.ts` (the fake, `stepFailures`,
  `grantWith`, the revoke route), `Grants.test.ts` head, P2 and P5, `Revoke.test.ts` whole (P6).
- `.kalfa/quests/revoke-refused-grant-PLAN.md` (2711's plan) and commit `19da791`.
- `kalfa/codehost/README.md` "Access grants on GitHub", `kalfa/codehost/GLOSSARY.md` **Revoke**.
- effect 4.1.3 `src/Schema.ts`: `catchDecoding` (5556) and `catchDecodingWithContext` (5582) hand the handler only the `Issue`, never
  the input, so neither can give the token back.
- Open pull requests on these packages: only https://github.com/kamp-us/tea-fabrika/pull/2985 (`Frozen.test.ts`,
  `Moves.test-support.ts`). Ticket https://github.com/kamp-us/tea-fabrika/issues/2955 (a types law on `AccessGrant.ts`'s exports).

### Settled notes searched

`rg -il "undecod|decode.*token|token.*decode|installation token"` and `rg -il "revoke|partial decod|RawMessage"` over
`.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks`. Bearing on this:

- **1746** (a vendor client is its own package): `@kalfa/github` speaks GitHub's words and keeps no token. `Issued` and `read` are in
  GitHub's words; the token becomes a grant only in `@kalfa/codehost/github`. No conflict.
- **GLOSSARY-MAP** ("GitHub is not a context"): `@kalfa/github` has no glossary, so `Issued` gets no entry. Its doc comment and README
  say what it is.
- **2711's plan**, call 10: the revoke route stays in `kalfa/codehost/src/github/Routes.ts`. Kept.
- 0022, 1830, 1853, 1911 use "revoke" for Identity's keys, another context. No conflict.

## How others do it

- **Elm (`elm/json`):** a `Decoder` is a value, and `decodeValue` runs one over a `Value`. Two decoders can read the same `Value`
  apart: `field "token" string` succeeds even when a full record decoder fails on another field. That is this design: one read for the
  token, one for the rest. Cited from memory, not read this session.
- **Erlang/OTP:** a resource has one owner, and the owner closes it. Reading the token makes the adapter its owner, so it must be able
  to read it even when the rest of the answer is wrong. Then the adapter closes it as 2711 does.
- **Go `encoding/json`:** `json.RawMessage` "can be used to delay JSON decoding": decode the envelope you need now, keep the rest raw,
  decode it later. Rust's `serde_json::value::RawValue` is the same idea. Cited from memory.
- **Effect 4.1.3 Schema:** a `Struct` decodes all or nothing. `Schema.Unknown` keeps a field as it came (already used for
  `permissions`). `catchDecoding` cannot help, since its handler gets the `Issue` and not the input (read, `src/Schema.ts:5556`).
- **OAuth 2.0, RFC 7009:** a client revokes a token it will not use. Cited from memory, as in 2711's plan.

Rejected shapes:

- **Put the Redacted token on the `Undecodable` error.** Rejected: an error never holds a token (`kalfa/github/README.md`, "What
  never shows"; `GitHubError` keeps its reason off spans). An error is data that is logged and encoded.
- **A second token route in `@kalfa/codehost`, with a loose answer.** Rejected: the t2662 plan's answered question put the token route
  in `@kalfa/github/AccessToken` (`.kalfa/quests/t2662-PLAN.md:647`). Two routes for one endpoint would drift.
- **A `_tag` union as the route's answer (`Read | Unread`).** It works, but every caller must match it, the same cost as `read`,
  and the full read's failure message is mixed into a union's failure with the other member's. Two plain steps read better.

## The shape

### `kalfa/github/src/AccessToken.ts` (a sketch; names as built)

```ts
// What a token answer holds beside its token, read as today.
const details = {
  expires_at: Schema.DateTimeUtcFromString,
  // Read whole: a Struct of the known permissions would drop a key GitHub adds later.
  permissions: Schema.optionalKey(Schema.Unknown),
  repository_selection: Schema.optionalKey(Schema.Literals(["all", "selected"])),
  repositories: Schema.optionalKey(
    Schema.Array(Schema.Struct({ id: Schema.Int, name: Schema.String, full_name: Schema.String })),
  ),
  single_file: Schema.optionalKey(Schema.String),
};

const token = Schema.RedactedFromValue(Schema.String);

/** GitHub's answer to a token ask, read whole: unchanged, and still what auth-app is handed back. */
export const Answer = Schema.Struct({ token, ...details });

/**
 * GitHub's answer read only as far as its token: the token, Redacted from the moment it is read, and every other field as GitHub
 * sent it, unread. So a caller holds the token, and can end it, even when the rest does not read. `read` reads the rest.
 */
export const Issued = Schema.Struct({
  token,
  expires_at: Schema.optionalKey(Schema.Unknown),
  permissions: Schema.optionalKey(Schema.Unknown),
  repository_selection: Schema.optionalKey(Schema.Unknown),
  repositories: Schema.optionalKey(Schema.Unknown),
  single_file: Schema.optionalKey(Schema.Unknown),
});

export const AccessToken = GitHub.route("POST /app/installations/{installation_id}/access_tokens", {
  auth: "app",
  payload: /* as today */,
  success: Issued,
});

/**
 * Reads the rest of an issued token's answer. Fails as the call failed before: `GitHubError` of the token route, `Undecodable`
 * answer, its `SchemaError` as the cause. The decoder is never handed the token, so no failure holds it.
 */
export const read = (issued: typeof Issued.Type): Effect.Effect<typeof Answer.Type, GitHub.GitHubError> => {
  const { token, ...rest } = issued;

  return Schema.decodeUnknownEffect(Schema.Struct(details))(rest).pipe(
    Effect.map((each) => ({ token, ...each })),
    Effect.mapError(
      (error) =>
        new GitHub.GitHubError({
          operation: AccessToken.route,
          reason: new GitHub.Undecodable({ side: "answer", message: error.message, cause: error }),
        }),
    ),
  );
};
```

`Issued` passes the route check: `Walk` accepts a field the caller reads as `unknown` (`internal/Check.ts`, the comment above `Walk`).
The header comment and the route's doc gain one sentence each: the call reads the token; `read` reads the rest.

### `kalfa/github/src/internal/login.ts`

```ts
Effect.flatMap(({ installation_id, ...narrowed }) =>
  GitHub.call(AccessToken, { params: { installation_id }, payload: narrowed }),
),
Effect.flatMap(read), // new: the same failure as before, read by asLoginFailure as before
Effect.flatMap((answer) => Schema.encodeEffect(Answer)(answer).pipe(Effect.orDie)),
```

### `kalfa/codehost/src/github/CodeHostGitHub.ts`

```ts
type TokenAnswer = typeof AccessToken.Answer.Type; // was GitHub.Success<typeof AccessToken>

const issued = yield* GitHub.call(AccessToken, { /* as today */ }).pipe(
  Effect.mapError((error) => readError(withoutAnswer(error))),
);
const end = revoke(github, issued.token);

return yield* Effect.gen(function* () {
  // The rest of GitHub's answer, read here so a detail that does not read still ends the token.
  const answer = yield* read(issued).pipe(Effect.mapError(readError));
  const actions = /* as today */;
  // ...repositories, bot, account as today...
  return { account, repositories, actions, expires: answer.expires_at, secret: answer.token, revoke: end };
}).pipe(Effect.onError(() => Effect.ignore(end)));
```

`give`'s doc and `grants`' doc say a token whose other fields do not read is ended too. About +4 and -2 product lines.

## One value traced through

World: repository `Ab/c-1`, ask (b), `codehost.grant.wider = true`, GitHub fake with its token answer changed to `expires_at: "soon"`
(class (ud), the first of (ud1)).

1. `give`: the installation step answers `id`, `app_slug: "a-test-app"`.
2. The token step: the fake writes `{ token: "ghs_7x9", expires_at: "soon", permissions: {...}, repository_selection: "selected",
   repositories: [...] }` with 201 and keeps `ghs_7x9` in `handed`. `GitHub.call` decodes `Issued`: `token` reads, every other
   field is kept unread. The call succeeds; its span ends ok with status 201.
3. `end = revoke(github, Redacted(ghs_7x9))`.
4. Inside the guarded block, `read(issued)` decodes `{ expires_at: "soon", permissions, ... }` without the token and fails
   `GitHubError { operation: TOKEN_ROUTE, reason: Undecodable { side: "answer", message: "...", cause: SchemaError } }`.
   `readError` makes it `HostUnreadable` with that failure as its hidden cause.
5. `onError` runs `Effect.ignore(end)`: `DELETE /installation/token` with `Auth.Token(ghs_7x9)`. The fake answers 204 and keeps
   `ghs_7x9` in `revoked`.
6. The core gets `HostUnreadable` from `give` and fails the grant with it, as today. The fake holds `handed = revoked = [ghs_7x9]`;
   sent is the installation, the token, then the revoke (no user step). The grant span has no revoke key.

Today, step 2 fails, `ghs_7x9` is never read, and `revoked = []`.

## Generators

Every codehost class runs over `grantScene` / `grantWorld` (`AccessGrant.test-support.ts`), 100 runs, `SEED`, as P6 does today,
through the fake's existing `token` hook. No change to `Grants.test-support.ts` is needed. Every `kalfa/github` class runs over T2's
`answers` arbitrary (`AccessToken.test.ts`), 100 runs, `SEED`. Reused: (k4), (k5), (k6), (k9), (ac0), (f1) to (f9), (rt), (w).

New classes:

- **(ud), a detail that does not read while the token does.** Each passes the token's decode and reaches `read`'s decode of one
  field: (ud1) `expires_at: "soon"`, (ud2) `expires_at: ""`, (ud3) `expires_at` absent, (ud4) `expires_at: 5`, (ud5)
  `repository_selection: "some"`, (ud6) `repositories` a string, (ud7) one repository with `id: "1"`, (ud8) `single_file: 7`.
  (ud1) and (ud2) are today's (k10) cases, so P2 and P5 already draw them.
- **(ut), a token that is not text.** Each fails the call's own decode before `read`: (ut1) `token` absent, (ut2) `token: 7`, (ut3)
  `token: null`, (ut4) `token: { held: <the drawn token> }` (today's (k10) "a token that is no text").

## Laws

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Kind | Generated inputs                                      | Plant (the wrong product rule that turns it red)                                                                                                                                                                                                                                                                                                                         |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **T22, new** (`kalfa/github/src/AccessToken.test.ts`): "T22 test: the token reads whatever else GitHub's answer holds: for each detail that does not read, (ud1) to (ud8), the call gives the token, Redacted and GitHub's text, and `read` fails GitHubError of the token route with an Undecodable answer, with no form of the token in its text, its JSON, Node's inspect or its cause's inspect; for each token that is not text, (ut1) to (ut4), the call itself fails Undecodable answer; a readable answer reads to what T2 says"                                                                                    | test | Yes: `answers` of T2, each class applied to each draw | The route's answer stays `Answer` ((ud) red: the call fails). `read` hands the decoder the whole `issued` with the token's plain text ((ud) no-token line red). `read` fills a default for a bad `expires_at` ((ud1) red: it succeeds). `read` fails with `side: "input"` or another operation (red). `Issued` reads `token` as `Unknown` ((ut2) red: the call succeeds) |
| **T2, changed** (`AccessToken.test.ts`): runs `GitHub.call(AccessToken)` then `read`. Title unchanged                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | test | As today                                              | As today, through `read`                                                                                                                                                                                                                                                                                                                                                 |
| **T3, changed** (`AccessToken.test.ts`): no form of the token in the text, JSON or inspect of what the call gives, nor of what `read` gives. Title gains "and of what read gives"                                                                                                                                                                                                                                                                                                                                                                                                                                           | test | As today                                              | `Issued` reads `token` as a plain `String` (red)                                                                                                                                                                                                                                                                                                                         |
| **P6, changed** (`kalfa/codehost/src/github/Revoke.test.ts`): the (pt) list gains (ud1) to (ud8): each revokes the token GitHub gave, once, with that token, fails `HostUnreadable` with the client's `Undecodable` as its hidden cause, and puts no revoke key on the grant span; each with the revoke broken by the drawn (rt) failure fails the same. A new loop over (ut1) to (ut4): `HostUnreadable` as today, no revoke sent, nothing revoked. Title gains "a token answer whose other fields do not read revokes its token; one whose token is not text revokes nothing". The `reached` list gains `(ud)` and `(ut)` | test | Yes: `grantScene`, the classes named                  | `read` stays outside the `onError` block, before `end` ((ud) red: nothing revoked). `read` runs before the call's `token` is taken, as one step again ((ud) red). The adapter revokes on a failed call by sending whatever `token` field was there ((ut) red: a revoke is sent). `read`'s failure mapped to `HostRefused` ((ud) error line red)                          |
| **P5, unchanged text** (`Grants.test.ts`): its (k10) cases now go through `read`, so it also holds that `read`'s error and its hidden cause carry no form of the token                                                                                                                                                                                                                                                                                                                                                                                                                                                      | test | As today                                              | `read` hands the decoder the token's plain text (the (k10) expires soon line red)                                                                                                                                                                                                                                                                                        |
| **P2, unchanged**: (k10) is still `HostUnreadable`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | test | As today                                              | As today                                                                                                                                                                                                                                                                                                                                                                 |
| **L5, unchanged** (`Login.test.ts`): a 201 with no `expires_at` still fails the installation login with `LoginFailed { cause: Undecodable }` holding no failure of its own                                                                                                                                                                                                                                                                                                                                                                                                                                                  | test | As today                                              | `login.ts` skips `asLoginFailure`'s strip for `read`'s failure (red). Skipping `read` itself does not compile: auth-app is handed `Answer`'s encoding                                                                                                                                                                                                                    |

No lint law: whether a token is revoked is a run-time fact no rule reads. No type law: `Issued`'s fields are `unknown`, so a caller that
skips `read` and uses `expires_at` as a time does not compile already; a type test would pin the compiler, not our rule.

## Files

| File                                                                 | What changes                                                                                                                                       | Product lines expected    |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| `kalfa/github/src/AccessToken.ts`                                    | `details`, `token`, `Answer` built from them (same Schema), `Issued`, the route's `success: Issued`, `read`, header and doc sentences              | about +35                 |
| `kalfa/github/src/internal/login.ts`                                 | `Effect.flatMap(read)` before the write-back; import                                                                                               | +2                        |
| `kalfa/codehost/src/github/CodeHostGitHub.ts`                        | `TokenAnswer`; `read` moved inside the guarded block; `give`'s and `grants`' docs                                                                  | about +4, -2              |
| `kalfa/github/src/AccessToken.test.ts`                               | T22; T2 and T3 through `read`; header comment names T22                                                                                            | 0 (about +100 test lines) |
| `kalfa/codehost/src/github/Revoke.test.ts`                           | P6's (ud) and (ut); header comment                                                                                                                 | 0 (about +50)             |
| `kalfa/github/README.md`                                             | "What comes back": the call gives the token and the rest unread; `read` reads the rest and fails as the call did                                   | 0 (about +5)              |
| `kalfa/codehost/README.md`                                           | grant section (580-583): a token answer whose details do not read is now ended; only a token that is not text, and one made mid-request, stay live | 0 (about +3)              |
| `kalfa/codehost/src/github/Grants.test-support.ts`, `Grants.test.ts` | none: the fake's `token` hook already makes every class                                                                                            | 0                         |

### Overlap with other lanes

- https://github.com/kamp-us/tea-fabrika/pull/2985 edits `kalfa/codehost/src/Frozen.test.ts` and `Moves.test-support.ts`. This plan
  touches neither, and no shared test helper.
- Ticket https://github.com/kamp-us/tea-fabrika/issues/2955 is a types law over `AccessGrant.ts`'s exports. This plan does not touch
  `AccessGrant.ts` or its tests.
- Ticket https://github.com/kamp-us/tea-fabrika/issues/2981 (the interrupt gap): this plan does not move the gap. `read` goes inside the
  guarded block, after the spot 2981 names (`CodeHostGitHub.ts`, the comment after `const end`), so 2981's fix and this one touch
  neighboring lines in `give`. Line drift only.

## Size

One pull request, about 1 agent hour, in this order, each slice landing whole and green:

1. Laws first, red on main: T22 and the T2/T3 changes, P6's (ud) and (ut). The `kalfa/github` laws call `read`, which does not exist
   yet, so they are red by not compiling; P6's new classes run and fail (nothing revoked).
2. `@kalfa/github`: `Issued`, `read`, the route's answer, `login.ts`; and in the same slice `CodeHostGitHub.ts`, since the route's new
   answer does not compile there otherwise. T22, T2, T3, P6 turn green; L5, P2, P5 stay green.
3. Both READMEs.

## Glossary

No new Code hosting word. `Issued` and `read` are `@kalfa/github`'s, which has no glossary (GLOSSARY-MAP: GitHub is not a context);
`Issued`'s doc comment says what it is. **Revoke** in `kalfa/codehost/GLOSSARY.md` says what revoking is and that the core revokes every
answer it refuses. The adapter's own revoke on a failed step, added in 2711, is not in it, and this plan adds one more such case. Its
text does not change here: the README carries the adapter's rule, as it did after 2711.

## What this plan cannot tell

- **A token that is not text stays live.** If GitHub ever sends one, nothing here can end it. GitHub's description says `token` is a
  string, so this is a malformed answer we have never seen.
- **The installation login's own token** still stays live when its answer's details do not read. Findings, and call 6.
- **An interrupt** between the token call and the guarded block still skips the revoke:
  https://github.com/kamp-us/tea-fabrika/issues/2981.
- **No real GitHub run.** The (ud) classes are drawn; GitHub has not been seen sending one. The 204 and 401 of the revoke come from
  2711's reading of GitHub's description and the fake.
- **Whether effect's `SchemaError` message ever quotes a value.** The README says `Undecodable`'s message holds no value. T22 checks
  only the token's forms, since the details hold no secret.

## Open questions

None for the owner. One for the lead:

1. Login's leaked token: own ticket (my lean, 75%), or this pull request?

## Findings

- **The installation login leaks a token the same way.** `kalfa/github/src/internal/login.ts:162` asks for the service's own
  installation token through auth-app. When a detail of the answer does not read, the login fails `LoginFailed { cause: Undecodable }`
  (L5's "a 201 with no expires_at" class, `Login.test-support.ts`, `refusals`), and the token GitHub made stays live for up to an hour.
  After this plan the token is read before the failure, so a fix only needs a revoke there. That revoke needs `DELETE
  /installation/token` in `@kalfa/github`, where today it is a codehost route (`kalfa/codehost/src/github/Routes.ts`, `RevokeToken`).
  Needs its own ticket.
- **Law ids repeat in `kalfa/github`.** `T1` names four laws (`AccessToken.test.ts:57`, `GitHub.test.ts:80` and `:118`,
  `GitHub.types.test.ts:309`, `GitHubLive.types.test.ts:80`), and `T20` and `T21` two each (`GitHub.types.test.ts:833` and
  `Login.types.test.ts:70`; `Login.types.test.ts:75` and `TestGitHub.types.test.ts:239`). A plant note or a review that names "T1"
  points at several laws. Same kind of finding as 2711's two T7s in `kalfa/codehost`.
