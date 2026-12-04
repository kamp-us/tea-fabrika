Plancheck-Version: 3

# Plan: @kalfa/codehost/github, the commit's lease and workflow files (ticket 2809, parts 1 and 3)

**Lead's call, read first.** The race law (GC10 below) and its class (c9) were dropped: a law that asserts today's wrong outcome
is not a law of what good looks like. So the plan's GC11 and (c10) were built as GC10 and (c9), and `GIT_DATA_REACHED` is
`"c1c2c3c4c5c6c7c8c9"`. The follow-up that moves the ref step to GraphQL `updateRefs` is
https://github.com/kamp-us/tea-fabrika/issues/2824, blocked by 1952. The body below is the plan as approved.

This is the kalfa packages (`kalfa/`), today's tooling: not today's frozen app and not `next/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2809, three findings of 2665's plan
(https://github.com/kamp-us/tea-fabrika/pull/2765). This pull request takes parts 1 and 3. Part 2 (`HostUnreadable` in a
commit's failure type) is left for a later pull request: it changes the core (`kalfa/codehost/src/internal/write.ts`),
which another lane holds now (https://github.com/kamp-us/tea-fabrika/issues/2792,
https://github.com/kamp-us/tea-fabrika/issues/2793). So the pull request says `Part of #2809`, not `Closes`.

It changes only `kalfa/codehost/src/github/` and the package README. No file of `kalfa/github` and no core file.

```ts
// The whole idea, a sketch.
// Part 1: no true lease in this pull request. GitHub's only compare-and-swap on a ref is GraphQL `updateRefs`, and
// `@kalfa/github` cannot send GraphQL until ticket 1952 lands. So the gap gets a law that pins it, and a follow-up ticket.
GC10: OnBranch(x, parent: c1); a person moves x back to c0 right before the PATCH
      → today: a commit N, and x ends at N (their move is lost)  // pinned; the follow-up flips it to RefMoved
// Part 3: `push` stays `contents: write`. A commit that changes `.github/workflows/` is GitHub's to refuse, and the code
// already reads any 4xx there as HostRefused with nothing moved. The record says so in GitHub's words, a law pins it, and
// the owner's try records what GitHub really answers, with and without `workflows: write`.
GC11: OnBranch | NewBranch adding .github/workflows/<w>.yaml; GitHub answers 403 | 404 | 422 at the commit post or the ref write
      → HostRefused, holding that ClientError; no ref moved; never WriteMayHaveApplied
```

## Doubts, read first

- **Part 1 cannot be fixed in this lane, 85%.** The true lease is GraphQL `updateRefs` with `beforeOid`. `GitHub.route`
  only takes a route text of `@octokit/openapi-types` 29.0.1's `paths`, and that file has no `/graphql` path (checked:
  `RouteName` in `kalfa/github/src/internal/Check.ts` is built from `keyof paths`; `rg '"/graphql"'` over its
  `types.d.ts` finds nothing). A `Request` handed to the service is typed the same way, and a `Route` can only be made by
  `route` (a private symbol, `kalfa/github/src/GitHub.ts:40-62`). GraphQL in the client is ticket 1952, open
  (https://github.com/kamp-us/tea-fabrika/issues/1952). So part 1 is closed here with that reason, and its fix becomes
  a follow-up blocked by 1952. What this pull request does for it: one law that pins the gap (GC10), and docs that name
  the follow-up.
- **GC10 pins a wrong outcome on purpose, 65%.** It asserts what happens today (the person's move back is lost), so
  the day the lease is true it turns red and is flipped. The other way is Vitest's `fails: true` on a law that states
  the right outcome; I did not take it because such a law passes on any failure at all, a broken fixture included. The
  third way is no law, only the ticket. The lead may drop GC10; nothing else depends on it.
- **Part 3, `push` stays `contents: write`, 75%.** GitHub's own description says App installation tokens need the
  "Workflows" permission to change a file under `.github/workflows/`. Adding `workflows: write` to `push` would make the
  record whole, but it lets the bot change CI, which runs with the repository's secrets, and it makes every `push` grant
  fail if the App was never given that permission. That trade is the owner's (Open questions). Until then the plan keeps
  the narrow token and writes down, in GitHub's words, that `push` on GitHub stops at that one folder.

## What changes, in one paragraph

Product code does not change what it sends or how it fails. `Commit.ts`'s file doc and the README's "race that stays"
name the follow-up and ticket 1952 in place of "`@kalfa/github` speaks only REST today". `Permissions.ts` says, at
`push`, that `contents: write` does not open `.github/workflows/`, and the README's GitHub tables say the same and give
the outcome (`HostRefused`, nothing moved). Two laws join `Commit.test.ts`: GC10 pins the race's gap, GC11 pins a
workflow file refused at each step GitHub may refuse it. The owner's try file changes at step 8, so it records what
GitHub said (the route, the status, GitHub's message) and not only `HostRefused`, and gains step 8b: the same change
with a token that holds `workflows: write`, which records whether the App may be given it at all.

## Searched first

- The ticket (no comments), 2665's plan `.kalfa/quests/kalfa-codehost-2665-PLAN.md` (Doubts, "How others do it" with the
  GraphQL notes at lines 114-122, the failure table, the try's steps, Calls taken, Findings), the merged pull request
  2765 (its body: "Not tried against real GitHub yet"), ticket 1952 (GraphQL in `@kalfa/github`, open), tickets 2792
  and 2793 (the core lane, open).
- Decisions: 0104 (a grant records what the host really opens), 0058 (a vendor client names no operation; it promises
  `effect/graphql` operations), 0092 (routes are checked against `@octokit/openapi-types` 29.0.1).
- `rg -il` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` and `kalfa/*/GLOSSARY.md`
  for "workflows: write", "workflow files", "workflows permission", `"workflows"`: no hit. For "updateRefs",
  "compare-and-swap", "beforeOid": no hit. For "HostUnreadable": no decision.
- Code on main at 8a4c7cb: all of `kalfa/codehost/src/github/` (`Commit.ts`, `Routes.ts`, `Client.ts`,
  `Permissions.ts`, the try file, `GitData.test-support.ts`, `GitDataWorld.test-support.ts`, `Commit.test.ts`), the
  README's GitHub section and the glossary's Access words; `kalfa/github/src/{GitHub,Login}.ts` and
  `internal/Check.ts`; `.github/workflows/*.yaml` triggers.
- Installed versions (`pnpm-lock.yaml`): `@octokit/openapi-types` 29.0.1, `effect` 4.1.3 (it ships `effect/graphql`),
  `@effect/vitest` 4.1.3 (`it.effect.fails`, and `prop`'s options take Vitest's `fails`), `vitest` 5.1.2.

## How others do it

- **git.** `git push --force-with-lease=<ref>:<expect>`: the server moves the ref only if it is at `<expect>`, in one
  step (git-push(1)). That is the shape a true lease has: the expected old value travels with the write.
- **GitHub REST** (`@octokit/openapi-types` 29.0.1, `operations["git/update-ref"]`): the body is `sha` and `force`
  only; `force: false` "will make sure you're not overwriting work", which means fast-forward, not "at this commit".
  No route in that file takes an expected old value for a ref.
- **GitHub GraphQL** (2665's reading of GitHub's public schema, `octokit/graphql-schema` 35101cb; docs.github.com and
  GitHub's GraphQL endpoint are not reachable from this session): `updateRefs(input: { repositoryId, refUpdates:
  [{ name, afterOid, beforeOid, force }] })`, "performed atomically"; `beforeOid` of forty zeros means "must not exist".
  `name` is the full ref (`refs/heads/x`), so no path encoding. A recalled detail, not read this session: the mutation
  once sat behind a schema preview; 2665 found no preview marker in the schema it read.
- **Workflow files** (`@octokit/openapi-types` 29.0.1, the only GitHub text on disk here):
  - `PUT /repos/{owner}/{repo}/contents/{path}`: "The `workflow` scope is also required in order to modify files in
    the `.github/workflows` directory" (classic tokens).
  - `POST` and `PATCH` of a release: "Fine-grained access tokens and GitHub App installation tokens also need the
    'Workflows' repository permission (write)" when the target commit changes a workflow file, and "this endpoint
    returns `404 Not Found`; some authentication paths surface `403 Resource not accessible by integration` instead".
  - `app-permissions.workflows` is `"write"` only, "to update GitHub Actions workflow files"; `@kalfa/github`'s
    `Login.Permissions` already has `workflows: WriteOnly` (`kalfa/github/src/Login.ts:64`).
  - The Git Data routes say nothing of workflow files. So which request GitHub refuses (the commit post or the ref
    write) and with which status (403, 404 or 422) is not written anywhere I can read. git's own push over HTTPS
    answers "refusing to allow a GitHub App to create or update workflow ... without `workflows` permission" (recalled,
    not read). The try records it.
- **Elm and Erlang/OTP** have no say: no process and no update loop here. Effect: an adapter is a record of Effects.

## Part 1: the true lease

### Weighing GraphQL `updateRefs`

| Question                                             | Finding                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Sure |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| Can `Routes.ts` declare `POST /graphql`?             | No. `RouteName` is built from openapi-types' `paths`, which has no `/graphql`. A `Request` needs a `RouteName` too, and only `route` makes a `Route`. Sending around the client would skip its login, rate-limit waits, decoding and spans.                                                                                                                                                                                                             | 95%  |
| Is it the right tool once the client speaks GraphQL? | Yes: it is GitHub's only ref write that carries the expected old value, for a move (`beforeOid` = parent) and for a new branch (`beforeOid` = zeros).                                                                                                                                                                                                                                                                                                   | 85%  |
| An App installation token?                           | GitHub Apps call GraphQL with installation tokens; the mutation needs `contents: write`, the same as today's PATCH. Not tried.                                                                                                                                                                                                                                                                                                                          | 75%  |
| Errors in a 200 body                                 | A refused `beforeOid` comes back as 200 with `errors` and `data.updateRefs: null`. Ticket 1952 maps that to a `GraphQLErrors` reason. The adapter should not parse GitHub's message: it keeps today's rule, "refused, so read again" (`refWrite` in `Commit.ts`), which gives `RefMoved`, `RefInTheWay` or `HostRefused`. "Atomically" means a refused update moved nothing, so it is never `WriteMayHaveApplied`; a 5xx or a lost answer still may be. | 80%  |
| Ref names                                            | Full names, `refs/heads/<branch>`, in a JSON variable: no `encodeURIComponent` question.                                                                                                                                                                                                                                                                                                                                                                | 90%  |
| `repositoryId`                                       | A GraphQL node id, not `owner/repo`. One more read per commit: `GET /repos/{owner}/{repo}` gives `node_id` (a REST route, declarable now), or a GraphQL `repository(owner, name) { id }` query. It is a read, so its failures are a read's.                                                                                                                                                                                                             | 90%  |
| How laws fake it                                     | Ticket 1952's "the fake answers GraphQL operations too". `GitData.test-support.ts` would answer `updateRefs` by comparing `beforeOid` with the ref it holds; GC10's race then gives `RefMoved` and GC10 flips.                                                                                                                                                                                                                                          | 80%  |
| Rate limits                                          | GraphQL has its own points budget (resource `graphql`), and its limit can come as an error in a 200 body. 1952's work; `kalfa-github-rate-limited-PLAN.md` left it out for that reason.                                                                                                                                                                                                                                                                 | 70%  |

Two other ways were looked at and set aside:

- **Read the ref after the PATCH, or read `GET /repos/{owner}/{repo}/activity` for the push's `before`.** Both see a
  lost move only after it is lost, and the second is not read-your-writes. Detecting is not a lease, and undoing it
  would be a second race.
- **Send around `route`** (call the `GitHub` service with a hand-made request for `/graphql`): it breaks decision 0092's
  checked routes and every guarantee the client holds for a call. Not done.

### The call

Part 1 is closed on this ticket with this reason: GitHub's only true lease is GraphQL `updateRefs`, `@kalfa/github`
cannot send GraphQL until 1952 lands, and that package is outside this lane. The lead opens the follow-up, blocked by
1952: "codehost/github: move the ref step to GraphQL `updateRefs` with `beforeOid`", whose plan starts from the table
above. A sketch of that follow-up, for its plan, not built here:

```ts
// Sketch only: needs 1952's GraphQL call. Names follow effect/graphql once 1952 settles them.
const UpdateRefs = /* a GraphQL mutation declared on Code hosting's side, as decision 0058 says */;
// moveBranch:  updateRefs({ repositoryId, refUpdates: [{ name: Ref.toRef(branch), beforeOid: parent, afterOid: made }] })
// makeBranch:  updateRefs({ repositoryId, refUpdates: [{ name: Ref.toRef(branch), beforeOid: ZEROS, afterOid: made }] })
// refused (GraphQLErrors) → read again, as refWrite does now → RefMoved | RefInTheWay | HostRefused
```

### What lands here for part 1

- GC10 (below), and class (c9) in `GitDataWorld.test-support.ts`.
- `Commit.ts`'s file doc: the race sentence keeps its words and adds "until the ref step moves to GraphQL `updateRefs`
  (ticket 1952, then its follow-up)". About 2 lines.
- README, "The race that stays": the last sentence becomes "GitHub's GraphQL `updateRefs` takes the commit a ref must
  be at and would close this window; it waits on GraphQL in `@kalfa/github` (ticket 1952). GC10 pins the gap." About 3
  lines.

## Part 3: workflow files

### What the code does now, traced

A grant of `push` alone (`contents: write`), an `OnBranch` ask that replaces `.github/workflows/text-rules.yaml`:

1. `granted`'s guard: the grant opens `push`. Passes.
2. `GET git/commits/{parent}`, then `GET git/trees/…` for the root, `.github`, `.github/workflows`. Reads: `contents:
   write` includes read.
3. `CommitEdit.check`: a file replaced. Passes.
4. `POST git/blobs`, then `POST git/trees` three times (deepest first), then `POST git/commits`.
5. `GET git/ref/heads/{branch}`: at the parent.
6. `PATCH git/refs/heads/{branch}` with `{ sha, force: false }`.

If GitHub refuses at step 4, any 4xx there goes through `beforeRef`: `HostRefused`. If it refuses at step 6 with a
403 or 404, `refWrite` hands it to `writeError`: `HostRefused`. With a 422, `refWrite` reads the branch again, finds it
at the parent, and gives `HostRefused`. A `NewBranch` ask is the same with `matching-refs` and `POST git/refs`. In every
case nothing moved, the error holds GitHub's answer as its hidden cause, and it is never `WriteMayHaveApplied`. So the
code already fails the right way. What is wrong is the record: `gives(["push"])` is `["push"]`, and on GitHub `push`
does not reach that one folder.

### The call, against decision 0104

Decision 0104 guards one direction: "the bot must never hold an action nobody allowed". Today's record says more than
GitHub opens, never less, so that half holds. The other half, "a grant must say which actions it really opens", is
short by one folder. Code hosting's eight actions cannot say "push, but not CI files" (a new action is the core's), so
the plan says it in GitHub's words where GitHub's words live: `Permissions.ts` at `push`, and the README's tables. If
the owner answers yes to `workflows: write`, the change is one line of `NEEDS`, `P1`'s copy of the table, and the README
rows, and the try's step 8b has already shown whether the App can hold it.

### What lands here for part 3

- `Permissions.ts`: a comment at `push: [["contents", "write"]]`: "`contents: write` does not open `.github/workflows/`:
  GitHub asks `workflows: write` there, which no action names, so a commit that changes a file there is refused
  (`HostRefused`)." About 3 lines. `NEEDS` does not change.
- README: under "What each action needs of GitHub", one line after the table saying the same; in the commit's failure
  table, one row: "commit post or ref write | a 4xx for a workflow file, with no `workflows` permission |
  `HostRefused`, nothing moved". About 4 lines.
- GC11 (below), and class (c10).
- The try file, steps 8 and 8b (below).

### The try's steps 8 and 8b

2665's try has not been run yet (pull request 2765 says so). This pull request's try run is the first, and covers both
tickets. Changes to `CodeHostGitHub.try.integration.test.ts`:

- **Step 8, recorded in full.** Today it keeps only the error's `_tag`. It also keeps, from the hidden cause
  (`Redacted.value(error.cause)`, read on purpose as `Client.ts` allows): the `operation` (the route that refused, so
  the commit post or the ref write), the reason's `_tag`, and for a `ClientError` its `status` and GitHub's `message`.
  GitHub's message names the file and the App, never a token; the existing check that the summary holds no secret
  still runs over it. Expected stays `"recorded"`.
- **Step 8b, the same change with `workflows: write`.** The try asks the installation's id with `RepoInstallation`
  (imported from `./Routes.ts`), then builds a second live layer with `GitHub.Login.Installation({ appId, key,
  installationId, repositories: [<repo name>], permissions: { contents: "write", workflows: "write" } })` and makes the
  same commit through `CodeHostGitHub.layer(values)`'s `CommitWriter` on the try branch, at the tip step 8 left. It
  records the outcome the way step 8 does. A commit means the App holds Workflows and GitHub opens the file with it. A
  `HostRefused` whose cause is `LoginFailed` with a 422 means the installation was never given Workflows. The layer's
  build failure is caught and recorded, not thrown. Expected: `"recorded"`. If 8b made a commit, step 9 starts from it.
- **Why it is safe.** No workflow runs on a push to a branch that is not `main` (every `push:` in
  `.github/workflows/*.yaml` names `main` only; `pull_request` needs a pull request, which the try never opens). The
  token with `workflows: write` lives inside the live layer for the run and is never read by the try. The branch is
  deleted at the end, as today.

The owner pastes the summary into the pull request, as 2665's plan said. If step 8's answer is a 2xx (the commit
lands without `workflows`), the README and `Permissions.ts` lines are wrong and come out before the pull request lands;
that outcome is the finding, told whole.

## One value traced: GC10

1. Seed: `Ab<r>/<r>` holds `c0` and its child `c1`; branch `x` is at `c1` (`HostCommit.test-support.ts`, the core's
   seed).
2. The ask: `OnBranch { x, parent: c1 }`, changes `{ «w»doc.md → main bytes }` (`core.asks.a`).
3. The world sets `before`: right before the next ref write, `setRef(x → c0)`, a person moving `x` back.
4. The commit reads `c1`, the root folder, posts the blob and the root, posts commit `N` with `parents: [c1]`.
5. `GET git/ref/heads/x` answers `c1`: the lease read passes.
6. The fake runs `before`: `x` is at `c0` now.
7. `PATCH git/refs/heads/x { sha: N, force: false }`: `c0` is an ancestor of `N`, so the fake, like GitHub, takes it
   as a fast-forward and answers `N`.
8. The write answers `N`. `x` is at `N`; `c0`, where the person put it, is no longer any branch's tip.

GC10 asserts exactly 7 and 8, plus that the PATCH was the last request and that the fake's `before` ran (so the law
cannot pass with the move never made). The follow-up flips it: `RefMoved { ref: refs/heads/x }`, and `x` at `c0`.

## Generators

Both classes extend the drawn GitHub world (`gitDataScene`, `gitDataWorld`), and `reachedGitData` reads each one off
the world, so `GIT_DATA_REACHED` becomes `"c1c2c3c4c5c6c7c8c9c10"`.

- **(c9) a person's move back.** On `core.asks.a`, `before` sets `x` to `c0`, the parent's parent. Reached when the
  race's ref is the ask's branch and its new place is an ancestor of the ask's parent, not the parent itself.
- **(c10) a workflow file GitHub refuses.** A new file `.github/workflows/<scene.word>.yaml` (the drawn word, so names
  vary), on two asks: `OnBranch { x, parent: c1 }` and `NewBranch` at `c1` of the world's fresh name. Each ask meets
  each of GitHub's three likely answers, 403 "Resource not accessible by integration", 404 "Not Found" and 422
  "refusing to allow a GitHub App to create or update workflow `.github/workflows/<w>.yaml` without `workflows`
  permission", set with the fake's `refusals` at the commit post and at that ask's ref write (`patch` or `postRef`):
  2 asks × 2 steps × 3 answers = 12 cases. Reached when all 12 are there and every path starts with
  `.github/workflows/`. Each case passes every earlier check (the grant, the reads, the edit check, the object posts
  before the refused one) and reaches the step that refuses.

## Laws

| Law                                                                                                                                                                                                                                               | Kind     | Inputs                                                          | Plant (the wrong rule that turns it red)                                                                                                                                                                                     | File                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| GC10 the race's gap, pinned: a person's move of the branch back to the parent's parent right before the PATCH is lost; the write gives the commit, the branch ends at it, the PATCH was the last request and the person's move did run            | test     | Effect Arbitrary: `gitDataScene` (c9), 100 runs                 | None in product code can make it red short of a true lease, which is the follow-up; then it is flipped to `RefMoved` with the branch at `c0`. In the fake: drop the `before` move (the "move did run" check goes red)        | src/github/Commit.test.ts                         |
| GC11 a workflow file GitHub refuses: for each (c10) case, `HostRefused` whose hidden cause is that very `ClientError` (status and message), no ref moved, nothing after the refused request but the 422's read again, never `WriteMayHaveApplied` | test     | Effect Arbitrary: `gitDataScene` (c10), 25 runs (12 cases each) | read a 404 at the ref write as `RefMoved`, as the branch read does: red; read a 422 at the ref write as `RefMoved` without reading again: red; map a 4xx at the ref write to `WriteMayHaveApplied`: red; drop the cause: red | src/github/Commit.test.ts                         |
| T1 step 8 records the refusing route, the reason's tag, status and GitHub's message; step 8b records the outcome with `workflows: write`                                                                                                          | scenario | the owner's one run; no generated input reaches the real GitHub | not a guard: it records. The summary's no-secret check is the guard, as today                                                                                                                                                | src/github/CodeHostGitHub.try.integration.test.ts |

Lint, type or test: both GC laws are behavior over many inputs, so tests. No new shape rule is needed; no type law
changes. The existing `Grants.test.ts` law at line 276 already holds that an answer with `workflows` opens nothing
these words can say, so no new grant law. P1 is untouched, as `NEEDS` is.

## Files

| File                                                             | Owner | Product lines expected | Change                                                       |
| ---------------------------------------------------------------- | ----- | ---------------------- | ------------------------------------------------------------ |
| kalfa/codehost/src/github/Commit.ts                              | build | 2 (doc)                | the race sentence names 1952 and its follow-up               |
| kalfa/codehost/src/github/Permissions.ts                         | build | 3 (doc)                | `push` does not open `.github/workflows/`; `NEEDS` unchanged |
| kalfa/codehost/README.md                                         | build | docs, about 8          | the race's last sentence; the `push` line; one failure row   |
| kalfa/codehost/src/github/GitDataWorld.test-support.ts           | tests | tests, about 60        | (c9), (c10), `reachedGitData`, `GIT_DATA_REACHED`            |
| kalfa/codehost/src/github/Commit.test.ts                         | tests | tests, about 90        | GC10, GC11                                                   |
| kalfa/codehost/src/github/CodeHostGitHub.try.integration.test.ts | tests | tests, about 70        | step 8 records the cause; step 8b                            |
| kalfa/codehost/src/github/GitData.test-support.ts                | none  | 0                      | no change: `before` and `refusals` already do it             |
| `kalfa/github/*`, `kalfa/codehost/src/*.ts` outside `github/`    | none  | 0                      | out of lane                                                  |

Every file stays under lint's 1,000-line cap: the largest touched, `Commit.test.ts`, goes from 521 to about 610.

## Size

About 5 product lines (comments) and 8 README lines, about 220 test lines, in 6 files. About 2 agent hours.

1. **GC10 and (c9), with the race docs.** Lands whole: part 1's gap pinned and its words point at 1952.
2. **GC11 and (c10), with the `push` docs.** Lands whole: part 3's record and its law.
3. **The try's steps 8 and 8b.** Skips with no key, as today. The owner's run comes after approval and before landing,
   and its JSON goes in the pull request.

One pull request; the three are its commits in order.

## New names

None for the glossary. "Workflow file" and `workflows: write` are GitHub's words and stay inside `/github` and the
README's GitHub section. "Lease" stays out of the glossary, as 2665 left it.

## Calls taken

- **Part 1 closed with a reason, not built, 85%.** In Doubts. The follow-up is blocked by 1952.
- **GC10 pins today's outcome, 65%.** In Doubts.
- **`push` stays `contents: write` until the owner says, 75%.** In Doubts; the question is below.
- **No client-side refusal of workflow paths, 85%.** Refusing `.github/workflows/` before asking would guess GitHub's
  rule and go wrong the day a grant holds `workflows`. GitHub decides; the code reads its answer, as it already does.
- **The try records the cause, not just the tag, 90%.** The question for part 3 is which request GitHub refuses and
  with what, and the tag alone cannot tell 403 from 404 from 422.
- **Part 2 not touched, 100%.** The brief keeps the core out; it is named here as left for a later pull request.

## Validation

`pnpm format`, `pnpm lint`, `nice -n 15 pnpm exec vitest run kalfa/codehost/src/github/Commit.test.ts`, then
`nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/codehost`, then `--affected` and `pnpm check`, as
`AGENTS.md` says. The try file by path with no key set: it must skip.

## What this cannot tell us

- Which request GitHub refuses for a workflow file and with what status. GC11 covers the three likely answers at the
  two likely steps; the try says which is real. If GitHub refuses at the blob or tree post, the code still gives
  `HostRefused` (the `beforeRef` rule, already pinned by GC5's step grid), but GC11's cases would not include it.
- Whether the App holds the Workflows permission. Step 8b says.
- Whether `updateRefs` is out of preview and takes an installation token today. The follow-up's try says.
- How often the race bites: it needs a person to move the branch back inside one round trip.
- Nothing here was run: the plan step writes no code.

## Open questions

1. Bot's GitHub `push` also gets `workflows: write` (may change CI files)? Lean no, 75%.

## Findings

- **Decision 0058 describes GraphQL in `@kalfa/github` as if built.** It says each entry point declares operations "as
  GitHub's own route text or as an `effect/graphql` operation", and that `effect/graphql` "is named in the type
  checker's `allowedExperimentalApis` list; only this package uses it". `rg -i graphql kalfa/github --type ts` finds
  only a rate-limit resource name in a test file, and `rg allowedExperimentalApis` over the repo's `*.json` and `*.ts`
  finds nothing. Ticket 1952, which builds it, is open. A reader of 0058 alone would plan on a call that does not
  exist, as this ticket's part 1 was written. A line in 0058's Consequences ("until 1952 lands, REST only") would fix
  the record.
- **2665's try has never run.** Pull request 2765 landed with "Not tried against real GitHub yet". Everything the try
  checks (fast-forward refusal as a 422, `%2F` in `{ref}`, base64 bytes, the grants coming back as asked) is still
  only true of the fake. This plan's run covers it, but until then the README's GitHub section describes a fake.
- **A 404 at the PATCH is `HostRefused` even when the branch was deleted in the window.** `refWrite` reads the branch
  again only on a 422. If a person deletes the branch between the lease read and the PATCH, GitHub's answer (likely
  422 "Reference does not exist", maybe 404) gives `RefMoved` on a 422 but `HostRefused` on a 404. Not proven which
  GitHub sends; the follow-up's GraphQL refusal path makes it moot, as every refusal is read again.
