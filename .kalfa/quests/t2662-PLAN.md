Plancheck-Version: 3

# Plan: @kalfa/codehost/github, access grants on GitHub (ticket 2662)

This is the kalfa packages (`kalfa/`), today's tooling: not today's frozen app and not `next/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2662, part of the map https://github.com/kamp-us/tea-fabrika/issues/2659.
One pull request on branch `fabrikalfa/codehost-github-grant`, off main at 3796499 (the core's grant, PR
https://github.com/kamp-us/tea-fabrika/pull/2701). It says `Closes #2662`. Ticket 2665 (the host commit on GitHub)
comes after and is out of scope.

```ts
// The whole idea, a sketch. Two new layers on the GitHub entry point, beside today's `layer`.
import * as CodeHostGitHub from "@kalfa/codehost/github";

// 1. Grants: over a GitHub service logged in as the App (auth-app signs the JWT), each ask finds the installation,
//    asks GitHub for an installation token narrowed to the one repository and the actions' permissions, and reads
//    the answer into the core's `Answer`. The core's rule (narrower, wider, expiry) then runs as on every host.
CodeHostGitHub.grants(grantValues); // Layer<AccessGrants, never, GitHub.GitHub>

// 2. Granted: the same reads and comment as `layer`, sent with one grant's secret, and refused before any request
//    when the grant does not open that action on that repository at that instant.
CodeHostGitHub.granted(grant, values); // Layer<CodeHost | Writer | Comments, never, GitHub.GitHub>
```

## Amended: what the host gives, and the calls taken since (overrides older text below)

The owner answered the first doubt yes, with a rule: **a grant records what the host really opens for an ask
(`gives`), and the permission check runs on that whole set.** An ask is refused unless the asker is allowed every
action in `gives`, and the record carries `gives`. Two more calls were taken since this plan was first written:

- **The token route is `@kalfa/github`'s own.** `kalfa/github/src/AccessToken.ts`, the `./AccessToken` entry of
  `@kalfa/github` (ticket 1954, on this branch at 132807a), declares `POST /app/installations/{installation_id}/access_tokens`
  with `token` Redacted at decode, `expires_at` as an instant and `permissions` read whole as `unknown`;
  `internal/login.ts` imports it. `/github` declares no token route: `give` calls `GitHub.call(AccessToken, ...)`
  from `@kalfa/github/AccessToken`. `Routes.ts` gains only `RepoInstallation` and `User`. The second doubt below is
  closed.
- **PR 2707 has merged.** Nothing here depended on it.
- **Stay out of `kalfa/codehost/src/Write.ts`** (PR 2714). Nothing below touches it.

Where this section and older text disagree, this section wins. Older text it replaces: "Doubts, read first" (both
items, now settled); the `AccessToken` route sketch under "Routes"; the "Honest actions" call's cost line (an ask of
`["open"]` is no longer refused as wider, see below); the "ask together" table's last column; `GrantSubject.gives`
in the Files table and Size slice 1 (it moves into the product, below); the N1 to N4 row of the Laws table.

### Where `gives` lives: the core's `AccessGrant.ts`

```ts
// Sketch. kalfa/codehost/src/AccessGrant.ts (adds and changes).

/**
 * What a host gives for an ask: the asked actions and every one it cannot give apart from them, in ACTIONS order.
 * Pure, and known before the host is asked, so the app's permission check runs on all of it. `/memory` gives exactly
 * what was asked; `/github` gives what GitHub's permissions for the ask cover.
 */
export type Gives = (asked: Actions) => Actions;

/** The identity: a host that can give any set of actions exactly. `/memory` passes it. */
export const exactly: Gives = (asked) => asked;

/** What the app's proof now holds: the object, as before, and the actions its check allowed. */
export interface Proof {
  readonly object: string;
  readonly actions: ReadonlyArray<Action>;
}

export class AccessGrants extends Context.Service<
  AccessGrants,
  {
    /** What this host gives for these actions, before it is asked: the set the app checks. */
    readonly gives: (asked: Actions) => Actions;
    readonly grant: <I>(ask: Ask<I>) => Effect.Effect<AccessGrant, GrantError, I>;
  }
>()("@kalfa/codehost/AccessGrants") {}

// `make` takes the host's `gives` beside its `give`. Required, not defaulted: an adapter states it.
export const make = (host: { readonly give: Give; readonly gives: Gives }, settings: Settings.GrantValues): AccessGrants["Service"];

// `Given` gains `gives`; `actions` stays what the host really opened.
export class Given extends Schema.Class<Given, { readonly brand: unique symbol }>("@kalfa/codehost/AccessGrant/Given")({
  account: HostAccount.HostAccount,
  repository: RepositoryPath,
  gives: Actions,
  actions: Actions,
  expires: Schema.DateTimeUtc,
}) {}
```

`Ask` does not change: it holds the asked actions, the object and the proof key, and needs no host to be made.
`Asked` (what `give` is handed) does not change either: on GitHub `needs(gives(S))` is `needs(S)`, so the adapter
needs only the asked actions.

**The rule, in its new order.** `grant(ask)` computes `gives = host.gives(ask.actions)` once, then:

1. `gives` holds every asked action and is a valid `Actions` (no repeat, ACTIONS order), else the grant dies: a wrong
   `gives` is a fault in the adapter.
2. The proof: `object` is `object(repository)` exactly (as today), and `proof.actions` holds every action in `gives`,
   else the grant dies naming the object and the missing actions, and the host is never asked (decision 1796's rule,
   widened from the object to the actions).
3. The clock is read, then the host is asked.
4. Repositories: exactly the asked one (`repositories`), as today.
5. Narrower: the answer opens every **asked** action (`narrower`), as today.
6. Wider: the answer opens no action outside **`gives`**, unless `codehost.grant.wider` is true (`wider`). An action in
   `gives` the answer leaves out is no refusal when every asked one is there: the grant opens less than `gives` but all
   that was asked and checked.
7. Expired, as today.
8. The grant: `given.gives` is `gives`, `given.actions` the opened actions.

`GrantRefused` gains `gives: Schema.Array(Action)` beside `asked` and `opened`. The span gains
`kalfa.codehost.grant.gives` from the start (it is known before the host is asked), and
`kalfa.codehost.grant.wider` becomes "opens an action outside `gives`". `Ask.attributes` stays as it is.

**`/memory`** passes `AccessGrant.exactly`: `MemoryHost.grants(settings)` becomes
`AccessGrant.make({ give, gives: AccessGrant.exactly }, settings)`. With the identity, step 6 is today's wider check
word for word, so every memory run gives the same outcome it gives now. Only the record gains a field equal to `asked`.

**`/github`** passes `gives = (asked) => opened(needs(asked))` from `Permissions.ts`, pure, with no request. An ask of
`["open"]` now gives `["open", "close"]`, the app checks both, and GitHub's answer is a grant, not a refusal. The "ask
together" table's last column becomes "the app must be allowed both".

### How the ask, the proof and the record change (README and glossary)

- `kalfa/codehost/README.md`, "Access grants": the proof bullet says the proof holds the object and the actions its
  check allowed, which must cover `grants.gives(ask.actions)`; the rule bullet takes the eight steps above; the
  "What is given" bullet names `given.gives`; the span bullet names `kalfa.codehost.grant.gives` and the new meaning of
  `wider`.
- "Recording an access grant and its permission decision": the sketch reads `gives` first and checks each action, and
  records each decision:

  ```ts
  // Sketch: the app's code.
  const granted = <I>(subject: `asker:${string}`, ask: AccessGrant.Ask<I>) =>
    AccessGrant.AccessGrants.use((grants) => {
      const gives = grants.gives(ask.actions);
      return Effect.forEach(gives, (action) =>
        checks[action](subject, ask.object).pipe(recordDecision(action)),
      ).pipe(
        Effect.flatMap(() => grants.grant(ask)),
        Effect.onExit((exit) =>
          recordGrant(
            subject,
            { ...ask.attributes, gives },
            Exit.map(exit, (grant) => grant.given),
          ),
        ),
        Effect.provideService(ask.proof, { object: ask.object, actions: gives }),
      );
    });
  ```

  A record of a grant keeps `given` (now with `gives`); a record of a refusal keeps `GrantRefused` (now with `gives`).

- "An adapter's grants": `AccessGrant.make({ give, gives }, grantValues)`, and one line on what `gives` must be (pure,
  holds the ask, no request).
- "On GitHub": the action table, and that `gives` is what GitHub's permissions for the ask cover.
- `kalfa/codehost/GLOSSARY.md`, "Access":
  - **Action**: add "A host may not be able to give some actions apart; what it gives for an ask is known before it is
    asked, and the asker must be allowed all of it."
  - **Wider**: becomes "An access grant that opens an action outside what the host gives for the ask. It is refused
    unless `codehost.grant.wider` allows it, and it never opens another repository." _Avoid_ as today.
  - New, **Gives**: "What a host opens for an ask: the asked actions and every one it cannot give apart from them,
    known before it is asked. The permission check and the record cover all of it. _Avoid_: closure, implied actions,
    scope, extra."
- `.kalfa/glossary/GLOSSARY-MAP.md:182-183` ("Code hosting takes a Permissions proof by its object"): add "and the
  actions it allowed".

### N1 to N4, restated (`src/AccessGrantTest.ts`, `src/AccessGrant.test-support.ts`)

The suite reads `gives` from the `AccessGrants` service the subject's layer gives, not from a subject field:
`GrantSubject` does not change. The GitHub-specific law P1 pins `/github`'s `gives` to the test's own table, so a wrong
row cannot hide behind the suite reading the product's function. The suite's stand-in proof becomes
`{ object, actions: gives }`. With `g(S)` the service's `gives`:

| Id                                   | Restated                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| N0 (new)                             | For every asked class `(a)` to `(c)` and every subset `S` of `ACTIONS` (256, listed): `g(S)` holds `S`, is in ACTIONS order with no repeat, and `g(g(S))` is `g(S)`; two calls give the same. Plant: a `gives` that drops an asked action; one that sorts by name.                                                                                                               |
| N1                                   | An answer that opens exactly `g(ask)` gives, under both settings, a grant whose `given.actions` and `given.gives` are `g(ask)`; `opens` is true for each action in `g(ask)` before `expires`, false for every other and for `(r1)`, `(r2)`. Plant: today's, and give `given.gives` as the ask.                                                                                   |
| N2                                   | `(w)`: the host opens `g(ask) ∪ g({x})` for one `x` outside `g(ask)`, picked by the drawn index (skipped when `g(ask)` is all eight). Under wider false `GrantRefused` `wider` with `asked`, `gives` and `opened`; under wider true a grant of the opened set, `wider` true on the span. Plant: judge wider against the ask (red on `/github`: `(a)` open); read wider inverted. |
| N3                                   | `(n0)`: the host opens nothing; `(n)`: it opens `g(ask minus d)` for an asked `d` with `d` not in `g(ask minus d)`, picked by the drawn index, skipped when none. Both fail `GrantRefused` `narrower` under both settings. Plant: judge narrower against `gives` (red: a host that opens all asked actions but not all of `gives` is refused); skip the narrower check.          |
| N4                                   | The ask is `(a)`; the host opens `g(a)`; the expiry rule as today, `opens` checked over `g(a)`. Plant: today's.                                                                                                                                                                                                                                                                  |
| N4b (new)                            | The host opens every asked action and less than `g(ask)` (built as `ask ∪ (g(ask) minus one action not asked)`, skipped when `g(ask)` is the ask): a grant of what it opened, `given.gives` still `g(ask)`. Plant: refuse it as narrower. On `/memory` it is always skipped, so the plan's reach check counts it only on `/github`.                                              |
| N6, N7                               | N6 adds `given.gives` to the texts it searches; N7's attribute list gains `kalfa.codehost.grant.gives` on every grant, success and refusal alike.                                                                                                                                                                                                                                |
| G5 (core, `src/AccessGrant.test.ts`) | Adds `(p6)`: a proof for the right object whose `actions` leave out one action of `gives` dies naming it, and `give` is never called. Plant: check `proof.actions` against the ask, not `gives`.                                                                                                                                                                                 |
| G8 (core, new)                       | A `gives` that drops an asked action or repeats one makes the grant die before the proof check. Plant: trust `gives`.                                                                                                                                                                                                                                                            |
| T7, V9 (updated)                     | `Proof` without `actions` does not compile as a proof key; `make` without `gives` does not compile; `Given` and `GrantRefused` round trip with `gives`.                                                                                                                                                                                                                          |

`AccessGrant.test-support.ts` changes: `opened(world, each)` takes `g` and returns `w`, `n`, `n0` and the N4b set as
above; `reachedGrants` counts N4b's class only when `g` is not the identity; the stand-in proof holds `actions`.

`/memory` uses `AccessGrant.exactly`, so every memory run of N1 to N7 reaches the same answers as today; only the
record gains `gives`, equal to `asked`.

### Files this adds to the Files table

| File                                                                                                                                         | What changes                                                                                                                                                 | Product lines expected         |
| -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------ |
| `kalfa/codehost/src/AccessGrant.ts`                                                                                                          | `Gives`, `exactly`, `Proof.actions`, `AccessGrants.gives`, `make({ give, gives }, ...)`, `Given.gives`, the new steps 1, 2 and 6, the `gives` span attribute | about 40                       |
| `kalfa/codehost/src/Errors.ts`                                                                                                               | `GrantRefused.gives`                                                                                                                                         | about 3                        |
| `kalfa/codehost/src/MemoryHost.ts`                                                                                                           | `make({ give, gives: AccessGrant.exactly }, ...)` (the grants lines only, `:703-730`; PR 2714 changes its write lines)                                       | about 2                        |
| `kalfa/codehost/src/github/CodeHostGitHub.ts`                                                                                                | `grants` passes `gives` from `Permissions.ts`; `give` calls `@kalfa/github/AccessToken`                                                                      | net about 5 fewer than planned |
| `kalfa/codehost/src/github/Routes.ts`                                                                                                        | `RepoInstallation` and `User` only                                                                                                                           | about 25                       |
| `kalfa/codehost/src/AccessGrantTest.ts`, `AccessGrant.test-support.ts`, `AccessGrant.test.ts`, `AccessGrant.types.test.ts`, `Values.test.ts` | the restated laws above                                                                                                                                      | 0 (test, about 140)            |
| `kalfa/codehost/README.md`, `kalfa/codehost/GLOSSARY.md`, `.kalfa/glossary/GLOSSARY-MAP.md`                                                  | as above                                                                                                                                                     | prose, about 35                |

Size slice 1 becomes: **`gives` in the core** (the core files above, `/memory`'s one line, the restated laws), about
45 product and 140 test lines, one agent hour, landing whole with `/memory` green. Slices 2 to 5 stand, with `grants`
passing `gives`.

### Calls in this section

- **`gives` is a service member and a `make` argument, not a field of `Ask` (85%).** An ask is made with no host at
  hand (`AccessGrant.ask` is a plain value), and the app reads `grants.gives(...)` from the very service that grants,
  so the set checked and the set judged cannot come from two hosts.
- **The proof carries the actions its check allowed, and the core dies unless they cover `gives` (75%).** This is
  what makes "refused unless allowed every action in `gives`" hold in the core and not only in the app's sketch. It
  widens what the core reads of a proof from `object` to `object` and `actions`; the 1967 plan's call "Codehost reads
  only `object`, never `permission`" still holds, since no permission name is read. The doubt is the open question.
- **Narrower stays against the ask, wider moves to `gives` (85%).** The asker checked `gives`, so anything inside it
  is allowed; missing an asked action still fails the job, so it is still refused.
- **`codehost.grant.wider` true still lets past actions nobody checked (as today).** The owner's rule covers `gives`;
  a host that opens beyond it is the case this setting was made for. No change.

### Open question

1. Proof gains `actions`, core dies unless they cover `gives`? Lean yes, 75%. Else the check on `gives` lives only in the app's code (ticket 2667).

## Doubts, read first (settled: see the amended section above)

1. **The shared grant laws cannot pass on GitHub as written (needs an answer, lean 85%).** N1 to N4 in
   `kalfa/codehost/src/AccessGrantTest.ts` assume a host can give any set of the eight actions exactly. GitHub
   cannot: opening and closing a pull request are both `pull_requests: write`, a ref rule and a host setting are both
   `administration: write`, and every write permission also reads. So an honest GitHub adapter answers an ask of
   `["open"]` with `open` and `close`, which the core rightly refuses as wider. No mapping fixes this: no GitHub
   permission tells open from close. My lean: the grant suite's subject gains one optional field, `gives(asked)`, the
   actions the host opens at the least for an ask (the identity for `/memory`, so its runs do not change), and N1 to
   N4 expect `gives(...)` where they expect the ask today. That changes two core test files outside
   `src/github/`: `src/AccessGrantTest.ts` and `src/AccessGrant.test-support.ts`. Neither is in the files of PRs
   https://github.com/kamp-us/tea-fabrika/pull/2714, https://github.com/kamp-us/tea-fabrika/pull/2706 or
   https://github.com/kamp-us/tea-fabrika/pull/2707. It is slice 1 and lands whole on its own. If the answer is no,
   the ticket's first "Done when" box cannot be ticked, and this PR runs only N5 to N7 on GitHub (which needs a smaller
   change to the same file, a list of laws to skip).
2. **The token route is declared here, not reached through `@kalfa/github`'s installation login (lean 80%).** The
   ticket says "through `@kalfa/github`'s installation login". That login (`Login.Installation`, used in
   `kalfa/github/src/internal/login.ts`) asks one fixed narrowing when its Layer is built, hands back only a bearer,
   and lets auth-app keep and reuse the token. A grant needs a new narrowing for each ask and GitHub's whole answer
   (permissions, repositories, `expires_at`). So `grants` needs a `GitHub` service logged in as the App
   (`Login.App`): auth-app still signs every JWT (decision 2655 holds), and this entry point declares
   `POST /app/installations/{installation_id}/access_tokens` itself, as decision 1797 says each caller does ("two
   callers that read the same thing each declare it"). **No file of `kalfa/github` changes.** If the lead wants the
   login path instead: `kalfa/github/src/internal/login.ts` would export an installation-token ask that gives the
   whole answer, and `kalfa/github/src/GitHub.ts` or `Login.ts` would re-export it. Both are files PR 2707 changes, and
   auth-app's cache would hand one token to two grants of the same ask.

## Searched first

- `rg -il` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` for "installation
  token", "access grant", "app-permissions|pull_requests", "wider": hits are 1746 (the token becomes a grant only
  inside `@kalfa/codehost/github`), 2655 (auth-app logs in; the check sits at the grant), `GLOSSARY-MAP.md:105-114`
  and `:182-185`, and 1881 (not about this). Read all of them. 1797: the client names no operation.
- `kalfa/codehost/GLOSSARY.md`, "Access": a grant "says which actions it really opens"; **Wider** is "an action that
  was not asked"; the GitHub word is said only where GitHub's own thing is meant.
- The 1967 plan, `.kalfa/quests/kalfa-codehost-1967-PLAN.md`: its "cannot tell" list leaves to 2662 "how GitHub's
  permission list maps to these eight actions, and whether every GitHub grant comes back wider (GitHub always adds
  `metadata: read`)", and its findings say GitHub's token answer has no account, so 2662 must read the bot user.
- The core as built: `kalfa/codehost/src/AccessGrant.ts` (`Give`, `Answer`, `make`, the check order),
  `Errors.ts` (`GrantError`), `Settings.ts` (`GrantValues`), `internal/action.ts`, `internal/answered.ts`,
  `AccessGrantTest.ts` (N1 to N7, `GrantSubject`, `GrantSeed`), `AccessGrant.test-support.ts`, `MemoryHost.ts:620-730`.
- The GitHub side: `src/github/CodeHostGitHub.ts` (`readError`, `loginError`, `reads`, `comment`, `layer` at
  `:254`), `Routes.ts`, the H9 type law, `CodeHostGitHub.test-support.ts` (the cell fakes and `recorded`), and the
  README's "On GitHub", which already says "the access grant must open the read as well as the comment"
  (`kalfa/codehost/README.md:360`).
- The client: `kalfa/github/src/GitHub.ts` (`call` takes `{ token }`; `pages` takes none, `:746-748`; `Auth` has
  `Login`, `App`, `None`, `Token`), `internal/login.ts` (the App login sends an `auth: "app"` route with auth-app's
  JWT; a `Token` login dies on one, `:119`; an `Undecodable` token answer keeps only its message, since the failure
  under it holds the token), `TestGitHub.ts`, `Login.ts` (`Permissions`, every key and level GitHub's description
  gives). `layer-rules.json:417-420` already holds `kalfa/codehost/src/github` to `kalfa-codehost` and `kalfa-github`.
- Installed versions (`pnpm-workspace.yaml`): `@octokit/openapi-types` 29.0.1, `@octokit/auth-app` 8.3.1, `effect`
  4.1.3. In `@octokit/openapi-types` 29.0.1 `types.d.ts`: `/repos/{owner}/{repo}/installation` (`:8600`, "You must
  use a JWT"), `installation` (`:13397`, with `id` and `app_slug`), `/users/{username}` (`:11705`),
  `installation-token` (`:13861`: `token`, `expires_at`, `permissions?`, `repository_selection?`, `repositories?`).
- Open PRs on these paths: 2706 changes `CodeHostGitHub.ts`'s rate-limit lines and its tests; 2714 changes
  `CodeHostGitHub.ts`'s comment wiring (`:254-268`) to its `CommentsAdapter`; 2707 changes only `kalfa/github`. This
  plan adds to the end of `CodeHostGitHub.ts` and changes `reads` and the layer's few lines; whoever lands second
  rebases those lines.

## How others do it

- **GitHub's own rule** ("Create an installation access token for an app", in the description above): the ask names
  `repositories` (names in the installation's one account) and `permissions`; the answer says which permissions and
  repositories the token really has, and `repository_selection: "all"` when it was not narrowed. So the answer is
  read, never the ask trusted: the same rule as the core's.
- **GitHub's permission model** (GitHub's "Permissions required for GitHub Apps" page, recalled, not read this
  session): `write` includes `read`; `metadata: read` comes with every token; creating and closing a pull request are
  both `pull_requests: write`; rulesets and repository settings are both `administration: write`; an issue comment on
  a pull request takes `issues: write` or `pull_requests: write`. These recalled facts are what the integration try of
  ticket 2665 must confirm (see "What this plan cannot tell").
- **The bot's account** (GitHub's docs on commits made by an App, recalled): an App acts as the user
  `<app_slug>[bot]`, whose id `GET /users/<app_slug>[bot]` gives. The installation answer carries `app_slug`.
- **OAuth 2.0 scopes** (RFC 6749 section 3.3, recalled): a server may give a scope other than asked and then says
  which. Coarse scopes that cover more than one thing are normal there too; the client judges the scope given.
- **Elm and Erlang/OTP** have no word on credentials; the nearest is OTP's rule that a process holds only what it was
  handed. `granted` is that: a layer that holds one grant and can do only what it opens.

## The shape

### Permissions: actions to GitHub's permissions and back (new, `src/github/Permissions.ts`)

```ts
// Sketch. Not exported by the entry point: GitHub's words stay inside /github.
import * as GitHub from "@kalfa/github";
import type { Action } from "../internal/action.ts";

type Level = "read" | "write";

/** What each action needs of GitHub, as GitHub's permission names. A write includes the read of the same name. */
const NEEDS: Readonly<Record<Action, Readonly<Partial<Record<keyof typeof GitHub.Login.Permissions.Type, Level>>>>> = {
  read: { contents: "read", pull_requests: "read", issues: "read", checks: "read", statuses: "read" },
  push: { contents: "write" },
  open: { pull_requests: "write" },
  close: { pull_requests: "write" },
  postCheck: { checks: "write", statuses: "write" },
  comment: { issues: "write" },
  putRefRule: { administration: "write" },
  putHostSettings: { administration: "write" },
};

/** The permissions an ask sends: each action's needs, joined, the higher level winning. */
export const needs = (actions: ReadonlyArray<Action>): typeof GitHub.Login.Permissions.Type => ...;

/**
 * The actions an answer really opens: each action whose every need is in the answer at its level or higher. GitHub's
 * `metadata: read`, which comes with every token, opens none. Any other permission no action names, or a level text
 * that is not `read`, `write` or `admin`, makes the answer unreadable: it opens something these words cannot say.
 */
export const opened = (permissions: Readonly<Record<string, string>>): Result.Result<ReadonlyArray<Action>, "unnamed"> => ...;
```

What GitHub gives at the least for an ask (`opened(needs(S))`), worked out from the table:

| Ask holds                                                            | GitHub also opens | So, with `codehost.grant.wider` false |
| -------------------------------------------------------------------- | ----------------- | ------------------------------------- |
| `open` or `close`, not both                                          | the other         | refused as wider: ask both            |
| `putRefRule` or `putHostSettings`, not both                          | the other         | refused as wider: ask both            |
| `push`, `open` or `close`, `comment` and `postCheck`, without `read` | `read`            | refused as wider: ask `read` too      |
| anything else                                                        | nothing           | given as asked                        |

The ask the app makes first (map 2659, ticket 2668), `["read", "comment"]`, is given as asked.

### Routes (adds, `src/github/Routes.ts`)

```ts
// Sketch. Each reads only the fields used.
export const RepoInstallation = GitHub.route("GET /repos/{owner}/{repo}/installation", {
  auth: "app",
  success: Schema.Struct({ id: Schema.Int, app_slug: Schema.String }),
});

export const AccessToken = GitHub.route("POST /app/installations/{installation_id}/access_tokens", {
  auth: "app",
  payload: Schema.Struct({
    repositories: Schema.Array(Schema.String),
    permissions: GitHub.Login.Permissions,
  }),
  success: Schema.Struct({
    // Redacted the moment it is read: the plain text never sits in a value of ours.
    token: Schema.Redacted(Schema.String),
    expires_at: Schema.DateTimeUtcFromString,
    // Read whole, so a permission no Schema of ours names is seen, not dropped (a Struct drops unknown keys).
    permissions: Schema.optionalKey(Schema.Unknown),
    repository_selection: Schema.optionalKey(Schema.Literals(["all", "selected"])),
    repositories: Schema.optionalKey(Schema.Array(Schema.Struct({ full_name: Schema.String }))),
  }),
});

export const User = GitHub.route("GET /users/{username}", {
  success: Schema.Struct({ id: Schema.Int, login: Schema.String }),
});
```

The route checks compare encoded types (`kalfa/github/src/internal/Check.ts:176-195`), and the walk accepts a field
read as `unknown`, so `Schema.Redacted(Schema.String)`, `DateTimeUtcFromString` and `Unknown` pass. The adapter decodes
`permissions` itself as `Schema.Record(Schema.String, Schema.String)`. If the build finds the check refuses any of the
three, it reads that field as `Schema.String` or `Schema.Unknown` and decodes after `call`, under the same failure
rule below.

### give, grants (adds, end of `src/github/CodeHostGitHub.ts`)

```ts
// Sketch. One ask, three requests, in this order. Each failure of the client is the core's error, as a read's is.
const give =
  (github: GitHub.GitHub["Service"]): AccessGrant.Give =>
  (asked) =>
    Effect.gen(function* () {
      const { owner, repo } = split(asked.repository);
      const installation = yield* GitHub.call(RepoInstallation, { params: { owner, repo } });
      const answer = yield* GitHub.call(AccessToken, {
        params: { installation_id: installation.id },
        payload: { repositories: [repo], permissions: needs(asked.actions) },
      }).pipe(Effect.mapError(withoutAnswer)); // an Undecodable answer keeps only its message: the failure under it holds the token
      const actions = yield* openedBy(answer.permissions); // HostUnreadable: absent, not a record of texts, or a permission no action names
      const repositories = yield* repositoriesOf(asked.repository, answer); // HostRefused when GitHub's only name differs by letter case
      // The bot's account, read with the new token: a JWT reaches only the App's own routes.
      const bot = yield* GitHub.call(
        User,
        { params: { username: `${installation.app_slug}[bot]` } },
        { token: answer.token },
      );
      const account = yield* decodeAccount(bot); // HostUnreadable: an id that is no AccountId
      return {
        account,
        repositories,
        actions,
        expires: answer.expires_at,
        secret: answer.token,
      } satisfies AccessGrant.Answer;
    }).pipe(Effect.mapError(readError), Effect.provideService(GitHub.GitHub, github));

export const grants = (
  settings: Settings.GrantValues,
): Layer.Layer<AccessGrant.AccessGrants, never, GitHub.GitHub> =>
  Layer.effect(
    AccessGrant.AccessGrants,
    GitHub.GitHub.use((github) => Effect.succeed(AccessGrant.make(give(github), settings))),
  );
```

How the answer becomes the core's words:

| GitHub answers                                                                                                      | `Answer`                                                                                 |
| ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `token`                                                                                                             | `secret`, Redacted from the first read                                                   |
| `expires_at`                                                                                                        | `expires` (the core takes the sooner of it and `codehost.grant.lasts`)                   |
| `permissions`, less `metadata: read`                                                                                | `actions`, by `opened`                                                                   |
| `permissions` absent, not a record of texts, a level other than read, write, admin, or a permission no action names | `HostUnreadable`, nothing given                                                          |
| `repositories`                                                                                                      | each `full_name`, as GitHub wrote it; the core refuses any list but the asked path alone |
| one `full_name` equal to the asked path but for letter case                                                         | `HostRefused`: Code hosting's paths are exact text, as `/memory`'s are                   |
| no `repositories`, `repository_selection: "all"`                                                                    | `"all"`; the core refuses it                                                             |
| no `repositories`, any other selection                                                                              | `HostUnreadable`                                                                         |
| the bot user's `id`, `login`                                                                                        | `account`                                                                                |

Failures, all through today's `readError`, so they read the same as a read's:

| Step               | Client failure                                                  | Code hosting                                                              |
| ------------------ | --------------------------------------------------------------- | ------------------------------------------------------------------------- |
| any                | `RateLimited`, `ServerError`, `Unavailable`, a 429              | `HostUnavailable`                                                         |
| installation       | 404 (the App is not on that repository)                         | `HostRefused`                                                             |
| token              | 422 (a permission the installation lacks), 403, 401             | `HostRefused`                                                             |
| any                | `LoginFailed` (the App's key cannot sign, or its id is refused) | `HostRefused`, or `HostUnavailable` over a 5xx                            |
| token              | `Undecodable` answer                                            | `HostUnreadable`, its hidden cause an `Undecodable` with only the message |
| installation, user | `Undecodable` answer                                            | `HostUnreadable`                                                          |

A 5xx on the token route may have made a token. A grant made but never received opens nothing, so it is
`HostUnavailable`, never `WriteMayHaveApplied` (the core's `GrantError` has none).

### granted (adds and one change, `src/github/CodeHostGitHub.ts`)

```ts
// Sketch. Today's `layer` body becomes `build(settings, guard)`; `layer` passes a guard that lets everything by.
type Guard = (
  repository: RepositoryPath,
  actions: readonly [Action, ...Array<Action>],
) => Effect.Effect<void, HostRefused>;

// Each read checks "read" first; a comment checks "read" and "comment" (its target check reads, as the README says).
// A refusal sends nothing.
const guarded =
  (grant: AccessGrant.AccessGrant): Guard =>
  (repository, actions) =>
    Effect.flatMap(DateTime.now, (at) =>
      actions.every((action) => grant.opens(repository, action, at))
        ? Effect.void
        : Effect.fail(new HostRefused({})),
    );

// Every request of the layer's own routes (all `auth: "login"`) goes with the grant's secret. `pages` takes no token
// (GitHub.ts:746), so the token is put on at the service, under `call` and `pages` alike.
const sendWith = (
  grant: AccessGrant.AccessGrant,
): Layer.Layer<GitHub.GitHub, never, GitHub.GitHub> =>
  Layer.effect(
    GitHub.GitHub,
    GitHub.GitHub.use((github) =>
      Effect.succeed({
        poll: github.poll,
        send: (request) =>
          github.send(
            request.auth._tag === "Login"
              ? { ...request, auth: GitHub.Auth.Token({ token: grant.secret }) }
              : request,
          ),
      }),
    ),
  );

export const granted = (
  grant: AccessGrant.AccessGrant,
  settings: Settings.Values,
): Layer.Layer<CodeHost.CodeHost | CodeHost.Writer | Comments, never, GitHub.GitHub> =>
  build(settings, guarded(grant)).pipe(Layer.provide(sendWith(grant)));
```

The entry point then exports `layer`, `grants` and `granted`. Today's `layer` stays: a person's own token and the
fakes still use it, and the ticket keeps the reads' and comment's shape. A list read checks once, before its first
page; a grant that expires while later pages are asked gets GitHub's 401, which is `HostRefused`.

### The calls

1. **Honest actions: an answer opens what its permissions cover, wider included (85%).** The glossary says a grant
   "says which actions it really opens". A token with `pull_requests: write` can close, so a grant of it opens `close`.
   The other way, telling the core "exactly what was asked" whenever GitHub gave exactly the permissions asked, would
   hide a real power from the wider check. Cost: three kinds of ask (the table above) are refused by default on
   GitHub, and the README says which to ask together.
2. **`comment` needs only `issues: write`, and a comment through `granted` needs `read` too (75%).** The README
   already says the grant must open the read as well as the comment, for the target check. With `pull_requests:
   write` in `comment`, every comment ask would also open `open` and `close`. The doubt is GitHub's: that
   `issues: write` alone posts on a pull request (recalled, not read). If it does not, `comment` gains
   `pull_requests: write` and the README's table gains a row.
3. **A permission no action names, other than `metadata: read`, is `HostUnreadable` (75%).** The ask is narrowed, so
   GitHub should echo only what was asked plus `metadata`. Anything else opens something the eight actions cannot say;
   dropping it would let it past the wider check. `HostUnreadable` already means "an answer not about what was asked".
4. **The bot's account is read with the new token, on every grant (80%).** One more request per grant; grants are
   rare (one per job). No memo: a memo is state in the layer, and a cached failure would stick. The JWT cannot read
   `/users`, and no auth at all is held to 60 requests an hour for each address, which a Worker shares.
5. **A `full_name` that differs only in letter case is `HostRefused` (70%).** GitHub finds a repository in any letter
   case; Code hosting's paths are exact text, and `/memory` refuses another case with `HostRefused` (N5's `(x2)`). The
   fake below finds repositories in any case, as GitHub does, so the law holds the adapter, not the fake. The doubt:
   a caller who typed the case wrong gets a refusal, not a grant for the right repository. That is the package's rule
   everywhere else.
6. **The secret is Redacted at decode, and an unreadable token answer keeps only its message (90%).** As
   `kalfa/github/src/internal/login.ts` does for the same route. This keeps less of the cause than
   `.kalfa/patterns/effect-errors-keep-their-cause.md` asks; the reason is written beside the line: the failure under
   it holds the token, and a hidden cause can still be read on purpose.
7. **`granted` refuses before it sends (85%).** GitHub would refuse too, but only after a request, and only for what
   the token lacks, not for what the grant lacks: with `wider` allowed they are the same, but the grant's expiry is the
   sooner of two times, so after `codehost.grant.lasts` GitHub would still say yes. The check uses the core's own
   `opens`, so it adds no rule.
8. **The new code goes at the end of `CodeHostGitHub.ts` and in a new `Permissions.ts`, not in a new layers file
   (75%).** `give` reuses `readError` and `split`, which live there; moving them out would rewrite the very lines PR
   2706 changes. A later tidy can move them once 2706 and 2714 land.
9. **No new setting (90%).** What each action needs of GitHub is a fact of GitHub's permission model, the same for
   every App, so it is code, not a value a person sets.

## One value, traced

1. The app asks `AccessGrant.ask("kamp-us/tea-fabrika", ["comment", "read"], { proof })`: the ask keeps
   `["read", "comment"]`. Its guard gives a proof for `repository:kamp-us/tea-fabrika`; the core checks the object and
   reads the clock: `t0 = 12:00:00.000Z`.
2. `give` splits the path: owner `kamp-us`, repo `tea-fabrika`.
3. `GET /repos/kamp-us/tea-fabrika/installation`, sent as the App (auth-app's JWT). GitHub answers
   `{ "id": 51234567, "app_slug": "fabrikalfa", ... }`.
4. `needs(["read", "comment"])` is `{ contents: read, pull_requests: read, issues: write, checks: read, statuses: read }`
   (`issues` takes the higher level).
5. `POST /app/installations/51234567/access_tokens` with `{ "repositories": ["tea-fabrika"], "permissions": { ... } }`,
   as the App. GitHub answers `{ "token": "ghs_…", "expires_at": "2026-11-30T13:00:00Z", "permissions": { "checks":
   "read", "contents": "read", "issues": "write", "metadata": "read", "pull_requests": "read", "statuses": "read" },
   "repository_selection": "selected", "repositories": [{ "full_name": "kamp-us/tea-fabrika", ... }] }`.
6. `opened` drops `metadata: read`; every other key is named. `read` is covered (`issues: write` includes read);
   `comment` is covered; `push` needs `contents: write`, no; `open`, `close` need `pull_requests: write`, no;
   `postCheck` needs `checks: write`, no. Actions: `["read", "comment"]`.
7. Repositories: `["kamp-us/tea-fabrika"]`, the asked path exactly.
8. `GET /users/fabrikalfa%5Bbot%5D` with the new token. GitHub answers `{ "id": 98765432, "login": "fabrikalfa[bot]" }`.
9. The core checks: the one asked repository, nothing narrower, nothing wider; `expires` is the sooner of `t0 + 1 hour`
   and `13:00:00Z`, here both `13:00:00.000Z`. A grant: `given` holds the bot's account, the repository, the two
   actions and the expiry; `secret` holds `ghs_…`, Redacted.
10. `granted(grant, values)` and a comment on issue 2662 at 12:00:05: the guard finds `read` and `comment` open on
    `kamp-us/tea-fabrika`, then `GET /repos/kamp-us/tea-fabrika/issues/2662` and the post go with `Bearer ghs_…`.
    The same comment at 13:00:00 fails `HostRefused`, and nothing is sent.

## Generators

Every drawn value comes from the core's `grantScene` (paths, actions, times, accounts) unless said, with the package's
`SEED` and 100 runs.

Action sets: `(s)` all 256 subsets of `ACTIONS`, listed, not drawn: the set is small enough to walk whole.

GitHub's token answers, each built from a drawn ask and passing every earlier step (it decodes, the installation was
found) so it reaches the step it tests:

- `(k1)` exactly `needs(ask)` plus `metadata: read`, the asked repository: given as `gives(ask)`.
- `(k2)` one needed key one level higher (`read` to `write`): reaches `opened`; opens more.
- `(k3)` one needed key left out, or one `write` dropped to `read`: reaches `opened`; opens less.
- `(k4)` `(k1)` plus one key no action names, drawn from `Login.Permissions`' other keys (`members`, `secrets`,
  `workflows`, ...) and one GitHub might add later (`a_new_permission`): reaches the unnamed check.
- `(k5)` `(k1)` with one level text that is not read, write or admin (`"none"`, `""`): reaches the level check.
- `(k6)` `permissions` absent, `null`, a list, or a record with a number: reaches the record check.
- `(k7)` no `repositories`, `repository_selection: "all"`; `(k7b)` no `repositories`, `"selected"`.
- `(k8)` one other repository's `full_name`; `(k8b)` the asked one and another.
- `(k9)` the asked path in another letter case (one letter swapped, and every letter): reaches the case check.
- `(k10)` `expires_at` not a time (`"soon"`, `""`), with a real-looking token in the same body: reaches the decode, and
  its secret must not survive into the error.
- `(k11)` `expires_at` with an offset (`+02:00`) and with whole seconds only, as GitHub writes it: decodes to the same
  instant.

Client failures at each of the three steps: `(f1)` 404, `(f2)` 422, `(f3)` 403 and 401, `(f4)` a 5xx, `(f5)`
`Unavailable`, `(f6)` `RateLimited`, `(f7)` `LoginFailed` over `KeyRefused`, `(f8)` `LoginFailed` over a 5xx, `(f9)`
an unreadable answer.

Grants for `granted`, made with `AccessGrant.make` over a stand-in `give`, so no GitHub is needed to draw them:

- `(g1)` all eight actions on the drawn repository; `(g2)` every action but `comment`; `(g3)` every action but
  `read`; `(g4)` `(g1)` for another repository of the same owner, and for the drawn path in another letter case;
  instants `(i)` the start, `expires - 1 ms`, `expires`, `expires + 1 ms`.

## The fake GitHub (test support, `src/github/Grants.test-support.ts`, new)

A `GitHub` service over a cell, in the shape of `CodeHostGitHub.test-support.ts`'s `fromCell`, built from a
`GrantSeed`: it answers the installation route for an installed path in any letter case (GitHub's own rule) with a
fixed `app_slug` and 404 otherwise; the token route with `needs(seed.opens ?? asked)` translated by the test's own copy
of the table (not the product's), plus `metadata: read`, the installed path's `full_name`, `expires_at` as
`now + seed.lasts` in ISO text, and a fresh random token it appends to `handed`; the user route for
`<app_slug>[bot]` with the seed's account, 404 for any other name. It refuses the token route 401 when a request is not
sent as the App, and the user route 401 unless it carries a token the fake handed out. `fail(trouble)` makes the
token route answer a 503, a 403, or `{}` (no token: unreadable) until `fail(none)`. The runner's `gives` is the test's
own table's closure: `opened(needs(S))` written again in the test, so a wrong row in the product turns a law red.

## Laws

All run in memory on every pull request (`@effect/vitest` property runs, `TestClock`), unless said. New ids: N on
`/github` (the shared suite), P for the GitHub mapping and requests, Q for `granted`. H9 is updated.

| Id       | Kind                                        | File                                      | What holds                                                                                                                                                                                                                                                                                                                                                                                              | Inputs                                     | Plant (product code wrong, law red)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| -------- | ------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| N1 to N4 | test, `/test` suite (slice 1 restates them) | `src/AccessGrantTest.ts`                  | As today, with `gives(S)` wherever the host's opened actions were `S`: N1 an exact ask gives `gives(ask)` under wider true and, under wider false, a grant when `gives(ask)` is the ask and `GrantRefused` wider (asked, opened) when not; N2 `(w)` adds one action not in `gives(ask)`; N3 `(n)` drops one action `d` with `d` not in `gives(ask - d)`, skipped when none; N4 asks `gives(a)`          | today's classes                            | on `/memory` (identity): today's plants. On `/github`: map `comment` to `pull_requests: write` (N1 red: `(a)` comment now opens open and close); compare levels as equal, not at least (N1 red: an `issues: write` answer no longer opens `read`)                                                                                                                                                                                                                                                                                                                                                                                                  |
| N1 to N7 | test, `/test` suite                         | `src/github/Grants.test.ts`               | `CodeHostTest.accessGrants("github grants", grantSubject, ...)` passes over `grants` and the fake                                                                                                                                                                                                                                                                                                       | the suite's own                            | give the asked actions, not `opened`'s (N2 red: a wider answer passes); give a far `expires` in place of `expires_at` (N4 red: the host's shorter time is lost); use the installation id as the account id (N1 red); map a token 503 to `HostRefused` (N5 red)                                                                                                                                                                                                                                                                                                                                                                                     |
| N8       | scenario                                    | `src/github/Grants.test.ts`               | `lawsRun("github grants")` is `GRANT_LAWS`, and the read and comment tallies stay whole                                                                                                                                                                                                                                                                                                                 | the tally                                  | leave the `accessGrants` call out                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| P1       | test, exhaustive                            | `src/github/Grants.test.ts`               | For each `(s)`: `needs(S)` is the union of the test's own table rows, the higher level winning; `opened(needs(S) + metadata: read)` is the test's closure of `S`, holds `S`, and differs from `S` exactly in the three rows of the table above                                                                                                                                                          | `(s)`, all 256                             | drop `statuses` from `postCheck`; map `close` to `issues: write`; let `metadata: read` open `read`; take the lower level on a join                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| P2       | test, `it.effect.prop`                      | same                                      | Each answer class gives: `(k1)` a grant of `gives(ask)` under wider true; `(k2)` the wider actions (refused under wider false); `(k3)` `GrantRefused` narrower; `(k4)`, `(k5)`, `(k6)`, `(k7b)` `HostUnreadable`; `(k7)`, `(k8)`, `(k8b)` `GrantRefused` repositories; `(k9)` `HostRefused`; `(k10)` `HostUnreadable`; `(k11)` the same instant as written                                              | `(k1)` to `(k11)` × drawn asks             | treat `metadata: read` as unnamed (`(k1)` red); compare keys only, not levels (`(k2)` and `(k3)` red); drop unknown keys before `opened` (`(k4)` red); take any level text as `read` (`(k5)` red); read absent permissions as none (`(k6)` red: narrower, not unreadable); compare `full_name` case-insensitively and pass the asked path (`(k9)` red); give `"all"` when `repositories` is absent and selection is `"selected"` (`(k7b)` red); pass only the first `full_name` (`(k8b)` red); pass the asked path in place of GitHub's `full_name` (`(k7)` and `(k8)` red); read `expires_at` with `Date.parse` and drop the offset (`(k11)` red) |
| P3       | test, `it.effect.prop`                      | same                                      | One grant sends exactly three requests, in order: the installation route as the App with the asked owner and repo; the token route as the App with the installation id GitHub gave, `repositories` the repo part alone, `permissions` exactly `needs(ask)`; the user route with `<app_slug>[bot]` and the token GitHub just gave. No request carries the token but the last                             | drawn asks, read by `recorded`             | send `permissions` for all eight actions; send the whole path as the repository name; send the user read with the service's login; hard-code the installation id                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| P4       | test, `it.effect.prop`                      | same                                      | `(f1)` to `(f9)` at each step fail with the error the failure table names, holding the client's failure as its hidden cause, and no later step is sent                                                                                                                                                                                                                                                  | `(f1)` to `(f9)` × 3 steps                 | map 422 to `HostUnavailable` (`(f2)` red); map `LoginFailed` over a 5xx to `HostRefused` (`(f8)` red); drop the hidden cause (`(f1)` red); go on to the user read after a failed token ask (`(f4)` red); map 401 as unavailable (`(f3)` red); map `Unavailable` or `RateLimited` as refused (`(f5)`, `(f6)` red); map `KeyRefused` as unavailable (`(f7)` red)                                                                                                                                                                                                                                                                                     |
| P5       | test, `it.effect.prop`                      | same                                      | Over `(k10)`, a user-step failure after a token was given, and every N6 case: no secret the fake handed out is in the error's text, JSON, Node's inspect, or the inspect of `Redacted.value` of its hidden cause, at any depth, in any of the core's needle forms (`secretNeedles`)                                                                                                                     | `(k10)`, `(f1)` to `(f9)` at the user step | keep `Undecodable`'s `cause` on the token route (`(k10)` red); read `token` as a plain `Schema.String` and put the answer in an error (`(f9)` at the user step red)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Q1       | test, `it.effect.prop`                      | same                                      | Over `granted(g1)`, a read of one, a list read of several pages, and a comment on each target kind send every request with `Token` holding the grant's secret, and the answers are what `layer` gives over the same fake                                                                                                                                                                                | `(g1)`, the read and comment fakes' worlds | leave `Login` on the list's pages (wrap `call` only; `(g1)` list read red); send the token only on the post                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Q2       | test, `it.effect.prop`                      | same                                      | `granted` refuses with `HostRefused` and sends nothing: `(g2)` a comment; `(g3)` a read, a list read and a comment; `(g4)` every read and comment; `(g1)` at `expires` and after. At `expires - 1 ms` each is sent                                                                                                                                                                                      | `(g1)` to `(g4)` × `(i)`                   | drop the guard (`(g2)` red: the fake sees a request); check with `<=` (`(i)` at `expires` red); let a comment pass without `read` (`(g3)` red); compare paths case-insensitively (`(g4)` red)                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| H9       | type (updated)                              | `src/github/CodeHostGitHub.types.test.ts` | The entry point exports exactly `layer`, `grants`, `granted`; `grants(values)` is `Layer<AccessGrants, never, GitHub>`; `granted(grant, values)` is `Layer<CodeHost \| Writer \| Comments, never, GitHub>`; `@ts-expect-error` `granted` with a `Given` (no secret); `@ts-expect-error` `grants` with `Settings.Values` (no `lasts`); a grant over it fails with `GrantError` and needs the proof's key | none: types                                | export `Permissions.needs`; let `granted` take `{ given }`; give `grants` the read values                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| L        | lint (existing)                             | `layer-rules.json:417-420`                | `src/github` imports only `kalfa-codehost` and `kalfa-github`                                                                                                                                                                                                                                                                                                                                           | the repo                                   | import `@kalfa/secrets` in `CodeHostGitHub.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

No law reads the real GitHub. Each grant law runs on the fake, which writes GitHub's own JSON so the real routes'
Schemas decode it. Why no stand-in will do for the few GitHub facts the table rests on (that `issues: write` posts on a
pull request, that `/users/<slug>%5Bbot%5D` resolves, that GitHub adds only `metadata: read`): only GitHub knows them.
They need a real App key, which is held-back access, so they go to ticket 2665's real try (its last "Done when" box
already runs one with a real grant). No `*.integration.test.ts` is added: nothing here runs a host process.

## Files

| File                                                     | What changes                                                                                                                                                                            | Product lines expected |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `kalfa/codehost/src/AccessGrantTest.ts`                  | `GrantSubject.gives`, optional, identity by default; N1 to N4 expect `gives(...)` (slice 1)                                                                                             | 0 (test, about 60)     |
| `kalfa/codehost/src/AccessGrant.test-support.ts`         | `opened(world, each)` and the (n) pick take `gives` (slice 1)                                                                                                                           | 0 (test, about 25)     |
| `kalfa/codehost/src/github/Permissions.ts`               | new: `NEEDS`, `needs`, `opened`                                                                                                                                                         | about 60               |
| `kalfa/codehost/src/github/Routes.ts`                    | `RepoInstallation`, `AccessToken`, `User`                                                                                                                                               | about 40               |
| `kalfa/codehost/src/github/CodeHostGitHub.ts`            | `give`, `grants`, `guarded`, `sendWith`, `granted`; `layer` becomes `build(settings, guard)`; `reads` and the comment wiring take the guard; the module doc names the three exports     | about 130              |
| `kalfa/codehost/src/github/Grants.test-support.ts`       | new: the fake, `grantSubject`, the test's own table, `(k1)` to `(k11)`, `(f1)` to `(f9)`, `(g1)` to `(g4)`                                                                              | 0 (test, about 330)    |
| `kalfa/codehost/src/github/Grants.test.ts`               | new: N1 to N8 on GitHub, P1 to P5, Q1, Q2                                                                                                                                               | 0 (test, about 420)    |
| `kalfa/codehost/src/github/CodeHostGitHub.types.test.ts` | H9 updated                                                                                                                                                                              | 0 (test, about 25)     |
| `kalfa/codehost/README.md`                               | "On GitHub": grants and `granted`, the action table, the "ask together" table, the answer and failure tables; the line "It gives no `AccessGrants` yet" goes; the grant suite's `gives` | prose, about 60        |

No file of `kalfa/github` changes. No manifest changes: `@kalfa/github` is already a peer and a dev dependency of
`@kalfa/codehost`, and `@octokit/auth-app` stays inside `@kalfa/github`.

### Glossary words

None new. Every word a caller of `/github` sees is already in `kalfa/codehost/GLOSSARY.md` (access grant, action,
expires, wider, narrower). GitHub's words (installation, permission, token, bot) stay inside `src/github/`, as 1746
says. `gives` is a test-suite field, not a domain word.

## Size

1. **The suite takes a host's least grant.** `gives` on `GrantSubject`, N1 to N4 restated; `/memory` passes with no
   change to its runner. About 85 test lines, half an agent hour. Lands whole alone, and is the slice the first doubt
   asks about.
2. **The mapping.** `Permissions.ts` and P1. About 60 product and 80 test lines, half an agent hour.
3. **Grants on GitHub.** The routes, `give`, `grants`, the fake, N1 to N8 on GitHub, P2 to P5. About 110 product and
   500 test lines, two agent hours.
4. **`granted`.** `build`, `guarded`, `sendWith`, `granted`, Q1, Q2, H9. About 60 product and 150 test lines, one
   agent hour.
5. **README.** About 60 lines of prose, a quarter hour.

One pull request: about 230 product lines and 780 test lines, about four and a half agent hours. `pnpm format`,
`pnpm lint`, `turbo run test typecheck --filter=@kalfa/codehost`, then `--affected` and `pnpm check` at the end.

## What this plan cannot tell

- Whether GitHub's permission model is what the action table recalls: `issues: write` alone posting on a pull request,
  `administration: write` covering both rulesets and repository settings, GitHub adding only `metadata: read`, and
  `/users/<slug>%5Bbot%5D` resolving. Ticket 2665's real try should ask `["read", "comment"]` and
  `["read", "push"]` once each and record GitHub's answer; a wrong row is a one-line change plus P1's table.
- Whether a real App installation holds every permission the table needs. If the App lacks one (say `statuses`), every
  ask that needs it is a 422, `HostRefused`; the App's settings, not this code, fix that.
- Whether the `full_name` case rule ever bites a real caller: paths come from GitHub's own answers in practice.
- How `granted` behaves on GitHub when a grant is wider than its asks (allowed by `codehost.grant.wider`): the guard
  reads the grant's actions, which are GitHub's own, so it lets through what the token can do.
- Nothing here was run: the plan step writes no code.

## Open questions

Both first questions are answered (see the amended section): `gives` is yes, in the core; the token route is `@kalfa/github/AccessToken`.

1. Proof gains `actions`, core dies unless they cover `gives`? Lean yes, 75%.

## Findings

- **A `GitHub` service's type does not say whether it can sign as the App.** `grants` needs a service from
  `Login.App` or `Login.Installation`; over a `Login.Token` one, the first grant dies
  (`kalfa/github/src/internal/login.ts:119`, "a plain token cannot sign as the App"). Both have the type
  `GitHub.GitHub`, so the mistake compiles. A ticket for `@kalfa/github` could give an App-capable service its own
  type. Not fixed here.
- **`pages` takes no per-call token, while `call` does** (`kalfa/github/src/GitHub.ts:605` beside `:746-748`). A
  caller that must page as someone other than the service's login has to wrap the service, as `granted` does. Not
  fixed here.
- **A refused or failed grant leaves a live, unheld token at GitHub until its hour ends.** The core's check runs after
  `give` returns, and nothing revokes the token (`DELETE /installation/token` would). No one holds it, so it is not a
  leak, but GitHub's audit log shows a token nobody used. A ticket could let `make` hand a refused answer back to the
  adapter to revoke. Not fixed here.
