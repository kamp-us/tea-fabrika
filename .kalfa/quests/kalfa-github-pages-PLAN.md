Approved by the lead agent, builds ticket 1946, GitHub: read a long list as pages; body 48721b2f28e8
Plancheck-Version: 3

# Plan: @kalfa/github, read a long list as pages (ticket 1946)

This is the kalfa packages (`kalfa/`), new work: not today's frozen version. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/1946, a build ticket of the protocol
https://github.com/kamp-us/tea-fabrika/issues/1753 (decision 1797 names `pages` as one of the client's three calls). Its
one blocker, https://github.com/kamp-us/tea-fabrika/issues/1944, is closed, and ticket 1945 landed the live Layer
(plan `.kalfa/quests/kalfa-github-token-PLAN.md`). Three open tickets wait on this one:
https://github.com/kamp-us/tea-fabrika/issues/1969, https://github.com/kamp-us/tea-fabrika/issues/2164 and
https://github.com/kamp-us/tea-fabrika/issues/2181.

It lands as one pull request that says `Closes #1946`. It adds `GitHub.pages`, the fake's `GitHubTest.pages`, and a
section of the README. The live Layer does not change: it already hands back every reply header, `link` included.

```ts
// The whole idea, a sketch. Nothing here was type-checked.
import * as GitHub from "@kalfa/github";
import * as GitHubTest from "@kalfa/github/test";
import { Effect, Schema, Stream } from "effect";

// A caller declares a list route as it declares any route. The page size is its own query key.
const ListBranches = GitHub.route("GET /repos/{owner}/{repo}/branches", {
  query: { per_page: Schema.Int },
  success: Schema.Array(Schema.Struct({ name: Schema.String })),
});

// Stream<ReadonlyArray<{ name: string }>, GitHubError | RateLimited, GitHub.GitHub>: one element per page.
const pages = GitHub.pages(ListBranches, {
  params: { owner: "octocat", repo: "Hello-World" },
  query: { per_page: 1 },
});

// A caller flattens, or takes only what it needs: no page is asked for until it is pulled.
const names = pages.pipe(
  Stream.flatMap(Stream.fromIterable),
  Stream.map((b) => b.name),
  Stream.runCollect,
);

// In a caller's test, the fake answers with several pages and writes GitHub's `link` header between them.
const layer = GitHubTest.layer([
  GitHubTest.pages(ListBranches, [
    [{ name: "master" }],
    [{ name: "octocat-patch-1" }],
    [{ name: "test" }],
  ]),
]);

// GitHub.pages(CreateIssue, ...) does not compile: only a GET with a declared answer can be read as pages.
```

## Doubts, at the top

The owner is away, so each call below is taken. One is under 80%:

1. **Each page sent makes a `github.call` span, a child of `github.pages`, 75%.** The ticket says "one child span per
   page sent" and does not name it. A page is one request, with the same three attributes a call has, so the same name
   keeps one span name per request GitHub saw, and a count of `github.call` spans is a count of requests. The doubt: a
   reader who counts calls by that name now counts pages too. The child also gets `kalfa.github.page`, its place in the
   list (1, 2, 3...), so the two can be told apart. What would settle it: the first caller's trace view. Changing the
   name later is one line and one law cell.

## What changes, in one paragraph

`call` is split in two, with no change to what it does: `prepare` checks and encodes the input into a `Request`, and
`read` sends it and reads the reply. `pages` prepares the first request once, then sends page after page with `read`.
After each page it reads the `link` header GitHub sent. When the header has a `rel="next"` link, the next request is the
same request with the query of that link in place of its own. When there is no header, or no next link, the stream ends.
A page that fails fails the stream, and so does a `link` header that cannot be read, a next link that points back to a
query already sent, and a route that is not a GET forced past the types. `GitHubTest.pages` answers a route with a list
of pages and writes GitHub's `link` header on each.

## Searched first

- `rg -il "pagina|next link|link header|Stream.paginate|pages"` over `.kalfa/decisions`, `.kalfa/glossary`,
  `.kalfa/patterns` and `.kalfa/runbooks`. One hit: `.kalfa/patterns/effect-reach-for-what-ships.md` names
  `Stream.paginate` as the way to read a paged read as a stream, used in
  `next/packages/libfabrika/src/ledger/internal/ledgerPages.ts`. Followed.
- Decision 1797 (`pages` is one of three calls, and paging sits behind it), decision 1807 (span names
  `<package>.<call>`, OpenTelemetry names first, `kalfa.<package>.*` only where none exists), decision 2039 (the types
  are `@octokit/openapi-types` 29.0.1). The protocol ticket's comments: `pages(op, input)` is
  `Stream<Success<Op>, GitHubError | RateLimited, GitHub | Services<Op>>`, one element per page. Ruling 7's settings list
  has no page setting.
- `.kalfa/glossary/GLOSSARY-MAP.md`: GitHub is not a context, so this package has no glossary.
- No note under `docs/` names paging or ticket 1946.

## What was read in the installed versions

- **Effect 4.1.3** (with the repo's patch). `Stream.paginate(s, f)` (`Stream.ts:1573`): `f` gives a batch and an
  `Option` of the next state, and the stream asks for the next step only when it is pulled. `Stream.withSpan`
  (`Stream.ts:18889`) wraps the stream's channel in a span, so an Effect run inside it is that span's child.
  `Stream.unwrap` and `Stream.die` exist.
- **`@octokit/openapi-types` 29.0.1.** `components["headers"]["link"]` is `string`, with GitHub's example
  `<https://api.github.com/resource?page=2>; rel="next", <https://api.github.com/resource?page=5>; rel="last"`. A list
  route's 200 often declares `headers: { Link: components["headers"]["link"] }`, but not reliably. A count made while
  planning over the 1,223 operations: 282 take `per_page`, 203 declare `Link`, 185 do both. So 97 routes that take
  `per_page` declare no `Link` (`orgs/list` and `activity/list-public-events` among them), and 18 declare `Link` with no
  `per_page`, some of them single reads (`enterprise-teams/get`, `projects/get-for-org`). The types cannot say which
  routes are lists, so `pages` does not try (Calls taken).
- **`kalfa/github` on main.** `GitHub.Reply.headers` holds lowercase names, so the header is `link`. The live Layer
  (`kalfa/github/src/GitHubLive.ts`) prepends `github.api-url` to `Request.path` and writes `Request.query` with
  `UrlParams`, so a page request needs no new field. `run` in `kalfa/github/src/GitHub.ts` is one `Effect.fn("github.call")`
  over encoding, sending and reading.

## What GitHub really sent (anonymous reads, 2026-11-28, from this laptop)

| Request                                                                                      | `link` header GitHub sent                                                                                                                                                                                                                                       |
| -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /repos/octocat/Hello-World/branches?per_page=1`                                         | `<https://api.github.com/repositories/1296269/branches?per_page=1&page=2>; rel="next", <https://api.github.com/repositories/1296269/branches?per_page=1&page=3>; rel="last"`                                                                                    |
| `GET /repos/octocat/Hello-World/issues?per_page=2&state=all&sort=created&page=2`             | `<https://api.github.com/repositories/1296269/issues?per_page=2&state=all&sort=created&page=3&after=Y3Vy...ZaU%3D>; rel="next", <https://api.github.com/repositories/1296269/issues?per_page=2&state=all&sort=created&page=1&before=Y3Vy...VsU%3D>; rel="prev"` |
| that next link's query sent on the route's own path, `/repos/octocat/Hello-World/issues?...` | the same issues (11806, 11805) as the link's own `/repositories/1296269/...` path gave, and its own next link with a new `after`                                                                                                                                |

Three facts come from this. The link's path is not the route's path: GitHub writes `/repositories/<id>/`. The link
echoes every query key the request sent (`per_page`, `state`, `sort`). And the issues list pages by cursor: the next
link carries `after`, the prev link `before`, and there is no `last`.

## How others do it

- **GitHub's docs** (fetched, https://docs.github.com/en/rest/using-the-rest-api/using-pagination-in-the-rest-api): the
  next page's URL is the one followed by `rel="next"`; `prev`, `first` and `last` are the others, and "in some cases,
  only a subset of these links are available". "If the endpoint does not support pagination, or if all results fit on
  a single page, the `link` header will be omitted." The query in the links "may differ between endpoints", and
  `per_page` "will automatically be included". An endpoint pages by `page`, by `before`/`after`, or by `since`. Most
  endpoints take at most 100 per page and lower a larger value to it.
- **RFC 8288**, the `Link` header (fetched, https://www.rfc-editor.org/rfc/rfc8288.html, section 3):
  `Link = #link-value`, `link-value = "<" URI-Reference ">" *( OWS ";" OWS link-param )`, and a param value is a token
  or a quoted string, both to be read. `rel` may hold several relation types split by spaces, compared without case. A
  second `rel` on one link is ignored.
- **Octokit's paginate plugin** (fetched, `octokit/plugin-paginate-rest.js`, `src/iterator.ts`): it reads
  `/<([^<>]+)>;\s*rel="next"/` and sends the next URL as it is, with the same method and headers; no next URL ends it.
  It also has two special cases: for a compare answer with `total_commits` and no link, it builds the next `page`
  itself, and it turns a 409 (an empty repository) into one empty page. Its regular expression misses a bare
  `rel=next` and a `rel="next last"`, which RFC 8288 allows.
- **Effect** gives the stream shape (`Stream.paginate`, read above), and the repo already uses it that way
  (`ledgerPages.ts`). Elm and Erlang/OTP have no HTTP paging of their own to follow; Elm's answer to a long read is a
  `Cmd` per page with the next state in the model, which is what `Stream.paginate`'s state is.

The plan follows GitHub and RFC 8288 for reading the header, and Effect for the stream. It parts from Octokit in two
places, each a call below: it sends the link's query on the route's own path, not the link's URL, and it reads the
whole header by the RFC, not by one regular expression.

## The shape

### `GitHub.ts`: `pages`, and `call` split in two

```ts
// A sketch. Names are code names; the build may move a line, not a rule.

/** What `pages` takes: a GET with a declared answer and no 2xx without a body. Anything else reads as a refusal. */
export type Pageable<Op extends AnyRoute> =
  Op extends Route<infer R, infer S extends Schema.Constraint, Schema.Constraint, Schema.Constraint, "json" | "text", "login" | "none">
    ? Check.Pageable<R, S>
    : never;

// The input check and encoding of `call`, as it is today, giving the Request it sends. No span of its own.
const prepare: (op: AnyRoute, given: CallInput, options?: { readonly token?: Redacted.Redacted<string> }) =>
  Effect.Effect<Request, GitHubError>;

// Sends a Request and reads the reply, as `call` does today: 2xx decoded, 4xx ClientError, 5xx ServerError, else
// Undecodable answer. It annotates `http.response.status_code` and gives the reply's headers beside the value.
const read: (op: AnyRoute, request: Request) =>
  Effect.Effect<{ readonly value: unknown; readonly headers: Reply["headers"] }, GitHubError | RateLimited, GitHub>;

// `call` is these two under `github.call`, exactly as before.
const run = Effect.fn("github.call")(function* (op, given, options) {
  yield* Effect.annotateCurrentSpan({ "http.request.method": op.method, "kalfa.github.operation": op.route });
  return (yield* read(op, yield* prepare(op, given, options))).value;
});

// One page: its own `github.call` span, with its place in the list.
const page = Effect.fn("github.call")(function* (op: AnyRoute, request: Request, number: number) {
  yield* Effect.annotateCurrentSpan({
    "http.request.method": op.method,
    "kalfa.github.operation": op.route,
    "kalfa.github.page": number,
  });
  return yield* read(op, request);
});

interface Step {
  readonly request: Request;
  readonly number: number;
  /** The query of every request sent so far, written by `wire.queryKey`: a next link to one of them is a loop. */
  readonly sent: ReadonlySet<string>;
}

const paged = (op: AnyRoute, given: CallInput) =>
  (op.method !== "GET"
    ? Stream.die(`${op.route} is not a GET, and pages would send it once per page`)
    : Stream.unwrap(
        Effect.map(prepare(op, given), (first) =>
          Stream.paginate<Step, unknown, GitHubError | RateLimited, GitHub>(
            { request: first, number: 1, sent: new Set([wire.queryKey(first.query)]) },
            (step) =>
              Effect.flatMap(page(op, step.request, step.number), ({ value, headers }) =>
                Effect.map(following(op, step, headers["link"]), (next) => [[value], next] as const),
              ),
          ),
        ),
      )
  ).pipe(
    Stream.withSpan("github.pages", {
      attributes: { "http.request.method": op.method, "kalfa.github.operation": op.route },
    }),
  );

// The next step, or none: the link's query replaces the request's query, and the path stays the route's own.
// A header that cannot be read, or a next query already sent, fails as Undecodable answer, naming no value.
const following: (op: AnyRoute, step: Step, link: string | undefined) => Effect.Effect<Option.Option<Step>, GitHubError>;

/**
 * Reads a long list as a Stream, one element per page, following GitHub's next link until the last page.
 * @category calls
 */
// SAFETY: as for `call`: `paged` reads the loose types every route has, and `Pageable` held the route to a GET.
export const pages = paged as <Op extends AnyRoute>(
  op: Op & Pageable<Op>,
  input: Input<Op>,
) => Stream.Stream<Success<Op>, GitHubError | RateLimited, GitHub | Services<Op>>;
```

### `internal/Check.ts`: which routes `pages` takes

```ts
// A sketch.
export type Pageable<R extends RouteName, S extends Schema.Constraint> = R extends `GET ${string}`
  ? [S] extends [never]
    ? Refused<"pages reads an answer, so the route must declare a success">
    : [Bodiless<R>] extends [never]
      ? unknown
      : Refused<"pages reads a body on every page, and this route has a 2xx with none">
  : Refused<"pages sends the same request once per page, so only a GET can be read as pages">;
```

### `internal/wire.ts`: reading the `link` header

```ts
// A sketch. Pure, as the rest of wire.ts is.

/**
 * The query of the `rel="next"` link of a `link` header, or none.
 * RFC 8288: each link is `<uri>` then `;`-separated params; a param value is a token or a quoted string; `rel` holds
 * space-separated types compared without case, and a second `rel` on one link is ignored. A comma inside `<...>` or
 * inside quotes splits nothing. A header that breaks this grammar, two next links, or a next URL that does not parse
 * is refused, with a message that names no part of the header.
 */
export const nextQuery: (link: string | undefined) => Result.Result<Option.Option<QueryRecord>, string>;
// The query of a next URL is read with `URL.searchParams`: one value per key is a text, a key given twice is a list.
// The URL's scheme, host and path are read and dropped.

/** One text per query, the same for the same keys and values in any order: the loop check compares these. */
export const queryKey: (query: QueryRecord) => string;
```

### `TestGitHub.ts`: a fake answer of several pages

```ts
// A sketch.
/**
 * A fake list: page k of `list` answers a request whose `page` query is k (no `page` is 1). Each page but the last
 * carries a `link` header with `rel="next"` and `rel="last"`, and each page after the first `rel="prev"` and
 * `rel="first"`, as GitHub writes them: `<https://api.github.com` + the request's path + `?` + its query with `page`
 * set>. A page past the end dies, naming the route and the page.
 */
export const pages: <Op extends GitHub.AnyRoute, const L extends readonly [Answered<Op>, ...Array<Answered<Op>>]>(
  op: Op & GitHub.Pageable<Op>,
  list: L & { readonly [K in keyof L]: Check.ExactFake<OperationRoute<Op>, L[K]> },
) => Answer;
```

A plain `GitHubTest.answer` on a list route still works with `pages`: it sends no `link`, so the stream is one page.

## One value traced: the branches of octocat/Hello-World, one per page

The caller runs
`GitHub.pages(ListBranches, { params: { owner: "octocat", repo: "Hello-World" }, query: { per_page: 1 } })` over the
live Layer, and runs the stream to its end. The branch names are the ones GitHub had on 2026-11-28.

1. `pages` sees a GET, opens the span `github.pages` with `http.request.method: GET` and
   `kalfa.github.operation: GET /repos/{owner}/{repo}/branches`.
2. `prepare` fills the path, `/repos/octocat/Hello-World/branches`, and encodes the query, `{ per_page: 1 }`. The first
   step's `sent` holds `per_page=1`.
3. Page 1: a `github.call` span, child of `github.pages`, with `kalfa.github.page: 1`. The live Layer sends
   `https://api.github.com/repos/octocat/Hello-World/branches?per_page=1`. GitHub answers 200 with
   `[{"name":"master",...}]` and the first `link` header in the table above. `read` decodes `[{ name: "master" }]`, and
   the span gets `http.response.status_code: 200`.
4. `nextQuery` reads two links, `next` and `last`, and gives the next one's query, `{ per_page: "1", page: "2" }`. The
   path `/repositories/1296269/branches` and the host are dropped. `per_page=1&page=2` is not in `sent`, so the next
   step's request is the same request with that query, and `sent` gains it.
5. The stream emits `[{ name: "master" }]`. It asks for page 2 only when the caller pulls again.
6. Page 2: a second `github.call` child, `kalfa.github.page: 2`, sent to
   `https://api.github.com/repos/octocat/Hello-World/branches?per_page=1&page=2`. It answers with the next branch and a
   header with `next` (page 3), `prev`, `first` and `last`. The stream emits the page and goes on.
7. Page 3: the last. Its header has only `prev` and `first`. `nextQuery` gives none, the stream emits the page and ends,
   and `github.pages` ends with three children.

Two ways it goes wrong:

- Page 2 answers 502. `read` fails with `GitHubError` whose reason is `ServerError { status: 502, mayHaveApplied: false }`.
  The caller has already been handed page 1; the stream fails with that error and never ends as if the list were done.
  `github.pages` ends failed, with two children.
- Page 2's header has a next link to `per_page=1` alone (a loop back to page 1). `nextQuery` reads it, but
  `queryKey` finds `per_page=1` in `sent`, so the stream fails with `Undecodable` answer: "GitHub's next link points
  back to a page this stream already read". Nothing is sent a third time.

## Generators

Every generator is an Effect `Arbitrary`, as 1944's and 1945's are, on 1944's seed. Each law applies to each drawn value
one made from it for every class, so every class is reached in every run (the pattern in
`kalfa/github/src/GitHub.test-support.ts`). They live in a new `kalfa/github/src/Pages.test-support.ts`. Pages are
check-run pages for `ListCheckRuns` (from `GitHub.test-support.ts`) and branch lists for a new `ListBranches`.

- **`pageLists`**: (a) a list of 2 to 6 pages, each a generated page of 0 to 5 items, answered through
  `GitHubTest.pages`, so the stream must follow `link` past the first page; (b) one page and no `link` header at all,
  answered through `GitHubTest.answer`.
- **`linkHeaders`** (a stand-in `GitHub` service answers each request with a generated header): (c) a `rel="next"`
  link among `prev`, `first` and `last` in any order, `rel` quoted and bare, in any letter case, `rel="next last"` and
  `rel="last next"`, a second `rel` after the first on one link, extra params such as `title="a, b"`, and spaces or none
  around `;` and `,`; (d) a next URL whose query holds `,`, `;`, `%3D`, `%26`, `+`, `%20`, letters past ASCII, an empty
  value, and a key given twice; (e) a header that is well formed and has no next link: the last page's `prev` and
  `first`, or a `last` alone.
- **`badLinks`**: (f) a header that breaks RFC 8288's grammar (no `<`, an unclosed `>`, a param with no name, text after
  the `>` that is no param), a next link whose URI does not parse as a URL, and two links each with `rel="next"`. Each
  is a header the stand-in sends on a 2xx whose body decodes, so it passes the status and answer checks first.
- **`moved`**: (g) a well-formed next link whose URL has another path than the route's (`/repositories/<id>/...`, a
  GitHub Enterprise Server `/api/v3` prefix, a made-up path), another host, and `http:`; (h) a next query that drops a
  key the request had (`before`, a filter) and adds one the request did not have (`after`, `page`).
- **`loops`**: (i) a next link whose query, keys in any order, equals the query of a request this stream already sent:
  the page itself, the first page, or one two pages back. Each passes every earlier check: the header is well formed,
  it has one next link, and its URL parses.
- **`failures`**: (j) at page k, for k from 2 to 6: a 4xx with GitHub's error body, a 5xx, a 2xx whose body the success
  Schema refuses, a 3xx, a 1xx, and the service failing with `RateLimited`.
- **`forced`**: (k) a route that is not a GET (each of `POST`, `PUT`, `PATCH`, `DELETE`, from `GitHub.test-support.ts`'s
  routes) handed to `pages` through a cast, so it passes the type check and reaches the method check.
- **`takes`**: (l) a list of m pages, 2 to 6, of which the caller takes n, 1 to m - 1, with `Stream.take`.
- **`markers`**: (m) a generated marker text in the next link's path, its query values and its extra params, and in
  fields of the page body the caller's Schema does not read.
- **`refusedInputs`**: (n) an input `prepare` refuses: a blank or `..` path value, a query value a URL cannot carry
  (through 1945's `LooseQuery` cast).
- **`pageSizes`**: (o) a `per_page` of 1 to 100 that the caller declares and gives; and a route declared with no
  `per_page`.

## Laws

Run caps: every property law runs 100 to 200 runs, all in memory. A stream of at most 6 pages over a stand-in costs
about what one of 1944's C laws costs, so each law here should stay well under 20 s on the laptop. The tests step
reports any law over 10 s and lowers its run count, never its classes.

No law here is host-only: none needs launchd, the Electron app, a real OS process, socket or signal. I2 reaches the real
GitHub over the network, so it is an `.integration.` law: the laptop refuses it by name, and it runs in a proof run the
lead starts and on main's full run. Every behavior is proven first on the fake or the stand-in service; I2 is the thin
check that GitHub really serves the link's query on the route's own path.

[secrets]: `pages` adds no new place a token could go. Every page is sent by the same `send` with the same `Request.auth`,
and 1945's H4 law already covers `send`'s outputs. G9 holds the new outputs (the pages span and each page's span) to no
URL and no value.

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Kind (lint, type or test?) | Generator                                                                                         | Plant                                                                                                                                                                                                                                                                                                                                                                                 | Where                                           |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| G1, every page, in order, then the end: for `pageLists`, `Stream.runCollect(GitHub.pages(op, input))` over the fake gives each page's decoded answer, one element per page, in the list's order, equal by `assert.deepStrictEqual` to `call`'s decoding of the same bodies; the stand-in saw one request per page; the stream ends with success. 200 runs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | test                       | Effect Arbitrary: pageLists                                                                       | stop after the first page: (a) gives one element, red; flatten the pages into items: (a)'s element count is the item count, red; fail when no `link` header came: (b) fails, red                                                                                                                                                                                                      | kalfa/github/src/Pages.test.ts                  |
| G2, reading the `link` header: for `linkHeaders`, the request after a page with a next link carries exactly that link's query, as `URL.searchParams` reads it (a key given twice is a list); a header with no next link ends the stream after its page. 200 runs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | test                       | Effect Arbitrary: linkHeaders                                                                     | read the first link as the next one: (c)'s `prev`-first order sends the prev query, red; compare `rel` with its case: (c)'s `rel="Next"` ends early, red; match `rel` as the whole text only: (c)'s `rel="next last"` ends early, red; split the header on every comma: (d)'s comma query and (c)'s `title="a, b"` break, red; treat any link as next: (e) asks for another page, red | kalfa/github/src/Pages.test.ts                  |
| G3, a header that cannot be read fails the stream: for `badLinks`, the stream gives every page before the bad header's own page, gives that page too, then fails with `GitHubError` whose reason is `Undecodable` with `side: "answer"` and a message that holds no part of the header; nothing more is sent. 200 runs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | test                       | Effect Arbitrary: badLinks                                                                        | treat an unreadable header as no next link: (f) ends with success, red; take the first of two next links: (f)'s two-next case goes on, red; write the header into the message: (f)'s marker shows, red                                                                                                                                                                                | kalfa/github/src/Pages.test.ts                  |
| G4, the path stays the route's: for `moved`, every request the stand-in saw has the first request's `route`, `method`, `path`, `params` and `auth`; its query is the link's query and nothing else. 200 runs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | test                       | Effect Arbitrary: moved                                                                           | send the link's path: (g)'s `/repositories/<id>` path reaches `Request.path`, red; lay the link's query over the request's instead of replacing it: (h)'s dropped `before` is still sent, red                                                                                                                                                                                         | kalfa/github/src/Pages.test.ts                  |
| G5, a loop fails, never spins: for `loops`, the stream fails with `Undecodable` answer naming the loop and no value, after exactly as many requests as distinct queries; the same query is never sent twice. 200 runs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | test                       | Effect Arbitrary: loops                                                                           | delete the repeat check: (i) sends the same query again (the law stops the stream at 20 requests and reads red), red; compare the query text as written, not by `queryKey`: (i)'s reordered keys loop, red                                                                                                                                                                            | kalfa/github/src/Pages.test.ts                  |
| G6, a page that fails fails the stream: for `failures`, the stream gives pages 1 to k - 1, then fails with exactly the error `call` gives for that reply (`RateLimited` as the service gave it); never a defect; it never ends with success. 200 runs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | test                       | Effect Arbitrary: failures                                                                        | catch a page's failure and end the stream: (j) ends with success, red; map every failure to `Undecodable`: (j)'s 4xx loses its `ClientError`, red; read the `link` header before the status: (j)'s 4xx with a next link goes on, red                                                                                                                                                  | kalfa/github/src/Pages.test.ts                  |
| G7, only a GET is read as pages: for `forced`, running the stream dies with a defect naming the route, and the stand-in saw no request. 100 runs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | test                       | Effect Arbitrary: forced                                                                          | delete the method check: (k)'s `POST` reaches the stand-in, red; check the method after the first page: (k) sends one request, red                                                                                                                                                                                                                                                    | kalfa/github/src/Pages.test.ts                  |
| G8, a page is asked for only when it is pulled: for `takes`, `Stream.take(n)` gives n elements and the stand-in saw exactly n requests. 200 runs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | test                       | Effect Arbitrary: takes                                                                           | read every page into an array, then stream it: (l) sees m requests, red; ask for the next page as soon as one arrives: (l) sees n + 1, red                                                                                                                                                                                                                                            | kalfa/github/src/Pages.test.ts                  |
| G9, the spans: under a recording tracer, for `pageLists` and `failures`, the stream ends one span named `github.pages` with `http.request.method` and `kalfa.github.operation`; each page sent ends one span named `github.call` whose parent is that span, with `http.request.method`, `kalfa.github.operation`, `http.response.status_code` and `kalfa.github.page` equal to its place in the list; a stream that failed at page k has k children and a failed `github.pages`; for `refusedInputs`, `github.pages` fails with no child and the stand-in saw nothing; for `markers`, the marker is in no span's name, attribute or event. 200 runs                                                                                                                                                                                          | test                       | Effect Arbitrary: pageLists                                                                       | name each page's span `github.page`: red; run each page outside `Stream.withSpan`, so it has no parent: (a) red; run `prepare` inside a page span: (n) has one child, red; annotate a page's span with the next link as `url.full`: (m)'s marker shows, red; put the page number in `kalfa.github.page` from 0: (a) red                                                               | kalfa/github/src/Pages.test.ts                  |
| G10, the page size is the caller's: for `pageSizes`, every request of the stream carries exactly the `per_page` the caller gave, as the link echoes it; on a route with no declared `per_page`, the first request carries none. 100 runs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | test                       | Effect Arbitrary: pageSizes                                                                       | set `per_page: 100` in `pages` when the caller gave none: (o)'s undeclared route sends one, red; overwrite the caller's `per_page` with 100: (o)'s 7 becomes 100, red                                                                                                                                                                                                                 | kalfa/github/src/Pages.test.ts                  |
| F4, the fake's pages: for `pageLists`, `GitHubTest.pages(op, list)` answers the request with `page` k (none is 1) with page k's JSON, status 200, and a `link` header with `rel="next"` and `rel="last"` on every page but the last and `rel="prev"` and `rel="first"` on every page after the first, each link `https://api.github.com` + the request's path + its query with `page` set; a request for page m + 1 dies naming the route and the page; `GitHub.pages` over it reads the whole list (G1)                                                                                                                                                                                                                                                                                                                                     | test                       | Effect Arbitrary: pageLists                                                                       | write a next link on the last page too: (a) asks for page m + 1 and dies, red; count pages from 0: (a)'s first element is page 2, red                                                                                                                                                                                                                                                 | kalfa/github/src/TestGitHub.test.ts             |
| H10, the live Layer sends the next page to GitHub's own address: over `GitHubLive.layer` and the stand-in `fetch` from `GitHubLive.test-support.ts`, with `github.api-url` as `https://api.github.com` and as a `/api/v3` address, the first reply carries GitHub's real branches `link` header (vector); the second request's URL is the address, then `/repos/octocat/Hello-World/branches`, then `?per_page=1&page=2`; it carries the same `authorization` as the first                                                                                                                                                                                                                                                                                                                                                                   | test                       | vector: the branches link header GitHub sent on 2026-11-28, in the table above                    | send to the link's URL: the second request goes to `/repositories/1296269/branches`, red; build the next URL from the link's origin: the `/api/v3` case loses its prefix, red                                                                                                                                                                                                         | kalfa/github/src/GitHubLive.test.ts             |
| I2, the real GitHub pages as the fake does: over the real `FetchHttpClient.layer`, anonymously (`auth: "none"`), `GitHub.pages` of `GET /repos/{owner}/{repo}/branches` on `octocat/Hello-World` with `per_page: 1`, run to its end, gives at least 2 pages, each of exactly one branch, with no name twice, and ends with success. It first asks `GET /rate_limit`, which GitHub does not count, and skips with I1's plain reason when fewer reads are left than the pages it reads plus one; a mid-run limit answer skips the same way. Any other failure fails                                                                                                                                                                                                                                                                            | test                       | vector: octocat/Hello-World's branches on api.github.com, as read on 2026-11-28 (3 branches then) | end the stream after the first page: the at-least-2 check is red; read the next link's `rel` as the last link's: the stream ends at page 1, red                                                                                                                                                                                                                                       | kalfa/github/src/GitHubLive.integration.test.ts |
| T20, the type of `pages`: `GitHub.pages(ListCheckRuns, input)` is exactly `Stream<{ check_runs: ReadonlyArray<...> }, GitHubError \| RateLimited, GitHub>`; its input is exactly `call`'s for the same route; a Schema that needs a service shows it in the requirements; it does not compile on a `POST`, `PUT`, `PATCH` or `DELETE` route, on a GET with no declared success, or on `CONTRIBUTORS`, a GET with a 204 beside its 200. The ways an `Op` can be typed, each its own line: a route made with no type args compiles; `GitHub.pages<typeof CreateIssue>(...)` with explicit type args does not; a union `cond ? ListCheckRuns : CreateIssue` does not, and a union of two GET routes with success compiles with the union of their answers; a widened `GitHub.AnyRoute` does not. G7 is the run-time guard for a cast past these | type                       | type                                                                                              | drop `Pageable` from the parameter: the `POST` line compiles, red; check only the method: the no-success line compiles, red; read `Pageable` on the union as a whole, not member by member: the mixed union compiles, red                                                                                                                                                             | kalfa/github/src/GitHub.types.test.ts           |
| T21, the type of the fake's pages: `GitHubTest.pages(ListCheckRuns, [page, page])` compiles; an empty list does not; a page with a key the description's answer lacks does not, at any depth; a `POST` route does not                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | type                       | type                                                                                              | type `list` as a plain array: the empty list compiles, red; drop `ExactFake` from the list: the unknown key compiles, red                                                                                                                                                                                                                                                             | kalfa/github/src/TestGitHub.types.test.ts       |

## What fact is lost if it is not recorded now

Nothing a log would keep: `pages` writes no record. Each page's span gets `kalfa.github.page` now, since a span that went
out without its place in the list cannot be given it later, and a trace of a long read is where a slow page shows.

## Files

| File                                            | Owner | Product lines expected | Change                                                                                                                                                                                                                                                      |
| ----------------------------------------------- | ----- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| kalfa/github/src/GitHub.ts                      | build | 85                     | `run` split into `prepare` and `read` with no change in behavior; `page`, `following`, `paged`; `Pageable` and `pages` with doc blocks                                                                                                                      |
| kalfa/github/src/internal/Check.ts              | build | 12                     | `Pageable`                                                                                                                                                                                                                                                  |
| kalfa/github/src/internal/wire.ts               | build | 55                     | `nextQuery` (the RFC 8288 reader) and `queryKey`                                                                                                                                                                                                            |
| kalfa/github/src/TestGitHub.ts                  | build | 45                     | `pages`, which picks the page by the `page` query and writes GitHub's `link` header                                                                                                                                                                         |
| kalfa/github/README.md                          | build | docs                   | a "Read a long list" section: `pages`, one element per page, the next link's query on the route's own path, what fails the stream, the spans, the page size as the caller's own `per_page`, no page cap (`Stream.take`); the fake's `pages`; I2's real read |
| kalfa/github/src/Pages.test-support.ts          | tests | tests                  | new: the generators above, `ListBranches`, a stand-in service that answers with generated `link` headers                                                                                                                                                    |
| kalfa/github/src/Pages.test.ts                  | tests | tests                  | new: G1 to G10                                                                                                                                                                                                                                              |
| kalfa/github/src/GitHub.test-support.ts         | tests | tests                  | read for `observed`, the recording tracer and the routes; widened only if a helper must be exported                                                                                                                                                         |
| kalfa/github/src/Octokit.test-support.ts        | tests | tests                  | the branches route text, `GET /repos/{owner}/{repo}/branches`                                                                                                                                                                                               |
| kalfa/github/src/TestGitHub.test.ts             | tests | tests                  | F4                                                                                                                                                                                                                                                          |
| kalfa/github/src/TestGitHub.types.test.ts       | tests | tests                  | T21                                                                                                                                                                                                                                                         |
| kalfa/github/src/GitHub.types.test.ts           | tests | tests                  | T20                                                                                                                                                                                                                                                         |
| kalfa/github/src/GitHubLive.test.ts             | tests | tests                  | H10                                                                                                                                                                                                                                                         |
| kalfa/github/src/GitHubLive.test-support.ts     | tests | tests                  | read for the stand-in `fetch`; widened only if H10 needs a reply with a `link` header                                                                                                                                                                       |
| kalfa/github/src/GitHubLive.integration.test.ts | tests | tests                  | I2, beside I1, with its own rate-limit check                                                                                                                                                                                                                |

No lint rule, layer row, dependency or lockfile change: `Stream` comes from the `effect` barrel the package already
imports.

## Existing tools

- `pages` in `kalfa/github/src/GitHub.ts`: searched Effect 4.1.3's `Stream` (`paginate`, `unfold`, `unwrap`,
  `withSpan`; `paginate` used, as the repo's pattern page and `ledgerPages.ts` do) and Octokit's
  `@octokit/plugin-paginate-rest` (not used: a second client, and the lint keeps every Octokit value import out).
- `wire.nextQuery` in `kalfa/github/src/internal/wire.ts`: searched Effect 4.1.3's `effect/http` (`Headers`,
  `UrlParams`, `HttpClientResponse`) for a `Link` header reader: none. Searched npm: `parse-link-header` and
  `http-link-header` read RFC 8288, but each is a new runtime dependency for a package that takes only `effect` and
  `@kalfa/config`, and the first ignores a space-separated `rel`. Octokit's one regular expression misses a bare
  `rel=next` and `rel="next last"`. So it is about 40 lines here, with the WHATWG `URL` the runtime already has.
- `wire.queryKey`: searched `UrlParams` (`UrlParams.fromInput` and `toString` keep the order given, so two orders give
  two texts): none fits as is; `queryKey` sorts the keys, then writes them with `UrlParams`.
- `GitHubTest.pages` in `kalfa/github/src/TestGitHub.ts`: searched the fake's own `answer` (reused for the reply shape
  and its types, `Answered` and `ExactFake`).
- `Check.Pageable`: searched `Check.ts`'s `Refused`, `Bodiless` and `SuccessStatus` (all used).

## Calls taken

- **The next request keeps the route's own path and takes only the link's query, 85%.** GitHub writes links to
  `/repositories/<id>/...`, not the route's path, and the live Layer sends `Request.path` under `github.api-url`. The
  real read above shows the link's query on the route's own path gives the same page, cursor pages too. The token then
  never goes to a URL GitHub wrote, so no origin check is needed, and the fake, the `Request` and the span stay as they
  are. The doubt: an endpoint whose next link needs its own path. None is known; I2 would show one on the real GitHub.
- **The link's query replaces the request's query, not laid over it, 85%.** The real cursor link carries `after` on next
  and `before` on prev; laid over a request that had `before`, both would be sent. GitHub's docs and the real reads say
  the link echoes `per_page` and every filter.
- **A `link` header that breaks RFC 8288, or holds two next links, fails the stream, 80%.** A header that cannot be read
  might hide a next link, and the ticket says a stream never ends as if the list were done. A well-formed link with no
  `rel` is skipped, since it cannot be a next link.
- **A next link back to a query already sent fails the stream, 85%.** Otherwise a GitHub bug would spin a stream that
  is run to its end. It costs one set of short texts per stream.
- **No page cap and no item cap, so no new setting, 80%.** The brief says any cap is a setting. There is none to make:
  the stream asks for a page only when pulled (G8), so a caller bounds a read with `Stream.take`, and the loop check
  ends a stream GitHub cannot end. A cap in the client would end a long list early and look like its end, which the
  ticket forbids. Is the page size a setting? No: the ticket says it is the caller's own `per_page`.
- **Only a GET with a declared answer and no 204 can be read as pages, typed and checked at run time, 85%.** A write
  sent once per page would repeat it, and the protocol's ruling 6 (ticket 1753) says a write is never retried. A route with no
  answer, or a body-less 2xx, gives pages with nothing to read. The types cannot say which GETs are lists (the 97 and
  18 counted above), so any such GET is taken, and a single read's stream is one page.
- **`pages` takes no `options.token`, 80%.** The protocol's sketch has `pages(op, input)` with none, and no caller asks
  for one. Adding it later is a widening that breaks no caller.
- **Each page's span is `github.call`, a child of `github.pages`, with `kalfa.github.page`, 75%.** At the top, item 1.
  `kalfa.github.page` is ours, since OpenTelemetry names no page attribute (decision 1807).
- **The fake picks a page by the `page` query and writes GitHub's own link form, 80%.** It is how GitHub's page-numbered
  lists answer, so a caller's test sees the header it will see live. A cursor list is faked by page numbers too, which
  `pages` cannot tell apart, since it never reads the query.
- **The fake's list must hold at least one page, 90%.** GitHub answers an empty list with one page of `[]`, never with
  no page; a list of none would be a fake that cannot happen.
- **`call` is split into `prepare` and `read`, with every C law of 1944 and 1945 unchanged, 90%.** `pages` must send a
  request it prepared once with a query `call` never built, and the split is the one place both pass through.
- **The laws go in a new `Pages.test.ts`, 80%.** `GitHub.test.ts` is 1,445 lines; the pages laws share its helpers
  through `GitHub.test-support.ts`, not its file.
- **No glossary, 90%.** The glossary map says GitHub is not a context. Every new name is GitHub's word, RFC 8288's, or a
  code name (New names).

## Validation

- Tests step: `Pages.test.ts`, `TestGitHub.test.ts` and `GitHubLive.test.ts` by path, one file at a time, red on the
  missing `pages`. The type laws T20 and T21 are read by the lead's end type check. The laptop refuses
  `GitHubLive.integration.test.ts`; nobody runs it there.
- Build step: the same files by path, green, then `pnpm format` and `pnpm lint`. The existing laws in `GitHub.test.ts`
  run by path too, since `run` is split.
- The lead runs `pnpm typecheck` once, and starts the proof run that carries I1 and I2 before the pull request merges.
  The pull request quotes what came back.

## Size

1. The one pull request, `GitHub.pages` and the fake's pages: 197 lines (`GitHub.ts` 85, `wire.ts` 55, `TestGitHub.ts`
   45, `Check.ts` 12), plus G1 to G10, F4, H10, I2, T20, T21 and the README.

About 4 agent hours, 75% sure. The doubt is the fake's list typing: `ExactFake` over each member of a const tuple may
need a second try to give a readable error. Budget, from 1944's and 1945's measured basis: mostly plain Effect code
with a little type work, about $10 a step; tests, build, review and one likely send-back.

Estimate: 4 steps, $40

## New names

- `pages`, `github.pages`: the protocol ticket's and this ticket's.
- `kalfa.github.page`: a span attribute, `kalfa.github.*` by decision 1807.
- `Pageable`, `prepare`, `read`, `following`, `nextQuery`, `queryKey`, `GitHubTest.pages`: code names inside the
  package, not domain words.
- `link`, `rel`, `next`, `prev`, `first`, `last`: RFC 8288's and GitHub's words. `per_page`, `page`, `before`, `after`:
  GitHub's query keys.

No new domain word, so no glossary entry.

## Records

- No `GLOSSARY.md` (above), no pattern doc and no decision. Each call above is cheap to change before callers exist.
- The README records how `pages` follows a list, what fails it, its spans, why there is no cap, and I2's result.
- This plan keeps the count of list routes that declare a `link` header and those that do not, read from 29.0.1, so a
  later plan that wants to type list routes need not count again.

## What this cannot tell us

- Whether some endpoint needs its next link's own path. The two read above do not; I2 checks one list on the real
  GitHub, not all of them.
- How the compare endpoint pages: Octokit builds its next `page` from `total_commits` because GitHub sends no link
  there. `pages` reads one page of it and ends. No first caller reads a compare as pages; Code hosting's compare is one
  `call`.
- What an empty repository gives: Octokit turns GitHub's 409 into an empty page. Here it fails the stream as a
  `ClientError` 409, as `call` does. A caller that lists an empty repository's commits sees that.
- How `since`-paged endpoints write their links. GitHub's docs name `since` as a third way; none was read.
- Whether a list GitHub caps (search stops at 1,000 results) ends cleanly: GitHub's docs say the links stop, and nothing
  here read it.
- How rate limits and `reads-at-once` (ticket 1951 and later) will space the pages of one stream. Pages here go one
  after another, as the next link allows nothing else.
- Nothing was type-checked while planning.

## Open questions

None.

Every choice above is decided by a note or taken as a call. The one call under 80% is at the top, for the lead.

## Findings

None outside the ticket.
