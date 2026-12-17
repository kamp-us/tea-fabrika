Plancheck-Version: 3

# Plan: @kalfa/codehost, F6 checks each request's login (ticket 2895)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2895, found in https://github.com/kamp-us/tea-fabrika/pull/2887. Version: the
kalfa packages (`kalfa/`), today's tooling, not `next/`. effect and `@effect/vitest` as in `pnpm-lock.yaml`; nothing new is used
from either. Lane: `kalfa/codehost` only. Test and test support only: 0 product lines. No law loosened. The pull request says
`Closes #2895`.

```ts
// The whole idea, a sketch. In Apps.test-support.ts, beside HOSTS: F7's two helpers move here unchanged, and one check uses them.
/** Holds that every request in `requests` went with the host's login, to a repository it opens. */
export const holdsLogin = (
  place: string,
  grant: Option.Option<AccessGrant.AccessGrant>,
  requests: ReadonlyArray<GitHub.Request>,
) =>
  expect(
    requests.map(sentAs),
    `${place}: every request GitHub was sent goes with the host's login, to a repository it opens`,
  ).toEqual(requests.map((request) => hostSends(grant, request)));

// F6 keeps the whole host it made, not only its layer, and checks each GitHub branch after both writes ran.
const commentApp = yield * host.on(commentWorlds.here); // { layer, grant }
// ... comment branch: return { ...inner, after: yield* posts, requests: yield* sent };
holdsLogin(place, commentApp.grant, out.requests);
// ... commit branch: return { ..., requests: (yield* held).sent };  `after` becomes out.requests.map(stepOf)
holdsLogin(place, commitApp.grant, out.requests);
```

## The calls

**Call 1, 80%: the shared piece is the check itself, `holdsLogin`, in `Apps.test-support.ts`; `sentAs` and `hostSends` move there
unexported.** The brief asks to reuse F7's helpers, not copy them. Moving only the two helpers would leave the same four-line
`expect` written four times (F7 twice, F6 twice), with the message text copied each time. One check keeps the message in one place,
so F6 and F7 cannot drift apart. `Apps.test-support.ts` is the home because it holds `HOSTS`, and `Host.on` is what hands out the
`grant` the check reads. A test-support file that calls `expect` has a precedent: `kalfa/codehost/src/Moves.test-support.ts:5`, and
`holdsShape` in F7 is the same kind of named check. It also keeps `CodeHostGitHub.test.ts` under its 1,000-line cap (see Size). The
other way, exporting both helpers and writing the `expect` at each site, adds about 16 lines to a 988-line file and repeats the
message; I lean against it.

**Call 2, 85%: F6 checks every request the app's GitHub got, after both the forger's write and the app's own write.** The forger's
fresh host sends to its own fake, so the app's GitHub sees only the app's own write (F6 already holds `forgedPosts` and
`forgedSent` at 0). Checking the whole list is the simplest reading of "every request" and matches F7.

**Call 3, 90%: the commit branch keeps the raw requests and derives its steps from them.** Today it stores
`(yield* held).sent.map(stepOf)` as `after`. It stores `requests: (yield* held).sent` instead, and the "on the app's GitHub, once"
line maps `out.requests` through `stepOf`. Same check, one source.

## How others do it

- **xUnit "custom assertion"** (Meszaros, xUnit Test Patterns, "Custom Assertion"): a check repeated across tests becomes one named
  assertion with a clear failure message. `holdsLogin` is that.
- **Erlang/OTP `common_test`:** a suite runs per configuration (`groups/0`); F6 and F7 already loop `HOSTS` that way, and the check
  reads the configuration's grant.
- **In this repo:** `Grants.test.ts:654` makes the same login check by hand for reads; F7 made it a pair of helpers in
  https://github.com/kamp-us/tea-fabrika/pull/2887.

## Searched first

- `rg -il "test-support"` and `rg -il "login"` over `.kalfa/decisions`, `.kalfa/patterns`: decision 2563 says each module owns its
  own test support, split once a shared file grows past a few hundred lines. `Apps.test-support.ts` is 128 lines and grows by about 20. Nothing rules where a GitHub app check lives. 2655 and 0028 are about how the app logs in, not about tests.
- The line's plans: `.kalfa/quests/2829-codehost-test-cleanups-PLAN.md` (F7 over both hosts, the login check, its Findings name
  this gap), `.kalfa/quests/kalfa-codehost-2735-PLAN.md` (made `granted` and `HOSTS`).
- `.oxlintrc.json:5`: 1,000-line cap, no override for either test file.

## The code as built

On `origin/main` at 1d95641:

- F6 is `kalfa/codehost/src/github/CodeHostGitHub.test.ts:873`, one law per entry in `HOSTS`. It builds `commitApp` and
  `commentApp` as `(yield* host.on(...)).layer` (`:887`, `:888`), so the grant is dropped. Its comment branch (`:910`) reads posts
  through `recorded(anyTarget(1))` and `posts`; its commit branch (`:942`) reads `held.sent` from the Git Data fake. Neither looks at
  `request.auth` or `request.params`.
- F7 (`ByHand.test.ts:364`) checks login at `:500` (commit) and `:568` (comment) with `sentAs` (`:82`) and `hostSends` (`:88`).
  `GitHub`, `Redacted` and `AccessGrant` are imported only for those two helpers.
- `gitHubApp(seen, host = layer)` and `gitHubCommitApp(data, seen, host?)` are at `Apps.test-support.ts:55` and `:58`;
  `gitHubCommitApp` calls `gitDataHost(data, host)` (`GitData.test-support.ts:654`, default `layer`).
- `granted`'s writers send through `sendWith` (`CodeHostGitHub.ts:219`), which turns each `Login` request into `Token` with the
  grant's secret.

## One value, traced

F6 over `granted`, the commit branch, a commit on a branch: `host.on(commitWorlds.repository)` makes a grant of `read`, `comment`,
`push` on `repository`, answering `{ layer: granted(grant), grant: some(grant) }`. The forger's fresh GitHub host writes on its own
fake; the app's fake has sent nothing. The app's writer then sends the commit's steps (reads of the parent and its folder, then blobs, a
folder, the commit and the ref write), each through `sendWith`, so each request's auth is `Token(secret)` and its params name `repository`.
`sentAs` maps each to `{ as: secret, to: repository }`; `hostSends(some(grant), ...)` answers the same. Green.

Under the plant "`gitDataHost` ignores `host`": the app runs on `layer`, so each request goes as `Login`. `sentAs` gives
`{ as: "Login", to: repository }`, the expected is `{ as: secret, to: repository }`: red, first on the commit branch's
`holdsLogin` line. Every other F6 line stays green, which is the gap the ticket names.

## Generators

Nothing new is drawn: `commitScene` and `commentScene` with their reached-class guards, as today. Every write F6 makes is on the
grant's repository (`commitWorlds.repository`, `commentWorlds.here`), since the app's own writer must succeed. So the check's
classes are the existing ones:

- `(c)` each commit in `commitWorlds.commits`, sent by the app's commit writer: reaches the login check on the commit branch.
- `(m)` each held target in `commentWorlds.held`, sent by the app's comment writer: reaches it on the comment branch.

The `to` half of the check (the repository) has no class of its own in F6: no F6 write goes to another repository, and a grant on
the wrong repository already fails "the app's own writer makes the commit". It stays in the shared check because F7 needs it
(F7's two-faced commit), and it costs F6 nothing.

## Laws

| Law                                      | Kind                                 | File                                    | Inputs                                                   | What it holds                                                                                                                  | Plant that turns it red                                                                                                                                                                                                                                                                                          |
| ---------------------------------------- | ------------------------------------ | --------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F6 over `layer` and F6 over `granted`    | test, `it.effect.prop`, one per host | `src/github/CodeHostGitHub.test.ts:873` | `commitScene`, `commentScene` (`RUNS`, `SEED`), as today | as today; plus, on each GitHub branch, every request the app's GitHub got goes with the host's login, to a repository it opens | (P3) `gitDataHost` ignores `host` (builds `layer`): `(c)` red over `granted`, on `holdsLogin`. (P4) `gitHubApp` ignores `host`: `(m)` red over `granted`. (P5, product) `sendWith` leaves `Login` as it is: `(c)` and `(m)` red over `granted`. Over `layer` each plant changes nothing, so it stays green there |
| F7 over `layer` and `granted` (existing) | test                                 | `src/github/ByHand.test.ts:364`         | as today                                                 | as today, through `holdsLogin`                                                                                                 | P3 and P4 as recorded in https://github.com/kamp-us/tea-fabrika/pull/2887: still red, same message                                                                                                                                                                                                               |

The plant names P3 and P4 keep F7's numbering, so one plant means the same thing in both laws. The builder writes the change, then
plants P3, P4 and P5 by hand, one at a time, not committed, runs `nice -n 15 pnpm exec vitest run
kalfa/codehost/src/github/CodeHostGitHub.test.ts kalfa/codehost/src/github/ByHand.test.ts`, and quotes F6's first red line for each
in the pull request body (and that F7 is still red under P3 and P4). No type law, no lint rule, no host-only law: all of it runs on
`@kalfa/github/test`'s fake and the package's Git Data fake. Lint or type cannot see which auth a request is sent with at run time.

F6's plant comment (`CodeHostGitHub.test.ts:871`) gains P3, P4 and P5; its title gains "each request going with the host's login",
as F7's did; the file header (`:5`) needs no change.

## Files

| File                                               | What changes                                                                                                                         | Product lines expected        |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------- |
| `kalfa/codehost/src/github/Apps.test-support.ts`   | gains `sentAs`, `hostSends` (moved, unexported) and `holdsLogin` (exported); imports `expect` and `Redacted`; header names the check | 0 (test support, about 25 in) |
| `kalfa/codehost/src/github/ByHand.test.ts`         | the two helpers go; its two login `expect`s become `holdsLogin(...)`; unused `GitHub`, `Redacted`, `AccessGrant` imports go          | 0 (test, about 20 out)        |
| `kalfa/codehost/src/github/CodeHostGitHub.test.ts` | F6 keeps each host whole; each GitHub branch returns its requests and calls `holdsLogin`; plant comment and title                    | 0 (test, about 6 to 8 in)     |
| `kalfa/codehost/GLOSSARY.md`                       | none: no new word                                                                                                                    | 0                             |

No product file, no `.oxlintrc.json` line.

## Size

One pull request, about 50 test lines touched, 0 product lines, under one agent hour. `CodeHostGitHub.test.ts` goes from 988 to
about 996 lines, under the 1,000 cap; if `pnpm format` pushes it over, the builder moves `overMemory` (`:834`, 34 lines, F6's own
helper) to a new `F6.test-support.ts`, never raises the cap. Slices, each lands whole:

1. **One login check.** Move the helpers, add `holdsLogin`, use it in F7. F7 green on both hosts; P3 and P4 still red it.
2. **F6 checks login.** Keep the hosts whole, return requests, call `holdsLogin` on both branches; plants P3 to P5 by hand, each red
   over `granted`. Then `pnpm format`, `pnpm lint`, `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/codehost`, and
   `--affected` once at the end.

## What this plan cannot tell

- **The exact line count after `pnpm format`.** Estimated, not run; Size says what to do if it passes 1,000.
- **That nothing else sends to the app's GitHub during F6.** Read, not run: the forger's fresh hosts each build over their own fake
  (`freshCommits`, `freshComments` in `Apps.test-support.ts`). If the check goes red with no plant, that is a finding about a fresh
  host reaching the app's GitHub, not a reason to narrow the check.

## Open questions

For the owner: none. Each call picks how the law does what the ticket's "done when" already says.

## Findings

- **`gitHubApp`'s default `host` is never used.** Every caller passes one (`ByHand.test.ts:563`, `CodeHostGitHub.test.ts:925`), and
  `gitHubCommitApp`'s optional `host` is passed by both its callers too (`ByHand.test.ts:498`, `CodeHostGitHub.test.ts:958`). A
  required parameter would stop a new law from running on `layer` by accident. Proof by `rg -n "gitHubApp\(|gitHubCommitApp\("
  kalfa/codehost/src`. Not fixed here: out of the ticket.
