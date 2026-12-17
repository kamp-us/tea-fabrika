Approved by the lead agent
Plancheck-Version: 3

# Plan: `@kalfa/codehost/github`, read change requests on GitHub (ticket 1969)

This is the kalfa packages (`kalfa/`), new work: not `next/`, not today's frozen version. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/1969, on the map https://github.com/kamp-us/tea-fabrika/issues/2659
(job 1, act as the bot). Its pull request says `Closes #1969`. One pull request, one slice. It adds one entry point,
`@kalfa/codehost/github`, beside the core and `/memory` that ticket 1950 built.

```ts
// The whole idea, a sketch. The layer turns @kalfa/github's client into CodeHost. It needs a GitHub service and does not
// care how that service logs in, so a person's own token, an App's installation or the fake all work.
import * as CodeHostGitHub from "@kalfa/codehost/github";

CodeHostGitHub.layer(values); // Layer<CodeHost, never, GitHub.GitHub>

// A caller's code does not change: the same two reads, the same four errors.
const one = yield * host.get(Read.Read.changeRequest(id)); // Option<ChangeRequest>, none on GitHub's 404
const open =
  yield *
  host.get(
    Read.Read.changeRequests(repository, new ChangeRequest.Filter({ states: ["Draft", "Open"] })),
  );

// The laws every adapter passes, run on GitHub's own JSON through @kalfa/github/test.
CodeHostTest.suite("github", gitHubSubject, { runs: 100, timeout: 60_000 });
```

## Doubts, read first

The owner is away, so every call is taken. Four are under 80%:

- **The three host errors still carry no cause, 70%.** The 1950 plan leaned that this ticket adds
  `cause: Schema.optional(Hidden.Cause)` to `HostUnavailable`, `HostRefused` and `HostUnreadable`, and the
  `.kalfa/patterns/effect-errors-keep-their-cause.md` rule says a wrapper keeps its cause. This plan does not add it.
  Why: it is a change to the core's `Errors.ts` and a new `@kalfa/diagnostics` edge for the whole core, while ticket
  https://github.com/kamp-us/tea-fabrika/issues/2664 edits that same file now, and the brief says to keep core changes
  to what this ticket strictly needs. The fact is not lost from the trace: each read runs `github.call` (and
  `github.pages`) as a child span of `codehost.get`, and that child carries `http.response.status_code` and
  `kalfa.github.operation` (`kalfa/github/README.md`, "The span"). What is lost is a cause a program can read in
  memory. A `Hidden.Cause` would show only `<redacted>` in a span anyway. Follow-up: add the cause in
  https://github.com/kamp-us/tea-fabrika/issues/2663, which changes the core's errors for writes anyway. What would
  settle it: the lead's yes or no on this plan.
- **A source-branch filter is checked on our side and not sent as GitHub's `head` query, 70%.** GitHub's `head` filter
  takes `user:ref-name` (`@octokit/openapi-types` 29.0.1, `pulls/list`). Whether GitHub matches the owner part in any
  letter case is not written there, and docs.github.com is not reachable from this session. An exact filter that GitHub
  reads another way would drop a change request with no error, which is worse than a slow read. Cost: a source-filtered
  read pages through every change request of the asked states. For Delivery's case (open ones, one or two pages) that
  is small; for every state of this repo, about 27 pages. What would settle it: one real read with `head` in another
  letter case, in 2662's real-grant try.
- **A pull request GitHub cannot fully describe reads as `HostUnreadable`, and so does any list that holds it, 65%.**
  GitHub sends `head.repo: null` when a fork was deleted, and `user` may be `null` in a list (`nullable-simple-user`).
  The core's `SourceBranch` must name a repository and the author must be a `HostAccount`, so the adapter cannot build
  one. A list that holds such a pull request fails whole, because a list is never cut. In this repo's 100 newest pull
  requests (read 2026-11-30) none has a null `head.repo` or `user`. Making "the source repository is gone" sayable is a
  change to the core's words, so it is a new ticket, not this one.
- **A 403 is read as a rate limit by GitHub's message text, 70%.** `@kalfa/github` turns a rate-limit answer into a
  `ClientError` with no headers (README, "Errors"), and its live layer never fails with `RateLimited`. So the adapter
  maps 429 and a 403 whose message starts with `API rate limit exceeded` or holds `secondary rate limit` to
  `HostUnavailable`, and any other 403 to `HostRefused`. The first text is the one `@kalfa/github`'s own integration
  law checks (`kalfa/github/src/GitHubLive.integration.test.ts:43`). The second is from GitHub's rate-limit page, not
  re-read this session. Findings 1 asks `@kalfa/github` to give `RateLimited` from the headers, which retires this.

## Searched first

- `rg -il "codehost|code hosting|change request"` over `.kalfa/decisions .kalfa/patterns .kalfa/runbooks`: 1715, 1746,
  1799, 1833, 1888, 2626, 2655, 0017, 1798, 1805, 1882, 1883, and two pattern docs. Read: 1712, 1715, 1746, 1799, 1807,
  1882, 1888, 2626, 2638, 2655, `effect-errors-keep-their-cause.md`, `effect-tagged-value-is-matched.md`,
  `package-lint-config.md`.
- `rg -il "rate limit|ratelimit"` over decisions, patterns, research: no hit.
- `.kalfa/glossary/GLOSSARY-MAP.md` ("GitHub is not a context", "Each context's `/github` entry point is its
  anticorruption layer"), `kalfa/codehost/GLOSSARY.md`, `kalfa/codehost/README.md`, `kalfa/github/README.md`.
- The 1950 plan (`.kalfa/quests/kalfa-codehost-1950-PLAN.md`), "What the next Code hosting tickets need from it",
  which hands this ticket six items. Each is answered below.
- Code on main at `2aaeaa6`: `kalfa/codehost/src/*` (core, `/memory`, `/test`, their test support) and
  `kalfa/github/src/{GitHub,TestGitHub,GitHubLive,Login,Settings}.ts`.
- Versions in `pnpm-workspace.yaml`: `effect` 4.1.3 (patched), `@octokit/openapi-types` 29.0.1,
  `@demlik/code-graph` 0.15.0. `node_modules/effect/AGENTS.md` read whole, and its
  `ai-docs/src/01_effect/04_errors/20_reason-errors.ts`.
- What GitHub really sends, read with `gh api` on 2026-11-30: this repo's 100 newest pull requests by state, and one
  issue number read as a pull request.

## How others do it

- **Elm and Erlang/OTP** have no word on a REST adapter. The closest known way is Elm's: decode the outside JSON at the
  edge into your own types with a decoder, and never let the outside shape in. That is the anticorruption layer
  (Evans, Domain-Driven Design, ch. 14) the glossary map already names for each `/github` entry point.
- **Effect.** A service's implementation is a `Layer.effect` that reads the services it needs once and closes over them
  (`node_modules/effect/AGENTS.md`, "Context.Service"). A family of failures under one error's `reason` is handled by
  its reason (`Effect.catchReason`, `Effect.unwrapReason`; `ai-docs/src/01_effect/04_errors/20_reason-errors.ts`).
  Outside data is read with `Schema`, never by hand ("AVOID using predicates or manual parsing").
- **GitHub's own clients.** Octokit's `paginate` reads pages until the `link` header has no `next`; `@kalfa/github`'s
  `pages` is the same, as a Stream, so `Stream.take` stops it early. `gh pr list --head` takes a branch name only and
  says the `<owner>:<branch>` form is not supported (gh's own help text), which is one more reason to filter the source
  on our side.
- **The class of a pull request.** GitHub has two states, `open` and `closed`, plus `draft` and `merged_at`
  (`@octokit/openapi-types` 29.0.1, schemas `pull-request` and `pull-request-simple`). This repo's real answers, read on
  2026-11-30: 74 closed with `merged_at` (all with `merge_commit_sha`), 14 closed without (8 of them still with a
  `merge_commit_sha`, GitHub's test merge), 10 closed drafts, 2 open drafts with a `merge_commit_sha`. So
  `merge_commit_sha` alone says nothing: only `merged_at` says merged. PR 2657, merged by the merge queue, has
  `merge_commit_sha` equal to main's commit `2aaeaa6`. An issue number read as a pull request answers 404.

## The shape

### Files

The GitHub side lives in one folder, `kalfa/codehost/src/github/`, so one layer row can hold its imports.

```ts
// kalfa/codehost/src/github/Routes.ts: GitHub's words only, the operations Code hosting declares. Not exported by
// the package. A sketch.
import * as GitHub from "@kalfa/github";
import { Schema } from "effect";

const Account = Schema.Struct({ id: Schema.Int, login: Schema.String });
const Repository = Schema.Struct({ id: Schema.Int, full_name: Schema.String });

/** A pull request, only the fields Code hosting reads. The same for the one read and the list. */
export const Pull = Schema.Struct({
  number: Schema.Int,
  state: Schema.Literals(["open", "closed"]),
  // Absent on a host with no drafts: then it is not a draft.
  draft: Schema.optionalKey(Schema.Boolean),
  merged_at: Schema.NullOr(Schema.String),
  merge_commit_sha: Schema.NullOr(Schema.String),
  title: Schema.String,
  body: Schema.NullOr(Schema.String),
  // `null` is allowed past the description where GitHub really sends it (README: "`null` aside").
  user: Schema.NullOr(Account),
  head: Schema.Struct({ ref: Schema.String, sha: Schema.String, repo: Schema.NullOr(Repository) }),
  base: Schema.Struct({ ref: Schema.String, repo: Repository }),
});

export const GetPull = GitHub.route("GET /repos/{owner}/{repo}/pulls/{pull_number}", {
  success: Pull,
});

export const ListPulls = GitHub.route("GET /repos/{owner}/{repo}/pulls", {
  query: { state: Schema.Literals(["open", "closed", "all"]), per_page: Schema.Int },
  success: Schema.Array(Pull),
});
```

```ts
// kalfa/codehost/src/github/CodeHostGitHub.ts: the entry point `@kalfa/codehost/github`. A sketch.
// It exports `layer` and nothing else: no route, no Schema and no error of the client's.

/** Code hosting over @kalfa/github's client. It sends with whatever login the GitHub service has. */
export const layer = (
  settings: Settings.Values,
): Layer.Layer<CodeHost.CodeHost, never, GitHub.GitHub> =>
  Layer.effect(
    CodeHost.CodeHost,
    Effect.gen(function* () {
      const github = yield* GitHub.GitHub;
      // Every GitHub call of this entry point goes through `ask`. 2662 makes a Layer from one grant by giving `ask`
      // the grant's token as `call`'s `{ token }`; nothing else changes.
      const ask = <A, E>(effect: Effect.Effect<A, E, GitHub.GitHub>) =>
        Effect.provideService(effect, GitHub.GitHub, github);
      return CodeHost.make(reads(ask), settings);
    }),
  );

const reads = (ask: Ask): Read.Reads => ({
  changeRequest: (id) =>
    ask(GitHub.call(GetPull, { params: { ...split(id.repository), pull_number: id.number } })).pipe(
      Effect.flatMap((pull) => Effect.map(changeRequest(id.repository, pull), Option.some)),
      // GitHub's 404 is "it does not have one": none, never an error. Every other failure is mapped.
      Effect.catchReason("GitHubError", "ClientError", (reason) =>
        reason.status === 404 ? Effect.succeedNone : Effect.fail(clientError(reason)),
      ),
      Effect.mapError(readError),
    ),
  changeRequests: (repository, filter, most) =>
    GitHub.pages(ListPulls, {
      params: split(repository),
      query: { state: stateQuery(filter), per_page: 100 },
    }).pipe(
      Stream.flatMap(Stream.fromIterable),
      Stream.mapEffect((pull) => changeRequest(repository, pull)),
      Stream.filter((each) => filter.matches(each)),
      // Stop paging once there is one past the limit: the core fails it TooMany, and no further page is asked.
      Stream.take(most + 1),
      Stream.runCollect,
      ask,
      Effect.mapError(readError),
    ),
});
```

`split(path)` gives `{ owner, repo }`: the text before the first `/`, and the rest. A path of three parts or more
(`RepositoryPath` allows it, GitHub never has one) is sent as it is, with the `/` encoded by the client, and GitHub's
404 then gives none or `HostRefused` with no special case.

### The class of a pull request

```ts
// The one rule, in the translator. A sketch: the builder writes it with Match on the GitHub value.
// state   merged_at  draft        -> class
// open    null       true         -> Draft
// open    null       false/absent -> Open
// closed  null       any          -> Closed        (a closed draft is Closed; merge_commit_sha is ignored)
// closed  set        any          -> Merged, mergedAs = merge_commit_sha (null: HostUnreadable)
// open    set        any          -> HostUnreadable (GitHub never sends it; an answer that cannot be is not read)
```

### From a pull request to a change request

`changeRequest(asked, pull)` writes the core's encoded form, then decodes it with `ChangeRequest.ChangeRequest`, so
every check of the core's own Schemas runs (branch names, commit ids, repository paths, numbers above 0), and
`/github` imports no `@kalfa/git` module. A decode failure is `HostUnreadable`.

| Core field          | From GitHub                                                                                                     |
| ------------------- | --------------------------------------------------------------------------------------------------------------- |
| `_tag`              | the table above                                                                                                 |
| `id`                | `{ repository: asked, number: pull.number }`: the asked path, never GitHub's spelling (1950 plan, doubt two)    |
| `source.repository` | `asked` when `head.repo.id === base.repo.id`, else `head.repo.full_name`; `head.repo: null` is `HostUnreadable` |
| `source.name`       | `head.ref`                                                                                                      |
| `target`            | `base.ref`                                                                                                      |
| `newest`            | `head.sha`                                                                                                      |
| `mergedAs`          | `merge_commit_sha`, for `Merged` only                                                                           |
| `title`             | `title`                                                                                                         |
| `description`       | `body`, and `""` for `null`                                                                                     |
| `author`            | `{ id: user.id, name: user.login }`; `user: null` is `HostUnreadable`                                           |

The same-repository test compares GitHub's numeric repository ids, not texts. This keeps the asked spelling for every
change request from the repository itself, so a caller's source filter, written with the path it asked, matches.

### The state query

`stateQuery(filter)`: no `states`, or states from both sides, is `all`; only `Draft` and `Open` is `open`; only
`Merged` and `Closed` is `closed`. The list is still filtered by `filter.matches` on our side (drafts out of `open`,
the source), so the core's filter guard never fires on an honest host. `per_page` is 100, GitHub's largest page
(`components["parameters"]["per-page"]`: "max 100"). Not a setting: a smaller page only costs more requests, and no
reader needs to pick it.

### The errors

```ts
// A sketch. Every failure of the client becomes one of the core's four. No type of the client's leaves.
const readError = (error: GitHub.GitHubError | GitHub.RateLimited): Errors.ReadError => /* Match.valueTags */;
```

| Client failure                                         | Code hosting error     | Why                                                                                                          |
| ------------------------------------------------------ | ---------------------- | ------------------------------------------------------------------------------------------------------------ |
| `RateLimited`                                          | `HostUnavailable`      | a retry later helps                                                                                          |
| `ServerError` (5xx)                                    | `HostUnavailable`      | GitHub could not answer now                                                                                  |
| `Unavailable` (no answer)                              | `HostUnavailable`      | the same                                                                                                     |
| `ClientError` 429, or 403 with a rate-limit message    | `HostUnavailable`      | doubt four                                                                                                   |
| `ClientError` 404 on the one read                      | none (`Option.none()`) | the ticket: "A change request GitHub does not have reads as none"                                            |
| `ClientError` 404 on the list                          | `HostRefused`          | GitHub answers 404 for a missing repository and for one hidden from this login, and cannot be told apart     |
| any other `ClientError` (400, 401, 403, 410, 422, ...) | `HostRefused`          | GitHub said no                                                                                               |
| `Undecodable`, side `answer`                           | `HostUnreadable`       | an answer this package cannot read; a redirect chain past `github.redirects` is one                          |
| `Undecodable`, side `input`                            | `HostRefused`          | only a login token no header can carry makes one here (`GitHubLive.ts`, `FitsHeader`): the access is missing |

`HostUnreadable` from the translator (the class table, a null fork, a null user, a field the core's Schema refuses)
joins these. `TooMany` stays the core's.

### What the later tickets add (not built here)

- **2662, grants:** a second Layer made from one access grant. It gives `ask` the grant's token as `call`'s
  `{ token }`, so every call of the entry point is sent as the bot. `reads` and `readError` are untouched.
- **2663, comment:** one more route in `Routes.ts` (`POST /repos/{owner}/{repo}/issues/{issue_number}/comments`), its
  function next to `reads`, and a `writeError` beside `readError`, which reads `mayHaveApplied` for
  `WriteMayHaveApplied`.
- **2665, commits:** the Git Data routes in `Routes.ts`, and the lease error from GitHub's answer for a ref that moved.

### Changes outside `src/github/`, each one strictly needed

1. `kalfa/codehost/package.json`: the `./github` export; `@kalfa/github` as an optional peer and a dev dependency
   (decision 1715: "A vendor's SDK is an optional peer dependency of the domain package, needed only by the entry point
   that uses it").
2. `kalfa/codehost/src/Package.test.ts`: K1 changes with the manifest. No other core file and no `/memory` file
   changes.
3. `layer-rules.json` and `boundary-rules.json`: the new row and edge (L1).
4. `kalfa/codehost/README.md` and `kalfa/AGENTS.md`: docs.

## One value traced: one open change request, read

1. A caller asks `get(Read.changeRequest(id))`, `id = { repository: "Abrq/r2", number: 5001 }`, with
   `CodeHostGitHub.layer(values)` over a `GitHub` service.
2. The core's `make` opens span `codehost.get` with `kalfa.codehost.read: changeRequest`,
   `kalfa.codehost.repository: Abrq/r2`, `vcs.change.id: 5001`, and calls `reads.changeRequest(id)`.
3. `split` gives `{ owner: "Abrq", repo: "r2" }`. `GitHub.call(GetPull, ...)` runs as child span `github.call` and
   sends `GET /repos/Abrq/r2/pulls/5001` with the service's own login (`Auth.Login`).
4. GitHub answers 200: `{ number: 5001, state: "open", draft: false, merged_at: null, merge_commit_sha: "e1...",
   title: "...", body: null, user: { id: 1000000002, login: "..." }, head: { ref: "b2-1", sha: "a3f...", repo: { id: 7,
   full_name: "abrq/r2" } }, base: { ref: "main", repo: { id: 7, full_name: "abrq/r2" } }, ...200 more fields }`.
   `Pull` keeps the fields above and drops the rest.
5. The translator: `open`, no `merged_at`, `draft: false`, so `Open`. `head.repo.id === base.repo.id`, so the source
   repository is the asked `Abrq/r2`, not GitHub's `abrq/r2`. `body: null` gives `""`. It decodes
   `{ _tag: "Open", id: { repository: "Abrq/r2", number: 5001 }, source: { repository: "Abrq/r2", name: "b2-1" },
   target: "main", newest: "a3f...", title, description: "", author: { id: 1000000002, name } }`.
6. The core checks the answer's id is the asked one, writes `kalfa.codehost.found: true` and `vcs.change.state: open`,
   and gives `Option.some(Open)`.
7. Had GitHub answered 404, step 4 is a `ClientError` 404, `catchReason` gives none, and the span says
   `kalfa.codehost.found: false`. Had it answered 503, the caller gets `HostUnavailable`, and the `github.call` child
   span holds `http.response.status_code: 503`.

## Generators

The lowercase classes (a) to (u) are the core's, from the 1950 plan, and live in
`kalfa/codehost/src/CodeHost.test-support.ts`. The suite reaches them on this adapter too. This plan adds the
uppercase classes. Their generators live in `kalfa/codehost/src/github/CodeHostGitHub.test-support.ts` and draw their
text, numbers, branches and commit ids from the core's `scene`, so each run is new data. Each law checks its drawn
value reaches every class it names, as the core's `reached` does.

- (A) GitHub's own JSON of each class: an open draft, an open non-draft, an open pull with no `draft` key, a closed
  draft, a closed pull with a `merge_commit_sha` but no `merged_at`, an open pull with a `merge_commit_sha`, and a
  merged one.
- (B) a pull from the repository itself whose `full_name` is in another letter case than the asked path, and a fork's
  pull, by repository id.
- (C) a `body` of `null`, and one of `""`.
- (D) answers this package cannot read, each one past every earlier check so it reaches its own: `head.repo: null`;
  `user: null`; `merged_at` set with `merge_commit_sha: null`; `merged_at` set on an open pull; a `state` GitHub never
  sends; a `head.ref` the core's branch Schema refuses (`a..b`); a `head.sha` that is not a commit id; a fork's
  `full_name` that is not a repository path (`x`); a pull with a required field missing.
- (E) each client failure of the errors table: `ClientError` 401, 403, 403 with each rate-limit message, 404, 410, 422,
  429; `ServerError` 500, 502, 503; `Unavailable`; `Undecodable` on each side; `RateLimited` primary and secondary.
- (F) a list over several pages (page size drawn 1 to 3, so a run stays fast), where the pulls that pass the filter
  reach `most + 1` before the last page.
- (G) filters whose states are none, only open ones, only closed ones, and mixed.
- (H) two `GitHub` services with different answers for the same route, each under its own layer.
- (I) a list where one pull of class (D) sits among readable ones.

## Laws

| Law                                                                                                                                                                                                                                                                                                                                                                                    | Kind (lint, type or test?) | Generator                                                                                   | Plant                                                                                                                                                                                                                                                                                          | Where                                                  |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| H1, the shared suite on GitHub: `CodeHostTest.suite("github", subject, { runs: 100, timeout: 60_000 })` runs C1 to C7 over `@kalfa/github/test`, and `lawsRun("github")` equals `LAWS` after the file. The subject writes every held change request as GitHub's JSON, writes the repository's own `full_name` in another letter case, honors the `state` query and pages by `per_page` | test                       | the core's: (a) to (u), with (B) in every world                                             | read `draft: true` as `Open`: C1 red, (a); use `full_name` for the repository's own source: C1 and C4 red, (B); send `state: "open"` for every filter: C2 and C4 red, (p); leave the suite call out: the `lawsRun` check red                                                                   | kalfa/codehost/src/github/CodeHostGitHub.test.ts       |
| H2, each class from GitHub's JSON: a one read and a list of every (A), (B) and (C) pull give exactly the change request written by hand for it (whole, by `Schema.encode`, and `Equal`). 100 runs                                                                                                                                                                                      | test                       | Effect Arbitrary: (A), (B), (C)                                                             | read `merge_commit_sha` as merged: (A) red; read a closed draft as `Draft`: (A) red; fail on an absent `draft`: (A) red; give `"null"` or keep `null` for a null body: (C) red; compare `full_name` texts for "same repository": (B) red                                                       | kalfa/codehost/src/github/CodeHostGitHub.test.ts       |
| H3, what cannot be read: every (D) answer fails the one read with `HostUnreadable`, never a defect and never none. 100 runs                                                                                                                                                                                                                                                            | test                       | Effect Arbitrary: (D)                                                                       | take a null `head.repo` as the asked repository: (D) red; give `mergedAs` the newest commit when `merge_commit_sha` is null: (D) red; read `merged_at` on an open pull as `Merged`: (D) red; skip the core Schema's decode and build classes with `make`: (D) red on the bad branch and commit | kalfa/codehost/src/github/CodeHostGitHub.test.ts       |
| H4, a list is never cut by an unreadable item: a list with one (D) pull among readable ones fails `HostUnreadable`, never a shorter list. 100 runs                                                                                                                                                                                                                                     | test                       | Effect Arbitrary: (I)                                                                       | drop unreadable items from the stream: (I) red                                                                                                                                                                                                                                                 | kalfa/codehost/src/github/CodeHostGitHub.test.ts       |
| H5, the errors: each (E) failure, on each kind of read, gives the error of the errors table, and 404 gives none on the one read and `HostRefused` on the list. The failure is made by a `GitHub` service that fails with it, or by a fake reply with its status. 100 runs                                                                                                              | test                       | Effect Arbitrary: (E)                                                                       | map a rate-limit 403 to `HostRefused`: (E) red; map 404 on the list to `[]`: (E) red; map 404 on the one read to `HostRefused`: (E) red; map `RateLimited` to `HostRefused`: (E) red; map `Undecodable` answer to `HostUnavailable`: (E) red                                                   | kalfa/codehost/src/github/CodeHostGitHub.test.ts       |
| H6, paging stops: over (F), the layer asks pages 1 to p only, where page p holds the `most + 1`-th passing pull; it fails `TooMany`; every request carries `per_page: 100`; and a list that ends before `most + 1` asks every page and gives it whole. A recorder counts the requests. 100 runs                                                                                        | test                       | Effect Arbitrary: (F)                                                                       | drop `Stream.take`: the count red, (F); take before the filter: a wrong `TooMany` or a short list, (F) red; send `per_page: 30`: red                                                                                                                                                           | kalfa/codehost/src/github/CodeHostGitHub.test.ts       |
| H7, the state query: each (G) filter sends the state of "The state query", read off the recorded request. 100 runs                                                                                                                                                                                                                                                                     | test                       | Effect Arbitrary: (G)                                                                       | always send `all`: (G) red; send `open` for `[Merged, Closed]`: (G) red                                                                                                                                                                                                                        | kalfa/codehost/src/github/CodeHostGitHub.test.ts       |
| H8, however the client logs in: every request the layer sends has `auth` `Login`, so it goes with the service's own login and no token of the entry point's; each of two layers over two (H) services gives its own service's answers. 100 runs                                                                                                                                        | test                       | Effect Arbitrary: (H)                                                                       | pass a `{ token }` to `call`: red; build the layer over a GitHub service it makes itself: (H) red                                                                                                                                                                                              | kalfa/codehost/src/github/CodeHostGitHub.test.ts       |
| H9, the types: `CodeHostGitHub.layer(values)` is `Layer<CodeHost, never, GitHub.GitHub>`; `layer({ most: 500 })` does not compile; the module's export names are exactly `"layer"`; `host.get`'s error over this layer is `ReadError`                                                                                                                                                  | type                       | type                                                                                        | export `GetPull` from the entry point: red; give the layer `GitHubLive.layer` inside, its requirement becomes `HttpClient`: red; let `GitHubError` into `reads`' error type: red                                                                                                               | kalfa/codehost/src/github/CodeHostGitHub.types.test.ts |
| K1, the manifest (changed): the only kalfa dependencies are `@kalfa/git` and `@kalfa/config`; `@kalfa/github` is an optional peer and a dev dependency and nothing else; the exports are `.`, `./memory`, `./test`, `./github`, `./package.json`, each to a file that exists                                                                                                           | test                       | scenario: the package's own manifest at head; no generated input says what a manifest holds | put `@kalfa/github` in `dependencies`: red; make the peer required: red; drop `./github`: red                                                                                                                                                                                                  | kalfa/codehost/src/Package.test.ts                     |
| L1, the imports: a `kalfa-codehost-github` row on layer 3 covers `kalfa/codehost/src/github` and imports only `kalfa-codehost` and `kalfa-github`; the `kalfa-codehost` row keeps layer 2 and its two imports; `boundary-rules.json` gives `kalfa-codehost` the `kalfa-github` edge                                                                                                    | lint                       | lint: `pnpm lint:layers`, `pnpm lint:boundaries`                                            | import `@kalfa/github` in `Read.ts`: `lint:layers` red; import `./github/CodeHostGitHub.ts` from `MemoryHost.ts`: red (upward)                                                                                                                                                                 | layer-rules.json, boundary-rules.json                  |

The C laws hold the span rule on this adapter too: C7 records every span the read makes, `github.call` and
`github.pages` children included, and checks no title, description or account text is in any of them.

No law is host-only. A read of the real GitHub is not in this ticket: `@kalfa/github`'s login is a token only, a
login route always sends `Authorization: Bearer`, so an anonymous read is not possible, and CI's test legs carry no
token (`.github/workflows/scheduled.yaml`, job `tests`). The fake is typed against GitHub's own description, and the
class table comes from this repo's real answers (above). The first real read comes with a real grant in
https://github.com/kamp-us/tea-fabrika/issues/2665, whose done-when already asks for one try on this repo.

## Files

| File                                                     | Owner | Product lines expected | Change                                                                                                                                                                                           |
| -------------------------------------------------------- | ----- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| kalfa/codehost/src/github/Routes.ts                      | build | 45                     | new: `Pull`, `GetPull`, `ListPulls`                                                                                                                                                              |
| kalfa/codehost/src/github/CodeHostGitHub.ts              | build | 130                    | new: `layer`, `reads`, `ask`, `split`, the class rule, `changeRequest`, `stateQuery`, `readError`                                                                                                |
| kalfa/codehost/package.json                              | tests | tests                  | `./github` export; `@kalfa/github` `workspace:*` as an optional peer and a dev dependency                                                                                                        |
| pnpm-lock.yaml                                           | tests | tests                  | the new link, from one `pnpm install --offline`                                                                                                                                                  |
| kalfa/codehost/src/github/CodeHostGitHub.test-support.ts | tests | tests                  | new: the GitHub subject (a cell of pulls, `toPull`, the fake answers built per request from `GitHubTest.answer`, `refuse` and `pages`, the 503 reply), a request recorder, generators (A) to (I) |
| kalfa/codehost/src/github/CodeHostGitHub.test.ts         | tests | tests                  | new: H1 to H8                                                                                                                                                                                    |
| kalfa/codehost/src/github/CodeHostGitHub.types.test.ts   | tests | tests                  | new: H9                                                                                                                                                                                          |
| kalfa/codehost/src/Package.test.ts                       | tests | tests                  | K1 changed as above; K2 unchanged                                                                                                                                                                |
| layer-rules.json                                         | tests | tests                  | L1: the `kalfa-codehost-github` row; the `kalfa-codehost` row unchanged                                                                                                                          |
| boundary-rules.json                                      | tests | tests                  | L1: `kalfa-github` in `kalfa-codehost`'s imports                                                                                                                                                 |
| kalfa/codehost/README.md                                 | build | docs                   | its first lines (what it imports, now with `/github`), and a section "On GitHub": the layer, the class table, the error table, paging, what it reads of a pull request, what it cannot read      |
| kalfa/AGENTS.md                                          | build | docs                   | the rank sentence: Code hosting's `/github` imports GitHub and ranks above it; the core does not                                                                                                 |
| kalfa/codehost/src/CodeHostTest.ts                       | tests | tests                  | no change: the subject meets its `Subject` as it is                                                                                                                                              |
| kalfa/codehost/src/CodeHost.test-support.ts              | tests | tests                  | no change: `scene`, `worldFrom`, `traced`, `hostErrors` and `SEED` are imported as they are                                                                                                      |
| kalfa/github/src/TestGitHub.ts                           | tests | tests                  | no change: `Answer` is a plain interface, so a subject builds a 5xx reply and answers from a cell with no change to the fake                                                                     |

A path the build step finds it must change and that is not here comes back to the lead first.

## Existing tools

- `@kalfa/github`'s `route`, `call`, `pages` and `@kalfa/github/test`'s `answer`, `refuse`, `pages`, `layer`: every
  GitHub operation and every fake answer.
- The core's `CodeHost.make` (span, limit, guards), the core's Schemas (all field checks), `CodeHostTest.suite`.
- Effect's `Layer.effect`, `Effect.provideService`, `Effect.catchReason`, `Match.valueTags`, `Stream.take`,
  `Stream.runCollect`; `it.effect.prop` with Effect's `Arbitrary`, as the core's laws.
- `@demlik/code-graph`'s layer and boundary checks for the imports.
- Nothing new is hand-written that a tool here already does. No script, no wrapper, no guard.

## Calls taken

- **One folder `src/github/` for the GitHub side, 80%.** One layer row then holds its imports, and the routes stay out
  of the package's exports. A flat `CodeHostGitHub.ts` beside the core would need a glob row and would put GitHub's
  Schemas in the entry file.
- **The layer's requirement is `GitHub.GitHub`, 90%.** That is how the ticket's "works however the client logs in"
  holds. "No type of the client's leaves the entry point" is read as: no value, error or export of the client's; the
  service the caller must provide is the one client name that shows, and it has to.
- **The class rule and the rest of the translator live in `CodeHostGitHub.ts`, not in the core, 85%.** It is GitHub's
  words, and the anticorruption layer is its place (glossary map).
- **Same repository by repository id, 80%.** Texts differ in letter case; ids do not.
- **`draft` absent reads as not a draft, 80%.** GitHub's description marks it optional; a host with no drafts sends
  none.
- **`Undecodable` input is `HostRefused`, 75%.** Only a token no header can carry makes one on these routes.
- **No `test:integration` script here, 85%.** See the end of Laws.
- **No new setting, 90%.** `per_page` and the state mapping are not choices a reader makes.

## Size

1. One slice, the entry point: about 175 product lines (`CodeHostGitHub.ts` 130, `Routes.ts` 45), plus the laws (the
   test support is the big file, about 300 lines), the manifest, the two rule rows, the README section and the
   `kalfa/AGENTS.md` sentence. It lands whole: once it is in, a caller with any GitHub login reads change requests,
   and 2662, 2663 and 2665 have the entry point to grow.

About 4 agent hours across the steps, 75% sure. The doubt is the subject: answers built per request from a cell, typed
through `GitHubTest.answer`'s exact-fake types.

## New names

- `layer` (the entry point's one export), `Routes`, `Pull`, `GetPull`, `ListPulls`: inside the entry point, GitHub's
  words, said nowhere else.
- No new domain word: the glossary's change request, source branch, target branch, newest commit, merged and the rest
  cover every field. `kalfa/codehost/GLOSSARY.md` does not change.

## Records

- `kalfa/codehost/README.md` and `kalfa/AGENTS.md` as in the files table.
- No new decision. Each call is cheap to change before the first release.
- A follow-up ticket from the lead, if the doubts stand: the core's `SourceBranch` and author for a deleted fork and a
  deleted account (doubt three).

## What this cannot tell us

- What the real GitHub sends for a deleted fork, a deleted account, or a host with no drafts: none of them is in this
  repo's answers, and docs.github.com was not reachable from this session.
- Whether GitHub's `head` filter reads an owner in any letter case (doubt two).
- Whether the two rate-limit texts are all GitHub sends (doubt four).
- How the read behaves on the real GitHub at all: no real read runs in this ticket. The first is 2665's try.
- Whether `code-graph` 0.15.0 gives a file in `kalfa/codehost/src/github` to the more specific row. The rows
  `kalfa-config` and `kalfa-config-cli` already overlap the same way, so it likely does; the build proves it with L1's
  plant.

## Open questions

None the owner must answer before the build. The doubts at the top are calls, for the lead to approve or send back.

Unresolved, short:

1. Host errors: add cause now or in 2663?
2. Source filter: send GitHub's `head`, or keep it on our side?
3. Deleted fork or account: fail the list, or new core words?

## Findings

1. **`@kalfa/github` never gives `RateLimited`, and has no anonymous login.** `GitHubLive.ts` builds every reply into
   a status and the live `send` fails only with `GitHubError` (lines 60 to 112), though the service type says
   `GitHubError | RateLimited` (`GitHub.ts:323`). A rate-limit 403 or 429 arrives as a `ClientError` with no headers,
   so the reset time is lost and a caller must read GitHub's message text. `Login.ts` has only `Token`, so a login
   route always sends a bearer token, and a real read with nobody logged in is not possible. Not fixed here.
2. **The lint rules the error-cause pattern names no longer run.** `.oxlintrc.json` is 4 lines since
   https://github.com/kamp-us/tea-fabrika/pull/2639, `lint:oxlint` is `oxlint --deny-warnings --disable-nested-config`
   (`package.json:14`), and `oxlint-plugins/` is gone. Yet `.kalfa/patterns/effect-errors-keep-their-cause.md` says the
   lint config allows `GitHubError` by name, and `kalfa/quality/src/oxlint/config/effect.ts:110` still holds that
   allowance. The 1950 plan's lint laws L1 to L3 and L5 are not held today either. The pattern doc is out of date.
3. **The ticket names "types from `@kalfa/secrets`".** Nothing in this ticket needs one, so `/github` does not import
   Secrets. The 1950 plan's map line "Code hosting uses Secrets for the key it asks the host with"
   (`.kalfa/glossary/GLOSSARY-MAP.md`) predates decision 2655, which moved the key into `@kalfa/github`'s login.
