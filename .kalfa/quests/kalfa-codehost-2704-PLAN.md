Plancheck-Version: 3

# Plan: @kalfa/codehost, a refusal says why (ticket 2704)

This is the kalfa packages (`kalfa/`), today's tooling: not today's frozen app and not `next/`. Ticket:
https://github.com/kamp-us/tea-fabrika/issues/2704, found as finding 3 of the review of
https://github.com/kamp-us/tea-fabrika/pull/2693 (https://github.com/kamp-us/tea-fabrika/pull/2693#issuecomment-7269363649).
Map: https://github.com/kamp-us/tea-fabrika/issues/2659, decision 4 ("record wide").

## Doubts, read first

- **The GitHub facts were not read live this session.** docs.github.com is outside this session's network. What GitHub
  does on a transferred issue (follows a 301), a deleted one (410) and a hidden one (404) comes from the 2663 plan
  (`.kalfa/quests/kalfa-codehost-2663-PLAN.md`) and from RFC 9110. Nothing below depends on a fact the fakes do not
  already model, so no law needs a live call.
- **A change request asked of an issue's number costs one more read, only when refused (75%).** GitHub's pulls route
  answers 404 for an issue's number, the same as for nothing at all. To say `kind` and not `missing`, the check reads the
  issues route after that 404. The success path is unchanged. The other way, the issues route for both kinds, saves the
  read but rests on how GitHub answers a pull request's number when a repository has issues turned off, which nobody
  here has seen. See "Calls taken", 3.
- **The parallel plan for https://github.com/kamp-us/tea-fabrika/issues/2809 part 2** (`HostUnreadable` on a commit)
  lands first and may touch `Errors.ts`, `HostCommit.ts` and, likely, `Commit.ts`'s `beforeRef`. This plan touches only
  the `HostRefused` class in `Errors.ts` and the `ClientError` and `Undecodable input` lines of `beforeRef`. It needs
  nothing from 2809. Rebase on it; the overlap is at most `beforeRef`'s few lines.

## What changes, in one paragraph

`HostRefused` gets a required `reason`, one of eight plain words, a Schema literal that encodes as itself and holds
no text from the host. Every place that makes a `HostRefused` picks one: the comment check (`kind`, `moved`,
`missing`), the grant guard (`grant`, `expired`), the token's letter case (`letter_case`), `/memory`'s rules (`kind`,
`missing`, `letter_case`), and the mapping of the client's failures (`login`, `missing`, `denied`). The cause stays as
it is, hidden. A ledger record of a refusal is then `{ "_tag": "HostRefused", "reason": "kind" }`, with
`"cause": "<redacted>"` when a client failure is under it.

```ts
// Sketch. kalfa/codehost/src/Errors.ts: the whole idea.
export class HostRefused extends Schema.TaggedError<
  HostRefused,
  { readonly brand: unique symbol }
>()("HostRefused", {
  reason: Schema.Literals([
    "login",
    "grant",
    "expired",
    "missing",
    "kind",
    "moved",
    "letter_case",
    "denied",
  ]),
  cause: Schema.optional(Hidden.Cause),
}) {}

new HostRefused({ reason: "kind" }); // an issue number that is a change request
new HostRefused({}); // type error: a refusal always says why
```

## Searched first

- `rg -il "refus|reason" .kalfa/decisions .kalfa/glossary .kalfa/patterns .kalfa/runbooks`, and "error reason",
  "reason field", "errors carry": no decision on `HostRefused`. Read every hit that is about errors:
  - `.kalfa/patterns/effect-errors-keep-their-cause.md`: an error keeps its cause; its own example is
    `LedgerError`'s `reason: Schema.Literals(["unreachable", "bad_row", "storage", "refused", "crypto"])`, required,
    snake_case, beside an optional cause. This plan copies that shape.
  - `.kalfa/glossary/GLOSSARY-MAP.md`: "stop reason" and "exit reason" are other contexts' words. `reason` inside an
    error is the plain key, as `design.md` says ("`reason`, not `reasonCode`").
- In the package: `GrantRefused` already has a required `reason: Schema.Literals(["repositories", "narrower", "wider",
  "expired"])` (`kalfa/codehost/src/Errors.ts:89`), and its span writes it as `kalfa.codehost.grant.refused`
  (`AccessGrant.ts:243-248`). `MemoryHost.BadHost` has `reason: Schema.Literals(["held", "not held"])`. `HostRefused` is
  the one refusal with no why.
- The 2663 plan chose "a guard of the core has no failure under it and no cause" (its line 339). That was about the
  cause, not a reason; this plan keeps it: a guard still gives no cause.
- `node_modules/effect` is 4.1.3 (lockfile's). `Schema.Literals` and `Schema.TaggedError` with a required field are
  used the same way in `Errors.ts` today.

## How others do it

- **Erlang/OTP: `{error, Reason}`.** Every failure of `file:open/2` is a tuple with a reason atom: `enoent`, `eacces`,
  `eisdir`. The reason is never left out; it is the whole point of the tuple. (OTP `file` module docs.)
- **Elm: `Http.Error`** is `BadUrl | Timeout | NetworkError | BadStatus Int | BadBody String`: each failure is one
  case, and the case says why. (`elm/http`, `Http.Error`.)
- **Effect: `PlatformError`'s `SystemError`** carries a required, normalized `_tag` (`NotFound`, `PermissionDenied`,
  `TimedOut`, ...) beside an optional `cause` (`node_modules/effect/src/PlatformError.ts:79-121`, read). A fixed set of
  words for why, the raw failure kept underneath.
- **Industry: gRPC's `ErrorInfo.reason`** (Google AIP-193): every error carries "a constant value that identifies the
  proximate cause", in a fixed set, safe to log, separate from the free-text message. HTTP itself splits 401, 403, 404,
  410 and 422, and RFC 9110 §15.5.5 says a 404 may hide that a thing exists from one not allowed to see it. That is why
  `missing` below means "not there, as far as this login can see".

All four make the reason required and closed. This plan does the same.

## The shape

### The reasons

| `reason`      | Means                                                                                                                                                           | Made by                                                |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `login`       | The host did not take the login: a key or App id it refused, a key that cannot sign, a token no header can carry, a 401                                         | `/github`'s client mapping                             |
| `grant`       | The access grant does not open this action on this repository (exact text)                                                                                      | the grant guard                                        |
| `expired`     | The access grant's time is up                                                                                                                                   | the grant guard                                        |
| `missing`     | Not there, as far as this login can see: a comment target not held in its repository, a repository with no installation, a 404 or 410 on a read                 | `/memory`'s rules, the comment check, `/github` reads  |
| `kind`        | The comment target is there, as the other kind (an issue's number asked as a change request, or the other way)                                                  | the comment check, `/memory`'s comment                 |
| `moved`       | The host answered about another number than the one asked (on GitHub, an issue transferred away)                                                                | the comment check on `/github`                         |
| `letter_case` | The host holds the asked repository under another letter case; Code hosting's paths are exact text                                                              | the token answer on `/github`, `/memory`'s grant       |
| `denied`      | The host's own no, for a reason it gave in its answer (a permission, a lock, a rule, a protection, a body it will not take); the hidden cause holds that answer | every other 4xx on `/github`; a `trouble` on `/memory` |

The order is the order a call meets them: the login, the grant, the target, the host's answer.

### `Errors.ts`

```ts
// Sketch.
/**
 * The host said no: the login or the access grant does not open it, the target is not there as asked, or the host refused it for a
 * reason of its own. `reason` says which, as a plain word safe to record; a failure under it is its hidden cause.
 */
export class HostRefused extends Schema.TaggedError<
  HostRefused,
  { readonly brand: unique symbol }
>()("HostRefused", {
  reason: Schema.Literals([
    "login",
    "grant",
    "expired",
    "missing",
    "kind",
    "moved",
    "letter_case",
    "denied",
  ]),
  ...fields,
}) {}
```

Only this class changes. The file doc's sentence on causes stays true and gains one: "`HostRefused` always says why,
by its `reason`."

### The grant's why lives on `AccessGrant` (domain logic in the domain object)

```ts
// Sketch. AccessGrant.ts, on the class.
/** Why the grant does not open this action on this repository at this instant, or none when it does. From `expires` on it is
 * `expired`, whatever was asked; before, a repository that is not the grant's (exact text) or an action it does not open is `grant`. */
refusal(repository: RepositoryPath, action: Action, at: DateTime.Utc): Option.Option<"expired" | "grant"> { ... }

/** True when the grant opens this action on this repository, exact text, at this instant: before `expires`, never at it. */
opens(repository: RepositoryPath, action: Action, at: DateTime.Utc): boolean {
  return Option.isNone(this.refusal(repository, action, at));
}
```

`opens` keeps its signature and meaning, so no caller of it changes. `expired` wins because an expired grant opens
nothing at all: "expired" is the truer why.

### `/github`: the client's failures

`Client.ts` gets one helper that both `readError` and `writeError` call, and `Commit.ts`'s `beforeRef` and `refWrite`
call the write side:

```ts
// Sketch. Client.ts.
/** The reason a `ClientError` refuses with. On a read, a 404 or 410 is GitHub's "not there, as far as this login can see". On a
 * write it is not: GitHub also answers 404 for a workflow file a token may not change, so a write's 4xx is `denied`. */
const refusedFor = (status: number, step: "read" | "write"): HostRefused["reason"] =>
  status === 401
    ? "login"
    : step === "read" && (status === 404 || status === 410)
      ? "missing"
      : "denied";
```

| Client failure                                                                                               | Today         | With a reason |
| ------------------------------------------------------------------------------------------------------------ | ------------- | ------------- |
| `ClientError` 401 (read or write)                                                                            | `HostRefused` | `login`       |
| `ClientError` 404 or 410 on a read (a list, the comment check, a grant step)                                 | `HostRefused` | `missing`     |
| any other `ClientError` on a read                                                                            | `HostRefused` | `denied`      |
| any `ClientError` but 401 on a write (comment post, object post, ref write, a commit's reads in `beforeRef`) | `HostRefused` | `denied`      |
| a ref write's 422 that the read-again cannot explain (`refWrite`)                                            | `HostRefused` | `denied`      |
| `Undecodable` input (a token no header can carry)                                                            | `HostRefused` | `login`       |
| `LoginFailed` over any cause but an outage (`loginError`)                                                    | `HostRefused` | `login`       |

`beforeRef` serves a commit's reads and its object posts, and GC10 pins a workflow file's 403, 404 or 422 there as a
refusal: it takes the write side, so a workflow refusal never reads as `missing`. The hidden cause is unchanged on
every row.

### `/github`: the comment check

The check reads as it does today, and a refusal now says which case. The decision is a pure function of the target
and GitHub's answer, beside `check`:

```ts
// Sketch. CodeHostGitHub.ts.
/** Why an issues-route answer is not the target asked, or none when it is. */
const refusal = (
  on: Comment.Target,
  answer: { number: number; pull_request?: {} },
): Option.Option<HostRefused["reason"]> =>
  answer.number !== on.id.number
    ? Option.some("moved")
    : (answer.pull_request !== undefined) !== (on._tag === "OnChangeRequest")
      ? Option.some("kind")
      : Option.none();
```

| Target         | Step                           | GitHub answers                                     | Code hosting                                                                                     |
| -------------- | ------------------------------ | -------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| issue          | `GET issues/{n}`               | 2xx, same number, no `pull_request`                | go on to post                                                                                    |
| issue          | same                           | 2xx with `pull_request`                            | `HostRefused` `kind`, nothing posted                                                             |
| issue          | same                           | 2xx of another number (a transfer GitHub followed) | `HostRefused` `moved`                                                                            |
| issue          | same                           | 404 or 410                                         | `HostRefused` `missing` (by `readError`)                                                         |
| change request | `GET pulls/{n}`                | 2xx, same number                                   | go on to post                                                                                    |
| change request | same                           | 2xx of another number                              | `HostRefused` `moved`                                                                            |
| change request | same                           | 404                                                | read `GET issues/{n}` (below)                                                                    |
| change request | `GET issues/{n}` after the 404 | 2xx, same number, no `pull_request` (an issue)     | `HostRefused` `kind`                                                                             |
| change request | same                           | any other 2xx, a 404 or a 410                      | `HostRefused` `missing`                                                                          |
| change request | same                           | any other failure                                  | as `readError` gives it (`HostUnavailable`, `HostUnreadable`, `HostRefused` `login` or `denied`) |
| either         | first read                     | any other failure                                  | as `readError` gives it, as today                                                                |

The extra read happens only on the refusal path, with the grant's `read` that the check already needs. A
`HostRefused` the check makes keeps the client failure as its cause where there is one (the 404s), and has none where
the 2xx answer decided.

### `/memory`

```ts
// Sketch. MemoryHost.ts.
// Why the host refuses a comment's target, or none when it holds it as the kind it names, in its repository.
const refusal = (host: Host, on: Comment.Target): Option.Option<"kind" | "missing"> =>
  holds(host, on)
    ? Option.none()
    : heldAsOther(host, on)
      ? Option.some("kind")
      : Option.some("missing");
```

`comment` fails `new HostRefused({ reason })` from it. `give` refuses a path installed in another letter case with
`letter_case` (the same path, `toLowerCase` equal, not exact), and a path not installed at all with `missing`. That is
how GitHub answers the same two asks (its installation route finds any case; the token then names the real case), so
N5 can hold the reason on both hosts.

### Required, not optional: the call (85%)

Required. Why: every maker above makes the why required; the package's own `GrantRefused` and `LedgerError` do; an
optional field would make "no reason" a ninth, silent case that a ledger reader cannot tell from a site that forgot
(make invalid states unrepresentable); and the type checker then finds every site that makes one, now and later. Cost:
every `new HostRefused({})` in tests (about 15 lines across 7 files) names a reason, and `Client.ts` and `Commit.ts`
change a few lines each. Optional would keep `Client.ts` and `Commit.ts` untouched, and so further from 2809, but
leaves the 4xx refusals, which are most of them, with no why. Not worth it.

### Not changed

- No span attribute. The grant span writes its `GrantRefused` reason, but the write spans write nothing on failure
  today, and W6 pins their exact attribute set. The ledger (the app's) reads the reason off the error. Adding
  `kalfa.codehost.refused` to `codehost.comment` and `codehost.commit` is a separate, small choice (70% it can wait:
  no reader of spans asks for it yet, and the error already carries it).
- No status code in the record. A 4xx's status would be safe to record and is lost behind `<redacted>`; that is a
  wider change to how causes are recorded, so it is a finding, not this ticket.

## One value traced

The bot comments on issue 2411, which someone transferred to another repository, where GitHub gave it number 57.

1. The app makes `Write.Write.comment(OnIssue({ id: { repository: "kamp-us/tea-fabrika", number: 2411 } }), text)` and
   hands it to the `CommentWriter` of `granted(grant, settings)`.
2. The guard asks `grant.refusal("kamp-us/tea-fabrika", "read", now)` and `"comment"`: both none. Nothing refused.
3. The check sends `GET /repos/kamp-us/tea-fabrika/issues/2411`. GitHub answers 301; the client follows it and gets
   `{ number: 57 }` with no `pull_request`.
4. `refusal(on, { number: 57 })` is `some("moved")`. The check fails `new HostRefused({ reason: "moved" })`, with no
   cause (the 2xx decided). Nothing is posted.
5. The writer's span `codehost.comment` ends failed, with its usual attributes.
6. The app records the result. `Schema.encodeSync(Schema.toCodecJson(HostRefused))(error)` is
   `{ "_tag": "HostRefused", "reason": "moved" }`. A reader of the ledger can now tell this from a lost permission
   (`denied`), a dead grant (`expired`) or a typo'd number (`missing`).

## Generators

Most classes exist already; this plan names the reason each must give. New ones are marked new.

- `(w)` `Comment.test-support.ts`: an issue asked of a change request's number, and a change request asked of an
  issue's number, in `X`. Reaches the kind check on both hosts (on `/github` the second one reaches the fallback read).
- `(m)` held only in the look-alike `Y`; `(n)` held nowhere. Reach the "not held" branch after the kind check passes.
- `(g)` `/github` only: a 2xx of another number at the check, on the issues route and on the pulls route.
- `(e3)` 403, 404, 410, 422 at the check and the post; `(e6)` `Undecodable` input; `(e9)` `LoginFailed` over each
  cause (existing, `stepFailures`).
- `(e10)` new: a `ClientError` 401 at the check and at the post. Reaches the `login` branch of `refusedFor`, which no
  other class does (the existing 401 rides only inside `LoginFailed`).
- `(v1)` to `(v4)` new, `/github` only, the fallback read after the pulls route's 404: `(v1)` the issues route answers
  an issue of the same number; `(v2)` it answers 404; `(v3)` it answers a pull request (`pull_request` set) of the
  same number; `(v4)` it answers 503. `(v3)` passes the number check and reaches the `pull_request` test of the
  fallback.
- `(x)` not installed; `(x2)` the installed path in another letter case (existing, `AccessGrantTest.ts`).
- `(q1)` new name for Q2/Q3's existing cases, by reason: a grant without the action, on another repository, on the
  path in another letter case, all before `expires`. `(q2)` at `expires` and after, with an action and repository the
  grant does open, and `(q3)` new: after `expires` on another repository. `(q3)` passes neither check, so only the
  order of the checks decides its reason.
- `(f1)` to `(f9)` the grant steps' client failures (existing, `Grants.test-support.ts`).
- `(r)` new value list: all eight reasons, read off `HostRefused`'s own Schema (`HostRefused.fields.reason`), each
  with and without a hidden cause holding a marked `Error`.

## Laws

| Id        | Kind          | Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Inputs                                                         | Plant that turns it red                                                                                                                                                                                                                 |
| --------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T11       | type          | `HostRefused["reason"]` is exactly the eight words; `new HostRefused({})` does not compile (`@ts-expect-error`)                                                                                                                                                                                                                                                                                                                                                                                                    | none: a type law                                               | make `reason` `Schema.optional` (the expect-error goes unused); add a ninth word                                                                                                                                                        |
| E1        | test          | (changed) the hidden cause law builds `HostRefused` with a reason; the rest as today                                                                                                                                                                                                                                                                                                                                                                                                                               | `commentScene`                                                 | as today                                                                                                                                                                                                                                |
| E2        | test          | each reason of `(r)` encodes through `Schema.toCodecJson(HostRefused)` to exactly `{ _tag, reason }`, or with `cause: "<redacted>"`, decodes back equal, and the JSON holds no word of the marked cause; `{ _tag }` alone, and any word not in the list, does not decode                                                                                                                                                                                                                                           | `(r)` × drawn mark                                             | `reason: Schema.String` (an unknown word decodes); the reason written from the cause's text                                                                                                                                             |
| W3        | test, `/test` | (changed) each target of `(w)`, `(m)`, `(n)` fails `HostRefused` with its reason: `(w)` `kind`, `(m)` and `(n)` `missing`, on `/memory` and `/github`, under no trouble and an unclear one; nothing posted                                                                                                                                                                                                                                                                                                         | `commentScene`                                                 | `/memory` gives `missing` for every unheld target (`(w)` red); `/github` drops the fallback read (`(w)` change-request half red on `/github` only)                                                                                      |
| W4        | test, `/test` | (changed) a `HostRefused` trouble fails the comment with `HostRefused` `denied`                                                                                                                                                                                                                                                                                                                                                                                                                                    | `commentScene`                                                 | `/github`'s `writeError` maps 403 to `login`                                                                                                                                                                                            |
| J2        | test          | (changed) each class at the check and the post gives the table's error and reason: `(e3)` 404 or 410 at an issue check `missing`, 404 at a change-request check then `kind` (the fake's issues route holds an issue) with two reads, 403 and 422 `denied`, every `(e3)` at the post `denied`; `(e6)` and `(e9)` `login`; `(e10)` `login` at both; `(g)` `moved`; `(w)` issue answer that is a pull request `kind`; `(v1)` `kind`, `(v2)` and `(v3)` `missing`, `(v4)` `HostUnavailable`; no post after any of them | `commentScene`, `stepFailures`, `wrongChecks`, new `fallbacks` | `readError` maps 404 to `denied` (`(e3)` 404 red); `writeError` maps 404 to `missing` (post red); swap `moved` and `kind` (`(g)` red); the fallback says `kind` for any 2xx (`(v3)` red); `refusedFor` drops the 401 line (`(e10)` red) |
| H5        | test          | (changed) each read's client failure gives the table's reason: a list's 404 `missing`, 403 and 422 `denied`, `LoginFailed` and `Undecodable` input `login`                                                                                                                                                                                                                                                                                                                                                         | as today                                                       | `readError` maps 404 to `denied`                                                                                                                                                                                                        |
| G10       | test, core    | `grant.refusal` is none exactly when `opens` is true; it is `expired` at and after `expires` for any repository and action (`(q2)`, `(q3)`), and `grant` before it for `(q1)`                                                                                                                                                                                                                                                                                                                                      | `grantScene`                                                   | `refusal` checks the repository before the time (`(q3)` red); `<=` for `<` at `expires`                                                                                                                                                 |
| Q2, Q3    | test          | (changed) `granted` refuses with `grant` for `(q1)` and `expired` for `(q2)`, `(q3)`, and sends nothing                                                                                                                                                                                                                                                                                                                                                                                                            | as today, plus `(q3)`                                          | the guard fails `grant` for every refusal                                                                                                                                                                                               |
| N5        | test, `/test` | (changed) `(x)` fails `HostRefused` `missing` and `(x2)` `letter_case`, on `/memory` and `/github`; a `HostRefused` trouble keeps its own reason                                                                                                                                                                                                                                                                                                                                                                   | `grantScene`                                                   | `/memory`'s `give` gives `missing` for `(x2)`; `/github`'s `repositoriesOf` gives `missing`                                                                                                                                             |
| P2        | test          | (changed) `(k9)` the asked path in another letter case is `HostRefused` `letter_case`; the `(f)` table's 404 is `missing`, 403 `denied`, `LoginFailed` `login`                                                                                                                                                                                                                                                                                                                                                     | as today                                                       | `repositoriesOf` gives `denied`                                                                                                                                                                                                         |
| M4, M5    | test          | (changed) `/memory`'s pure `comment` and `give` give the same reasons as W3 and N5, called directly                                                                                                                                                                                                                                                                                                                                                                                                                | as today                                                       | as W3 and N5's `/memory` plants                                                                                                                                                                                                         |
| GC4, GC10 | test          | (changed) a ref write's unexplained 422 is `denied`; a workflow file's 403, 404 or 422 at the commit post or the ref write is `denied`, never `missing`                                                                                                                                                                                                                                                                                                                                                            | as today                                                       | `beforeRef` takes the read side of `refusedFor` (GC10's 404 red)                                                                                                                                                                        |

Every reason is made by some law: `login` (J2, H5, P2), `grant` and `expired` (G10, Q2, Q3), `missing` (W3, N5, J2,
H5), `kind` (W3, J2), `moved` (J2), `letter_case` (N5, P2), `denied` (W4, J2, GC4, GC10). E2 holds all eight.

No lint law: "every refusal names a reason" is a type, held by T11 and the compiler at every site.

## Files

| File                                                                                                                                                   | Change                                                                                                                                                                                                                                                                                            | Product lines expected |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `kalfa/codehost/src/Errors.ts`                                                                                                                         | `HostRefused` gets `reason`; doc                                                                                                                                                                                                                                                                  | 8                      |
| `kalfa/codehost/src/AccessGrant.ts`                                                                                                                    | `refusal` on `AccessGrant`; `opens` through it                                                                                                                                                                                                                                                    | 15                     |
| `kalfa/codehost/src/MemoryHost.ts`                                                                                                                     | `refusal` for a comment target; `give`'s two reasons                                                                                                                                                                                                                                              | 20                     |
| `kalfa/codehost/src/github/Client.ts`                                                                                                                  | `refusedFor`; `readError`, `writeError`, `loginError` pass a reason                                                                                                                                                                                                                               | 20                     |
| `kalfa/codehost/src/github/Commit.ts`                                                                                                                  | `beforeRef` and `refWrite` pass a reason (write side)                                                                                                                                                                                                                                             | 5                      |
| `kalfa/codehost/src/github/CodeHostGitHub.ts`                                                                                                          | the check's `refusal`, the fallback read, the guard through `grant.refusal`, `repositoriesOf`'s `letter_case`                                                                                                                                                                                     | 35                     |
| `kalfa/codehost/src/CodeHostTest.ts`                                                                                                                   | W3 and W4 compare the reason. **At its cap (1416 of 1416): no net line.** Put the expected reason on each `Aimed` target in `Comment.test-support.ts` and compare with one helper, so W3's lines are swapped, not added                                                                           | 0 net                  |
| `kalfa/codehost/src/Comment.test-support.ts`                                                                                                           | each unheld `Aimed` carries its `reason`; troubles `denied`; a `refusedAs(answer)` helper                                                                                                                                                                                                         | test                   |
| `kalfa/codehost/src/AccessGrantTest.ts`                                                                                                                | N5 reasons; `outcome` shows a `HostRefused`'s reason                                                                                                                                                                                                                                              | test                   |
| `kalfa/codehost/src/github/CodeHostGitHub.test-support.ts`                                                                                             | **At its cap (1158 of 1158).** Move the comment section (the routes, the comment subject, `anyTarget`, `stepFailures`, `badPosts`, `wrongChecks`, about 420 lines) to a new `src/github/Comments.test-support.ts` with `git mv`-style history kept where possible; the old file drops under 1,000 | test                   |
| `kalfa/codehost/src/github/Comments.test-support.ts`                                                                                                   | new: the moved comment section, the reasons in each table, `(e10)`, `fallbacks` `(v1)` to `(v4)`                                                                                                                                                                                                  | test                   |
| `.oxlintrc.json`                                                                                                                                       | delete the `CodeHostGitHub.test-support.ts` `max-lines` entry once it is under 1,000 ("Delete an entry when its file is split")                                                                                                                                                                   | config                 |
| `kalfa/codehost/src/github/CodeHostGitHub.test.ts`                                                                                                     | J2, H5 reasons; imports from the new file                                                                                                                                                                                                                                                         | test                   |
| `kalfa/codehost/src/github/Grants.test.ts`, `Grants.test-support.ts`                                                                                   | Q2, Q3 `(q3)`, P2 reasons                                                                                                                                                                                                                                                                         | test                   |
| `kalfa/codehost/src/github/Commit.test.ts`, `GitDataWorld.test-support.ts`                                                                             | GC4, GC10 reasons                                                                                                                                                                                                                                                                                 | test                   |
| `kalfa/codehost/src/AccessGrant.test.ts`                                                                                                               | G10                                                                                                                                                                                                                                                                                               | test                   |
| `kalfa/codehost/src/Values.test.ts`                                                                                                                    | E1 changed, E2                                                                                                                                                                                                                                                                                    | test                   |
| `kalfa/codehost/src/CodeHost.types.test.ts`                                                                                                            | T11                                                                                                                                                                                                                                                                                               | test                   |
| `kalfa/codehost/src/MemoryHost.test.ts`, `ContextMap.test.ts`, `CodeHost.test-support.ts`, `HostCommit.test-support.ts`, `AccessGrant.test-support.ts` | each `new HostRefused({})` names `denied`; M4, M5 reasons                                                                                                                                                                                                                                         | test                   |
| `kalfa/codehost/README.md`                                                                                                                             | "Failures": `HostRefused` always says why, the reason table; the comment rule's reasons; GitHub's three tables gain a reason column; the check's fallback read; `granted`'s `grant` and `expired`                                                                                                 | prose                  |
| `kalfa/codehost/GLOSSARY.md`                                                                                                                           | the **Refused** entry (below)                                                                                                                                                                                                                                                                     | prose                  |

## Size

About 105 product lines, 7 product files, the test moves and edits above, and prose. About 3 agent hours.

1. One pull request, landed whole: the `reason` field is required, so the type checker refuses any slice that adds it
   without every site naming one. It does not split.

## New names

For `kalfa/codehost/GLOSSARY.md`, after **May have applied**:

**Refused**:
The host's no. It always says why, by one reason: the login was not taken (`login`); the access grant does not open
it (`grant`) or its time is up (`expired`); it is not there as far as this login can see (`missing`); the target is
there as the other kind (`kind`); the host answered about another number (`moved`); the repository is held under
another letter case (`letter_case`); or the host refused it for a reason of its own, kept hidden (`denied`).
_Avoid_: forbidden, rejected, blocked, error code, reason code

No other new word: `reason` is the package's word already (`GrantRefused`), and each value is glossed above.

## Calls taken

1. **Required, not optional (85%).** Reasons above, under "Required, not optional".
2. **Eight words, a closed `Schema.Literals`, snake_case for the one two-word value (80%).** As `LedgerError` and
   `GrantRefused`. A tagged union would carry data per case, and no case has safe data to carry today.
3. **The change-request check keeps the pulls route and reads the issues route only after a 404 (75%).** Keeps the
   success path and J1 as they are, and leans on no GitHub behavior the fakes do not hold. The other way (the issues
   route for both kinds, one read always) would be smaller if GitHub answers a pull request's number there with issues
   turned off; nobody here has seen that.
4. **A read's 404 and 410 are `missing`; a write's are `denied` (75%).** GitHub answers 404 for a workflow file a
   token may not change (GC10), so a write's 404 does not say "not there". A read's does, in RFC 9110's sense.
5. **401 is `login` everywhere (80%).** It is HTTP's "the credentials were not taken", the same as the client's
   `LoginFailed`.
6. **`expired` wins over `grant` (85%).** An expired grant opens nothing, whatever was asked.
7. **`/memory`'s grant tells `letter_case` from `missing` (80%).** So N5 holds one reason on both hosts, as GitHub's
   answer already does.
8. **`denied` is the word for the host's own no (60%).** Short, plain, and it reads right in a record
   (`HostRefused`, `denied`). `host` repeats the tag; `answered` collides with the package's `Answered` and `answered`.
   Easy to rename before it lands.
9. **No span attribute and no status code (70%).** Under "Not changed".
10. **Split `CodeHostGitHub.test-support.ts` (90%).** It is at its `max-lines` cap; the cap list says such a file is
    split, not grown.

## What this cannot tell us

- How GitHub answers a pull request's number on the issues route when issues are turned off, and whether a transfer
  can keep its number (see Findings). No live call was made.
- Whether a ledger reader will want the 4xx status behind `denied`. The record keeps only the word.

## Open questions

None for the owner. Every call above is how the code does what decision 4 of map 2659 and the ticket already say.

## Findings

1. **A transfer that keeps its number slips past the check.** `check` in `kalfa/codehost/src/github/CodeHostGitHub.ts`
   (`issue.number === id.number && issue.pull_request === undefined`) compares only the number. An issue transferred
   to another repository where it gets the same number answers 2xx, same number, no `pull_request`, and the comment is
   posted on the other repository's issue. GitHub's issue answer has `repository_url`, which the check could compare
   (`moved`). Not fixed here: it changes what the check accepts, not why it refuses. Lean: its own ticket, 70%.
2. **A refusal's status code is lost to a ledger.** Every `HostRefused` from a 4xx keeps the client failure only as a
   hidden cause, which a record writes as `<redacted>`. The status (403, 422) is safe to record and is gone. Lean: a
   ticket on what safe fields of a hidden cause a record may keep, 60%.
3. **A stale `max-lines` cap.** `.oxlintrc.json` caps `kalfa/codehost/src/github/CodeHostGitHub.test.ts` at 1526
   lines; the file is 974 on main at ef66ef1, under the 1,000 default, so its entry should be deleted. This plan's
   build may do it in passing, as it touches that file.
