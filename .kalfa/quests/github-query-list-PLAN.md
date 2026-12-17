# Plan: @kalfa/github sends a query list as a list (ticket 2749)

This is the kalfa packages (`kalfa/`), today's tooling. It is not `next/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2749, found while settling the doubt
https://github.com/kamp-us/tea-fabrika/issues/2432. Branch `fabrikalfa/github-query-list`. The pull request says
`Closes #2749`. One pull request, two slices. Everything stays inside `kalfa/github`, and no export of `@kalfa/github`
changes its type: `kalfa/codehost` (the other lane) sends no query list today (`kalfa/codehost/src/github/Routes.ts:51`
declares only `state` and `per_page`).

**Said plainly first.** Today a list in a query goes out as its key repeated: `exclude=a&exclude=b`. GitHub keeps only
the last one. After this ticket a list goes out as its key with `[]` after it, repeated: `exclude[]=a&exclude[]=b`
(written `exclude%5B%5D=a&exclude%5B%5D=b` on the wire, as `URLSearchParams` writes it). That is the form GitHub's own
description file writes in its examples. An empty list still sends nothing. A next link that carries such a key is read
back as the same list, so a paged list query is sent the same way on page 2. A new integration law makes one real,
anonymous call in CI that proves GitHub reads the new form as a list and the old form as one value.

```ts
// The whole idea, a sketch. internal/wire.ts.
/** The query as the URL writes it: one pair per value, a list's key with `[]` after it. An empty list writes nothing. */
export const queryPairs = (query: QueryRecord): ReadonlyArray<readonly [string, string]> =>
  Object.entries(query).flatMap(([key, value]) =>
    Array.isArray(value)
      ? value.map((each) => [`${key}[]`, String(each)] as const)
      : [[key, String(value)] as const],
  );

// GitHubLive.ts, the one line that changes:
//   urlParams: UrlParams.fromInput(request.query),          // before: exclude=a&exclude=b
//   urlParams: UrlParams.make(wire.queryPairs(request.query)), // after:  exclude%5B%5D=a&exclude%5B%5D=b
```

## Doubts, read first

- **A next link's `k[]` key is read back as the list `k`, 75%.** This is slice 2, and the ticket does not name it. Why it
  is in: GitHub's next link echoes every query key the request sent (the real run in
  `.kalfa/quests/kalfa-github-pages-PLAN.md`, "The link echoes every query key the request sent"). Once we send
  `exclude[]=a&exclude[]=b`, a next link very likely holds `exclude%5B%5D=a&exclude%5B%5D=b`. Today `wire.nextQuery` reads
  that as the key `exclude[]` with a list, and slice 1 would then send `exclude[][]=a&exclude[][]=b`: a list of lists to a
  Rack-style reader. The 25% doubt is only whether GitHub writes its links that way; the change is right either way, since a
  link without `[]` keys reads as it does today. Cost of cutting it: page 2 of any paged list query goes out wrong. The
  lead may still cut it to its own ticket; slice 1 lands whole without it.
- **The real call is anonymous, on `GET /advisories`, not an org admin's call on `GET /orgs/{org}/migrations`, 80%.** The
  ticket asks for the admin call. `GET /advisories` takes a list (`cwes`), needs no token, and GitHub documents both list
  forms for it word for word. It runs in CI like I1 and I2, so it needs no person and no admin token. Query strings are
  read by the same layer before any route sees them, so what holds for `cwes` holds for `exclude`. What it cannot prove:
  that the migrations route itself takes `exclude[]` (a route could check its own input in its own way). The admin call is
  left as an owner step below, optional.

## What changes, in one paragraph

`wire.ts` gets `queryPairs`, the one place a query becomes URL pairs. `GitHubLive.ts` builds its `urlParams` from it in
place of `UrlParams.fromInput`. `wire.nextQuery` reads a key ending in `[]` as a list under the key without it. The
stand-in's `queryString` in `GitHubLive.test-support.ts` writes the new form, law H1 says it, and H1 gets a fixed vector
copied from GitHub's description text. A new law G11 covers the next link. A new integration law I3 makes the real call.
`kalfa/github/README.md` says the new form in two places.

## Searched first

- `rg -il "query string|query list|urlparams|repeated key|\[\]="` and `rg -il "kalfa/github|@kalfa/github"` over
  `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks`, `.kalfa/research`. Hits read:
  - `.kalfa/decisions/0092-kalfa-github-checks-its-routes-against-octokits-types-and-sends-their-date.md`: routes are
    checked against `@octokit/openapi-types` 29.0.1, and the client sends `2022-11-28`. Followed: the new route in I3 is
    checked the same way, and its key `cwes` is in 29.0.1.
  - `.kalfa/decisions/0050-a-vendor-client-is-its-own-package.md` and `0058-a-vendor-client-names-no-operation.md`: the
    client names no operation. Followed: `GET /advisories` is declared only inside the integration law.
  - `.kalfa/glossary/GLOSSARY-MAP.md` lines 92-95: GitHub is not a context, so this ticket adds no glossary word.
  - `.kalfa/patterns/effect-errors-keep-their-cause.md`: no bearing; no error changes here.
- The plans this code came from: `.kalfa/quests/kalfa-github-token-PLAN.md` (H1, the stand-in) and
  `.kalfa/quests/kalfa-github-pages-PLAN.md` (`nextQuery`, G2, and the real run on GitHub's link echo).
- The first comment on https://github.com/kamp-us/tea-fabrika/issues/2432: the runs already made, read in whole below.

## What was read in the installed versions

- **Effect 4.1.3** (`pnpm-lock.yaml`), `kalfa/github/node_modules/effect/src/http/UrlParams.ts`. `fromInput` (lines
  180-219) writes each item of an array as its own pair under the bare key ("arrays produce repeated parameters"), and a
  nested record as `a[b]`. It has no option for `a[]`. `make` (line 161) takes
  `ReadonlyArray<readonly [string, string | Redacted]>` as given. `Url.make` (`effect/src/http/Url.ts`, about line 53)
  writes each pair with `url.searchParams.append`, so `cwes[]` goes out as `cwes%5B%5D` (checked with Node:
  `new URL("https://x/a")` plus `searchParams.append("cwes[]", "79")` gives `https://x/a?cwes%5B%5D=79`). So the fix is
  `UrlParams.make` over our own pairs. No helper in Effect or in the repo writes the `[]` form; `qs` would, but it is not
  installed in this package and one `flatMap` does the job.
- **`@octokit/endpoint` 11.0.6** (`pnpm-lock.yaml`), `dist-src/parse.js` and `dist-src/util/add-query-parameters.js`. For a
  GET, every leftover parameter goes through `addQueryParameters`, which writes `${name}=${encodeURIComponent(value)}`. An
  array turns into text by `String`, so `exclude: ["a", "b"]` goes out as `exclude=a%2Cb`: one key, comma-joined.
- **`@octokit/openapi-types` 29.0.1**, `types.d.ts`. Line 92277 (`cwes` on `GET /advisories`):
  ``Example: `cwes=79,284,22` or `cwes[]=79&cwes[]=284&cwes[]=22` ``. Line 92286 (`affects`) the same. Lines 109444,
  109524, 109716, 135601, 135678, 135779 (`fields` on the projects routes):
  ``Example: `fields[]=123&fields[]=456&fields[]=789` or `fields=123,456,789` ``. Line 91911:
  `"personal-access-token-owner"?: string[]`. No query key in the file ends in `[]`, so no caller can declare one: the
  types refuse an unknown key (`internal/Check.ts:182`).
- **`kalfa/github` on main.** `GitHubLive.ts:84` writes `UrlParams.fromInput(request.query)`.
  `GitHubLive.test-support.ts:172-183` (`queryString`) copies that belief, and H1 (`GitHubLive.test.ts:276-373`) checks the
  URL against it. `wire.nextQuery` (`internal/wire.ts:339-374`) groups a key given twice into a list and keeps the key as
  written. `wire.queryKey` (`internal/wire.ts:378`) is the loop check's text; it does not change. `TestGitHub.ts` writes
  its fake's link from `Request.query` and never sees the wire, so it does not change.

## The form, and how sure

**The form:** a list is its key with `[]` after it, once per item, in order: `exclude[]=a&exclude[]=b`. A value of one item
is `exclude[]=a`. An empty list writes nothing. Keys and values are encoded as `URLSearchParams` writes them, so the
brackets go out as `%5B%5D`. **How sure: 85%** that GitHub reads this as a list on every array route, and 95% on
`GET /advisories`, where it is documented word for word. I3 turns the second number into a fact in CI.

The sources, each read for this plan:

1. **GitHub's description file**, `descriptions/api.github.com/api.github.com.2022-11-28.json` on `main` of
   https://github.com/github/rest-api-description (fetched 2026-11-30, OpenAPI 3.0.3, `info.version` 1.1.4,
   https://raw.githubusercontent.com/github/rest-api-description/main/descriptions/api.github.com/api.github.com.2022-11-28.json).
   - 11 query parameters are `type: array`: `exclude` (three migrations routes), `owner` and `token_id` (two token routes
     each), `sort` (three insights routes), `creator_id` (`GET /agents/repos/{owner}/{repo}/tasks`). 11 more are
     `oneOf: [string, array]`: `cwes` and `affects` (`GET /advisories`), `has` (three Dependabot alert routes), `fields`
     (six projects routes). **None sets `style` or `explode`.**
   - Its examples name two forms, never the bare repeat: `cwes=79,284,22` or `cwes[]=79&cwes[]=284&cwes[]=22`; the same
     for `affects` and `fields`. The token routes' schemas give `"example": "owner[]=octocat1,owner[]=octocat2"` and
     `"token_id[]=1,token_id[]=2"`: the `[]` key, with a comma where `&` belongs (a slip in the example, so not pinned).
2. **The OpenAPI 3.0.3 spec**, https://spec.openapis.org/oas/v3.0.3#parameter-object (read from
   https://raw.githubusercontent.com/OAI/OpenAPI-Specification/main/versions/3.0.3.md): with no `style`, a query
   parameter is `form`, and with `form` the default `explode` is `true`, which writes `color=blue&color=black&color=brown`.
   So by the letter of the spec, GitHub's file says "bare key repeated". The file's own examples and GitHub's real answers
   say otherwise: the file leaves the defaults unset without meaning them. This is why the spec default is not taken.
3. **GitHub's real answers**, the runs in the first comment on https://github.com/kamp-us/tea-fabrika/issues/2432
   (read-only, `repos/kamp-us/tea-fabrika/issues`): `state=open&state=closed` gives closed, `per_page=2&per_page=5` gives
   5, so a bare key given twice keeps the last value. `state[]=closed` is refused with 422 and
   `"value":["closed"]`: GitHub built a list from the `[]` key (refused only because `state` takes one value). This is how
   Rack, the Ruby web layer, reads a query.
4. **Octokit** (above): one key, comma-joined, `exclude=a%2Cb`. GitHub documents that form for `cwes`, `affects` and
   `fields`, but no source says the plain-array routes (`exclude`, `owner`) split on commas. It also cannot carry a value
   that holds a comma. So it is the third choice.
5. **GitHub's REST docs pages** for these routes (https://docs.github.com/en/rest/security-advisories/global-advisories,
   https://docs.github.com/en/rest/orgs/personal-access-tokens, https://docs.github.com/en/rest/migrations/orgs): not read.
   This session's network refuses `docs.github.com`. Those pages are built from the same description file, so they are not
   a new source.

**Why `[]` and not the comma form:** it is the one form GitHub's file documents on both the plain-array routes (token
examples) and the either-or routes (`cwes`, `affects`, `fields`). Rack builds a list from it (source 3). It keeps a value
with a comma whole. The comma form is documented only on the either-or routes, and it splits a value that holds a comma.

**What a real call could still change:** if a plain-array route such as migrations' `exclude` takes the comma form and
refuses `exclude[]`, this is wrong for that route. Nothing read suggests it. The owner step at the end settles it.

## How others do it

- **Rack and Rails** (the layer GitHub's API answers from, as source 3 shows): `a[]=1&a[]=2` is a list, a bare key twice
  keeps the last. `Hash#to_query` writes a list the same way, `a%5B%5D=1&a%5B%5D=2`. This is why a next link most likely
  carries `k%5B%5D`.
- **`qs`**, the npm query writer Express reads with: its default `arrayFormat: "indices"` writes `a[0]=1`; its `brackets`
  option writes `a[]=1&a[]=2`, which is the form for Rails servers.
- **Octokit** (above): comma-joined, one key.
- **OpenAPI tools** that follow the spec's defaults write the bare repeat, which GitHub reads as one value. The description
  leaves this to the reader, so a client must pick, and each picked differently.

## The shape

No public type changes. `GitHub.QueryValue`, `GitHub.Request` and `GitHub.Reply` stay as they are. Two internal functions:

```ts
// internal/wire.ts, new.
/**
 * The query as the URL writes it: one pair per value, in key order as given, a list's key with `[]` after it, once per item,
 * as GitHub's description writes a list (`cwes[]=79&cwes[]=284&cwes[]=22`). A bare key given twice is read by GitHub as its
 * last value only (the runs on ticket 2432). An empty list writes nothing.
 */
export const queryPairs: (query: QueryRecord) => ReadonlyArray<readonly [string, string]>;

// internal/wire.ts, nextQuery changes one rule (sketch of the grouping step):
//   a key that ends in `[]` is the list under the key without it, however many values it has, even one;
//   a bare key given once is a text and given twice a list, as today;
//   a bare key and its `[]` form in one link make one list, their values in the order the link gives them.
for (const [written, value] of parsed.searchParams) {
  const list = written.endsWith("[]");
  const key = list ? written.slice(0, -2) : written;
  // group under `key`; remember that `key` was written as a list
}
```

Calls, each one line, by the note named:

- `queryPairs` lives in `internal/wire.ts`, beside `queryValues` and `nextQuery`, because the wire's text belongs there
  (the pages plan put `nextQuery` and `queryKey` there). It is not exported from the package.
- The key with `[]` is written by us, not by `UrlParams.fromInput`'s nested record (`{ exclude: { "": "a" } }` would write
  `exclude[]` but is a trick that hides the rule).
- A caller cannot declare a key that ends in `[]`: 29.0.1 has none, and the types refuse a key the route lacks. So
  `queryPairs` never writes `k[][]`, and the invalid state cannot be written.

## One value traced

A caller reads an org's migrations without the repository lists, two pages of them.

1. `GitHub.pages(ListMigrations, { params: { org: "o" }, query: { exclude: ["repositories"], per_page: 1 } })`.
2. `call` encodes the query: `Request.query` is `{ exclude: ["repositories"], per_page: 1 }` (unchanged by this ticket).
3. `GitHubLive.send`: `wire.queryPairs` gives `[["exclude[]", "repositories"], ["per_page", "1"]]`; `UrlParams.make` takes
   them; `Url.make` appends each. The URL is
   `https://api.github.com/orgs/o/migrations?exclude%5B%5D=repositories&per_page=1`. Today it is `exclude=repositories`.
4. GitHub reads `exclude` as `["repositories"]` and answers page 1 with
   `link: <https://api.github.com/organizations/9/migrations?exclude%5B%5D=repositories&per_page=1&page=2>; rel="next"`.
5. `wire.nextQuery` reads `exclude[]` as the list `exclude`: `{ exclude: ["repositories"], per_page: "1", page: "2" }`.
   Today it is `{ "exclude[]": "repositories", ... }`, and with slice 1 alone a link of two values would go out as
   `exclude[][]=...`.
6. Page 2 goes out as `/orgs/o/migrations?exclude%5B%5D=repositories&per_page=1&page=2`, the same form as page 1.

## Generators

- **(o) query lists** (exists in `GitHubLive.test-support.ts:150-170`, unchanged): no query; an empty list; a list of one;
  a list of many with a repeat; a list of mixed texts, numbers and booleans; an empty list beside a text. Each passes the
  checks before the list rule (encoding of (n)) and reaches it. Named in H1's plants.
- **(n) texts with URL marks** (exists, unchanged): keys and values holding `& = + # % ? / é 😀`. A list of (n) texts in
  (o) checks that the `[]` goes on the key before encoding, not after.
- **(r) list keys in a next link** (new, `Pages.test-support.ts`), each beside `per_page` and `page` so it passes G2's
  reading of the header and reaches the new rule: `x[]` twice (drawn words with URL marks, written as GitHub writes them,
  `x%5B%5D=`); `x[]` once; `x%5B%5D` and `x[]` (the brackets raw and encoded, which `URLSearchParams` reads alike); a bare
  `x` then `x[]` in one link; a key whose name holds `[]` inside (`a[]b=1`, which stays a text under `a[]b`). Named in G11's
  plants.

## Laws

| Law                                            | Kind                                                                                 | Inputs                                                    | Says                                                                                                                                                                                                                                                             | Plant (the wrong rule that turns it red)                                                                                                                                                                                                                                                                                                |
| ---------------------------------------------- | ------------------------------------------------------------------------------------ | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| H1, what a request carries (changed)           | test, `GitHubLive.test.ts`                                                           | generated, (n) (o), as today                              | the query is as `URLSearchParams` writes it, **a list as its key with `[]`, once per item; an empty list writes nothing**; the rest of H1 as today                                                                                                               | go back to `UrlParams.fromInput` ((o)'s lists show `exclude=`); write `[]` only for two items or more ((o)'s list of one); write `exclude[]=` for an empty list ((o)'s empty list); join a list with commas ((o)); put `[]` after encoding as `%5B%5D` written by hand on the key text, which double-encodes ((n)'s marks show `%255B`) |
| H1 vector (new, inside H1's `describe`)        | test, `GitHubLive.test.ts`                                                           | fixed vector, no generated input: it is GitHub's own text | `{ cwes: ["79", "284", "22"] }` goes out with a query that, read with `decodeURIComponent`, is exactly `cwes[]=79&cwes[]=284&cwes[]=22`, the example in GitHub's description (`@octokit/openapi-types` 29.0.1, `types.d.ts:92277`); the comment names the source | go back to `UrlParams.fromInput` (`cwes=79&cwes=284&cwes=22`); change `queryPairs` and `queryString` together to `cwes[0]=79` (H1 stays green, this goes red)                                                                                                                                                                           |
| G11, a list key in a next link (new)           | test, `Pages.test.ts`                                                                | generated, (r)                                            | the request after a page whose next link holds `x[]` carries the list `x`, every value in the link's order, even one; a bare `x` with an `x[]` is one list; a key with `[]` inside is a text under its whole name; G2's cases read as before                     | keep `nextQuery` as on main ((r)'s `x[]` twice stays under `x[]`); strip `[]` but keep one value as a text ((r)'s `x[]` once); let the `[]` values replace the bare ones ((r)'s mixed case loses `x`'s bare value); strip `[]` anywhere in the key ((r)'s `a[]b`)                                                                       |
| I3, the real GitHub reads `[]` as a list (new) | integration test, `GitHubLive.integration.test.ts`, anonymous, CI only               | real data, no generated input: the answer is GitHub's     | below                                                                                                                                                                                                                                                            | go back to `UrlParams.fromInput`: GitHub keeps the last value, so the list's first advisory is the older one and the law is red                                                                                                                                                                                                         |
| Public types unchanged                         | type, existing `GitHub.types.test.ts`, `TestGitHub.types.test.ts`, `Package.test.ts` | as they are                                               | every export's type and the export map stay as on main                                                                                                                                                                                                           | widen `QueryValue` or export `queryPairs` (the export-map law in `Package.test.ts` is red)                                                                                                                                                                                                                                              |

**I3 in steps.** It runs beside I1 and I2, anonymous, with their skip on a used-up limit. It declares
`GET /advisories` with `auth: "none"`, query `{ cwes: Schema.Array(Schema.String), per_page: Schema.Int, sort: ... }`
and a success of `ghsa_id`, `published_at` and `cwes[].cwe_id` (each advisory is GitHub-reviewed, sorted by
`published`, newest first, the defaults the description gives).

1. `GET /rate_limit`; skip under 3 left.
2. Read the newest advisory for `cwes: ["79"]` and the newest for `cwes: ["89"]`, one each (`per_page: 1`). Call the newer
   one N and its CWE `n`, the older one O and its CWE `o`. If the two have the same `published_at`, or one advisory is in
   both lists, skip with that reason (the law could not tell the forms apart).
3. Read `cwes: [n, o]`, `per_page: 2`, through `GitHub.call` and the live Layer, so the real code writes the query.
4. Expect the first advisory to be N, and every advisory in the answer to hold `CWE-79` or `CWE-89`. With the bare repeat,
   GitHub keeps `o` only, so the first is O and the law is red. The comma form would pass too; that is fine, since GitHub
   documents it for `cwes`.

Why no stand-in will do: the question is how GitHub's own server reads a query, and only GitHub answers it. The
stand-in's form is what H1 checks. Why it is safe in CI: three anonymous reads of public data, as I1 already does.
Doubt for the builder: anonymous reads of `GET /advisories` should be allowed, since the advisory database is public
(85%; the description sets no `security` on any route, so it does not say); the first CI run shows it. Check also that `Schema.Array(Schema.String)` fits `cwes?: string | string[]` in `Check.ts`;
if it does not, read the answer through `Schema.Union` and say so in the pull request.

No lint law: nothing here is a shape of code a rule could see.

## Files

| File                                              | What changes                                                                                                                                                                                                                                                     | Product lines expected |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `kalfa/github/src/internal/wire.ts`               | `queryPairs` (new); `nextQuery` reads a `[]` key as a list                                                                                                                                                                                                       | about 25               |
| `kalfa/github/src/GitHubLive.ts`                  | `urlParams: UrlParams.make(wire.queryPairs(request.query))`; the module doc says the form                                                                                                                                                                        | about 3                |
| `kalfa/github/README.md`                          | line 224: "A query list is sent as its key with `[]` after it, once per item (`exclude[]=a&exclude[]=b`), as GitHub's description writes it; an empty list sends nothing."; the "next page" bullet (about line 113): a next link's `k[]` is read as the list `k` | about 4                |
| `kalfa/github/src/GitHubLive.test-support.ts`     | `queryString` writes a list as `key[]`, once per item; its doc names GitHub's example as the source                                                                                                                                                              | 0 (laws, about 6)      |
| `kalfa/github/src/GitHubLive.test.ts`             | H1's title and plant comment; the H1 vector `it`                                                                                                                                                                                                                 | 0 (laws, about 30)     |
| `kalfa/github/src/Pages.test-support.ts`          | (r) and what each case's next request must carry                                                                                                                                                                                                                 | 0 (laws, about 40)     |
| `kalfa/github/src/Pages.test.ts`                  | G11; the file's header comment says G1 to G11                                                                                                                                                                                                                    | 0 (laws, about 30)     |
| `kalfa/github/src/Octokit.test-support.ts`        | `ADVISORIES = "GET /advisories"` with a one-line comment                                                                                                                                                                                                         | 0 (laws, about 2)      |
| `kalfa/github/src/GitHubLive.integration.test.ts` | I3; the header comment names it                                                                                                                                                                                                                                  | 0 (laws, about 60)     |

No other package changes. `kalfa/codehost` needs no change: it sends no list.

## Size

1. **The wire writes a list with `[]`.** `queryPairs`, the line in `GitHubLive.ts`, `queryString`, H1 and its vector, I3,
   README line 224. Lands whole: H1 is red until `queryPairs` is in, and green after. About 30 product lines, about 100
   law lines, about 1.5 agent hours.
2. **A next link's `[]` key reads back as the list.** `nextQuery`, (r), G11, the README "next page" bullet. Lands whole on
   top of slice 1. About 10 product lines, about 70 law lines, about 1 agent hour.

Checks at the end: `pnpm format`, `pnpm lint`,
`nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/github --filter=@kalfa/codehost`, then `pnpm check`. I3
is an integration law: it never runs on the laptop, and this cloud session's network refuses `GET /advisories`
(checked: "sessions are bound to their configured repositories"). It runs in the pull request's proof run on CI; the lead
writes its result and the command into the pull request, which is the ticket's first box.

## Glossary

No new word. GitHub is not a context (`.kalfa/glossary/GLOSSARY-MAP.md`, lines 92-95), and "query" and "list" are GitHub's
own words, already used in the README.

## Owner step left for later

Optional, 80% sure it is not needed once I3 is green: one real call as an admin of an org that has a migration, to prove
the plain-array route itself takes the form.

```sh
gh api "/orgs/<org>/migrations?per_page=1&exclude%5B%5D=repositories"   # expect: no `repositories` key in the answer
gh api "/orgs/<org>/migrations?per_page=1&exclude=repositories&exclude=bogus"   # expect: 422 or `repositories` back (last wins)
```

## Findings

- **The fake writes a list in its link as a bare key repeated.** `kalfa/github/src/TestGitHub.ts:263` writes every value of
  a list under the bare key (law F4: "every key with every value it was given"). GitHub most likely writes `k%5B%5D`
  (Rails' `to_query`; not seen in a real link, since no real paged call with a list was made). After this ticket both read
  back as the same list, so nothing breaks; the fake is only not a copy of GitHub there. No fix here: it is the `./test`
  export the other lane uses, and the real form is not proved.
- **The token routes' examples in GitHub's description are written wrong.**
  `components.parameters.personal-access-token-owner.schema.example` is `"owner[]=octocat1,owner[]=octocat2"`, with a
  comma where `&` belongs; `token_id` the same. Not ours to fix; it could be reported on
  https://github.com/github/rest-api-description.

## What this plan cannot tell

- Whether a plain-array route (`exclude`, `owner`, `token_id`, `sort`, `creator_id`) takes `k[]` as `cwes` does. Every
  source points that way; no call on one was made.
- How GitHub writes a list in a next link. Slice 2 reads both forms, so this changes no code, only the fake's likeness.
- Whether `GET /advisories` answers anonymously from CI's runners; I3's first run shows it.

## Unresolved questions

- Keep slice 2 (next link) in this PR, or own ticket? Lean: keep, 75%.
- I3 on `/advisories` enough, admin migrations call dropped? Lean: yes, 80%.
