# GitHub writes for Code hosting

[Ticket #1972](https://github.com/kamp-us/tea-fabrika/issues/1972) · [Draft PR #3066](https://github.com/kamp-us/tea-fabrika/pull/3066) · `kalfa/codehost`

```ts
// Landed contract, abbreviated. CodeHost.get still reads; each writer is separate.
ChangeRequests.open(repository, ask: ChangeRequests.OpenAsk): Effect<Draft | Open, OpenError, OpenWriter>
ChangeRequests.close(id: ChangeRequestId, note?: Comment.Text): Effect<Closed, CloseError, CloseWriter>
ChangeRequests.openOrFind(repository, ask): Effect<Draft | Open, ReadError | WriteError | NoSuchBranch, CodeHost | OpenWriter>

// Under the exact open + close access grant:
// openOrFind → list live pulls for the exact source → return a match or POST once
// close with a note → GET pull #7 (Closed) → POST issue #7 comment (201) → return Closed
```

**Build open and close next; check posting still has dependencies.** The [reviewed wire head `103a5b04e`](https://github.com/kamp-us/tea-fabrika/commit/103a5b04e8bd16dc38fa98f2b1e4306615224222)
contains the private open, close and check write routes and tests. Its original wire base was `303acc824`.
[#3069](https://github.com/kamp-us/tea-fabrika/pull/3069) landed #1963 at `cd24ad76e` on `origin/main`.
The remaining independent slice is to supply its public writers and exact-source read through both GitHub layers,
and prove the shared laws and the [#3065 access grant boundary](https://github.com/kamp-us/tea-fabrika/issues/1963#issuecomment-7302959987).
It needs no check contract or GitHub check reader.

**Check build may proceed on approved pins; merge still waits.** The owner authorized stacked build work while
these tickets are open. That is authority to build against verified dependency code, not to invent a contract,
change this PR's base in this plan step, or waive a merge gate.

| Dependency                                                                                                              | Owns                                                               | Evidence and gate                                                                                                                                                                                                                                                    |
| ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [#1955](https://github.com/kamp-us/tea-fabrika/issues/1955) / [#3073](https://github.com/kamp-us/tea-fabrika/pull/3073) | Core check values and `Read.checks`                                | The draft at `25aae30f` has `Check`, `CheckSet`, and `Read.checks`, but GitHub's `checks` read still refuses there. Read the actual pin before building against it.                                                                                                  |
| [#1964](https://github.com/kamp-us/tea-fabrika/issues/1964) / [#3070](https://github.com/kamp-us/tea-fabrika/pull/3070) | Protected check writer, missing-commit error and shared law runner | `3289eae5` has only a plan. [Stacked build can use the pinned #1955 code](https://github.com/kamp-us/tea-fabrika/issues/1964#issuecomment-7307361899). Integrate only when #1964 supplies actual code at an approved pin or on main; draft names are not a contract. |
| [#1970](https://github.com/kamp-us/tea-fabrika/issues/1970)                                                             | GitHub `Read.checks` implementation and run decoding               | Open; no reader pin established here. The [round-trip handoff](https://github.com/kamp-us/tea-fabrika/issues/1970#issuecomment-7302736021) requires the real reader. Reuse its decoding where it fits.                                                               |

The private named-run lookup can be tested now; it is not `Read.checks`. Run #1964's shared write suite with
this writer and #1970's real GitHub read adapter over `@kalfa/github/test`, not a fake `CodeHost.get` or a
shadow check type. Read from the actual approved pins or landed code. #1972 stays open and #3066 stays draft
until the dependencies and combined round-trip are ready for landing.

## How the tools do it

Elm gives HTTP a decoder and returns a typed answer. Keep the GitHub JSON decoder at the edge and hand the
caller a Code hosting value. OTP puts serialized work behind one server. For simultaneous posts through a
single writer, use an Effect permit around the check lookup and write, with no new process, mailbox, or runtime.
The repository already uses `GitHub.route`, `call` and `pages` for the wire and uses Effect Schema for the answer.
Use `Effect.fnUntraced` for the adapter steps and let the core writer make one span per call.
[Elm HTTP](https://guide.elm-lang.org/effects/http.html),
[OTP gen_server](https://www.erlang.org/doc/apps/stdlib/gen_server.html),
[GitHub client source](../../kalfa/github/src/GitHub.ts).

GitHub's pull create, pull update and issue comment routes are the three writes needed for change requests.
Pull requests share issue comment routes. GitHub accepts `pull_requests: write` for a pull request comment.
Checks use the GitHub App's create and update routes. The read can filter by check name and page through runs.
Checked these fields against the repo-pinned `@octokit/openapi-types` 29.0.1 and the client’s typed route checker.
Effect is 4.1.3, Vitest 5.1.2, and fast-check 4.10.2 in the lockfile. The installed Effect guide and Semaphore source
cover the tracing and permit calls.
[Pull requests](https://docs.github.com/en/rest/pulls/pulls?apiVersion=2022-11-28),
[Issue comments](https://docs.github.com/en/rest/issues/comments?apiVersion=2022-11-28#create-an-issue-comment),
[Check runs](https://docs.github.com/en/rest/checks/runs?apiVersion=2022-11-28),
[Route checks](../../kalfa/github/src/internal/Check.ts).

Use the adapter boundary from [0048](../decisions/0048-each-adapter-is-an-entry-point.md),
[0049](../decisions/0049-kalfa-has-no-fixed-bottom.md) and
[0050](../decisions/0050-a-vendor-client-is-its-own-package.md). The core keeps no GitHub dependency. Per
[0060](../decisions/0060-delivery-lands-with-git.md),
[0071](../decisions/0071-delivery-moves-a-change-requests-branch-so-the-host-shows-it-merged.md) and
[0082](../decisions/0082-deliverys-wait-for-the-host-never-blocks-a-landing.md), Delivery may find an already closed
request after landing. A note still belongs there. A merged request gets no write.

## Adapter shape

Keep the routes and request schemas private to `/github`. Use the core Schema classes and error types at the
layer boundary. The sketch below names only the HTTP payloads. `CheckPost` decides which optional caller data
exists. Give core behavior a home in its existing values and writer. GitHub's route choices stay here.

```ts
// Sketch. Schemas for the GitHub wire.
const CloseBody = Schema.Struct({ state: Schema.Literal("closed") });
const CheckState = Schema.Union([
  Schema.Struct({ status: Schema.Literal("queued") }),
  Schema.Struct({
    status: Schema.Literal("completed"),
    conclusion: Schema.Literals(["success", "failure", "neutral"]),
  }),
]);
// Create also has name and head_sha. Update takes the existing numeric run id in the path.
```

### Open and close wiring

- Add `CodeHost.OpenWriter` and `CodeHost.CloseWriter` in `CodeHostGitHub.hosting`, so `layer` and `granted`
  expose both without changing existing service types. Use `writerOf("open", ...)` with `{ repository, ask }`
  and `writerOf("close", ...)` with `{ id, note? }`. Guard the exact repository and the corresponding action
  inside each writer before `ask` supplies the GitHub client. The default layer uses its login; the granted
  layer uses `sendWith` for every request. Use the landed `OpenAsk` schema and `Comment.Text`; the private
  `OpenPullAsk` need not duplicate the core ask.
- Turn the wire's `DuplicatePull` into `AlreadyOpen`, `MissingHead`/`MissingBase` into `NoSuchBranch`,
  `MissingPull` into `NoSuchChangeRequest({ id, ... })`, and `MergedPull` into `ChangeRequestEnded({ id, ... })`.
  Keep any redacted cause and preserve the common `WriteError` tags. The first two domain errors carry no ID.
  Use the original asked ID for both close errors. Neither writer implements `openOrFind`.
- Use `CodeHostTest.changeRequests(name, subject, options)` from `@kalfa/codehost/test`. Its subject needs
  a fresh layer seeded with `branches`, `changeRequests`, `issues` and `author`, plus `branch`, `comments`
  and `trouble("open" | "close", ...)` test controls. Put those controls over GitHub wire fixtures; let the
  public calls and their read-back use the real adapter. Run CR1, CR2, CR3-repeat, CR5 and CR7-adapter with
  the default layer because the shared subject reads the full list and individual requests. Test the exact
  access grant separately; do not add `read` to that grant to satisfy the suite.

### Exact-source lookup under the open access grant

The landed `ChangeRequests.openOrFind` calls `CodeHost.get(Read.changeRequests(...))` with a `Filter` naming
Draft and Open, a known source repository and an exact branch, and no author. The [#3065 requirement](https://github.com/kamp-us/tea-fabrika/issues/2669#issuecomment-7302959923)
is exactly the `open` and `close` actions on one repository, backed by `pull_requests: write` (and GitHub's
implicit `metadata: read`). Existing `guardedReads.changeRequests` requires broad `read` for every list,
so the landed helper alone cannot work with this grant. Fix that branch in `/github`, not the core helper.

- Use the existing list seam for the lookup (95%). Only the filter with exactly Draft and Open (both once,
  in either order), a known repository and exact branch in `source`, and no `author` can use `open` in
  place of broad `read`. The guard applies to the exact **target repository** on the read and runs before
  any page. Other lists and single-request reads still require `read`. A caller with `read` keeps the
  existing access; `close` does not confer this lookup. The landed `Read` value carries no caller marker,
  so the exception is for this query shape, not for any other request from `openOrFind`'s callers.
- On the `open` authorization path, page `ListPulls` on the target with `state: "open"` and
  `head: "<source-owner>:<branch>"`, no `base` filter, using the same grant token for all pages. The
  [REST list query](https://docs.github.com/en/rest/pulls/pulls?apiVersion=2022-11-28#list-pull-requests)
  and pinned `pulls/list` type accept `head`, but it is only a server-side narrowing hint, not repository
  identity. Check the answer's base repository before the existing translation can stamp it with the
  asked path. Use the shared pull decoder and `Filter.matches` on translated data. A different fork under
  the same owner, a case-only alias, another branch, an ended request and a gone source cannot match.
  Keep the existing exact core repository text and same-repository ID translation rules. No route to the
  fork itself and no generic list fallback under `open`.
- Preserve `Read.changeRequests`'s limit and ascending number order. Count only exact matches toward
  `most + 1`; do not stop after the first plausible result or first page. Unreadable or failed pages are
  not an empty lookup. The core returns the lowest-numbered match even if its target or draft flag differs
  from the ask. On empty it opens once. On `AlreadyOpen` it repeats the same guarded read once, returning
  the match, the read error, or `HostUnreadable` on a second empty list. Do not retry the POST or add a
  second helper in the adapter.

### Open

- Use `POST /repos/{owner}/{repo}/pulls` (201). Encode `head`, `base`, `title`, `body` and `draft` from
  the core ask. Use the bare branch as `head` for the same repository. For a fork under the same owner,
  also use the bare branch as `head` and send `head_repo` as the full `OWNER/REPO` of the fork. For a
  fork under another owner, send `owner:branch` as `head`. The target branch is in the repository
  named by the call. [GitHub CLI maintainer guidance and working example](https://github.com/cli/cli/issues/6462#issuecomment-1395446421).
- Reuse the `Pull` schema and the existing pull-to-change-request conversion in a private module shared by the
  read and write. Return a decoded `Draft` or `Open`. If the returned state, branches or repository identify
  a different change request, fail `WriteMayHaveApplied`. Compare same-repo identity by the existing repo-id
  rule, which keeps the caller's spelling. The landed CR1 expects the returned Draft/Open tag to agree with
  the requested draft flag. On a mismatch report `WriteMayHaveApplied`, not a value made from the ask.
  The host supplies the request number and newest commit.
- For a 422, decode the known validation entries from `ClientError.errors` with Schema. Recognize the duplicate
  pull request entry with the `PullRequest` resource, `custom` code and the exact existing-request message form
  for that head. Recognize missing head/base entries by the field and documented code where present, or the
  specific `Head sha can't be blank` / `Base sha can't be blank` custom entries only if a verified reply
  proves that form. The existing `missing` head/base fixtures are synthetic and are not live evidence.
  The [reported duplicate reply](https://github.com/google/go-github/issues/1441) identifies an owner
  and branch, not a fork's repository; `openOrFind` still checks the exact source on its reread.
  GitHub also uses generic `invalid` for `base` and for an ambiguous same-owner fork `head`. These
  replies cannot prove a missing branch. The exact-source list is a pull request lookup, not a branch
  lookup. An exact Git ref read in a private repository requires Contents read on that repository,
  which the exact access grant does not confer. Do not probe Contents with this grant, fall back to
  another login, or turn an empty pull list into `NoSuchBranch`. Keep the original definite `HostRefused`
  when absence cannot be proved. If known duplicate and missing entries coexist, prefer the known
  duplicate. Preserve the ordinary write error for `No commits between`,
  generic 422, 404, a rate limit, or a protected-branch message.
  [Invalid base report](https://github.com/SWE-agent/SWE-agent/issues/1158),
  [Invalid head report](https://github.com/cli/cli/issues/6462),
  [Wire PR](https://github.com/kamp-us/tea-fabrika/pull/3066),
  [Fabrikalfa PR](https://github.com/kamp-us/tea-fabrika/pull/3065),
  [GitHub validation errors](https://docs.github.com/en/rest/using-the-rest-api/troubleshooting-the-rest-api#validation-failed).

### Close

- Inside the writer, check the exact repository and `close` grant before any request. It already includes the
  pull request read, update and note rights. Use the same grant token for all calls. Read `GetPull` directly so
  the read is part of the write and has no extra public Code hosting span. At GET, 404 is
  `NoSuchChangeRequest`. Verify the returned repository and number before using the answer. A wrong
  target is `HostRefused` with `moved`. A definite read failure changes nothing. Map an unreadable
  preflight to a definite `HostRefused` with a redacted cause; the landed `CloseError` has no
  `HostUnreadable` case.
- `Merged` gives `ChangeRequestEnded` and sends no writes. `Closed` skips the PATCH. `Draft` and `Open`
  use `PATCH /repos/{owner}/{repo}/pulls/{pull_number}` (200) with only `state: "closed"`. Accept its
  decoded result only if it describes the same request in `Closed`. GitHub can merge between GET and PATCH.
  If GitHub definitively refuses PATCH, a follow-up GET may prove it is now merged or gone. Otherwise
  preserve the PATCH error. A successful PATCH answer that fails decoding or reports any other request or
  state gives `WriteMayHaveApplied`; do not post the note on that path.
- If a note was supplied, send it byte for byte via the existing `PostComment` route (201). Reuse the route's
  payload and decoder, without a separate comment writer call or repeat target check. If this call already
  closed the pull request, every note failure now gives `WriteMayHaveApplied`: GitHub definitely changed the
  request, even if it rejected the note. If the pull was Closed before the call, preserve the note write's
  normal error mapping. On success give the decoded `Closed`.
- A retry after a confirmed close and a definitely refused note reads Closed and sends only the note. If the
  note reply was unclear, read the thread before retrying: the [glossary](../../kalfa/codehost/GLOSSARY.md)
  says writing the same comment again posts a second comment. GitHub provides separate operations. A person
  can reopen the request between PATCH and POST or merge it between GET and PATCH. Work from GitHub's answers
  and do not claim an atomic close with note.

### Post a check

- Once the actual #1964 writer, ask, result, error and test subject are available, wire that protected writer
  into `hosting` for `layer` and `granted`. Use #1955's real check values. Build `CheckWrite.make` once per
  built writer, not per call. Map the private wire missing-commit result to #1964's error with the exact
  asked commit as specified there. Return the decoded host `Check`, not the requested state or a GitHub run.
  Do not add a second public writer or implement #1970's public read in this slice.
- Guard `postCheck` with the existing action. Use the same GitHub App installation login on lookup and write.
  Keep existing checks and statuses permissions as covered by the grant's tests. [0104](../decisions/0104-a-grant-records-what-the-host-really-opens.md)
  says the grant records what GitHub actually opens.
- Read pages of `GET /repos/{owner}/{repo}/commits/{ref}/check-runs`, where `ref` is the exact commit id. Send
  `check_name` and `filter: "all"`, and use `GitHub.pages` so a match on a later page is found. Decode
  `id`, `name` and `head_sha` for lookup. Check exact name and commit independently of the filter. Deduplicate
  the _same id_ if it appears twice. If GitHub lists multiple distinct exact matches and the writer cannot
  identify its own safely, give a definite refusal. If GitHub refuses to update another App's run, return
  that refusal. Never create another one after a failed PATCH.
- A complete successful lookup with no exact run uses `POST /repos/{owner}/{repo}/check-runs` (201), with
  `name` and `head_sha`. A matching run uses `PATCH /repos/{owner}/{repo}/check-runs/{check_run_id}` (200).
  Each uses the same state translator. `Pending` sends `queued` with no conclusion. `Passed`, `Failed` and
  `None` send `completed` with `success`, `failure` and `neutral` respectively. Only Actions can send
  a literal GitHub `pending`; only GitHub can set `stale`. Decode the response with the shared run-to-check
  mapping from 1970 where possible. Validate exact name, commit and, on update, id. Give the check read from
  that response. An unusable success answer gives `WriteMayHaveApplied`.
- A failed lookup is never an empty lookup. If GitHub explicitly identifies an unknown commit, map it to
  `NoSuchCommit`. For a 404 on the commit-scoped lookup, use the same visibility rule as the existing GET
  pull read: it means the commit cannot be found with this login. Keep 401, 403 and generic POST 422 on the
  normal error path. Capture the actual missing-commit reply from a test repository or existing fixture and
  pin the conversion, since the listing docs only show 200.
- One permit per built writer, from Effect 4.1.3 `Semaphore`. Put both read and write inside it.
  This serializes concurrent calls through that writer and prevents two callers both seeing absence. The cost
  is that check writes for different commits also wait during the lookup and one write. They need no new
  setting or keyed lock until actual load calls for one. Distinct workers have distinct permits.
  The GitHub endpoint provides neither conditional create nor a uniqueness key. After an unclear POST,
  the writer returns immediately with `WriteMayHaveApplied`. The next call looks on GitHub again instead of
  replaying the POST. A caller that requires a cross-worker guarantee must route posts for that key
  through one owner. No coordination service belongs in this adapter PR.
- This is a lookup for one named write, distinct from the public list of all checks. It must exhaust a
  successful exact-name lookup before selecting create. If a deliberately bounded lookup stops early,
  fail definitively and send no write. The GitHub 1,000 check-suite cap on the commit-scoped endpoint
  can hide an old run. If GitHub indicates a cut list, fail definitively. The adapter cannot guarantee it
  sees older entries when GitHub hides them without a signal.

### Failures and tracing

Use the existing `Client.writeError` for actual writes. For both `ServerError` and `Unavailable`, respect
the client's `mayHaveApplied` flag. Answer decode failures on writes and unusable successful write answers
also mean `WriteMayHaveApplied`. Rate limited, failed login, bad input and refused writes are definite
unless an earlier step of this same call already wrote. Use read-side mapping for a failed preflight and
keep unreadable preflight replies definite. Keep raw GitHub details in the existing redacted cause.
Do not retry a write after an unclear answer. The GitHub client's existing rate-limit retry knows that
a rate-limited call did not write.

Use the core writer span once, including on a guard refusal. `writerOf` owns `codehost.open` and
`codehost.close`; use #1964's protected writer for `codehost.postCheck` once available. The landed helper
owns `codehost.openOrFind`, uses the existing `codehost.get` span for each lookup, and has no `codehost.open`
span when a request is found. Close's private GET and note do not add public read or comment spans.
Use the existing naming for `vcs.change.id`, `vcs.change.state` and `vcs.ref.head.revision` where they apply.
No title, description, note, check name or grant secret in span attributes or events. Inner client HTTP spans
remain. No Telemetry import, dependency or setting.
[0063](../decisions/0063-every-kalfa-package-traces-every-step-and-spans-live-on-their-own-ledger-log.md),
[0079](../decisions/0079-spans-made-outside-the-app-reach-the-span-log-two-ways.md),
[OpenTelemetry VCS attributes](https://opentelemetry.io/docs/specs/semconv/registry/attributes/vcs/).

### Shared trace law for an instrumented adapter

The PC5 shared law also applies when a `codehost.postCheck` call contains the real adapter's GitHub client spans.
The memory subject still expects exactly one span total. The GitHub subject expects exactly one domain span, a
`github.pages` child and its first `github.call` for the named lookup. A held commit also gets one direct
`github.call` for its create or update; a missing commit gets none. The law checks the exact count, names,
parentage and route for every expected client span, not a filtered subset that could hide an extra span.
It checks ended status, the domain span's exact attributes, and privacy across all captured spans and events.
An extra domain or client span must fail the shared check. Do not disable the client tracing or change PC1.

The independent combined read keeps its documented error when GitHub cannot establish the newest state.
A separate GitHub fixture proves the confirmed Pending write and a subsequent ambiguous same-name read.
The existing PC1 fixture and its immediate readback assertion remain unchanged.

## Trace one close

1. The caller asks to close `org/project` change request 7 with a note. The grant opens `close` on that exact
   path. The GET answers Open.
2. PATCH answers 200 with change request 7 now Closed. The note POST returns 403. The adapter returns
   `WriteMayHaveApplied` with the refusal as a hidden cause, because the request changed.
3. The caller checks GitHub. The request is Closed and the note is absent. Once the refusal is resolved, the
   retry reads Closed, sends only the note, and gives that Closed value back. There is one note.

## Generators

Build on the existing scene arbitraries, `toPull` and the GitHub test client's typed answers. Draw paths,
branch names, commit ids and note text. Enumerate the branches below within each drawn world and assert the
set reached. A raw reply is for a response shape the OpenAPI description cannot express or for malformed JSON.

- **(o)** Open and Draft; same-repo and any fork form supported by the core ask; duplicate, each missing
  branch, empty diff, unrelated 422, wrong request in success, wrong state, malformed success. Include a
  valid title and real differing commits so the branch-error cases reach GitHub.
- **(c)** GET returns Draft, Open, Closed, Merged, missing, another number, malformed pull. Each gets a case
  with and without a note. Include a pull that was open but is found merged after a definite PATCH refusal.
- **(p)** A refusal or unclear response at each reached step: open POST, close GET/PATCH/note and check lookup,
  create or update. Draw witnesses for rate limiting, login, 4xx, 5xx, transport on either side of send, malformed
  success, and valid JSON that decodes to the wrong target. Include close PATCH success plus a definite note
  error, and Closed preflight plus the same error.
- **(k)** All four check states, and every previous-to-next state pair on one run. First and later-page match,
  case-sensitive near match, another commit, duplicate ids, conflicting distinct ids, missing commit, inaccessible
  repository response, and refused update. Seed an ambiguous create in two worlds, one that changed GitHub
  and one that did not.
- **(q)** Concurrent runs take two fibers through the same writer. Hold the first create open with
  `Deferred` so a second caller has a chance to start. Use one exact key and a separate test for release on failure.
- **(g)** Expired, wrong repository/case, missing action, and only the required action. Use the clock and
  granted GitHub client stand-ins already used by the grant tests. Give each case a valid wire ask so it reaches
  the intended guard. Capture spans on successes and failures with a sensitive string in the ask and token.
- **(s)** With an exact open + close grant, supply a valid list filter and page in earlier near matches:
  wrong fork under the same owner, case-only path or branch, branch prefix, gone source, and Closed or
  Merged. Separately return the right source with the wrong base repository. Put a live match on a later
  page and give it a different target. Use two exact live matches
  out of order; use a small limit to reach `TooMany`. Cover reuse, empty list then POST, a racing duplicate
  followed by a match or by another empty list, and failed or unreadable first and second pages. For
  each guard case keep every other check valid: wrong target repository or case, expired access grant,
  no `open`, absent/gone source, absent or wrong states, author set, unfiltered list, and single read.

## Laws

| Law                                                                                                                                        | Kind         | Inputs                                          | Plant, the wrong rule that turns it red                                                                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ------------ | ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G1 Open sends one POST with the exact encoded ask and returns GitHub's decoded Draft or Open                                               | test         | (o)                                             | swap head/base, drop draft, omit the full head_repo for a same-owner fork, use a bare head for a different-owner fork, or construct the result from the ask                                                                                                                                                                       |
| G2 Only proven duplicate and missing branches get their specific errors                                                                    | test         | (o)                                             | call any 422 AlreadyOpen, label an empty diff or an ambiguous invalid field missing, probe Contents from the raw open call, match a duplicate for the wrong head, or drop a known missing branch entry                                                                                                                            |
| G3 Close makes GET then only the writes its state and note need, against the exact requested number                                        | test         | (c)                                             | PATCH Closed, POST for Merged, write after 404 or mismatched number, or put the note in PATCH                                                                                                                                                                                                                                     |
| G4 Error tag reflects every visible write so far                                                                                           | test         | (p)                                             | map preflight 5xx to WriteMayHaveApplied, ignore mayHaveApplied, return a definite note error after closing, treat a malformed success as definite, or send a note after an unclear PATCH                                                                                                                                         |
| G5 Same commit and exact name updates the same run and returns the host value, across all states including None                            | test         | (k)                                             | stop after page one, probe by branch, compare names ignoring case, select another commit, drop the check id, write a commit status, leave the prior conclusion in the Pending request, or emit GitHub's reserved pending status                                                                                                   |
| G6 A failed lookup, ambiguous match or refused PATCH never issues a create. An unclear POST is resolved by lookup before the next mutation | test         | (p), (k)                                        | turn a failed list into empty, select an arbitrary distinct run on collision, fall back to POST on PATCH refusal, or replay a POST                                                                                                                                                                                                |
| G7 One writer serializes concurrent calls through the lookup and mutation. Its permit is released on failure                               | test         | (q)                                             | lock only the POST or forget to release on error                                                                                                                                                                                                                                                                                  |
| G8 Granted calls use the corresponding action and the grant's token for every route, including pages and notes                             | test         | (g)                                             | bypass expiry, lowercase the repository, require read/comment for a close note, or use the default token                                                                                                                                                                                                                          |
| G9 Each public call has one ended Code hosting span. It records safe standard attributes and excludes secret and body text                 | test         | (g)                                             | trace adapter and writer twice or annotate the note or token                                                                                                                                                                                                                                                                      |
| G10 Both GitHub layers provide the exact core writer services. Reads and old writers keep their types                                      | type         | no generated data, compiler checks the contract | leave the grant layer read-only, widen a return to any change request, or introduce a GitHub-specific requirement in a public method                                                                                                                                                                                              |
| G11 Core open/close and check write laws pass against the GitHub layers. Check reads back through the real adapter                         | shared tests | core runners, each with its own generators      | bypass the actual writer/read with the fake, fail Closed-with-note, or insert a second run for the same commit and name                                                                                                                                                                                                           |
| G12 Exact-source Draft/Open lookup works under only open + close and does not open general reads                                           | test         | (s)                                             | require broad read, admit a wider filter, skip the target/expiry/action guard, send a page with the default token, omit the head filter or add a base filter, accept a same-owner fork or wrong base repository, stop at page one, drop the cap or sort, turn an unreadable page into empty, or repeat the POST after a duplicate |

No new lint shape rule. The existing import boundary still keeps vendor code out of core. For the live GitHub
behaviors the fake cannot establish, see the validation below.

## Files

Paths are under `kalfa/codehost`. Estimates are for changes **after** `103a5b04e`.

| File                                                                                                                 | Product lines expected | Change                                                                                                                                    |
| -------------------------------------------------------------------------------------------------------------------- | ---------------------: | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `src/github/Routes.ts`                                                                                               |                    1–8 | Type the scoped pull list query; reconcile check list routes with #1970 without replacing the private named lookup with the public reader |
| `src/github/Pull.ts`                                                                                                 |                   0–10 | Reuse the proven pull translation; share identity validation if needed for the scoped list                                                |
| `src/github/ChangeRequestWrites.ts`                                                                                  |                   8–25 | Use the core ask and note, translate private refusals and validate the returned draft tag                                                 |
| `src/github/CheckWrite.ts`                                                                                           |                  10–30 | Adapt the private write to the real #1964 input, error and result; reuse #1970's run decoder where possible                               |
| `src/github/Client.ts`                                                                                               |                      0 | Keep the proven flag and preflight mapping                                                                                                |
| `src/github/CodeHostGitHub.ts`                                                                                       |                  35–70 | Supply the core writers in both layers; authorize and route the exact-source pull lookup; build one check permit per writer               |
| `src/github/ChangeRequestWrites.test.ts`, `src/github/CheckWrite.test.ts`, and GitHub adapter tests and test support |                      0 | Keep G1–G7; add public layer and grant laws and the shared subjects on `@kalfa/github/test`                                               |
| `src/github/CodeHostGitHub.types.test.ts`                                                                            |                      0 | G10 for open/close first, then the actual check writer                                                                                    |
| `README.md`                                                                                                          |              6–12 docs | Document the new calls, the exact lookup's access boundary, the partial close result and GitHub check retry behavior                      |

No new glossary word. Change request, close, comment, check and may have applied already have terms with
_Avoid_ lines. No new dependency or setting. The route limits and status codes describe GitHub. Local serialization
is part of the write rule.

## Size

1. **Done on the reviewed head:** Private adapter routes, wire code, and seven G1–G7 tests. Preserve them.
2. **Independent implementation next:** Wire open and close against #3069 in both GitHub layers, implement
   the scoped lookup, run the five landed shared laws and prove G8–G12 for open and close. Roughly 6–8 files,
   45–100 product lines plus tests, 2–3 agent hours. It can be green before check work and unblocks #3065's
   adapter contract, but does not complete #1972.
3. **Dependent implementation:** Wire checks where approved dependency pins provide actual code. Use #1955's
   values, #1964's writer and law runner and #1970's real reader. Keep G5–G7, finish G8–G11 for checks, and
   rerun both slices on the combined stack. Roughly 4–6 files, 15–45 product lines plus tests, 2–3 agent
   hours after the interfaces are available. Build on the stack before landing if ready; do not merge #3066
   or close #1972 before its open dependencies land and the combined laws pass.

## Validation

Use `pnpm format`, `pnpm lint`, then run the new GitHub test files by path and
`nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/codehost`. For the finished change use
the affected and whole-repo checks in AGENTS.md. No host process, Electron or signal tests are needed.

**Existing evidence, not rerun by this plan.** The [#1972 review record](https://github.com/kamp-us/tea-fabrika/issues/1972#issuecomment-7303162571)
reports 182 package tests at full depth, typecheck, lint and 48 repo checks passed at `103a5b04e`. The
[#3066 evidence](https://github.com/kamp-us/tea-fabrika/pull/3066) records four open/close tests that went red
before build and three passing check wire tests, including all 16 state pairs and the one-writer concurrency case.
[Independent review](https://github.com/kamp-us/tea-fabrika/pull/3066#issuecomment-7303120867) planted pull identity,
partial close, check pagination and run identity breaks; the reviewed head adds the transport and rate-limit cases
at each check step. This proves the wire slice on the fake, not the public writers, the scoped lookup or live GitHub.

**No live proof is authorized for this run.** Missing-branch and missing-commit classification and
completed-to-queued behavior have fixture-only evidence in this change. Stack approval does not authorize live tests.
Only with explicit authority for a designated writable
GitHub App test repository, capture sanitized 422 duplicate, head missing and base missing replies and the missing-commit
lookup reply. Verify completed-to-queued PATCH keeps the same run ID and the real GitHub read adapter returns Pending.
A stand-in cannot establish what GitHub returns or permits. Keep an authorized automated live case in a CI-only
`*.integration.test.ts`, never on the laptop. If GitHub refuses a reset, record the exact state pair and refusal and
bring that mismatch back before claiming the contract. Do not create a second run as a fallback.

## Open decisions

- **Live evidence:** The owner must name and authorize the disposable repository and App before any live test.
  This does not block the independent fake-backed build. Without live evidence, report the gap rather than treating
  the synthetic replies and state transitions as proof.
- **Ambiguous missing branch:** If the authorized proof still yields only `invalid`, the exact grant cannot tell
  missing from invalid input. Keep definite `HostRefused` (95%). Satisfying `NoSuchBranch` for those replies would
  require an owner decision on the acceptance limit or a separately authorized capability; do not widen #3065.
- **Check reset:** If live proof rejects a completed-to-queued transition, bring that exact state pair back for
  an owner decision. Current evidence does not establish a conflict. Keep the existing one permit per built
  GitHub writer layer (95%); no guarantee across workers is implied, and no coordination is in scope.

## Findings

- The [parent sketch](https://github.com/kamp-us/tea-fabrika/issues/1755) puts writes on `CodeHost`.
  Landed #3069 separates reads and write capabilities. Its `ChangeRequests` module, `CodeHost` writer tags,
  `Errors` and `CodeHostTest.changeRequests` are the contract, not the sketch.
- GitHub validates duplicate and missing-branch creates under the same 422 status. Its public REST schema
  specifies general validation fields rather than a stable discriminator for these two cases. Keep narrow
  fixtures and preserve the definite generic refusal for anything the adapter cannot prove.
