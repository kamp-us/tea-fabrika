# Plan: the `link` header reader skips empty list elements

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2456. Version: today's tooling, the `kalfa/github` package only.
Branch `fabrikalfa/github-link-empty`.

**Doubt first (75% sure).** A header with no link in it at all (`""`, `","`, `" , "`) stays refused, though RFC 9110
reads it as a valid empty list. Why, and what flipping it costs, is under "Calls" below. Everything else here is 90% or
more.

## The answer

The reader in `kalfa/github/src/internal/wire.ts` (`links`, lines 217 to 333 on origin/main `dd5fd49`) fails on a stray
comma. It skips spaces before a `<` (line 263) and then demands `<` (line 265); after a link it demands `,` or the end
(line 327). So a comma where a link should be fails the whole stream as an unreadable header.

Run on this tree with `node --experimental-strip-types` against `nextQuery` (a scratch script outside the repo, not
kept):

| header                                             | today                                                      |
| -------------------------------------------------- | ---------------------------------------------------------- |
| `<…?page=2>; rel="next", <…?page=9>; rel="last"`   | `Success(Some({ page: "2" }))`                             |
| `<…?page=2>; rel="next", , <…?page=9>; rel="last"` | `Failure("the link header is not one RFC 8288 describes")` |
| `, <…?page=2>; rel="next"`                         | the same Failure                                           |
| `<…?page=2>; rel="next",`                          | the same Failure                                           |
| `<…?page=2>; rel="next",,`                         | the same Failure                                           |
| `""`, `","`, `"   "`, `" , "`                      | the same Failure                                           |

The ticket still applies. The fix: at the top of each turn of the outer loop, skip any run of commas and spaces before
the next link. About 6 product lines in one file, no change to any exported name.

## How others do it

- **RFC 9110 section 5.6.1.2**, "Recipient Requirements". The fetch of rfc-editor.org, httpwg.org and
  datatracker.ietf.org was blocked by this session's network, so this is quoted from memory of the published text, not
  re-read today: "Empty elements do not contribute to the count of elements present. A recipient MUST parse and ignore a
  reasonable number of empty list elements: enough to handle common mistakes by senders that merge values, but not so
  much that they could be used as a denial-of-service mechanism. In other words, a recipient MUST accept lists that
  satisfy the following syntax: `#element => [ element ] *( OWS "," OWS [ element ] )`." Its examples: for a `1#` list,
  `"foo,bar"`, `"foo ,bar,"` and `"foo , ,bar,charlie"` are valid; `""`, `","` and `",   ,"` are not, because a `1#`
  list needs one element. The ticket says "should"; the RFC says MUST. Section 5.6.1.1 says a sender MUST NOT write
  empty elements, so GitHub never does; only something between us and GitHub would.
- **RFC 8288 section 3**: `Link = #link-value`, a `#` list with no minimum. So by the letter, `""` and `","` are a valid
  Link header with zero links.
- **Erlang, cowlib** (Cowboy's HTTP library), read today on GitHub:
  - `cow_http_hd.erl` skips empty elements with no count. Its list readers take `?IS_WS_COMMA(C)` and loop
    (`cache_directive_list(<< C, R/bits >>, Acc) when ?IS_WS_COMMA(C) -> cache_directive_list(R, Acc)`), and its tests
    feed `<<"accept,, , authorization,content-type">>`. For a `1#` header it wraps the list in `nonempty(...)`, so
    `<<>>` is an error.
  - `cow_link.erl` (its Link reader) is stricter than the RFC: `before_target` takes only whitespace or `<`, so a
    leading or doubled comma fails (read from the clauses; its tests hold no such case). It reads `<<>>` and `<<"   ">>`
    as `[]`, zero links.
- **Elm**: `elm/http` reads no Link header, so there is no Elm answer to follow.
- **Octokit** (`@octokit/plugin-paginate-rest`, read for the pages plan,
  `.kalfa/quests/kalfa-github-pages-PLAN.md`): one regular expression, `/<([^<>]+)>;\s*rel="next"/`, so stray commas
  never matter to it; it is loose everywhere, which this package chose not to be (pages plan, "Calls").

The known way is cowlib's list rule: skip every empty element, count none of them. This plan follows it.

## Calls

- **Skip every empty element, with no count bound. 90%.** RFC 9110's bound exists so a list cannot be used to burn a
  reader's time or memory. Here an empty element costs one step of a loop that already walks the header once, and it
  allocates nothing; the reader stays linear in the header's length. The header's length is already capped below us:
  Node's `http.maxHeaderSize` is 16384 bytes on this Node (v26), and undici, which Node's `fetch` uses, takes its default
  from it (`undici/lib/dispatcher/client.js`, line 66, undici 8.12.4 in the lockfile). So a bound would add a new
  failure for a header the RFC says to accept, at a number with no source. cowlib picks the same (no count). The doubt
  left: a test stand-in or a future HTTP client with no header cap; even then the cost is linear.
- **A header with no link at all stays refused (G3). 75%.** After skipping, if the reader reaches the end having found no
  link, it fails as today. By RFC 8288's `#` the header is a valid empty list, and cowlib's Link reader returns `[]`.
  Why refuse anyway: the README's rule for pages is "A stream never ends as if the list were done when it was not."
  GitHub never sends an empty `link` header (it leaves the header out on a single page, README line 115), so an empty
  one is a sign something broke it, and reading it as "no next page" would end a long list early with success, silently.
  A refusal fails loudly after the page is given. The ticket asks for exactly the three shapes (`a, , b`, leading,
  trailing) and to keep G3 for the rest; this keeps the change to those. Flip cost if the owner wants the RFC's letter:
  one line in `links` (`found.length === 0 ? broken : …` becomes `Result.succeed(found)`) and the (q) cases move from
  G3 to G2's "no next link" side.
- **Where the skip goes: only between links, never inside one. 95%.** Commas inside `<…>`, inside a quoted param, and in
  a URL's query already read right (G2's (c) `title="a, b"` and (d) comma query). The skip sits at the top of the outer
  loop, where the reader is between links, and nowhere else.
- **No change to the public API. 99%.** `links` and `nextQuery` live in `src/internal/wire.ts`; `package.json`
  `exports` names only `GitHub.ts`, `AccessToken.ts`, `Settings.ts`, `GitHubLive.ts`, `TestGitHub.ts`. The other lane's
  `@kalfa/github` imports see no change, except that a header with a stray comma now pages on.

## The shape

A sketch of the new outer loop of `links`. The inner param loop, `quoted`, `token` and `nextQuery` do not change.

```ts
for (;;) {
  // RFC 9110 section 5.6.1.2: a recipient skips empty list elements (a stray comma), any number of them; the header size
  // the HTTP client allows is the bound.
  skip();

  while (header[at] === ",") {
    at += 1;
    skip();
  }

  if (at >= header.length) {
    // A header with no link at all is refused: GitHub leaves the header out when there is no other page.
    return found.length === 0 ? broken : Result.succeed(found);
  }

  if (header[at] !== "<") {
    return broken;
  }

  // … read `<uri>` and its params, push the link: unchanged …

  skip();

  if (at < header.length && header[at] !== ",") {
    return broken;
  }
  // The comma, and any empty elements after it, are taken at the top of the loop.
}
```

The end check moves from after a link to the top of the loop, so one place says when the header is done.

## One value traced

`<A>; rel="next", , <B>; rel="last"`, where `A` holds `page=2` and `B` holds `page=9`.

1. Top of the loop: no space, no comma, not at the end. `<` is there.
2. The link `A` is read, its `rel` is `next`, and it is pushed. `found` holds one link.
3. `skip()` stops on `,`. That is not the end and it is a comma, so the loop goes round.
4. Top: `skip()` does nothing; the `while` takes `,`, skips the space, takes the second `,`, skips the space, stops on
   `<`. Not the end.
5. The link `B` is read and pushed. `found` holds two.
6. `skip()` reaches the end. The loop goes round; the top finds the end with two links found and succeeds.
7. `nextQuery` keeps the one link whose rels hold `next`, and gives `Some({ page: "2" })`. `pages` asks for page 2.

Today step 4 fails at line 265, because `,` is not `<`.

## Generators

Both are added to `kalfa/github/src/Pages.test-support.ts`, beside `linkCases` and `badHeaders`. Letters (a) to (o) are
taken in `Pages.test.ts` and its support file.

- **(p) `emptyCases(base, page, at, run)`**: headers with a next link and empty elements, each with the query its next
  link holds. Built from the same `prev`, `first`, `last` and next links `linkCases` writes, with the next link's place
  moved by `at`. One case for each of:
  - leading: `, N`, `,N`, `\t,  N`, and a leading run `, , , N`;
  - between: `P, , N`, `P,,N`, `P ,\t, N`, and `P` then `run` empty elements then `N`, where `run` is drawn from 1 to 200;
  - trailing: `N, L,`, `N, L, `, `N, L,,`, and `N,` alone;
  - all three at once: `, P, , N, L,`;
  - the next link right after an empty element and before the end: `P, , N`, so a reader that stops at the first empty
    element sees no next link;
  - a next URL whose query holds a comma (the (d) comma piece), among empty elements, so a reader that drops empties by
    deleting `, ,` or splitting on commas breaks the query;
  - one with no next link and empty elements (`P, , F,`), which must end with success after one page.
    These pass every earlier check (each is a header RFC 8288 plus RFC 9110 accepts, holding at most one next link, with a
    next URL that parses) and reach the new skip.
- **(q) zero-link headers**, added to `badHeaders`: `""`, `","`, `" , "`, `",,"`, `"\t"`. Each passes the empty-element
  skip and reaches the "no link at all" check. They hold no marker, so G3's "names no part of the header" check is empty
  for them; its other checks (Undecodable, every page given, nothing more sent) still bite. Say so in a comment.

## Laws

| Law                                                                                                                                                                                                                     | Kind       | Inputs                                                         | Plant (the wrong rule in product code that turns it red)                                                                                                                                                                                                                                                                                                                                                                                                                                            | File                                                      |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| G11, empty list elements: for each (p) case, the request after the page carries exactly the next link's query as `URL.searchParams` reads it, and the case with no next link ends with success after one page. 100 runs | test       | Effect Arbitrary: `linkDraws` with a drawn `run` from 1 to 200 | skip one comma only (no loop): (p)'s `P, , N` fails, red; skip leading empties only: (p)'s between and trailing cases fail, red; accept a trailing comma only: (p)'s leading and between cases fail, red; stop reading at the first empty element as if the header ended: (p)'s `P, , N` ends with no next link, red; drop empties by splitting the header on commas: (p)'s comma-query case reads the wrong query, red; bound the run to a small count (say 8): (p)'s drawn run past it fails, red | `kalfa/github/src/Pages.test.ts`                          |
| G3, extended: for (q), the stream gives every page up to and with the one that carried the header, then fails with `Undecodable` on the answer side, and nothing more is sent. 100 runs, as today                       | test       | Effect Arbitrary: `oddDraws`, `badHeaders` with (q)            | read a header with no link as zero links (`Result.succeed(found)` at the end with `found` empty): (q) ends with success, red                                                                                                                                                                                                                                                                                                                                                                        | `kalfa/github/src/Pages.test.ts`                          |
| G2 and G3, unchanged: every (c), (d), (e) and (f) case reads as it does today                                                                                                                                           | test       | as today                                                       | skip commas inside a param too (strip every `,` before reading): (c)'s `title="a, b"` reads a different title and (d)'s comma query loses its comma, red; after the empties, accept any text in place of `<`: (f)'s "no <" and "a good link, then junk" end with success, red                                                                                                                                                                                                                       | `kalfa/github/src/Pages.test.ts`                          |
| Lint and types                                                                                                                                                                                                          | lint, type | the package                                                    | none new                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `pnpm lint`, `turbo run typecheck --filter=@kalfa/github` |

G11 runs through `GitHub.pages` over the stand-in `GitHub` service, the way G2 does (`runPages`, `pageReply`), not on
`nextQuery` alone: the behavior a caller sees is "the stream goes on to page 2", and `wire.ts` is internal. No host-only
law: a header is a string, and the stand-in sends any string.

The comment above G11 names its plants, as each G law's comment does today.

## Files

| File                                     | What changes                                                                                                                                                                                  | Product lines expected   |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `kalfa/github/src/internal/wire.ts`      | the outer loop of `links`: skip empty elements at its top, move the end check there, refuse a header with no link; the comment says why, citing RFC 9110 section 5.6.1.2                      | about 6 changed, 4 added |
| `kalfa/github/README.md`                 | "What fails the stream": one sentence, "A stray comma (an empty list element, RFC 9110 section 5.6.1.2) is skipped, any number of them; a header with no link in it at all fails the stream." | 0 (prose, 2 lines)       |
| `kalfa/github/src/Pages.test-support.ts` | `emptyCases` (p), a `run` draw added to `linkDraws`, (q) added to `badHeaders`                                                                                                                | 0 (test, about 50)       |
| `kalfa/github/src/Pages.test.ts`         | G11; G3's comment names the new plant                                                                                                                                                         | 0 (test, about 35)       |

## Size

1. One pull request, one slice: the laws first (G11 red today on every (p) case but the no-next one, which already fails
   too; (q) already green, since today refuses all of it), then the 10 lines in `wire.ts`. About 1 agent hour. Checks:
   `pnpm format`, `pnpm lint`, `nice -n 15 pnpm exec vitest run kalfa/github/src/Pages.test.ts`, then
   `nice -n 15 pnpm exec turbo run test typecheck --affected`.

Note for the builder: the (q) half of G3 is green before and after; its job is to stop the flip by accident, and its
plant above is how to see it bite.

## Glossary

No new words. "Empty list element" is RFC 9110's term and goes in the code comment, not a glossary; the glossary map says
GitHub is not a context (pages plan, "No glossary").

## Findings

- The ticket says RFC 9110 "says a recipient … should ignore" empty elements; the RFC's word is MUST (quoted from
  memory, see above). No fix needed beyond this plan.
- This session could not reach rfc-editor.org, httpwg.org or datatracker.ietf.org, so the RFC text above is not re-read
  today. To check it, those hosts need allowing in the session's network settings.

## What this plan cannot tell us

Whether any proxy between us and GitHub really writes stray commas: none has been seen. The fix is for the RFC's sake
and costs 10 lines.

## Unresolved questions

- Empty `link` header (`""`, `","`): refuse (plan) or read as no next page (RFC letter)?
