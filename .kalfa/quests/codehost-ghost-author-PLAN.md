Plancheck-Version: 3

# Plan: @kalfa/codehost, a deleted author reads as the ghost (ticket 2921)

This is the kalfa packages (`kalfa/`), today's tooling: not today's frozen app and not `next/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2921, an owner decision. It overturns the call in
https://github.com/kamp-us/tea-fabrika/pull/2848 (logged at
https://github.com/kamp-us/tea-fabrika/issues/2678#issuecomment-7277468562), which made a deleted author an empty
`Option`. The gone fork (`SourceBranch.repository`) stays an empty `Option`: this ticket changes the author only.

```ts
// The whole idea, a sketch. src/Author.ts (new)
export class Account extends Schema.TaggedClass<Account, { readonly brand: unique symbol }>()("Account", {
  account: HostAccount,
}) {}
export class Ghost extends Schema.TaggedClass<Ghost, { readonly brand: unique symbol }>()("Ghost", {}) {}
export const Author = Schema.Union([Account, Ghost]).pipe(Schema.toTaggedUnion("_tag"));
export type Author = typeof Author.Type;

// src/ChangeRequest.ts: no value of `author` means "no author".
const fields = { /* ... */ author: Author };

// src/github/CodeHostGitHub.ts: GitHub's two ways of saying "deleted" give one answer.
author: pull.user === null || pull.user.login === GHOST
  ? { _tag: "Ghost" }
  : { _tag: "Account", account: { id: pull.user.id, name: pull.user.login } },
```

## Calls, read first

None of these needs the owner: each picks how the code does what the ticket already says. Each is mine, with how sure
I am.

1. **The present case is `Author.Account`, holding a `HostAccount` (70%).** The ticket says "a person's account", but
   a bot opens change requests too (fabrikalfa's own App does), and the glossary's **Host account** is "a person's or
   the bot's". So `Person` would lie about the bot's change requests. The doubt: the glossary's **Host account** lists
   `account` as an `_Avoid_` word. That line keeps a bare "account" out of prose for a host account; here the case is
   always read whole, `Author.Account`, and holds a `HostAccount` in a field named `account`, as `AccessGrant` already
   does (`AccessGrant.ts:150`). If the reviewer reads the `_Avoid_` line as covering a tag, the fallback is
   `Author.Known`, a rename with no other change.
2. **`Author` is its own module, `src/Author.ts`, exported from the root (85%).** A ghost can author more than a
   change request (a comment, a review), so the word is not the change request's alone. It sits beside
   `HostAccount.ts`, and K2 and K3 in `Package.test.ts` gain it.
3. **`HostAccount` keeps its shape: no `_tag` (90%).** The case wraps it. Tagging `HostAccount` itself would change how
   an access grant and its record encode (`AccessGrant.ts`, `internal/answered.ts`), which is the lanes of 2888 and
   2890, and every union here is tagged with `_tag`, so an untagged `HostAccount | Ghost` is not allowed.
4. **The ghost holds nothing (85%).** No id, no name, no login. GitHub's ghost has one id (10137 on github.com, from
   memory) and a GitHub Enterprise server has its own, so the id says nothing about who was deleted. "What fact is
   lost if we don't record it now?" None: GitHub already lost who it was. Two ghosts are equal.
5. **GitHub's rule is the exact login `ghost`, not its id (80%).** The ticket names the login. GitHub reserves the
   name, so no real account holds it, and the id differs between github.com and an Enterprise server. This is the one
   place the package reads a name for identity, against `HostAccount`'s "the name is only shown": it is GitHub's
   word, so it lives in the `/github` translator (the anticorruption layer, `GLOSSARY-MAP.md:105`), never in the core.
   A login that only starts with `ghost` (`ghost-7`, `ghostly`) is an account.
6. **`Filter` gains an `author` key (75%).** "A filter can name the ghost, as it can a person": today a filter names
   neither (`ChangeRequest.ts:116`, `states` and `source` only). So the plan adds `author: optionalKey(Author)`, and
   `matches` compares it with `Equal.equals`, as it already does the source. An `Account` filter passes by the
   account's id, since `HostAccount` is equal by id. GitHub's list route has no author query, so `/github` filters it
   on this side through `matches`, as it already does the source (`CodeHostGitHub.ts:183`). The doubt: the ticket's
   writer may have thought a filter already names an author. Either way, a key is the only way to meet the line.
7. **The new law is GA1, in its own file `src/github/Ghost.test.ts` (85%).** `CodeHostGitHub.test.ts` is 994 lines
   under the 1,000 cap, so a new law there needs a split first.
8. **H2 keeps two authors: an account and `user: null` (75%).** GA1 holds the `ghost` login and its lookalike over
   every class of (A). Crossing four authors into H2 makes 252 one-reads per run, twice today's 126, for no new
   class.

## Searched first

- The ticket (no comments), https://github.com/kamp-us/tea-fabrika/pull/2848 and its plan
  (`.kalfa/quests/kalfa-codehost-2678-PLAN.md`), the logged call above.
- `rg -il` over `.kalfa/decisions .kalfa/glossary .kalfa/patterns .kalfa/runbooks .kalfa/research` and the context
  glossaries for "ghost", "deleted account", "deleted user", "gone account", "host account". No decision on it. The
  only hits are `kalfa/codehost/GLOSSARY.md` (**Gone**, **Author**, which this plan rewrites), the GLOSSARY-MAP's
  Code hosting lines (`:75`, `:105`, `:155`, `:180`), and 2731 (grants, which use `HostAccount` and do not change).
- `.kalfa/patterns/effect-tagged-value-is-matched.md`: a union is matched by its own matcher, so `Author` gets
  `Schema.toTaggedUnion("_tag")` (as `kalfa/diagnostics/src/Diagnostic.ts:159` does) and code uses `Author.match`.
- Code on main at e56f8f3: `ChangeRequest.ts`, `HostAccount.ts`, `Read.ts`, `index.ts`, `MemoryHost.ts`,
  `github/CodeHostGitHub.ts`, `github/Routes.ts`, `CodeHost.test-support.ts`, `CodeHostTest.ts` (C1, C2, C4, C7),
  `Values.test.ts` (V4, V5, V6), `CodeHost.types.test.ts` (T12), `Package.test.ts` (K2, K3),
  `github/CodeHostGitHub.test-support.ts` (`toPull`, `casesOf`, `reachedCases`), `github/CodeHostGitHub.test.ts`
  (H2), `github/CodeHostGitHub.types.test.ts` (P1), README, GLOSSARY. `rg "@kalfa/codehost"` outside the package finds
  only `kalfa/ci`'s manifest test and a doc comment: no reader of `author` anywhere else.
- Installed `effect` 4.1.3 (patched), `node_modules/effect/src/Schema.ts`: `toTaggedUnion` at `:6486` adds `match`,
  `matchOrElse`, `guards`, `isAnyOf`; `Schema.Class` builds on `Data.Class` (`:17860`), so two instances are equal by
  their fields, and a field-less `Ghost` equals every other `Ghost`. An `Account` is equal to another when its
  `HostAccount` is, which is by id (`HostAccount.ts:27`).
- The other lanes' files, read from their pull requests:
  https://github.com/kamp-us/tea-fabrika/pull/2916 (2890) touches `README.md` (the repository-path bullet, `:45`, and
  the proof bullet, `:207`), `AccessGrant.ts`, `AccessGrant.test.ts`, `CodeHost.test-support.ts` (the path section,
  `:535` on), `RepositoryPath.ts`, `Values.test.ts` (imports, V1, and a new V11 at the end), `internal/action.ts`.
  https://github.com/kamp-us/tea-fabrika/pull/2915 (2889) touches only `kalfa/github/`. 2888 is closed (landed as
  https://github.com/kamp-us/tea-fabrika/pull/2918).

## How others do it

- **GitHub, REST.** A deleted person's issues, pull requests and comments are handed to a stand-in account, `ghost`
  (https://github.com/ghost). The list route's OpenAPI types `user` as `nullable-simple-user`, so `null` happens too.
  From memory: docs.github.com is not reachable from this session, so neither claim was read live.
- **GitHub, GraphQL.** `PullRequest.author` is a nullable `Actor`; a deleted author is `null` (from memory).
- **Gitea** puts a "Ghost" user (id -1) in place of a deleted one; **GitLab** moves a deleted user's work to a
  "Ghost User" (from memory). So the industry's word is "ghost", and it is a named case, not an empty field.
- **Elm** says "one of two shapes" with a custom type (`type Author = Account HostAccount | Ghost`), and keeps `Maybe`
  for a value that may be missing. A deleted author is not missing: the change request had one, and the host says
  who stands in. **Effect** writes the custom type as a `_tag` union. Erlang/OTP has no say here: no process.
- **The old call** (2848) chose `Option` and ruled out named cases because `HostAccount` has no `_tag`. A wrapping
  case avoids that cost, so the reason no longer holds.

## The shape

### Core: `src/Author.ts` (new)

```ts
// Sketch.
/**
 * Who opened a change request: a host account, or the ghost when the host no longer has that account.
 *
 * **Details**
 *
 * The ghost holds no id, name or login, so nothing can be granted to it, mentioned or sent: a program that wants a
 * `HostAccount` from an author has to match the `Account` case. Two ghosts are equal; two accounts are equal by id.
 */
import { Schema } from "effect";

import { HostAccount } from "./HostAccount.ts";

/** A host account that opened it. */
export class Account extends Schema.TaggedClass<Account, { readonly brand: unique symbol }>()(
  "Account",
  {
    account: HostAccount,
  },
) {}

/** The stand-in for an account the host no longer has. It holds nothing. */
export class Ghost extends Schema.TaggedClass<Ghost, { readonly brand: unique symbol }>()(
  "Ghost",
  {},
) {}

/** Schema for an author: an account or the ghost. */
export const Author = Schema.Union([Account, Ghost]).pipe(Schema.toTaggedUnion("_tag"));
export type Author = typeof Author.Type;

/** The ghost, one value. */
export const ghost: Ghost = new Ghost({});
```

Encoded: `{ "_tag": "Account", "account": { "id": 41, "name": "«m» dev" } }` or `{ "_tag": "Ghost" }`.

### Core: `src/ChangeRequest.ts`

```ts
// Sketch: what changes.
import * as Author from "./Author.ts";

const fields = {
  // ... id, source, target, newest, title, description as today
  // Who opened it: an account, or the ghost when the host no longer has that account.
  author: Author.Author,
};

export class Filter extends Schema.Class<Filter, { readonly brand: unique symbol }>(
  "@kalfa/codehost/Filter",
)({
  states: Schema.optionalKey(Schema.NonEmptyArray(State)),
  source: Schema.optionalKey(SourceBranch),
  author: Schema.optionalKey(Author.Author),
}) {
  /** ... and its author is the filter's (the same account by id, or both the ghost), or none is named. */
  matches(changeRequest: ChangeRequest): boolean {
    return (
      (this.states === undefined || this.states.includes(changeRequest._tag)) &&
      (this.source === undefined || Equal.equals(this.source, changeRequest.source)) &&
      (this.author === undefined || Equal.equals(this.author, changeRequest.author))
    );
  }
}
```

The file doc: "A part the host no longer has is gone, and an `Option` that is none: the repository of a source branch,
and the author" becomes "the repository of a source branch", plus one line: "An author the host no longer has is the
ghost." `HostAccount.ts`, `Read.ts`, `CodeHost.ts`, `MemoryHost.ts` and `Errors.ts` do not change: the memory host
holds values and filters with `matches`, and the core's list guard calls `matches` too.

`index.ts` gains, after `HostAccount`:

```ts
/**
 * Who opened a change request: a host account, or the ghost.
 *
 * @category models
 */
export * as Author from "./Author.ts";
```

### GitHub: `src/github/CodeHostGitHub.ts` and `Routes.ts`

```ts
// Sketch. GitHub's reserved stand-in for a deleted account.
const GHOST = "ghost";

/** GitHub's author: `user: null` and its `ghost` stand-in are both the ghost; any other login is an account. */
const authorOf = (user: Pull["user"]) =>
  user === null || user.login === GHOST
    ? { _tag: "Ghost" as const }
    : { _tag: "Account" as const, account: { id: user.id, name: user.login } };

// in `changeRequest`: author: authorOf(pull.user),
```

The written form is decoded by the core's own Schema, as every other field is. The comment at `:91` and the doc at
`:70-73` say both ways. `Routes.ts`'s `Pull` doc: "an account that was deleted is `user: null`" becomes "an account
that was deleted is `user: null`, or GitHub's `ghost` stand-in. The translator reads a gone fork as a source
repository that is none, and both deleted-account forms as the ghost." The `Pull` Schema does not change.

Domain logic stays in the domain objects: equality and filtering are `Author`'s and `Filter`'s. `authorOf` is
translation of GitHub's words, which belongs in the anticorruption layer, not in the core.

## One value traced: a list with both kinds of deleted author, on GitHub

1. A caller asks `Read.changeRequests("Abq/r2", new Filter({ author: Author.ghost }))` over `CodeHostGitHub.layer`.
2. The layer sends `GET /repos/Abq/r2/pulls?state=all&per_page=100`. GitHub answers pulls 7, 8 and 9: 7 has
   `user: null`, 8 has `user: { id: 10137, login: "ghost" }`, 9 has `user: { id: 41, login: "ghostly" }`.
3. `authorOf` writes `{ _tag: "Ghost" }` for 7 and 8, and `{ _tag: "Account", account: { id: 41, name: "ghostly" } }`
   for 9. The core's Schema decodes each.
4. `Filter.matches`: `Equal.equals(ghost, ghost)` is true for 7 and 8; a `Ghost` is never equal to an `Account`, so 9
   is out. The core's guard runs `matches` again and passes.
5. The answer is `[Open #7 by Ghost, Open #8 by Ghost]`, and `plain(#7).author` equals `plain(#8).author`:
   `{ _tag: "Ghost" }`. On main today, #7's author is none and #8's is an account named `ghost`.
6. A program that wants to comment to the author writes `Author.match(cr.author, { Account: ({ account }) => ...,
   Ghost: () => ... })`. Passing `cr.author` where a `HostAccount` is wanted does not compile.

## Generators

The core's read world (`CodeHost.test-support.ts`, `worldFrom`), with ids as the 2678 plan set them:

- **(l2) an author that is the ghost** (changed meaning): the `Draft` `n + 8` in `repository` is by `Author.ghost`.
  Its source is in `repository`, so it passes every other check.
- **(u) an account filter by id, with another name:** `filtersFor` gains `["a by another name", new Filter({ author:
  new Author.Account({ account: world.accounts.sameId[1] }) })]`. `sameId[1]` has `a`'s id and another name, so it
  must pass every change request by `a` and no other. It passes the state and source checks (none named) and reaches
  the author equality.
- **(u2) the ghost filter:** `filtersFor` gains `["the ghost", new Filter({ author: Author.ghost })]`. It passes (l2)
  and nothing else.
- **(u3) a state, a source and an author together:** `["draft here by the ghost", new Filter({ states: ["Draft"],
  author: Author.ghost })]`, so the `&&` of the three checks is reached.
- `base.author`, `b`'s rows, `listing` and every `Option.some(x)` become `new Author.Account({ account: x })`;
  `Option.none()` becomes `Author.ghost`. `Spec.author` is `Author.Author`.
- `reached`: (l2) is `held.some((each) => Author.Author.guards.Ghost(each.author))`; (r) reads names through
  `Author.match`; (u), (u2), (u3) are read off `filtersFor(world)` and `held` (a filter of each shape is there, and
  some held change request passes it). `REACHED` becomes `"a b c d e e2 f g k l l2 p q q2 r s u u2 u3"`.
- `passes` gains `(filter.author === undefined || sameAuthor(filter.author, changeRequest.author))`, written by hand:
  both the ghost, or both accounts with the same id. `accountTexts` takes an `Author`, and gives nothing for the
  ghost.
- V5's drawn filters gain one author filter per held author, the ghost among them.

GitHub (`github/CodeHostGitHub.test-support.ts`):

- **(K1) `user: null`** now expects `Author.ghost`. `AUTHORS` stays `["account", "gone"]`; the label says "by the
  ghost (user null)". `toPull` writes `user: null` for the ghost.
- **(K2) the `ghost` login** and **(K3) a login that starts with `ghost`** are GA1's, below, so H2's cross stays 126.

GA1's own generator (`src/github/Ghost.test.ts`, from `worlds` and `casesOf`):

- For each of the seven classes of (A), the first case by an account, three ways: `user: null` (K1),
  `user: { id: <drawn AccountId>, login: "ghost" }` (K2, the id drawn so that matching GitHub's 10137 is red), and
  `user: { id: <drawn>, login: "ghost-<n>" }` (K3, which passes a "starts with" or "contains" rule's reach and must be
  an account). 21 one-reads and one list of 21 per run.

## Laws

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Kind                | Inputs                                                       | Plant (the wrong rule that turns it red)                                                                                                                                                                                                                                                                              | File                                                                                     |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| T12 (rewritten) `ChangeRequest["author"]` is exactly `Author.Author`, which is `Account \| Ghost`; `Ghost` has no `id`, `name`, `login` or `account` property (`expectTypeOf<Author.Ghost>().not.toHaveProperty(...)`, one line each); an `Author` is not a `HostAccount` (`// @ts-expect-error` on `const held: HostAccount = author`); `author: Option.none()` does not compile (`@ts-expect-error`); `Filter["author"]` is `Author \| undefined`; the source repository lines stay as today | type                | none: types                                                  | keep `author: Schema.OptionFromNullOr(HostAccount)` (the type line fails); give `Ghost` a field `account: HostAccount` or `login: Schema.String` (a `not.toHaveProperty` line fails); type `author` as `HostAccount` with the ghost as GitHub's account (the `@ts-expect-error` line compiles clean, so tsc fails it) | src/CodeHost.types.test.ts                                                               |
| V4 (changed) every class of the world, (l2) among them, decodes what it encodes and is equal to it; the ghost encodes as exactly `{ _tag: "Ghost" }` and only the ghost does; an account as `{ _tag: "Account", account: { id, name } }`; a gone source still encodes `repository: null`                                                                                                                                                                                                       | test                | Effect Arbitrary: `scene`, (e2), (l2)                        | give `Ghost` a defaulted `login: "ghost"` field (the exact encoding is red: (l2)); decode `{ _tag: "Ghost" }` to an `Account` of a fixed id (equality red: (l2))                                                                                                                                                      | src/Values.test.ts                                                                       |
| V5 (changed) `Filter.matches` equals the hand-written `passes` on every filter of `filtersFor`, one per held source and one per held author, on every held change request                                                                                                                                                                                                                                                                                                                      | test                | Effect Arbitrary: `scene`, (q2), (u), (u2), (u3)             | `matches` ignores `author` (u2, u3); it compares accounts by name (u); it takes the ghost filter as "any author" (u2); it joins the checks with `\|\|` (u3)                                                                                                                                                           | src/Values.test.ts                                                                       |
| V6 (unchanged text, wider reach) the JSON Schema walk still reaches `author` (now an `anyOf` of the two cases) and `account` inside it, and finds no field named `by`                                                                                                                                                                                                                                                                                                                          | test                | scenario, as today: what a module exports is one fixed value | rename `author` to `by` (as today); the reach list gains `account`, so an `author` typed as a bare literal union that drops the account is red                                                                                                                                                                        | src/Values.test.ts                                                                       |
| C1, C2 (changed plant comments) on `/memory` and `/github`: (l2) is read back equal to what was held, alone and in the list                                                                                                                                                                                                                                                                                                                                                                    | test, `/test` suite | `scene` with (l2)                                            | `/github` fails `user: null` with `HostUnreadable` (C1, C2 red: (l2)); `/github` writes the ghost as an `Account` of the `ghost` login's shape, which `AccountId` refuses for a null user (C1 red: (l2))                                                                                                              | src/CodeHostTest.ts, run by src/MemoryHost.test.ts and src/github/CodeHostGitHub.test.ts |
| C4 (changed) a list read gives exactly what `filtersFor`'s filters pass, the author filters among them; the size checks gain "the ghost" is 1 and "a by another name" is the count of `a`'s change requests in the repository                                                                                                                                                                                                                                                                  | test, `/test` suite | `scene` with (u), (u2), (u3)                                 | V5's plants, on both hosts; `/github` drops the author key before `matches` (the core's guard then fails the list `HostUnreadable`, red)                                                                                                                                                                              | src/CodeHostTest.ts                                                                      |
| C7 (unchanged text) no account text is in a span; `accountTexts` reads an `Author`                                                                                                                                                                                                                                                                                                                                                                                                             | test, `/test` suite | `scene`                                                      | annotate the author's name (as today)                                                                                                                                                                                                                                                                                 | src/CodeHostTest.ts                                                                      |
| H2 (changed) every (A) × (B) × (C) × (K) pull gives exactly the change request written for it, a `user: null` one by the ghost                                                                                                                                                                                                                                                                                                                                                                 | test                | Effect Arbitrary: `worlds`, (K1)                             | read `user: null` as `HostUnreadable` (K1); keep the `Option` reading (the expected value differs: K1)                                                                                                                                                                                                                | src/github/CodeHostGitHub.test.ts                                                        |
| GA1 (new) for each class of (A), a pull with `user: null` and the same pull with `user: { id, login: "ghost" }` give equal change requests, whole (`plain`) and by `Equal`, both by `Author.ghost`, on the one read and in a list; the same pull by `ghost-<n>` gives an `Account` with that id and login                                                                                                                                                                                      | test                | Effect Arbitrary: `worlds`, (K1), (K2), (K3)                 | read only `user: null` as the ghost (K2 red: the `ghost` login is an account); match GitHub's id 10137 and not the login (K2 red: the drawn id is not 10137); match `login.startsWith("ghost")` or a case-folded compare (K3 red)                                                                                     | src/github/Ghost.test.ts (new)                                                           |
| K2, K3 (changed) the root entry point gives `Author`, the very module its file makes                                                                                                                                                                                                                                                                                                                                                                                                           | test                | scenario: an export list is one fixed value                  | leave `Author` out of the root; export a copy                                                                                                                                                                                                                                                                         | src/Package.test.ts                                                                      |
| P1 (unchanged) the pull JSON the fakes send, less its nulls, is an exact fake of GitHub's description                                                                                                                                                                                                                                                                                                                                                                                          | type                | none                                                         | as today                                                                                                                                                                                                                                                                                                              | src/github/CodeHostGitHub.types.test.ts                                                  |

Lint, type or test: "no value of the type means no author" and "the ghost has no login" are shape of a type, so type
laws (T12). Reading, equality and filtering over drawn worlds are tests. No new shape rule in code, so no lint law.
Every class is named in a plant: (l2) in V4, C1, C2; (u), (u2), (u3) in V5 and C4; (K1) in H2 and GA1; (K2), (K3) in
GA1.

## Files

Other lanes: https://github.com/kamp-us/tea-fabrika/pull/2916 also edits `README.md`, `CodeHost.test-support.ts` and
`Values.test.ts`, in other hunks (see "Searched first"). This plan stays out of `AccessGrant*`, `RepositoryPath.ts`,
`internal/`, `HostAccount.ts` and `kalfa/github/`. Whichever lands second rebases; no line is shared.

| File                                                                                                                                          | Owner                      | Product lines expected     | Change                                                                                                           |
| --------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | -------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| kalfa/codehost/src/Author.ts                                                                                                                  | build, new                 | about 35 with docs         | `Account`, `Ghost`, `Author`, `ghost`                                                                            |
| kalfa/codehost/src/ChangeRequest.ts                                                                                                           | build                      | about 8                    | `author: Author.Author`, `Filter.author`, `matches`, docs                                                        |
| kalfa/codehost/src/index.ts                                                                                                                   | build                      | 7                          | `export * as Author` with its doc                                                                                |
| kalfa/codehost/src/github/CodeHostGitHub.ts                                                                                                   | build                      | about 8                    | `GHOST`, `authorOf`, docs                                                                                        |
| kalfa/codehost/src/github/Routes.ts                                                                                                           | build                      | 2 (doc)                    | `Pull`'s doc                                                                                                     |
| kalfa/codehost/README.md                                                                                                                      | build                      | prose, about 10            | below                                                                                                            |
| kalfa/codehost/GLOSSARY.md                                                                                                                    | build                      | prose, about 12            | below                                                                                                            |
| .kalfa/decisions/NNNN-a-deleted-author-is-the-ghost.md                                                                                        | build, via the `adr` skill | prose, about 20            | below; NNNN is the number it takes when written (2924 at this plan)                                              |
| kalfa/codehost/src/CodeHost.test-support.ts                                                                                                   | tests                      | about +30                  | `Spec.author`, world rows, `listing`, `passes`, `sameAuthor`, `filtersFor`, `reached`, `REACHED`, `accountTexts` |
| kalfa/codehost/src/CodeHostTest.ts                                                                                                            | tests                      | about +4 (947 now)         | C1's plant comment, C4's two size checks                                                                         |
| kalfa/codehost/src/Values.test.ts                                                                                                             | tests                      | about +10                  | V4's author lines, V5's author filters, V6's reach list                                                          |
| kalfa/codehost/src/CodeHost.types.test.ts                                                                                                     | tests                      | about +10                  | T12 rewritten, its title                                                                                         |
| kalfa/codehost/src/Package.test.ts                                                                                                            | tests                      | 2                          | K2, K3                                                                                                           |
| kalfa/codehost/src/github/CodeHostGitHub.test-support.ts                                                                                      | tests                      | about +5 (899 now)         | `toPull`, `casesOf`'s expected author, labels; `Written.author`                                                  |
| kalfa/codehost/src/github/CodeHostGitHub.test.ts                                                                                              | tests                      | 0 net (994 now, cap 1,000) | H2's title and plant comment, edited in place                                                                    |
| kalfa/codehost/src/github/Ghost.test.ts                                                                                                       | tests, new                 | about 90                   | GA1                                                                                                              |
| `HostAccount.ts`, `MemoryHost.ts`, `Read.ts`, `CodeHost.ts`, `Errors.ts`, `AccessGrant*`, `RepositoryPath.ts`, `internal/*`, `kalfa/github/*` | none                       | 0                          | no change                                                                                                        |

**README, in order:**

- `## Read`, the bullet "**Gone is an empty `Option`.**" becomes two: "**A gone fork is an empty `Option`.**
  `source.repository` is none when the host deleted the repository; it encodes as `null`. A filter may name a gone
  source." and "**A deleted author is the ghost.** `author` is `Author.Account`, holding a host account, or
  `Author.ghost`, which holds nothing, so nothing can be granted, mentioned or sent to it. A filter may name either.
  Neither is a failure."
- `## On GitHub`, "What it reads": "a `null` `user` an author that is none" becomes "a `null` `user`, or GitHub's
  `ghost` stand-in, the ghost".
- **What is gone**: the deleted-author sentences say both forms read as the ghost and give the same change request;
  "GitHub's `ghost` stand-in account is read as the account it is" goes.

**GLOSSARY:**

**Gone** narrows to the source repository: "The repository a change request's source branch was in, once the host no
longer has it. The host still answers the change request, and the repository is an empty `Option`. Gone is no failure,
and not a refusal." `_Avoid_` loses `ghost`, keeps the rest. The "chief of staff's call" sentence goes.

**Author**:
Who opened a change request: a host account, or the ghost.
_Avoid_: creator, opener, owner, user

**Ghost** (new):
The author of a change request whose account the host no longer has. It holds no name, id or login, so nothing can be
granted, mentioned or sent to it. Every ghost is the same ghost. On GitHub, a deleted author and GitHub's own `ghost`
account both read as it.
_Avoid_: deleted user, gone author, no author, unknown, anonymous, null

**The ADR** (the `adr` skill, short form): "A change request whose author was deleted reads as the ghost: `author` is
one of two cases, an account or the ghost, and never empty. The owner chose it over an empty `Option` (the call in
https://github.com/kamp-us/tea-fabrika/pull/2848) because a deleted author is not a missing one: the host says someone
stood there, GitHub says it two ways that must give one answer, and the ghost must be impossible to act on by type."
Considered options: the empty `Option` (2848's, overturned); tagging `HostAccount` itself (changes grant encoding);
a made-up account (lies, and `AccountId` refuses it). Consequences: the gone fork stays an `Option`; GitHub's rule is
the login `ghost`.

## Size

About 60 product lines with docs, about 45 lines of prose and the ADR, about 150 test lines, in 16 files. About 2 to 3
agent hours.

1. **One slice: `Author`, the field, the filter key, the translator, the worlds and every law, together.** It does not
   split. The field's type changes every place that builds a change request, so the worlds must change in the same
   commit to type-check, and the GitHub world's expected ghost is red until the translator writes it. The ADR,
   README and GLOSSARY land in the same pull request.

The laws-and-build step writes the laws first (red), then the build.

## New names

**Author** (reworded), **Ghost** (new), **Gone** (narrowed), above. Code names: `Author` (module and union),
`Author.Account`, `Author.Ghost`, `Author.ghost`, `Filter.author`. "Is this a setting?": no. The ghost is a fact
the host gives, and the `ghost` login is GitHub's reserved word, not anyone's choice.

## Validation

`pnpm format`, `pnpm lint`, then by path: `nice -n 15 pnpm exec vitest run kalfa/codehost/src/Values.test.ts
kalfa/codehost/src/MemoryHost.test.ts kalfa/codehost/src/Package.test.ts
kalfa/codehost/src/github/CodeHostGitHub.test.ts kalfa/codehost/src/github/Ghost.test.ts
kalfa/codehost/src/CodeHost.types.test.ts`, then `nice -n 15 pnpm exec turbo run test typecheck
--filter=@kalfa/codehost`, then `--affected` and `pnpm check`, as `AGENTS.md` says. No real GitHub call.

## What this cannot tell us

- Whether GitHub's one-pull route ever sends `user: null`, and how often the list does. Nothing was read from GitHub
  this session, and docs.github.com was not reachable, so the claims marked "from memory" are not checked.
- Whether an Enterprise server's ghost has the login `ghost` too. The rule assumes it does.
- Nothing here was run: the plan step writes no code.

## Open questions

None for the owner. The ticket decides the shape; the calls above pick how.

## Findings

- **`CodeHostGitHub.test.ts` is at 994 of 1,000 lines.** Any new law there needs a split first. This plan puts GA1
  in its own file. Not fixed here beyond that.
