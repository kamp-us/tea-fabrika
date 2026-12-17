Plancheck-Version: 3

# Plan: @kalfa/codehost, a change request whose fork or author is gone (ticket 2678)

This is the kalfa packages (`kalfa/`), today's tooling: not today's frozen app and not `next/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2678, found as doubt three of the 1969 plan
(`.kalfa/quests/codehost-github-read-PLAN.md`). The core is free for this lane, so the plan changes the core
(`ChangeRequest.ts`, the `/test` laws, README, GLOSSARY) and `src/github/`. It rebases on
https://github.com/kamp-us/tea-fabrika/pull/2839 (2809 part 2) and https://github.com/kamp-us/tea-fabrika/pull/2841
(2704), which land first.

```ts
// The whole idea, a sketch. ChangeRequest.ts
export class SourceBranch extends Schema.Class<SourceBranch, { readonly brand: unique symbol }>("@kalfa/codehost/SourceBranch")({
  repository: Schema.OptionFromNullOr(RepositoryPath), // none: the repository is gone; the host still names the branch
  name: Ref.BranchName,
}) {}
const fields = { /* ... */ author: Schema.OptionFromNullOr(HostAccount) /* none: the account is gone */ };

// github/CodeHostGitHub.ts: GitHub's `null` is the core's none, and the pull request is read, not refused.
source: { repository: pull.head.repo === null ? null : /* as today */, name: pull.head.ref },
author: pull.user === null ? null : { id: pull.user.id, name: pull.user.login },
```

## The design call, for the owner (read first)

The ticket asks how the core says "the source repository is gone" and "the account is gone". The owner could say no
to this, so it goes to the owner. My lean:

**Say it with Effect's `Option` on the two fields that can be gone: `SourceBranch.repository` and the change
request's `author`. None means gone. Encode none as `null`, as GitHub does. Keep the branch name. 75% sure.**

- **Why.** Every source I found says "gone" as an empty field, not as a new kind of thing. GitHub's REST answer sends
  `null` in those fields, and today's frozen code reads `author` as `Schema.NullOr` (`packages/pipeline/src/code-host-github.ts:76`,
  read this session). Elm says "a value may be missing" with `Maybe`, Effect with `Option`. It makes the bad state
  unrepresentable. A program cannot read `author.id` without first saying what happens when there is no author. No new
  class is needed, and `HostAccount` keeps its shape, so access grants do not change.
- **What it costs.** The meaning "none = gone" lives in the doc and the glossary, not in a type name. Every reader of
  `author` or `source.repository` handles an `Option`. Today no reader exists outside this package
  (`rg "@kalfa/codehost"` finds only plans, decisions and `kalfa/ci`'s manifest test).
- **The other ways.**
  1. **Named cases** (`author: HostAccount | GoneAccount`, `source: SourceBranch | GoneSource`), as Gitea's "Ghost"
     and GitLab's "Ghost User" do with a stand-in account (from memory, not read this session). These are clearer to
     read in code, but `HostAccount` and `SourceBranch` carry no `_tag` today. Adding one changes how a grant's account
     encodes, and repo rule says every union is tagged with `_tag`. That is more change for the same fact.
  2. **A made-up account** (Gitea's id -1). Refused: it lies about who someone is, and `AccountId` refuses it.
  3. **Keep `HostUnreadable`, but stop failing the whole list.** Refused: "a list is never cut" is the package's rule,
     and the change request is perfectly readable. The host only lost two of its facts.
- **Two smaller calls inside it, mine unless the owner says otherwise:**
  - **A filter may name a gone source (70%).** `Filter.source` stays a `SourceBranch`, so `new Filter({ source: <gone,
    "x"> })` asks for the change requests whose gone fork had branch `x`. That is a real question, every host answers it
    the same way (each filters on its own side), and it keeps one branch shape. The other way is a second branch type
    just for filters, which would rule that question out.
  - **GitHub's ghost account stays an account (65%).** GitHub usually hands a deleted person's pull requests to a
    stand-in user, `ghost`. I recall this from GitHub's docs but did not read them this session. The ghost is an
    account GitHub really has, so it reads as a `HostAccount`, and only `user: null` reads as gone. The cost: two
    deleted people read as one account. Telling the ghost apart would mean matching a magic login or id in the
    adapter, on a fact nobody here has checked. If the owner wants it, it is a two-line follow-up in
    `CodeHostGitHub.ts`.

## Searched first

- The ticket (no comments), the 1969 plan (doubt three, the translator table, class (D)), the 2809 part 2 plan
  (`git show origin/fabrikalfa/codehost-commit-unreadable:.kalfa/quests/kalfa-codehost-2809-part2-PLAN.md`) and the
  2704 plan (`git show origin/fabrikalfa/codehost-refused-why:.kalfa/quests/kalfa-codehost-2704-PLAN.md`). Both pull
  requests hold only their plan files today.
- `rg -il` over `.kalfa/decisions .kalfa/glossary .kalfa/patterns .kalfa/runbooks` and the context glossaries for
  "ghost", "gone", "deleted fork", "deleted account", "head.repo", "Option<", "nullable", "OptionFromNullOr". No
  decision or pattern on it. `kalfa/reconciliation/GLOSSARY.md:47` uses "gone" as an `_Avoid_` word for its own
  "absent". That is another context, so it does not clash. `.kalfa/patterns/effect-tagged-value-is-matched.md` point 1:
  an `Option` is matched with its own module (`Option.match`, `Option.isSome`), which is what the sketches below do.
- Code on main at ef66ef1: `ChangeRequest.ts`, `HostAccount.ts`, `Read.ts` (the core's list guard uses
  `filter.matches`), `MemoryHost.ts:610` (also `filter.matches`, and it stores change requests as values), `CodeHost.ts`,
  `CodeHostTest.ts` (C1 to C7), `CodeHost.test-support.ts` (the world, `passes`, `reached`, `filtersFor`),
  `Values.test.ts` (V4, V5, V6), `CodeHost.types.test.ts`, `Comment.test-support.ts` (`commentWorld` reuses
  `worldFrom`), `MemoryHost.test.ts`, `ContextMap.test.ts`, `github/CodeHostGitHub.ts`, `github/Routes.ts`,
  `github/CodeHostGitHub.test-support.ts` (`toPull`, `casesOf`, `reachedCases`, `unreadable`),
  `github/CodeHostGitHub.test.ts` (H1 to H4), the README, the GLOSSARY, `.oxlintrc.json`'s caps.
- Installed versions (`pnpm-lock.yaml`): `effect` 4.1.3 (patched). `Schema.OptionFromNullOr` is at
  `node_modules/effect/src/Schema.ts:16293-16312`: "Decoding maps `null` to `None` and all other values to `Some`.
  Encoding maps `None` to `null`." `Schema.Option` (`:16202-16278`) encodes as an `Option` value, and as
  `{ _tag: "None" }` in JSON. No code in the repo uses either yet.

## How others do it

- **GitHub** sends `head.repo: null` for a pull request whose fork was deleted, and keeps `head.ref` and `head.sha`.
  Its OpenAPI types the list's `user` as `nullable-simple-user` (the 1969 plan, doubt three). Its GraphQL API makes
  `PullRequest.headRepository` and `author` nullable and `headRefName` required (from memory, not read this session).
  So the branch name outlives the repository, and "gone" is an empty field.
- **Today's frozen code** reads GitHub's `author` as `Schema.NullOr(...)`, and a check against a null author is
  "not one of them" (`packages/pipeline/src/code-host-github.ts:76`, `:255-256`).
- **Elm** says "this value may be missing" with `Maybe` (guide.elm-lang.org, "Maybe"; from memory). **Effect** says it
  with `Option`, and ships `Schema.OptionFromNullOr` for a field a wire format writes as `null` (read, above).
  Erlang/OTP has no say here: no process and no mailbox.
- **Gitea and GitLab** put a stand-in "Ghost" account in place of a deleted one (from memory). That is the "named case"
  and "made-up account" ways above.

## The shape

### Core: `ChangeRequest.ts`

```ts
// Sketch.
/**
 * The branch a change request wants to bring in, and the repository it is in: a fork's is another than the target's. The repository is none
 * when it is gone: the host deleted it, and still names the branch.
 */
export class SourceBranch extends Schema.Class<SourceBranch, { readonly brand: unique symbol }>(
  "@kalfa/codehost/SourceBranch",
)({
  repository: Schema.OptionFromNullOr(RepositoryPath),
  name: Ref.BranchName,
}) {
  get ref(): Ref.RefName {
    return Ref.toRef(this.name);
  } // unchanged
}

const fields = {
  // ... id, source, target, newest, title, description as today
  // The host account that opened it, or none when the host no longer has that account.
  author: Schema.OptionFromNullOr(HostAccount),
};

export class Filter /* ... */ {
  /** Whether a change request passes: its state is listed, or no states are, and its source is the filter's (the same repository, or both gone,
   * and the same name), or none is. */
  matches(changeRequest: ChangeRequest): boolean {
    return (
      (this.states === undefined || this.states.includes(changeRequest._tag)) &&
      (this.source === undefined || Equal.equals(this.source, changeRequest.source))
    );
  }
}
```

`Equal.equals` on two `SourceBranch` values compares their fields, and on two `Option`s compares the values inside.
This is the same equality `Equal.equals(found, held)` already relies on in C1. The file doc's "a source branch says
which repository it is in" gains "or that it is gone". `HostAccount.ts`, `Errors.ts`, `Read.ts`, `CodeHost.ts` and
`MemoryHost.ts` do not change: the memory host holds change requests as values and filters with `matches`.

Why `OptionFromNullOr` and not `Schema.Option`: its encoded side is plain `null`. The GitHub translator writes GitHub's
`null` straight into it, `plain` (`Schema.encodeSync`) gives `null` that `toEqual` compares, a ledger's JSON reads
`"author": null` rather than `{ "_tag": "None" }`, and V6's JSON Schema walk sees a plain `anyOf`. 85% on this
sub-choice, once the lean holds.

No new span attribute. A gone part is not an id, a state or a count. C7 still bans every account text, so a present
author's name stays out.

### GitHub: `CodeHostGitHub.ts` and `Routes.ts`

```ts
// Sketch. The translator: only the class can make a pull unreadable now.
const changeRequest = (
  asked: RepositoryPath,
  pull: Pull,
): Effect.Effect<ChangeRequest.ChangeRequest, HostUnreadable> =>
  Option.match(classOf(pull), {
    onNone: () => Effect.fail(new HostUnreadable({})),
    onSome: (tag) =>
      Schema.decodeUnknownEffect(ChangeRequest.ChangeRequest)({
        _tag: tag,
        id: { repository: asked, number: pull.number },
        // A deleted fork is none. Else the repository itself is the asked path, by GitHub's id; a fork is its `full_name`.
        source: {
          repository:
            pull.head.repo === null
              ? null
              : pull.head.repo.id === pull.base.repo.id
                ? asked
                : pull.head.repo.full_name,
          name: pull.head.ref,
        },
        target: pull.base.ref,
        newest: pull.head.sha,
        title: pull.title,
        description: pull.body ?? "",
        // A deleted account is none. GitHub's `ghost` stand-in is an account it has, and is read as one.
        author: pull.user === null ? null : { id: pull.user.id, name: pull.user.login },
        ...(tag === "Merged" ? { mergedAs: pull.merge_commit_sha } : {}),
      }).pipe(Effect.mapError((cause) => new HostUnreadable({ cause: Redacted.make(cause) }))),
  });
```

`Routes.ts`'s `Pull` doc: "The translator reads both as an answer it cannot read" becomes "The translator reads each
as gone: the source repository or the author is none." The `Pull` Schema itself does not change: it already takes
both `null`s. The `layer` doc drops "a deleted fork or account included" from what is `HostUnreadable`.

A gone source can never be the asked repository: GitHub answered from the base repository, so it exists. That is why
`null` goes straight to none and never through the same-repository test.

### Memory host

No product change. `MemoryHost.add` holds a change request whose source or author is gone like any other. The world
below feeds it one of each, so C1 to C7 run on it.

## One value traced: a list that holds a deleted fork's pull request, on GitHub

1. A caller asks `Read.changeRequests("Abq/r2", new Filter({ states: ["Closed"] }))` over `CodeHostGitHub.layer`.
2. The layer sends `GET /repos/Abq/r2/pulls?state=closed&per_page=100`. GitHub answers one page with pull 7:
   `{ number: 7, state: "closed", merged_at: null, user: { id: 41, login: "«m» dev" }, head: { ref: "fix-7",
   sha: "a3f…", repo: null }, base: { ref: "main", repo: { id: 9, full_name: "abq/r2" } }, … }`.
3. `classOf` gives `Closed`. The translator writes `source: { repository: null, name: "fix-7" }` and
   `author: { id: 41, name: "«m» dev" }`. The core's Schema decodes `null` to `Option.none()`, and checks `fix-7` as a
   branch name.
4. `Filter.matches`: the state is listed, and there is no source filter, so it passes. The core's guard checks the id's
   repository (`Abq/r2`) and the filter. It does not look at the source.
5. The list is `[Closed { id: Abq/r2#7, source: SourceBranch { repository: none, name: fix-7 }, author: some(41) }]`.
   On main today, step 3 fails `HostUnreadable` and the whole list fails.
6. A second ask with `new Filter({ source: new SourceBranch({ repository: Option.some("Abq/r2"), name: "fix-7" }) })`
   gives `[]`. A named repository is not a gone one, even though the branch name matches.

## Generators

The core's read world (`CodeHost.test-support.ts`, `worldFrom`) gains three classes. Ids with a digit belong to this
world, next to the 1950 plan's lowercase ones, and the 1969 plan's GitHub ones are uppercase:

- **(e2) a source that is gone:** a `Closed` change request numbered `n + 6` in `repository`, whose source repository is
  none. The other classes of `worldFrom` stay as they are.
- **(q2) a gone source whose branch name a held one shares:** (e2)'s branch is `shared`, the same name as the `Draft`
  `n` here and the fork's `Open` `n + 4`. So a filter that names `shared` in `repository` or `other` passes the name
  check and has to reach the repository comparison. This is the class that guards `Filter.matches`' equality.
- **(l2) an author that is gone:** a `Draft` numbered `n + 8` in `repository`, whose author is none. Its source is in
  `repository`, so it passes every other check.
- `filtersFor` gains `["the gone source with the same name", new Filter({ source: <gone, shared> })]`. It passes (e2)
  and nothing else.
- `reached` joins its ids with a space, as `reachedCases` does, since ids now have two characters. `REACHED` becomes
  `"a b c d e e2 f g k l l2 p q q2 r s"`. (e) stays "a fork's source": its repository is some and not the id's. (q)
  stays "the same name in two named repositories". (r) checks the names of the present authors.
- Numbers: `n + 6` and `n + 8` clash with nothing `commentWorld` holds or aims at (issues `n + 7`, `n + 10` here;
  `n + 5`, `n + 20`, `n + 30` there; `n + 99` nowhere). Its comment that lists `world.held` gains the two.

GitHub (`github/CodeHostGitHub.test-support.ts`):

- **(B3) a fork that is gone:** `head.repo: null`. `SOURCES` becomes `["own", "fork", "gone"]`, and the written change
  request's source repository is none.
- **(K1) an account that is gone:** `user: null`. A new `AUTHORS = ["account", "gone"]` is crossed with (A), (B) and (C),
  so `casesOf` gives 7 × 3 × 3 × 2 = 126 cases. The number is
  `from + ((c * SOURCES.length + s) * BODIES.length + b) * AUTHORS.length + a`. `"own"` and `"account"` stay first,
  so the first `Open` case, which (D) breaks, still has a repository and an account.
- `toPull` writes `head.repo: null` for a gone source and `user: null` for a gone author. `PullJson`'s `user` and
  `head.repo` take `null`. The comment subject (after 2839, in `CommentSubject.test-support.ts`) uses `toPull` too, and
  needs no change.
- `reachedCases`: `ownRepo` is false for a `null` repo. B2 is "a fork that is there". B3 and K1 are new, and
  `REACHED_CASES` is `"A1 A2 A3 A4 A5 A6 A7 B1 B2 B3 C1 C2 K1"`.
- **(D)** loses its first two rows (a gone fork, a gone account). `UNREADABLE_CLASSES` goes from 9 to 7. (I), H4's list
  with one (D) pull among readable ones, now has (B3) and (K1) pulls among the readable ones, and still fails whole.

## Laws

| Law                                                                                                                                                                                                                                                                                                                | Kind                | Inputs                                           | Plant (the wrong rule that turns it red)                                                                                                                                                                                                        | File                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| T12 (new) `ChangeRequest.ChangeRequest["author"]` is exactly `Option<HostAccount>`, `SourceBranch["repository"]` is exactly `Option<RepositoryPath>`, `Filter["source"]` is `SourceBranch \| undefined`, and `new SourceBranch({ repository: path, name })` with a bare path does not compile (`@ts-expect-error`) | type                | none: types                                      | `author: Schema.NullOr(HostAccount)` (the type line fails); `repository: Schema.optionalKey(RepositoryPath)` (the type line fails and the bare path compiles)                                                                                   | src/CodeHost.types.test.ts                                                                |
| V4 (changed) every class of the world, (e2) and (l2) among them, decodes what it encodes and is equal to it. A gone source encodes `repository: null` and a gone author `author: null`, and each decodes back to none                                                                                              | test                | Effect Arbitrary: `scene`, (e2), (l2)            | `Schema.Option` for `OptionFromNullOr` (the encoded value is an `Option`, not `null`); the decode fills a gone source's repository from the id's (e2)                                                                                           | src/Values.test.ts                                                                        |
| V5 (changed) `Filter.matches` equals the hand-written `passes` on every filter of `filtersFor` and one per held source, (e2)'s gone source included, on every held change request                                                                                                                                  | test                | Effect Arbitrary: `scene`, (e2), (q2)            | `matches` compares names when either repository is none (q2); `matches` takes a gone repository as any repository (q2); compare the name only (q, as today)                                                                                     | src/Values.test.ts                                                                        |
| C1, C2, C4, C7 (unchanged text, wider world) on `/memory` and `/github`: (e2) and (l2) are read back equal, listed whole and in order, and filtered by `filtersFor`; no account text is in a span                                                                                                                  | test, `/test` suite | `scene` with (e2), (l2), (q2)                    | `/github` keeps `Option.all` over `user` and `head.repo`, so both are `HostUnreadable` (C1 and C2 red: (e2), (l2)); `/github` reads `null` as the asked repository (C1 red: (e2)); `Filter.matches` as V5's plants (C4 red on both hosts: (q2)) | src/CodeHostTest.ts (run by src/MemoryHost.test.ts and src/github/CodeHostGitHub.test.ts) |
| H2 (changed) a one read and a list of every (A) × (B1 to B3) × (C) × (K) pull give exactly the change request written by hand for it                                                                                                                                                                               | test                | Effect Arbitrary: `worlds`, (A), (B3), (C), (K1) | read `head.repo: null` as the asked repository (B3); give a gone author the ghost or an account of id 0 (K1: an invented account, or `HostUnreadable` from `AccountId`); fail either `null` (B3, K1)                                            | src/github/CodeHostGitHub.test.ts                                                         |
| H3 (changed reach) the 7 classes of (D) left fail the one read with `HostUnreadable`, never a defect and never none                                                                                                                                                                                                | test                | Effect Arbitrary: (D)                            | as today, less the `head.repo` plant, which moves to H2                                                                                                                                                                                         | src/github/CodeHostGitHub.test.ts                                                         |
| H4 (unchanged text) a list with one (D) pull among readable ones, (B3) and (K1) among them, fails whole                                                                                                                                                                                                            | test                | Effect Arbitrary: (I)                            | drop unreadable items from the stream (as today)                                                                                                                                                                                                | src/github/CodeHostGitHub.test.ts                                                         |
| V6 (unchanged) the JSON Schema walk still reaches `author` and `repository`, and finds no field named `by`                                                                                                                                                                                                         | test                | scenario, as today                               | rename `author` (as today)                                                                                                                                                                                                                      | src/Values.test.ts                                                                        |

Lint, type or test: the field types are a type law. Reading, equality and filtering over drawn worlds are tests. No
new shape rule, so no lint law. Every class is named in a plant: (e2) and (l2) in C1, C2 and V4; (q2) in V5 and C4;
(B3) and (K1) in H2.

## Files

| File                                                                                                   | Owner | Product lines expected     | Change                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------ | ----- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| kalfa/codehost/src/ChangeRequest.ts                                                                    | build | about 8                    | two fields to `OptionFromNullOr`, `matches` by `Equal.equals`, docs                                                                                                                   |
| kalfa/codehost/src/github/CodeHostGitHub.ts                                                            | build | about -4                   | the translator above; `layer`'s doc                                                                                                                                                   |
| kalfa/codehost/src/github/Routes.ts                                                                    | build | 2 (doc)                    | `Pull`'s doc                                                                                                                                                                          |
| kalfa/codehost/README.md                                                                               | build | prose, about 12            | below                                                                                                                                                                                 |
| kalfa/codehost/GLOSSARY.md                                                                             | build | prose, about 10            | below                                                                                                                                                                                 |
| kalfa/codehost/src/CodeHost.test-support.ts                                                            | tests | about 35                   | (e2), (l2), (q2), `goneSource`, `Spec.author` an `Option`, `passes`, `reached`, `REACHED`, `filtersFor`, `accountTexts`                                                               |
| kalfa/codehost/src/CodeHostTest.ts                                                                     | tests | 0 net, at its cap of 1,416 | C7's two needle lines (`...forms(each.author.name), String(each.author.id)`) become one, `...accountTexts(each.author)`. C1's plant comment names (e2) on its own lines. Nothing else |
| kalfa/codehost/src/Values.test.ts                                                                      | tests | about 10                   | V4's `null` checks, V5's plants comment                                                                                                                                               |
| kalfa/codehost/src/CodeHost.types.test.ts                                                              | tests | about 20                   | T12, after 2841's T11                                                                                                                                                                 |
| kalfa/codehost/src/Comment.test-support.ts                                                             | tests | 1                          | the comment that lists `world.held`                                                                                                                                                   |
| kalfa/codehost/src/github/CodeHostGitHub.test-support.ts                                               | tests | about +20                  | `PullJson`, `toPull`, `SOURCES`, `AUTHORS`, `casesOf`, `reachedCases`, `REACHED_CASES`, two (D) rows out                                                                              |
| kalfa/codehost/src/github/CodeHostGitHub.test.ts                                                       | tests | 0 net                      | H2's and H3's titles and plant comments, edited in place                                                                                                                              |
| `HostAccount.ts`, `MemoryHost.ts`, `Errors.ts`, `Read.ts`, `CodeHost.ts`, `index.ts`, `kalfa/github/*` | none  | 0                          | no change                                                                                                                                                                             |

**Line caps, read at the rebase.** `CodeHostTest.ts` is capped at exactly 1,416 and may not grow: this plan's lines
there swap and do not add. For `CodeHostGitHub.test-support.ts`, 2839 moves the comment subject out and lowers the cap
to the new size. Then 2841's plan moves the rest of the comment section and deletes the entry once the file is under
1,000. So expect no entry and room for +20. If an exact entry is still there with no room, first move the (D) section
(`Loose`, `loose`, `REQUIRED`, `Unreadable`, `unreadable`, `UNREADABLE_CLASSES`, `unreadables`, about 70 lines) to a
new `src/github/Unreadable.test-support.ts` with no change, and lower or delete the entry. `CodeHostGitHub.test.ts` gets
0 net lines, whatever happens to its stale 1,526 entry.

**README, in order:**

- `## Read`, the "A change request" bullet: "its source branch says which repository it is in" gains "or that the
  repository is gone, and its author is a `HostAccount`, or none when the host no longer has that account". One more
  sentence: "A gone part is a fact of the answer, never a failure."
- `## On GitHub`, "What it reads of a pull request": "A `null` body is the empty description" gains "a `null`
  `head.repo` (a deleted fork) is a source whose repository is none, and a `null` `user` an author that is none".
- **What it cannot read** becomes **What is gone**: the two `null`s read as above, and a list that holds them is given
  whole. GitHub's `ghost` stand-in account is read as the account it is. The `github.call` sentence stays.
- "Every error holds its cause": "a deleted fork" leaves the list of the core's guards.

**GLOSSARY**, under the top `## Language`, after **Host account**:

**Gone**:
What a host no longer has, though a change request still names it: the repository its source branch was in, or the
account that opened it. The host still answers the change request, and the gone part is none. Gone is no failure,
and not a refusal.
_Avoid_: deleted, ghost, unknown, missing (a refusal's reason), null, removed

**Author**:
The host account that opened a change request. It may be gone.
_Avoid_: creator, opener, owner, user

**Source branch** gains: "Its repository may be gone; the host still names the branch."

`missing` is 2841's refusal reason ("not there, as far as this login can see"). "Gone" is the host's answer that the
thing was there and no longer is. The `_Avoid_` line keeps the two apart.

## Size

About 6 product lines net, about 22 lines of prose, about 85 test lines, in 13 files. About 2 agent hours.

1. **One slice: the two fields, the GitHub translator, the worlds and the laws, together.** It does not split. The
   field types change every place that builds a change request, so the worlds must change in the same commit to
   type-check. Once the world holds (e2) and (l2), GitHub's C1 is red until the translator reads `null` as none.

The laws-and-build step writes the laws first (red), then the build, in this one pull request. Rebase on 2839 and 2841
first. The only places where this change sits next to theirs are README bullets, the end of
`CodeHost.types.test.ts` (T12 goes after T11) and one comment line in `Comment.test-support.ts`. None is the same line.

## New names

**Gone** and **Author**, above. No code name is new: the fields keep `author` and `repository`. "Is this a setting?":
no. A gone part is a fact the host gives, not a choice anyone makes.

## Calls taken

- **The two fields become `Option`, none means gone (75%).** This is the design call at the top. It is for the owner.
- **`OptionFromNullOr`, so none encodes as `null` (85%).** Under "Core".
- **A filter may name a gone source (70%).** At the top.
- **GitHub's ghost stays an account (65%).** At the top.
- **The branch name is kept when the repository is gone (85%).** GitHub still sends it, and once dropped it is lost
  to every caller. It is the fact a person needs to tell two gone forks apart ("data shape first").
- **(K) is crossed with every other class, 126 cases (75%).** That is three times H2's reads today. If H2 runs past
  half of its 60 s timeout on CI, cross (K) with (B) and (C) only, on the first class. No law depends on the full
  cross.

## Validation

`pnpm format`, `pnpm lint`, then by path: `nice -n 15 pnpm exec vitest run kalfa/codehost/src/Values.test.ts
kalfa/codehost/src/MemoryHost.test.ts kalfa/codehost/src/github/CodeHostGitHub.test.ts
kalfa/codehost/src/CodeHost.types.test.ts`, then `nice -n 15 pnpm exec turbo run test typecheck
--filter=@kalfa/codehost`, then `--affected` and `pnpm check`, as `AGENTS.md` says. No real GitHub call: every law runs
on the memory host or `@kalfa/github/test`'s fake, and the owner's try test does not change.

## What this cannot tell us

- How often GitHub really sends `user: null` rather than the ghost, and whether the one-read route ever does. None of
  this repo's 100 newest pull requests has either (1969 plan). Nothing was read from GitHub this session.
- GitHub's and Gitea's docs were not read live this session. The claims marked "from memory" are not checked.
- Nothing here was run: the plan step writes no code.

## Open questions

- Gone fork or deleted author: `Option` on the two fields, none = gone? (lean yes, 75%)
- Filter may name gone source? (lean yes, 70%)
- GitHub `ghost` user: keep as account, or read as gone? (lean keep, 65%)

## Findings

- **`Routes.ts`'s `Pull` doc may overstate GitHub.** It says "an account that was deleted is `user: null`". From
  memory, GitHub hands a deleted person's pull requests to `ghost` instead, so `null` may be rare or list-only. This
  plan rewords that doc anyway. A live check belongs in the owner's try test, which already holds a real login. It
  needs a pull request by a deleted account, which no repository here has.
- **The stale `max-lines` entry for `kalfa/codehost/src/github/CodeHostGitHub.test.ts`** (1,526, file 974 lines) is
  already raised by both the 2809 part 2 and the 2704 plans. Not repeated as new.
