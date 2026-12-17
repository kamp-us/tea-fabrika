# Plan: ticket 3219, codehost reads which issues a change request closes, on GraphQL

Today's tooling: `kalfa/codehost` (a kalfa package, not `next/`). One pull request, about 330 new product lines plus
about 110 lines moved. Ticket: [3219](https://github.com/kamp-us/tea-fabrika/issues/3219). Decided design:
[3186's answer](https://github.com/kamp-us/tea-fabrika/issues/3186#issuecomment-7403386704), item 4 only. Stacked on
[3218](https://github.com/kamp-us/tea-fabrika/pull/3227) (`umut/t3218-issue-reads`), whose plan
(`.kalfa/quests/3218-issue-reads-PLAN.md`) this plan takes as landed: `Issue`, `IssueId`, `Read.Name` with `"issue" |
"issues"`, `Host.issues` as `HashMap<IssueId, Issue>`, `IssueSubject`/`ISSUE_LAWS`, `openIssue(id)` in
`Issue.test-support.ts`. Issue comments (3220) are left out.

**Doubt first (calls at or under 80%, all mine, all reversible in this pull request):**

1. **GitHub path: the REST pull list, then GraphQL `nodes(ids:)` by the rows' `node_id`.** Not a GraphQL list of pull
   requests. The REST list already holds today's filter rules (draft, a gone fork, the ghost, the asked path's letter
   case) in `Pull.ts`; a second translator from GraphQL's words would have to match it field by field. Cost: one REST
   route declared again with `node_id`, and `ceil(n / 100)` GraphQL calls. **80% sure.**
2. **Room in `MemoryHost.ts` comes from moving the pure access-grant controls to `internal/memoryAccess.ts`.** The
   file is 998 of 1,000 lines; this read needs about 12 lines there, and 3220 needs some too. Nothing in 3218, 3219
   or 3220 edits that part, so the move merges cleanly, but **3220 must not make the same move**: the lead tells that
   lane. **75% sure**; the other way is a smaller cut that leaves 3220 short.
3. **Any `null` in the GraphQL answer fails the whole read `HostUnreadable`.** A null pull request node, a null
   `closingIssuesReferences`, a null issue node. The other way is to skip a null issue node (an issue this login
   cannot see). GitHub's documents do not say which nulls it sends, so the read refuses what it cannot vouch for.
   **70% sure.**
4. **Each change request's list counts against `codehost.list.most`, as the change request list does.** Past it is
   `TooMany`, never a cut list. **80% sure.**

```ts
// The whole idea (sketch): what the board does with it.
const closing =
  yield *
  host.get(Read.closingIssues(repository, new ChangeRequest.Filter({ states: ["Open", "Draft"] })));
// [ ClosingIssues{ id: acme/board#7, issues: [Acme/Infra#3, acme/board#3] },
//   ClosingIssues{ id: acme/board#9, issues: [] } ]
```

## The answer

- **`ChangeRequest.ClosingIssues`**: a `Schema.Class` `{ id: ChangeRequestId, issues: ReadonlyArray<IssueId> }`.
  `issues` is sorted (repository path as exact text, then number) with no id twice. Not a field on `ChangeRequest`.
- **`Read.closingIssues(repository, ChangeRequest.Filter)`** gives `ReadonlyArray<ChangeRequest.ClosingIssues>`: one
  entry for every change request of the repository that the filter passes, sorted by number, an empty `issues` for
  one that closes none. Its own read; the four change request reads stay REST and unchanged.
- **Whole or fails**, as `changeRequests`: more change requests than `most`, or one change request closing more than
  `most` issues, fails `TooMany`. No paging in its type: a filter that matches more than `most` is the caller's to
  narrow, as it is for `changeRequests`.
- **An issue in another repository keeps its full `IssueId`**: GitHub's `nameWithOwner`. An issue in the asked
  repository carries the asked path, told by GitHub's repository id, as `Pull.ts` does for a source branch.
- **The adapter gives the change request with its list**, so the core checks the filter and the repository as it does
  for `changeRequests`, then keeps only the id.
- **On GitHub**: `GET /repos/{owner}/{repo}/pulls` pages as today, the core's filter on this side, stop at `most + 1`;
  then one GraphQL query per 100 matched pull requests over `nodes(ids:)`, 25 references each; a pull request with
  more pages of references is read on with a second query, 100 at a time, until done or past `most`. Both queries are
  checked against the pinned schema `kalfa/github/fixtures/github.schema.graphql`.
- **Under `granted`, GraphQL goes with the grant's secret.** Today `sendWith` drops `sendGraphQL`, so every GraphQL
  call under a grant would fail `HostRefused login`. This pull request fixes it; nothing called GraphQL before.
- **The memory host** holds the links: `closes(host, id, issues)` sets what one change request closes.

## How others do it

- **GitHub** has the list only on GraphQL: `PullRequest.closingIssuesReferences`, "List of issues that may be closed by
  this pull request", a paged `IssueConnection` (pinned schema, lines 45345-45383). It holds both closing words in the
  description and links a person made (`userLinkedOnly` and `excludeUserLinked` both default to false). Our research
  found no REST field with the same list ([research note](../research/codehost-watch-and-issue-catch-up.md), section
  3). GitHub closes them only on a merge into the default branch
  ([linking a pull request to an issue](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/linking-a-pull-request-to-an-issue)),
  so "may be closed" is the right reading, and so is our word "closes".
- **GitLab** gives the same thing per merge request, on REST: `GET /projects/:id/merge_requests/:iid/closes_issues`,
  "issues that close on merge" ([GitLab merge requests API](https://docs.gitlab.com/api/merge_requests/)). One list
  per change request, read on its own: the same shape as this read, which is why it is a read of its own and not a
  field on `ChangeRequest`.
- **Batching by global id.** Relay's Global Object Identification gives every object an id that `node`/`nodes` fetch
  directly ([Relay spec](https://relay.dev/graphql/objectidentification.htm)); GitHub's REST rows carry that id as
  `node_id`. Fetching many by id in one request is the DataLoader answer to the N+1 problem
  ([graphql/dataloader](https://github.com/graphql/dataloader)). It makes the cost `ceil(n / 100)` queries, not `n`.
- **GitHub's limits** ([GraphQL rate and query limits](https://docs.github.com/en/graphql/overview/rate-limits-and-query-limits-for-the-graphql-api)):
  `first` must be 1 to 100; a query may touch at most 500,000 nodes; cost is the requests each connection needs over 100. 100 pull requests with 25 references each is 1 + 100 requests: about 1 point, and 2,600 nodes.
- **Erlang/OTP and Elm** have nothing on code hosts to borrow. The nearest rule is ours already: "a list is whole or
  fails" (`Settings.listMost`'s description), which 3218 bends for issues with a page type and this read keeps.
- **Our base.** `Read.changeRequests` takes `most + 1` from the adapter and checks every answer with `filter.matches`
  (`kalfa/codehost/src/Read.ts`). `Pull.ts`'s `changeRequest` stamps the asked path on the id and tells the asked
  repository by GitHub's repository id. `@kalfa/github` runs GraphQL through `GitHub.call` since
  [3130](https://github.com/kamp-us/tea-fabrika/pull/3130), and its `GitHubGraphQL.document.test.ts` checks each
  declaration with `graphql`'s `buildSchema` and `validate` against the pinned SDL. Decision
  [1797](../decisions/1797-a-vendor-client-names-no-operation.md) says each domain's `/github` entry point declares
  its own GraphQL operations, with a Schema for only the fields it reads: that is what `github/Closing.ts` does.

## The shape

### `kalfa/codehost/src/ChangeRequest.ts` (sketch, about +25 lines)

```ts
import * as Issue from "./Issue.ts";

/**
 * The issues one change request closes: the host closes them when it merges the change request. An issue may sit in another repository.
 * `issues` is sorted by repository path, as exact text, then number, with no id twice.
 */
export class ClosingIssues extends Schema.Class<ClosingIssues, { readonly brand: unique symbol }>(
  "@kalfa/codehost/ClosingIssues",
)({ id: ChangeRequestId, issues: Schema.Array(Issue.IssueId) }) {
  /** Sorts and drops repeats, so every host's answer reads the same. */
  static of(id: ChangeRequestId, issues: ReadonlyArray<Issue.IssueId>): ClosingIssues;
}
```

`index.ts`'s doc line for `ChangeRequest` gains "and the issues one closes".

### `kalfa/codehost/src/Read.ts` (about +50 lines)

```ts
export type Name = /* 3218's seven */ | "closingIssues";

/** One change request of a closing read, as the adapter answers it: the change request the filter saw, and its issues in host order. */
export interface Closing {
  readonly changeRequest: ChangeRequest.ChangeRequest;
  readonly issues: ReadonlyArray<Issue.IssueId>;
}

export interface Reads {
  // ...today's five and 3218's two, unchanged
  /** Each change request `filter` passes, with what it closes: at most `most + 1` of them, and a list cut at `most + 1`. */
  readonly closingIssues: (
    repository: RepositoryPath,
    filter: ChangeRequest.Filter,
    most: Settings.Most,
  ) => Effect.Effect<ReadonlyArray<Closing>, ReadError>;
}

/**
 * Reads, for each change request of a repository that passes the filter, the issues it closes. More change requests than the limit, or
 * one closing more issues than the limit, fails `TooMany`. A change request of another repository, one the filter does not pass, or
 * one answered twice, fails `HostUnreadable`.
 */
static closingIssues(repository: RepositoryPath, filter: ChangeRequest.Filter): Read<ReadonlyArray<ChangeRequest.ClosingIssues>>;
// from: answers = reads.closingIssues(repository, filter, most)
//   answers.length > most                                  -> TooMany
//   some answer: other repository, !filter.matches, or a number twice -> HostUnreadable
//   some answer: issues.length > most                      -> TooMany
//   span: kalfa.codehost.count (change requests); kalfa.codehost.issue.count (issues, summed)
//   return answers by number, each ClosingIssues.of(changeRequest.id, issues)
```

The TooMany on the change request count comes before the `HostUnreadable` checks, as in `changeRequests`. No issue
number, title or account goes on the span.

### The memory host

`kalfa/codehost/src/internal/memoryClosing.ts` (new, about 45 lines), structural like `internal/memoryRead.ts`, so it
imports nothing from `MemoryHost.ts`:

```ts
interface HeldClosing {
  readonly changeRequests: HashMap.HashMap<ChangeRequestId, ChangeRequest.ChangeRequest>;
  readonly issues: HashMap.HashMap<Issue.IssueId, Issue.Issue>; // 3218's shape
  readonly closing: HashMap.HashMap<ChangeRequestId, ReadonlyArray<Issue.IssueId>>;
}
/** The host with this change request closing exactly these issues; none when the change request or one of the issues is not held. */
export const link: <H extends HeldClosing>(host: H, id: ChangeRequestId, issues: ReadonlyArray<Issue.IssueId>) => Option.Option<H>;
/** Every held change request of the repository the filter passes, with its links, or none. Host order is the map's. */
export const closingOf: (host: HeldClosing, repository: RepositoryPath, filter: ChangeRequest.Filter) => ReadonlyArray<Read.Closing>;
```

`MemoryHost.ts` gains: `Host.closing` (one field), `closing: HashMap.empty()` in `empty`, one `readsFrom` line
(`closingIssues: (repository, filter) => answering("closingIssues", (now) => closingOf(now, repository, filter))`),
and the control:

```ts
/** Sets what a held change request closes. It fails `BadHost` with `not held` when the change request, or one of the issues, is not held. */
export const closes = (
  host: Host,
  id: ChangeRequestId,
  issues: ReadonlyArray<Issue.IssueId>,
): Result.Result<Host, BadHost> =>
  Result.fromOption(link(host, id, issues), () => new BadHost({ reason: "not held" }));
```

A merge on the memory host does not close anything, and a closed issue keeps its link: GitHub's list says "may be
closed", and the memory host models the list, not the merge.

**Making room (slice 1).** `Access`, `GrantTrouble`, `withAccess`, `install`, `grantAs`, `failGrants`, `answerGrants`,
`give`, `handOut` and `revoke` move to `internal/memoryAccess.ts`, unchanged but for their signatures, which become
generic over `H extends { readonly access: Access }` so the file needs no import from `MemoryHost.ts`. `MemoryHost.ts`
re-exports them by name; `/memory`'s names stay exactly the same (Package law K3 proves it). `newSecret` and the
`grants` layer stay. About 110 lines leave the file; about 3 come back as re-exports.

### The laws suite: `kalfa/codehost/src/ClosingTest.ts` (new, exported through `/test`)

```ts
export interface ClosingSeed {
  readonly changeRequests: ReadonlyArray<ChangeRequest.ChangeRequest>;
  readonly issues: ReadonlyArray<Issue.IssueId>; // a memory runner files each with 3218's openIssue(id)
  readonly closes: ReadonlyArray<readonly [ChangeRequest.ChangeRequestId, ReadonlyArray<Issue.IssueId>]>;
}
export interface ClosingSubject<R> {
  readonly host: (seed: ClosingSeed, settings: Settings.Values) => Layer.Layer<CodeHost.CodeHost | R>;
  /** A person edits a description or a link: the change request now closes exactly these held issues. */
  readonly close: (id: ChangeRequest.ChangeRequestId, issues: ReadonlyArray<Issue.IssueId>) => Effect.Effect<void, never, R>;
  readonly fail: (name: "closingIssues", error: Option.Option<Errors.ReadError>) => Effect.Effect<void, never, R>;
}
export const CLOSING_LAWS = ["CI1", "CI2", "CI3", "CI4", "CI5", "CI6"] as const;
/** Runs CI1 to CI6 and adds their ids to the tally `lawsRun` reads. */
export const closingIssues: <R>(name: string, subject: ClosingSubject<R>, options: SuiteOptions) => void;
```

`CodeHostTest.ts` is 992 lines and 3218 adds up to 8. To add the one re-export line
(`export { CLOSING_LAWS, type ClosingSeed, type ClosingSubject, closingIssues } from "./ClosingTest.ts";`), the law
tally (`finished`, `recordLaw`, `lawsRun`, about 12 lines) moves to `internal/lawTally.ts`; `CodeHostTest.ts` imports
`recordLaw` and re-exports `lawsRun`. Net about -9 lines. `ClosingTest.ts` takes `recordLaw` from the same file, so
there is no import cycle.

### On GitHub: `kalfa/codehost/src/github/Closing.ts` (new, about 170 lines)

```ts
// The pull list again, with the one field this read needs on top of `Pull`. Same route text as ListPulls.
const ListPullNodes = GitHub.route("GET /repos/{owner}/{repo}/pulls", {
  successStatus: 200,
  query: { state: Schema.Literals(["open", "closed", "all"]), per_page: Schema.Int },
  success: Schema.Array(Schema.Struct({ ...Pull.fields, node_id: Schema.String })),
});

const References = Schema.Struct({
  pageInfo: Schema.Struct({ hasNextPage: Schema.Boolean, endCursor: Schema.NullOr(Schema.String) }),
  nodes: Schema.Array(Schema.Struct({ number: Schema.Int, repository: Schema.Struct({ id: Schema.String, nameWithOwner: Schema.String }) })),
});

export const ClosingIssues = GitHub.GraphQL.query("ClosingIssues", {
  document: `query ClosingIssues($ids: [ID!]!, $first: Int!) {
    nodes(ids: $ids) { __typename ... on PullRequest { id number repository { id }
      closingIssuesReferences(first: $first) { pageInfo { hasNextPage endCursor } nodes { number repository { id nameWithOwner } } } } } }`,
  variables: { ids: Schema.Array(Schema.String), first: Schema.Int },
  result: Schema.Struct({
    nodes: Schema.Array(Schema.Struct({
      __typename: Schema.Literal("PullRequest"), id: Schema.String, number: Schema.Int,
      repository: Schema.Struct({ id: Schema.String }), closingIssuesReferences: References,
    })),
  }),
});

export const ClosingIssuesAfter = GitHub.GraphQL.query("ClosingIssuesAfter", {
  document: `query ClosingIssuesAfter($id: ID!, $after: String!, $first: Int!) {
    node(id: $id) { __typename ... on PullRequest { id
      closingIssuesReferences(first: $first, after: $after) { pageInfo { hasNextPage endCursor } nodes { number repository { id nameWithOwner } } } } } }`,
  variables: { id: Schema.String, after: Schema.String, first: Schema.Int },
  result: Schema.Struct({ node: Schema.Struct({ __typename: Schema.Literal("PullRequest"), id: Schema.String, closingIssuesReferences: References }) }),
});

/** The read, as `Reads.closingIssues` wants it. `state` is `stateQuery(filter)`, passed in so this file imports nothing from CodeHostGitHub.ts. */
export const closingIssues: (
  repository: RepositoryPath, filter: ChangeRequest.Filter, most: Settings.Most, state: "open" | "closed" | "all",
) => Effect.Effect<ReadonlyArray<Read.Closing>, ReadError, GitHub.GitHub>;
```

Every `null` the schema does not allow fails decoding, which `readError` reads as `HostUnreadable`: one rule, held by
the schema. The steps of `closingIssues`:

1. `GitHub.pages(ListPullNodes, { state, per_page: 100 })`, each row through `Pull.ts`'s `changeRequest(repository,
   row)`, kept when `filter.matches`, stop at `most + 1` kept. Same as today's `list` without a head.
2. More than `most` kept: answer them with empty lists and send no GraphQL. The core fails `TooMany`.
3. Chunks of 100, one at a time: `ClosingIssues({ ids, first: 25 })`. Each answer node is matched to the asked row by
   `id`; a node of no asked id, an asked id with no node, or a node whose `number` is not the row's, is
   `HostUnreadable`. The order GitHub answers in does not matter.
4. A node whose references say `hasNextPage`: `ClosingIssuesAfter({ id, after: endCursor, first: 100 })` again until
   `hasNextPage` is false or more than `most` are read. `hasNextPage` with a `null` `endCursor` is `HostUnreadable`.
5. Each reference becomes an `IssueId`: the asked path when its `repository.id` is the pull request's
   `repository.id`, else `nameWithOwner` decoded as a `RepositoryPath` (`HostUnreadable` if it does not decode).

`CodeHostGitHub.ts` gains the read behind `guard(repository, ["read"])` (the `read` action already asks
`pull_requests: read` and `issues: read`, `Permissions.ts`), exports nothing new, and fixes `sendWith`:

```ts
// sketch: the grant's secret on GraphQL too, kept only when the service has GraphQL
const withSecret = <Q extends { readonly auth: GitHub.Auth }>(request: Q): Q =>
  request.auth._tag === "Login"
    ? { ...request, auth: GitHub.Auth.Token({ token: grant.secret }) }
    : request;
return {
  poll: github.poll,
  send: (request) => github.send(withSecret(request)),
  ...(github.sendGraphQL === undefined
    ? {}
    : { sendGraphQL: (request) => github.sendGraphQL!(withSecret(request)) }),
};
```

(The build writes the last line without `!`, by binding `sendGraphQL` first.) If the Effect language service flags
`GitHub.GraphQL` in codehost as an experimental API, `kalfa/codehost/tsconfig.json` gains the same
`allowedExperimentalApis: ["effect/graphql"]` override `kalfa/github` has, narrowed to `src/github/**/*.ts`.

### The schema check: `kalfa/codehost/src/github/Closing.document.test.ts` (new)

As `GitHubGraphQL.document.test.ts` does: `buildSchema` on the pinned SDL, `validate` each of the two documents with
no messages, one operation each with its own name and kind, and `getVariableValues` coerces what each declaration's
`variables` encodes. The SDL is read from `@kalfa/github`'s own folder, found through its `./package.json` export
(`createRequire(import.meta.url).resolve("@kalfa/github/package.json")`, then `fixtures/github.schema.graphql`), so no
export is added to `@kalfa/github` and no path climbs out of this package. `graphql` becomes a dev dependency of
`@kalfa/codehost`, at `16.15.0`, the version `@kalfa/github` pins (`pnpm-lock.yaml` changes for it).

## One value, traced

`most = 3`. Repository `acme/board`, filter `{ states: ["Open"] }`. GitHub holds: #7 Open, closing `acme/board#3` and
`Acme/Infra#3` (another repository, GitHub's spelling); #8 Draft, closing `acme/board#4`; #9 Open, closing none.
`acme/other#7`, Open, closes `acme/board#5`.

1. The adapter asks `GET /repos/acme/board/pulls?state=open&per_page=100`. GitHub answers #9, #8, #7 with node ids
   `PR_9`, `PR_8`, `PR_7`. Translated and filtered: #9, #7 (#8 is a draft). `acme/other#7` was never asked.
2. 2 is not past 3, so one GraphQL call: `ClosingIssues({ ids: ["PR_9", "PR_7"], first: 25 })`. GitHub answers `PR_7`
   first: repository `R_board`, references `[{3, {R_infra, "Acme/Infra"}}, {3, {R_board, "acme/board"}}]`, no next
   page; then `PR_9`, no references.
3. The adapter answers `[{ #9, [] }, { #7, [Acme/Infra#3, acme/board#3] }]`: `R_board` is #7's own repository, so that
   issue takes the asked path; `R_infra` is not, so GitHub's spelling.
4. The core: 2 change requests, both of `acme/board`, both Open, no number twice, neither list past 3. Span:
   `kalfa.codehost.read = closingIssues`, `kalfa.codehost.repository = acme/board`, `kalfa.codehost.count = 2`,
   `kalfa.codehost.issue.count = 2`.
5. The answer: `[ClosingIssues{ #7, [Acme/Infra#3, acme/board#3] }, ClosingIssues{ #9, [] }]`. `"Acme/Infra"` sorts
   before `"acme/board"`: exact text, upper case first.

With `most = 1`, step 1 keeps two and step 2 sends no GraphQL: `TooMany`. With #7 closing 30 issues, step 2 gives 25
and `hasNextPage`, and one `ClosingIssuesAfter({ id: "PR_7", after: <cursor>, first: 100 })` gives the other 5.

## Laws

Every law runs in CI and on the laptop: no signal, no `launchctl`, no Electron, no real GitHub. Seed 119120, 100 runs,
as the other codehost suites.

| Law | Kind         | File                              | Holds                                                                                                                                                                                                                    | Inputs                                                   | Plant (product code that turns it red)                                                                                                     |
| --- | ------------ | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| CV1 | test         | `Read.test.ts`                    | A stand-in adapter answering a change request of another repository, one the filter does not pass, or one number twice fails `HostUnreadable`.                                                                           | (a), (l)                                                 | the core skips `filter.matches` (l); the core skips the repeat check (l)                                                                   |
| CV2 | test         | `Read.test.ts`                    | `most + 1` change requests, or one with `most + 1` issues, fails `TooMany`; exactly `most` of each answers.                                                                                                              | (d)                                                      | the core counts only change requests (d); `>=` in place of `>` (d)                                                                         |
| CV3 | test         | `Read.test.ts`                    | Each list comes back sorted by path then number, with no id twice, whatever order the adapter gave; change requests by number.                                                                                           | (b), (c), (k)                                            | `ClosingIssues.of` keeps host order (k); repeats kept (b)                                                                                  |
| CV4 | type         | `Read.types.test.ts`              | `Read.closingIssues` is `Read<ReadonlyArray<ChangeRequest.ClosingIssues>>`; a `ChangeRequest` is not assignable to `ClosingIssues`, and `ClosingIssues` has no `title`, `source` or state.                               | n/a                                                      | `closingIssues` returns change requests with an extra field                                                                                |
| CI1 | test, shared | `ClosingTest.ts`                  | Exactly the held change requests of the asked repository that the filter passes come back, each once, by number, each with exactly the issues it was seeded with; one with none gives `[]`.                              | (a), (b), (f)                                            | memory `closingOf` ignores the repository (a); GitHub drops a change request with no references (f)                                        |
| CI2 | test, shared | `ClosingTest.ts`                  | An issue of another repository with the same number as one of the asked repository comes back with its own full `IssueId`; the two are never merged.                                                                     | (c)                                                      | GitHub stamps the asked path on every reference (c)                                                                                        |
| CI3 | test, shared | `ClosingTest.ts`                  | After `close` replaces, empties or adds links, the next read gives the new lists.                                                                                                                                        | (e)                                                      | memory `link` appends instead of replacing (e)                                                                                             |
| CI4 | test, shared | `ClosingTest.ts`                  | `most` from 1 to 4: `most + 1` matched change requests, or one closing `most + 1` issues, fails `TooMany`; exactly `most` answers.                                                                                       | (d)                                                      | GitHub's step 1 takes `most` rows, not `most + 1`: `most + 1` matched pass as a cut list                                                   |
| CI5 | test, shared | `ClosingTest.ts`                  | Each of `HostUnavailable`, `HostRefused`, `HostUnreadable` set on `closingIssues` fails the read with it; after none it answers.                                                                                         | `hostErrors`                                             | memory `closingIssues` ignores `failing`; GitHub's 503 read as an empty list                                                               |
| CI6 | test, shared | `ClosingTest.ts`                  | One `codehost.get` span with read, repository, `count` and `issue.count`; no title, account name or issue number on any span, attribute or event.                                                                        | (a), (b)                                                 | the core annotates the issue numbers                                                                                                       |
| MC1 | test         | `MemoryClosing.test.ts`           | `closes` on a change request not held, or naming an issue not held, fails `BadHost` `not held` and leaves the host as it was. Every `CLOSING_LAWS` id ran (`lawsRun`).                                                   | (a), (b)                                                 | `link` skips the issue check                                                                                                               |
| GC1 | test         | `github/Closing.document.test.ts` | Both documents validate against the pinned SDL with no messages, each holds one operation of its own name and kind, and each declaration's encoded variables coerce.                                                     | n/a (scenario: one fixed schema and two fixed documents) | `$first` declared `String!` (wrong type for `first: Int`); `nameWithOwner` asked on `Issue` in place of its `repository`; a misspelt field |
| GC2 | test         | `github/Closing.test.ts`          | Reference counts 0, 25, 26, 125, 126 (most 200): every reference comes back once; the follow-up sends the last `endCursor`; it stops asking once more than `most` are read.                                              | (g)                                                      | `hasNextPage` ignored (26 misses one); the first cursor sent each time (126 repeats a page); no stop past `most`                           |
| GC3 | test         | `github/Closing.test.ts`          | Matched counts 0, 1, 100, 101: GraphQL calls are `ceil(n / 100)`, each with at most 100 ids; 0 sends none; more than `most` matched sends none and fails `TooMany`.                                                      | (h), (d)                                                 | one GraphQL call per pull request; all ids in one call (101); GraphQL sent before the count check                                          |
| GC4 | test         | `github/Closing.test.ts`          | Each GraphQL wire form under (i) fails the read `HostUnreadable`; a 502 is `HostUnavailable`; a 401 is `HostRefused login`.                                                                                              | (i)                                                      | a null issue node skipped; a node of no asked id ignored; `hasNextPage` with a null cursor read as the end                                 |
| GC5 | test         | `github/Closing.test.ts`          | Asked in another letter case than GitHub's spelling: issues of the asked repository carry the asked path, others GitHub's `nameWithOwner`; answer node order does not matter.                                            | (j), (k)                                                 | `nameWithOwner` used for every issue (j); nodes matched by position, not id (k)                                                            |
| GC6 | test         | `github/Closing.test.ts`          | Under `granted` with a `read` grant both the REST pages and the GraphQL calls go with the grant's secret, and the shared suite passes; a grant without `read`, or an expired one, fails `HostRefused` and sends nothing. | (m)                                                      | today's `sendWith` (no `sendGraphQL`: the read fails `HostRefused login`); `sendGraphQL` forwarded with the service's own login            |
| K3  | test         | `Package.test.ts`                 | `/memory` gains exactly `closes`; `/test` gains exactly `CLOSING_LAWS` and `closingIssues`; nothing else moves.                                                                                                          | n/a (scenario)                                           | the access move drops a re-export; `recordLaw` exported from `/test`                                                                       |

CI4's plant, plainly: GitHub's step 1 using `Stream.take(most)` makes `most + 1` matched change requests pass as `most`.

The GitHub runner runs the shared suite twice, once under `layer` and once under `granted` with a `read` grant, each
with (k) on. A builder checks every `CLOSING_LAWS` id ran on both runners and on the memory runner.

## Generators

In `kalfa/codehost/src/Closing.test-support.ts` unless named. Change requests and filters reuse
`CodeHost.test-support.ts`'s draws (`scene`, `filtersFor`) where they fit.

- **(a)** Change requests of all four states in the asked repository and in a second one holding the same numbers;
  filters of every form (states, source, author). Passes the filter in the other repository, so it reaches the
  repository check.
- **(b)** Link lists: none, one, several; one issue closed by two change requests; one issue named twice in a seed
  list.
- **(c)** An issue of a second repository with the same number as one of the asked repository, both closed by one
  change request.
- **(d)** `most` drawn 1 to 4; exactly `most` and `most + 1` matched change requests; one change request closing
  exactly `most` and `most + 1` issues.
- **(e)** Edits between two reads: a list replaced, emptied, and grown.
- **(f)** GitHub fake only: a matched change request with no references, beside ones with some.
- **(g)** GitHub fake only (`github/Closing.test-support.ts`): one pull request with 0, 25, 26, 125 or 126 references;
  the fake honors `first` and `after`, its cursor the index as text.
- **(h)** GitHub fake only: 0, 1, 100 and 101 matched pull requests, with `most` 500.
- **(i)** GitHub fake only, the GraphQL answers: a `null` pull request node; a node of another `__typename`; a node of
  an id not asked; an asked id with no node; a node whose `number` is not the row's; `closingIssuesReferences: null`;
  a `null` issue node; `hasNextPage: true` with `endCursor: null`; a `nameWithOwner` that is no repository path; an
  `errors` envelope with `data`; a 502; a 401.
- **(j)** GitHub fake only: the asked path in another letter case than the fake's own spelling, with the repository id
  telling which references are the asked repository's.
- **(k)** Order: the stand-in adapter and the GitHub fake answer change requests, references and GraphQL nodes in
  reverse order.
- **(l)** Stand-in adapter only (`Read.test.ts`): an answer of another repository; one the filter does not pass; one
  number twice.
- **(m)** Grants: one with `read`; one with only `comment`; one expired.

## Files

| File                                                                                          | Change                                                                                                                      | Product lines expected |
| --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `kalfa/codehost/src/ChangeRequest.ts` (~200)                                                  | `ClosingIssues`                                                                                                             | +25                    |
| `kalfa/codehost/src/Read.ts` (~260 after 3218)                                                | `Name`, `Closing`, `Reads.closingIssues`, `Read.closingIssues`                                                              | +50                    |
| `kalfa/codehost/src/index.ts`                                                                 | `ChangeRequest`'s doc line                                                                                                  | 0 (one line changed)   |
| `kalfa/codehost/src/internal/memoryAccess.ts` (new)                                           | the access-grant controls, moved                                                                                            | +110 moved             |
| `kalfa/codehost/src/internal/memoryClosing.ts` (new)                                          | `link`, `closingOf`                                                                                                         | +45                    |
| `kalfa/codehost/src/MemoryHost.ts` (~998 after 3218)                                          | access move out, re-exports; `Host.closing`, `empty`, `readsFrom`, `closes`                                                 | about -95 net          |
| `kalfa/codehost/src/github/Closing.ts` (new)                                                  | `ListPullNodes`, two GraphQL operations, `closingIssues`                                                                    | +170                   |
| `kalfa/codehost/src/github/CodeHostGitHub.ts` (~650 after 3218)                               | the read, `sendWith`, the layer doc comment                                                                                 | +15                    |
| `kalfa/codehost/tsconfig.json`                                                                | only if the language service flags `GitHub.GraphQL`                                                                         | 0 (+5)                 |
| `kalfa/codehost/package.json`, `pnpm-lock.yaml`                                               | `graphql` `16.15.0` as a dev dependency                                                                                     | 0                      |
| `kalfa/codehost/src/internal/lawTally.ts` (new)                                               | `finished`, `recordLaw`, `lawsRun`, moved                                                                                   | 0 (+15 moved)          |
| `kalfa/codehost/src/CodeHostTest.ts` (~1,000 after 3218)                                      | tally import, one re-export line                                                                                            | 0 (about -9 net)       |
| `kalfa/codehost/src/ClosingTest.ts` (new)                                                     | CI1 to CI6, `closingIssues` runner                                                                                          | 0 (about +300)         |
| `kalfa/codehost/src/Closing.test-support.ts` (new)                                            | (a) to (e), (k), (l)                                                                                                        | 0 (about +170)         |
| `kalfa/codehost/src/MemoryClosing.test.ts` (new)                                              | runs CI1 to CI6, MC1                                                                                                        | 0 (about +60)          |
| `kalfa/codehost/src/Read.test.ts`, `Read.types.test.ts`                                       | CV1 to CV4                                                                                                                  | 0 (about +90)          |
| `kalfa/codehost/src/CodeHost.test-support.ts`, `CodeHost.types.test.ts`, `ContextMap.test.ts` | each hand-made `Reads` gains `closingIssues`                                                                                | 0 (about +8)           |
| `kalfa/codehost/src/Package.test.ts`                                                          | K3's `/memory` and `/test` names                                                                                            | 0 (+3)                 |
| `kalfa/codehost/src/github/Closing.test-support.ts` (new)                                     | the fake: cell, REST pages with `node_id`, `sendGraphQL`, (f) to (j), (m), a GraphQL recorder                               | 0 (about +220)         |
| `kalfa/codehost/src/github/Closing.test.ts` (new)                                             | runs CI1 to CI6 twice, GC2 to GC6                                                                                           | 0 (about +330)         |
| `kalfa/codehost/src/github/Closing.document.test.ts` (new)                                    | GC1                                                                                                                         | 0 (about +50)          |
| `kalfa/codehost/README.md`                                                                    | Read (`closingIssues`), memory host (`closes`), laws (`ClosingSubject`), On GitHub (REST then `nodes`, 25 then 100, grants) | 0 (about +40)          |
| `kalfa/codehost/GLOSSARY.md`                                                                  | the words below                                                                                                             | 0 (about +8)           |
| `.changeset/codehost-closing-issues.md` (new)                                                 | `"@kalfa/codehost": minor`, one paragraph                                                                                   | 0 (+6)                 |

About 330 new product lines and 125 moved. Every file stays under 1,000 lines; `MemoryHost.ts` ends near 905 and
`CodeHostTest.ts` near 991.

### Files 3218 also touches (merge 3218's commits in first)

`Read.ts` (the `Name` line, the `Reads` interface, new statics at the end: keep both sides), `MemoryHost.ts` (imports,
`Host` fields, `empty`, `readsFrom`, re-exports: keep both; 3218's `file`/`changeIssue` are outside the moved block),
`CodeHostTest.ts` (3218's `issueReads` export beside this one's line), `CodeHostGitHub.ts` (the `reads` object: two
reads from 3218, one here), `Package.test.ts` (K3 lists), `CodeHost.test-support.ts`, `CodeHost.types.test.ts`,
`ContextMap.test.ts`, `Read.test.ts`, `Read.types.test.ts`, `index.ts` (different lines), `README.md`, `GLOSSARY.md`.
Every conflict is two additions side by side. 3220 also touches `Read.ts`, `MemoryHost.ts` and `CodeHostTest.ts`; this
plan's edits there are the few lines listed above plus the two moves, which 3220 must not repeat.

## Size

1. **Make room.** `internal/memoryAccess.ts` and `internal/lawTally.ts`, the re-exports. Lands whole: every name and
   law stays as it was; K3 and the whole suite pass unchanged.
2. **The read, on both hosts, with its laws.** `ClosingIssues`, `Read.Closing`, `Reads.closingIssues`,
   `Read.closingIssues`, the hand-made `Reads` stand-ins, CV1 to CV4, `Closing.test-support.ts`,
   `internal/memoryClosing.ts`, `MemoryHost.ts`, `ClosingTest.ts`, `CodeHostTest.ts`, `MemoryClosing.test.ts`,
   `github/Closing.ts`, `CodeHostGitHub.ts` (with `sendWith`), the fake, `Closing.test.ts`,
   `Closing.document.test.ts`, `graphql`, K3. One slice: `Reads` grows a member, so the core, the memory host and the
   GitHub adapter compile only together.
3. **The docs.** README, glossary, Changesets note. Lands whole on top of 2.

About 5 agent hours, most in the GitHub fake and GC2 to GC4.

## Words

For `kalfa/codehost/GLOSSARY.md`, in 3218's `### Issues` section:

- **Closing issue**: An issue a change request closes when the host merges it: its description names the issue with a
  closing word, or a person linked the two on the host. It may sit in another repository. Only the host's own list
  counts; this package never reads a description for it. _Avoid_: linked issue, fixed issue, resolved issue, closing
  reference, development link

The **Read** entry's list gains "or the issues change requests close".

## What this plan cannot tell us

- Which nulls GitHub sends. An issue this login cannot see (a private repository the grant does not cover) may come
  back as a `null` node, with an `errors` entry, or not at all. The first two fail the read (`HostUnreadable`); the
  last gives a list without it. Only a live read can tell, and none is planned.
- Whether `closingIssuesReferences` still lists the issues after the merge closed them. If it empties on merge, a
  board reading merged change requests sees nothing; the read itself is still right.
- GitHub's real cap on `nodes(ids:)`. This plan sends at most 100, the same as `first`'s cap; the reference page read
  does not state one for `ids`.
- Real GraphQL cost: the numbers above follow GitHub's documented rule, not `rateLimit { cost }`.
- How many references a real pull request has. The 25-then-100 split assumes most close a few; it is a constant to
  change, not a design.

## Findings

- **`sendWith` drops `sendGraphQL`** (`kalfa/codehost/src/github/CodeHostGitHub.ts`, `sendWith`: it builds `{ poll,
  send }` only). Any GraphQL call under `granted` fails before it leaves: `graphql.ts`'s `work` refuses "the GitHub
  service does not support GraphQL" as `Undecodable` input, which `Client.ts` reads as `HostRefused login`. Latent
  until now, since no codehost read used GraphQL; fixed in this pull request because this read needs it (GC6).
- **A GraphQL `FORBIDDEN` or `NOT_FOUND` reads as `HostUnreadable`**, not `HostRefused` (`Client.ts`, `asRead`,
  `GraphQLErrors: () => new HostUnreadable(cause)`). REST's 403 and 404 are `HostRefused`. GitHub sends a permission
  problem on GraphQL as HTTP 200 with `errors[].type`. Not fixed here: it changes every GraphQL read's meaning and
  needs its own law.
- **3218's files table misses three files**: `CodeHost.test-support.ts` (`truthfulReads`, `lying`, `longReads`),
  `CodeHost.types.test.ts` and `ContextMap.test.ts` each build a whole `Read.Reads`, so 3218's two new members must be
  added there too or typecheck fails.
- **Decision 1797 says only `@kalfa/github` uses `effect/graphql`.** After this pull request `@kalfa/codehost/github`
  declares GraphQL operations too, as 1797's own rule asks. The sentence is out of date, not the rule.
- **Recorder helpers drop GraphQL.** `recorded` in `github/CodeHostGitHub.test-support.ts` and `pagesInOrder` in
  `github/Client.ts` build services with `send` and `poll` only, so a GraphQL call through them is refused. Not a bug
  today; the closing fake keeps its own recorder.

## Calls taken (mine, with how sure)

- REST pull list, then GraphQL `nodes(ids:)` by `node_id`, not a GraphQL listing of pull requests: 80%.
- Make room by moving the access-grant controls and the law tally to `internal/`; 3220 must not repeat it: 75%.
- Any null in the GraphQL answer fails `HostUnreadable`, the whole read: 70%.
- Each change request's issue list counts against `codehost.list.most`, `TooMany` past it: 80%.
- The adapter answers the whole change request with its list, so the core checks filter and repository: 90%.
- `ClosingIssues` lives in `ChangeRequest.ts`, sorted by exact path then number, repeats dropped: 85%.
- 25 references per pull request in the batch, 100 per follow-up page, follow-up per pull request: 80%.
- Same-repository issues carry the asked path, told by GitHub's repository id; others GitHub's spelling: 90%.
- Fix `sendWith` here (needed for GC6), leave the GraphQL error mapping as a finding: 85%.
- Read the pinned SDL through `@kalfa/github/package.json`'s location; add `graphql` as a codehost dev dependency: 85%.
- No paging in the read's type (unlike 3218's issues): a filter matching more than `most` is the caller's to narrow: 85%.

## Open questions

None for the owner. Lead may overrule:

- Access-control move here, or in 3220?
- Skip a null issue node instead of failing?
