# GitHub: Remember answers for conditional GETs (#1947)

**Revalidate GET answers in `@kalfa/github`'s live transport.** Keep the stored wire reply, not a caller's decoded value. Use it only when the same request sent its validator and GitHub replied `304`. Run the existing answer reader again, including its status checks, Schema and pagination. A `304` without a usable match fails on the answer side. No new public read, watch, fake API or adapter behavior.

```ts
// Sketch, not built. Inside GitHubLive.layer, after login resolves the actual bearer.
const key = [target, accept, apiVersion, bearer] as const; // bearer is Redacted<string> or undefined
const sent = remembered.validator(key); // ETag and entry identity, not the body
const reply = yield* exchangeGet(request, sent?.etag); // no validator on a redirect hop
const answer = remembered.read(key, sent, reply); // confirmed wire reply, or untouched 304
return yield* limit.pass(request.route, answer);
// GitHub.call and GitHub.pages both run the existing read on answer.
```

Base: `fddb14c5fe7fc951d49bce26d948ff3eaef515c9` (`origin/main` at planning time). [Ticket #1947](https://github.com/kamp-us/tea-fabrika/issues/1947) has no comments. [Parent rulings 7–9](https://github.com/kamp-us/tea-fabrika/issues/1753#issuecomment-7066254129) set the default at 500, put conditional GET in the client, and keep declarations on the caller side. [0050](../decisions/0050-a-vendor-client-is-its-own-package.md) and [0058](../decisions/0058-a-vendor-client-names-no-operation.md) put transport below the adapters. There is no PR for this plan.

## Amendment: Only the verified final send can revalidate

Keep HTTP client injection. An unwrapped `FetchHttpClient.layer` instance can revalidate only if the current Layer's
memo map contains that exact instance, including when an enclosing build provides its context. Look up the existing
entry through `Layer.CurrentMemoMap` and `MemoMap.get`; do not build a second client or infer trust from its shape.
Middleware can change the request after preparation, so an opaque or unverified client makes ordinary reads without
sending a remembered validator, storing a reply or replaying a `304`. Its own retry behavior stays in place. A range
request does not use remembered answers, and an unsolicited `304` still fails on the answer side.

This narrows C1–C5's transport boundary. Keep the stock Fetch law matrix. For opaque clients, inspect the actual
outbound sends after header rewrites and retries: no old validator, fresh answers read normally, and unsolicited `304`s
refused. Test both direct stock Fetch and the worker's build-then-provide-context shape, and refuse reuse when the stock
instance cannot be verified in the memo map.

## Known way and the code on main

- [Elm commands and subscriptions](https://guide.elm-lang.org/effects/) keep external effects at the edge. Here one command still sends one read; changing how it is sent does not turn it into a subscription. [OTP ETS](https://www.erlang.org/doc/apps/stdlib/ets.html) ties a private table to its owner. The equivalent owner here is one live Layer instance, not a new tea machine, process, daemon or app setting for lifetime.
- [GitHub's conditional request guidance](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api#use-conditional-requests-if-appropriate) says a correctly authorized request that receives `304` does not count against the **primary** rate limit. No promise for anonymous reads, secondary limits or ordinary `200`s. [RFC 9110 §§8.8.3, 13.1.2 and 15.4.5](https://www.rfc-editor.org/rfc/rfc9110.html#section-13.1.2) define a representation's opaque ETag, weak comparison for `If-None-Match` and a bodyless `304`. [RFC 9111 §§3, 4.1 and 4.3.4](https://www.rfc-editor.org/rfc/rfc9111.html#section-4.3.4) distinguish storage, representation selection and updating matching metadata. We need one retained answer per selection, never a freshness hit that skips the network. A mock can prove the exchange, not the quota charge.
- `pnpm-lock.yaml` pins Effect and `@effect/vitest` at `4.1.3`, Vitest at `5.1.2`, `@octokit/auth-app` at `8.3.1`, and the types-only `@octokit/openapi-types` at `29.0.1`. [0092](../decisions/0092-kalfa-github-checks-its-routes-against-octokits-types-and-sends-their-date.md) pins the matching `2022-11-28` wire date. [0103](../decisions/0103-the-github-app-logs-in-with-octokit-auth-app.md) owns JWT and installation-token refresh. Installed `@octokit/request` `10.0.16` (`dist-src/fetch-wrapper.js`) throws on `304` rather than resolving it with a previous answer. Do not switch to Octokit or change login.
- Read the installed `effect/AGENTS.md` and sources from its package (`Effect-TS/effect`). `src/http/Url.ts` `Url.make` builds the URL used by `HttpClient.make`. `HttpClientRequest.setHeader` and `removeHeader` set and remove the conditional header. `HttpClient.makeWith` can wrap `postprocess` for **each** hop below `followRedirects`; `mapRequest` only changes preprocess, which the redirect loop does not rerun. `followRedirects` copies other headers across hops and accepts any `3xx` with a `Location`, including `304`; its existing rules strip auth, proxy auth and cookies on an origin change. Keep that helper and its cleanup, and put the validator boundary inside its hop loop. `effect/http/Etag` formats and generates tags but does not read a response tag; use a small Effect Schema pattern for exactly one entity-tag. Effect `Cache` is a lookup-result cache that can return entries without a trip; use the installed `MutableHashMap` instead. It uses structural equality and iterates in backing-map order; `Redacted` implements value equality and hashing without rendering the token. No new dependency or package patch.

| Seam | Evidence and boundary |
| --- | --- |
| `kalfa/github/src/GitHub.ts` (`prepare`, `read`, `run`, `page`) | Prepares the filled URL path and encoded query before `send`. Both `call` and every pulled page go through `read`, which decodes JSON or text and checks declared statuses. A raw `304` falls through to `GitHubError` / `Undecodable` with `side: "answer"`. `pages` also reads `link` from that wire reply. Leave types and call signatures alone. |
| `kalfa/github/src/GitHubLive.ts` (`layer`, `send`, `exchange`) | Builds the request, adds the API base and headers, disables client tracing, follows redirects, reads the response and passes it to rate-limit handling. Own the table here. One table for all reads on one built service, empty on a new build. No disk, global singleton, TTL or background task. |
| `kalfa/github/src/internal/login.ts` (`Sent`, `logIn`) and `internal/limit.ts` (`sending`) | `Sent` carries the actual bearer or `None`, after auth override, App signing or installation refresh. Key down here, after the token68 input check, never by the pre-login `Auth` tag or installation ID. A rate-limit resend goes through login and therefore looks up again with its actual token. Do not change retry/wait behavior or make an extra request on a bad `304`. |
| `kalfa/github/src/internal/wire.ts` (`queryPairs`, `queryKey`) | `queryPairs` is the wire encoding, including `k[]`, order within lists and omitted empty lists. `queryKey` is for page-loop detection; it sorts keys and collapses scalar/list forms. It is not the representation's wire target. |
| `kalfa/github/src/Settings.ts` and `kalfa/config/src/SettingGroup.ts` | Use the existing setting group and a branded plain number ([0089](../decisions/0089-a-settings-value-is-plain-data.md)). `fabrikalfa/src/Settings.ts` already joins `GitHubSettings.all`; its grant path forwards the resulting values. Only the hand-built test settings need to add a field. |
| `kalfa/github/src/GitHubLive.test.ts` (`through`, `standIn`) | Mock `FetchHttpClient.Fetch` under the real Layer and drive `GitHub.call` and `GitHub.pages`; the stand-in records wire headers and URL and the tracer records span attributes. `GitHubTest.layer` remains a service fake, not a second HTTP cache. |

## Shape

```ts
// Sketch. Private to the live transport and its reply reader.
const RememberedAnswers = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).pipe(
  Schema.brand("@kalfa/github/RememberedAnswers"),
);

type Selection = readonly [
  target: string,
  accept: string,
  apiVersion: string,
  bearer: Redacted.Redacted<string> | undefined,
];

type Validator = Readonly<{
  etag: string;
  entry: symbol;
}>;

type RememberedAnswer = Readonly<{
  validator: Validator;
  reply: GitHub.Reply;
}>;
```

1. **Select from the actual request (98%).** Use the full resolved URL (origin, API prefix, filled encoded path and serialized query; no fragment), effective `Accept`, fixed API date and exact effective bearer value or no bearer. `User-Agent` is fixed and `X-Requested-With` is not sent by this client. Preserve emitted query order rather than asserting that different URLs mean the same thing. Equal wire URLs such as an omitted list and an empty list can share, but a scalar and a one-item list cannot. Different tokens and anonymous callers cannot share, even when the ETag strings happen to be equal. Equal effective credentials can share within the same Layer regardless of how supplied; do not retain an unredacted key, stringify the selection or label a `Redacted` value with a credential. Route template and output Schema are not representation keys. No new tuning knobs.
2. **Send one validator only to its target (98%).** First hop is the only conditional hop. Keep the existing `followRedirects`; wrap its inner `postprocess` with exchange-local hop state using `makeWith`. Add the header for an eligible first hop; remove it before every follow-up hop (same origin included). Track whether any hop was followed and do not remember or replay the final redirected result under the initial target. Stop `304` before the redirect helper can follow `Location`: the inner wrapper can short-circuit `304` with `Location` by failing with the response privately and recovering that response immediately outside the helper, distinguishing it from actual `HttpClientError` with `isHttpClientError`. No new public error case and no other change to redirect rules. Leave the existing token stripping and redirect limit alone. A write that redirects into a GET is still outside this mechanism.
3. **Remember the last storable success (95%).** For a direct GET with a complete `2xx` wire answer and a valid ETag, remember the status, headers and body text. A valid tag may be weak, quoted empty, or contain legal opaque characters; preserve it verbatim. Validate the RFC's single `entity-tag` shape, not `*`, a comma-separated list, or an unquoted value. A direct newer success with no usable tag removes the old answer, and an incomplete transport answer, ordinary error or rate limit never becomes a stored answer. Do not retain `206` partial content or a `no-store` answer. Fold and split `Vary` field names; fence off `Vary: *` or a variation on inputs outside the known selection and fixed request fields instead of assuming equivalence. For the transport supplied to the Layer, `Accept-Encoding` selects an encoding of the decoded text, not an extra variant of the stored wire text; treat it as transport-owned, keep no encoded body, and do not share a table across transports. No general HTTP freshness cache, cache invalidation by write, surrogate store or persistence; all reuse still requires validation by GitHub.
4. **Use only the exact answer validated (98%).** Send the validator and capture its private entry identity, not a second copy of the body. Never let a redirected reply or a write reach this pairing step. If an eligible direct `304` comes back, read the current entry under the same key. Require the same identity: eviction or a newer replacement makes the old validation unusable, even if the replacement repeats the ETag. If the `304` gives an ETag, it must identify this entry (a strong tag must exactly match; a weak tag may compare by opaque value). No ETag on the `304` is fine: this exchange named exactly one validator. Do not read a `304` body. Keep the original successful status, body and omitted metadata (notably `link`), update metadata sent by a valid `304` (including an explicit `link`) and use the resulting reply through the ordinary reader. Refuse contradictory/unusable metadata, such as a changed unrepresented `Vary`; do not make such a response a hit. If unusable, pass through raw `304` so `read` gives the established typed answer failure, with no extra send or fabricated body. If the stored wire reply is eligible but the current Schema or expected status refuses it, return the ordinary decode/refusal failure, not an old success or `Option.none`. A later request gets its own validation.
5. **Evict by age of stored answer (98%).** `github.remembered-answers` takes a nonnegative safe integer, default **500**; zero remembers nothing. Declare `rememberedAnswers` with `Setting.make` and `Setting.withDefault` in `Settings.ts`, and add it to `all` and `Values`. Store in one private insertion-ordered `MutableHashMap<Selection, RememberedAnswer>`. On a fresh storable success remove any prior entry for that selection before inserting, and evict the oldest if over capacity. A `304` or a lookup does not move its entry to the back; updating its metadata keeps the same entry identity and order. Each table operation is one synchronous step, never held across a network effect. This bounds retained bodies without pinning evicted entries in flight; no LRU, request deduplication or locks across I/O. A full reply is judged by completion order; a late full reply may leave an older validator in memory but cannot serve an answer without GitHub validating it again.
6. **Read and trace honestly (98%).** Keep the public `Request`, `Reply`, service, read types and fake shape. Use an internal protocol marker (a symbol exported only within the package, on a replayed `Reply`) to distinguish the saved success status from the actual wire `304`. In the existing `github.call` span, keep `http.response.status_code` at `304`; set `kalfa.github.remembered_answer: true` only when a confirmed reply is read successfully. Leave the attribute absent on fresh replies, writes and failures. Do not attach ETag, URL, query, headers, tokens, body, decoded values or any selection key. No new span or diagnostic text. [0063](../decisions/0063-every-kalfa-package-traces-every-step-and-spans-live-on-their-own-ledger-log.md) says to use standard attributes where available and never trace secrets.

### Trace one read

1. A caller asks `GET /repos/{owner}/{repo}/branches` with `per_page=1`; `pages` pulls it and the live Layer sends it with its current bearer. The mock returns `200`, `W/"one"`, a list of one branch and a next link. The transport stores that wire reply, and the reader decodes and follows the link. Page two has its own selection and ETag.
2. On a second traversal both pages are sent again. Page one carries `If-None-Match: W/"one"`; GitHub sends only `304`. That exact entry is still present, so the current Schema reads the original status and list, and the saved next link causes page two to be pulled. The span for page one records `304` and the boolean. If page two instead returns changed `200` data, the stream gives the changed second page, not a copy of the old traversal.
3. A call to the same URL for another bearer sends no old ETag. If a mock sends `304` anyway, the call fails as `Undecodable` on the answer side; it gives no branch, no second exchange, and no hit marker. If a matching validator does prove a wire answer but a second caller's stricter Schema refuses its body, the ordinary decoder still fails. Neither failure can masquerade as a successful cached answer.

## Generators

Use the seeded `Arbitrary` helpers and `it.effect.prop` already in `GitHubLive.test.ts` and `Settings.test.ts`. For each draw build each row in the relevant class rather than hoping independent generators hit a boundary. Use names and distinct sentinel answers, and assert both requests and exits. Establish one successful stored answer before varying one field or breaking one guard.

- **(a) Validators and replacements:** strong, weak, quoted empty and quoted tag containing a legal comma; absent, `*`, list, unquoted and forbidden characters. First GET, repeat through `304`, changed valid-tag success then repeat, replacement with no tag then repeat, and no-tag/error/partial/no-store first reply. Preserve the byte spelling of every usable tag.
- **(b) Same target except one wire part:** filled path, encoded query value, scalar vs single-item list, reversed list, explicit nondefault `Accept`, and omitted vs explicit default `Accept`. Include reserved/escaped query text and omitted vs empty list. Use same route and token for negative rows and have the other target deliberately return the same ETag string but a different value. Run two live Layer builds on two API bases (including an Enterprise prefix) and two independent builds on the same base. The API version has one fixed legal value: assert its actual header; do not invent a version setting to test it.
- **(c) Same URL and media type, credentials:** default bearer vs different explicit override, two different overrides with one begun from a warmed override, two distinct `Redacted` instances of the same bearer, anonymous vs token, warmed App vs another effective bearer, and installation reissued with a different token. Synthetic only: use existing App mock setup and `TestClock`/rate-limit retry fixtures for the renewed-token lane. Assert the resolved bearer and key consequence independently. A token which fails the existing input check never reaches cache handling or transport.
- **(d) Confirmed wire reply through different readers:** JSON projections of the same valid raw body, text which looks like JSON, a declared success status and a bodiless success where allowed. Include a second compatible caller with its own effectful decoder and another caller that refuses the warmed answer. The refusal class has a real sent ETag, a direct matching `304`, and a valid still-present entry. Compare each result or failure to its fresh `2xx` path.
- **(e) `304` without a usable pairing:** cold, after eviction, after a different representation was warmed, and a simulated unexpected `304` after a newer tagless success; conflicting/invalid tag on a direct `304` that did carry a validator; matching tag after in-flight eviction/replacement (defer the mock's reply until another read causes it). Include replacement with the same ETag and a different body to expose pairing by ETag alone. Fixed latch order, no real sleeps.
- **(f) Pages:** at least two pages with different validators. Revalidate the first with no `link` on its `304`, change the second with `200`, and then revalidate both. Also send an explicit changed `link` on a valid `304` and show the next traversal retains the update. Choose page count and page size from existing generators; assert the next query and the actual per-page sends.
- **(g) Bound:** generated small capacities including zero and one, plus the fixed default boundary at 500 (the ticket names it). Warm `cap` distinct answers, validate the oldest, add one, and probe both the evicted key and a survivor. Separately replace the oldest with a fresh cacheable `200` and show the next oldest then leaves. A real group startup, not the test helper's fallback, supplies the 500 in its boundary lane.
- **(h) Non-GET and redirect:** all existing write methods with an ETag-bearing reply and repeated sends, with a warm GET on the same target; unexpected write `304`; `303` changes a write to GET without opting in. For a warm GET, follow a same-origin/different-target redirect and an off-origin redirect (and a hop back); test with the destination independently warmed. Test both final `200` and unsolicited final `304`. Include direct `304` with a `Location` and assert there is no hop. Fresh mock layers for each row.
- **(i) Settings and visibility:** zero, generated positive integers, negative, fractional, unsafe integer and nonnumeric values; file/env override and malformed file line. Use separate generated markers for target, query, bearer, payload, ETag and `link`. Inspect recorded spans and logs for absence of the markers on hit, miss, write and failure. Use fixed status and attribute names because the contract names them.
- **(j) Storage eligibility:** `no-store`, `Vary: *` or unsupported `Vary` individually prevent reuse after otherwise cacheable responses; supported `Vary: Accept` still allows a matching media type. A normal `4xx`, `5xx`, transport failure and simulated rate-limit refusal do not overwrite a warmed answer or get returned as one; each serves its ordinary typed failure. Prove rate-limited attempts still run the old schedule and resolve credentials as in (c), not by a second loop.

## Laws

| Law | Holds by | Plant that turns it red |
| --- | --- | --- |
| C1. A repeat GET always sends. Only a usable prior ETag goes in `If-None-Match`, spelled as sent. A newer success replaces or removes it. | Test, (a), (j); capture every transport exchange, not only returned values. | Return directly from memory, drop `W/` or quotes, accept `*`/list, store every status, ignore `no-store` / unsupported `Vary`, or leave the validator on a tagless success. |
| C2. A selected representation cannot see another target's validator or answer. Same wire URL and effective headers can reuse it. | Test, (b), (f), (h). | Key by template, use `queryKey` instead of wire query, drop path/query or `Accept`, key by raw options instead of emitted headers, share between Layer builds, or let hop two carry the first hop's validator. Each varies only the challenged part. |
| C3. A caller cannot revalidate a different credential's answer. The actual token on each try decides, including renewal and explicit overrides. | Test, (c), (j). | Key by auth tag/login ID or ignore bearer: two overrides cross; key by `Redacted` object identity: equal bearer misses; take the key above login/rate-limit resend: renewed-token row uses the old ETag. |
| C4. Matching `304` gives the same read as a fresh wire reply, including calling the current Schema, text, declared statuses and per-page links. A matching but undecodable saved answer fails in the existing answer reader. | Test, (d), (f), comparing fresh and confirmed exits and decoder effects. | Return prior decoded value, decode `304` body, force success status to `200`, drop omitted `link`, ignore an explicit `link` update or treat a current Schema rejection as success. |
| C5. An unpaired or unusable `304` is `GitHubError` / `Undecodable` on the answer side, no hit and no fallback exchange. | Test, (e), final `304` in (h); assert attempt counts and safe fixed refusal text. | Use any stored entry or only compare ETags after replacement; trust conflicting `304` tag; reconstruct an empty success or retry unconditionally. Remove the `304` redirect guard: the `Location` row sends a second request. |
| C6. The global bound per live Layer is the setting; the oldest stored answer leaves, not the least recently read one. | Test, (g); fixed stock size and generated small bounds. | Hard-code 500, evict one early or late, run separate unbounded maps per token, refresh order on hit, fail to move a fresh replacement, or store at zero. For the global-cap row alternate credentials among the distinct keys. |
| C7. No write is conditional, stored or answered from memory, even on a redirect or an unsolicited `304`. Redirected read results cannot seed the original selection. | Test, (h); assert method, exact exchange count, conditional header and actual response on every hop. | Check only the terminal method, cache everything with an ETag, accept a write `304`, or store the redirected `200` under the original URL. |
| C8. A successful confirmed read adds only the boolean hit marker, with actual status 304. No content reaches span/log or the unmatched-304 reason and no attribute appears for a failed decode. | Test, (d), (e), (i), using the existing recording tracer. | Report saved `200`, mark a fresh/error/write answer, mark before decode refuses, or attach the ETag, token, URL/query, `link` or body as an attribute or log. |
| C9. The name, 500 default and validated value travel through the real settings group, including env-over-file and normal refusal location. `Settings.Values` holds the brand; a plain number will not typecheck. | Test, (g), (i), and type (`GitHubLive.types.test.ts`, fixed compile assertions). Compare the editor's JSON Schema to accepted/rejected classes. | Omit from `all`/`Values`, use an unbranded or unconstrained number, change default or name, ignore file/env values, or use a check the JSON Schema cannot express. |

No host-only law or new lint rule. The meaningful laws are types or behavior, not lintable code shapes. The network is a script of responses, not a GitHub account. Run only path-filtered mock suites when building: `GitHubLive.test.ts`, `GitHub.test.ts`, `Pages.test.ts`, `TestHttpClient.test.ts`, `Settings.test.ts`, and the package typecheck for the type laws. Do not run `*.integration.test.ts`, the watch probe, broad test commands that select live suites, CI, or a credentialed request for this ticket.

## Files

| File | Work | Product lines expected |
| --- | --- | ---: |
| `kalfa/github/src/internal/remembered.ts` | Private selection, validator validation, bounded store and replay marker; no package export. | 75–115 |
| `kalfa/github/src/GitHubLive.ts` | Layer-local store, actual prepared selection, per-hop boundary and reply handling. | 45–75 |
| `kalfa/github/src/GitHub.ts` | Read confirmed replies, report real status and success-only boolean; document the span in `call`. | 10–22 |
| `kalfa/github/src/Settings.ts` | Branded count, setting, `all` and `Values`; use the one setting declaration for the stock value. | 12–20 |
| `kalfa/github/README.md` | Setting, revalidation and trace contract; qualify GitHub's quota guarantee. | 8–14 |
| `kalfa/github/src/GitHubLive.test.ts`, `GitHubLive.test-support.ts`, `GitHubLive.types.test.ts`, `Settings.test.ts` | Mock transport and settings laws, helpers and compile assertions. | 0 |
| `kalfa/github/src/login-worker.test-support.ts`, `kalfa/codehost/src/github/CodeHostGitHub.try.integration.test.ts` | Add the default to existing hand-built settings records for compilation only; no change to adapters or live test behavior, and do not run these tests. | 0 |

## Size

1. One whole slice: settings, wire pairing, ordinary read and trace, with the full mocked law matrix. About 11 files, 150–245 product lines and 230–360 test/fixture lines, 4–6 agent hours. Write laws first and plant the failures against the product path before accepting it. No tests, build or code changes were made in the plan step.

## Words

No new domain word. The [glossary map](../glossary/GLOSSARY-MAP.md) and the parent ruling say GitHub is a vendor, not a bounded context. In package documentation say **remembered answer**, a revalidated GET wire reply (_Avoid_: snapshot, cached domain value), and **ETag**, the HTTP validator (_Avoid_: body hash, version number). Do not add a GitHub or Code hosting glossary entry.

## Open questions

**No owner decision needed.** The setting, client boundary and visible behavior are settled in #1947 and its parent; storage order, exact selection, miss behavior and tracer placement are implementation calls above. No separate settings for freshness, retries, representation rules or telemetry. Keep future watch and unrelated work out.

## Findings

The local #1971 commits `7b3331e74`, `2d7ac35c2` and `ca8674c14` are context only. The probe uses synthetic deliveries and a scripted service fake; its `304` assertion exercises the existing answer refusal, not a matching validator in the live Layer. Main's `GitHub.ts` directly proves that unhandled `304` currently fails. The planned live mock instead checks what the real client sends and reads, including a later page changing behind a validated first page. Neither the probe nor this plan proves a production watch, real GitHub redirect patterns, or rate-limit accounting on any live server.
