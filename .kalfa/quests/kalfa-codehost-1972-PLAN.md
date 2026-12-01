# GitHub writes for Code hosting

[Ticket 1972](https://github.com/kamp-us/tea-fabrika/issues/1972). Shared tooling under `kalfa/codehost`. Base `303acc824`.

```ts
// Sketch of the core contract used by the adapter. Use the actual tags, schemas and writer factories
// from the core tickets when wiring the layers.
open(repo, ask: OpenAsk): Effect<Draft | Open, AlreadyOpen | NoSuchBranch | WriteError>
close(ref: ChangeRequestId, note?: string): Effect<Closed, NoSuchChangeRequest | ChangeRequestEnded | WriteError>
postCheck(repo, commit: CommitId, post: CheckPost): Effect<Check, NoSuchCommit | WriteError>

close(ref, "Landed as 88ab…")
// GET pull #7 → Closed
// POST issue #7 comment → 201
// returns Closed
```

Route definitions, request encoding, response decoding and GitHub-specific tests can start now.
[1963 owns the open and close contract and laws](https://github.com/kamp-us/tea-fabrika/issues/1963).
[1964 owns the check writer and laws](https://github.com/kamp-us/tea-fabrika/issues/1964).
Both are open. Neither public writer exists on main. The existing `open`, `close` and `postCheck` grant actions
are permission names. They prove nothing about a service method. Current main provides a read-only
`CodeHost`, plus separate writers for commits and comments. Fit the services landed by the core tickets.
[The parent sketch](https://github.com/kamp-us/tea-fabrika/issues/1755) is the source for the call behavior.

[1955 owns the check values and read contract](https://github.com/kamp-us/tea-fabrika/issues/1955).
[1970 owns the GitHub implementation of that read](https://github.com/kamp-us/tea-fabrika/issues/1970).
The 1964 shared law must post through this adapter and read back through the real GitHub `Read.checks` on
`@kalfa/github/test`. Use 1970 when it lands, or coordinate a shared branch for the read and write laws. The write's
private lookup is enough for early adapter tests. A fake that implements `Read.checks` would skip the shared
round-trip.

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

### Open

- Use `POST /repos/{owner}/{repo}/pulls` (201). Encode `head`, `base`, `title`, `body` and `draft` from
  the core ask. Use the bare branch as `head` for the same repository. For a fork under the same owner,
  also use the bare branch as `head` and send `head_repo` as the full `OWNER/REPO` of the fork. For a
  fork under another owner, send `owner:branch` as `head`. The target branch is in the repository
  named by the call. [GitHub CLI maintainer guidance and working example](https://github.com/cli/cli/issues/6462#issuecomment-1395446421).
- Reuse the `Pull` schema and the existing pull-to-change-request conversion in a private module shared by the
  read and write. Return a decoded `Draft` or `Open`. If the returned state, branches or repository identify
  a different change request, fail `WriteMayHaveApplied`. Compare same-repo identity by the existing repo-id
  rule, which keeps the caller's spelling. Compare the requested draft flag to the answer only if the core
  contract makes it a requirement. The answer supplies the request number and newest commit.
- For a 422, decode the known validation entries from `ClientError.errors` with Schema. Recognize the duplicate
  pull request entry with the `PullRequest` resource, `custom` code and the exact existing-request message form
  for that head. Recognize missing head/base entries by the field and documented code where present, or the
  specific `Head sha can't be blank` / `Base sha can't be blank` custom entries. Use a verified JSON example of
  each before treating its shape as exact. GitHub also uses the generic `invalid` code for `base` and for
  an ambiguous same-owner fork `head`. Those replies alone cannot prove a branch is missing. The raw
  open call in the wire PR uses pull request permissions. It returns a definite `HostRefused` for these
  replies. The core writer's narrow lookup in 1963 lists pull requests to find an existing open request.
  Confirming branch absence would take a separate exact Git ref read with Contents permission on the
  named repository. Any exact ref probe stays inside the GitHub adapter. Keep the original refusal
  whenever that read is unavailable or cannot confirm absence. If a known duplicate and a missing
  entry coexist, prefer the proven matching duplicate. Preserve the ordinary write error for `No commits between`,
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
  `NoSuchChangeRequest`. Verify the returned number before using the answer. A mismatched number is
  `HostRefused` with `moved`. A definite read failure changes nothing. Map an unreadable preflight to a
  definite `HostRefused` with a redacted cause if the core contract offers no more specific error.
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

- Guard `postCheck` with the existing action. Use the same GitHub App installation login on lookup and write.
  Keep existing checks and statuses permissions as covered by the grant's tests. [0104](../decisions/0104-a-grant-records-what-the-host-really-opens.md)
  says the grant records what GitHub actually opens.
- Read pages of `GET /repos/{owner}/{repo}/commits/{ref}/check-runs`, where `ref` is the exact commit id. Send
  `check_name` and `filter: "all"`, and use `GitHub.pages` so a match on a later page is found. Decode
  `id`, `name` and `head_sha` for lookup. Check exact name and commit independently of the filter. Deduplicate
  the *same id* if it appears twice. If GitHub lists multiple distinct exact matches and the writer cannot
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

Use the core writer span once, including on a guard refusal. Wire `codehost.open`, `codehost.close` and
`codehost.postCheck` through the one place that owns spans. Use the existing naming for `vcs.change.id`,
`vcs.change.state` and `vcs.ref.head.revision` where they apply. No title, description, note, check name
or grant secret in added span data. Inner client HTTP spans remain. No Telemetry import, dependency or setting.
[0063](../decisions/0063-every-kalfa-package-traces-every-step-and-spans-live-on-their-own-ledger-log.md),
[0079](../decisions/0079-spans-made-outside-the-app-reach-the-span-log-two-ways.md),
[OpenTelemetry VCS attributes](https://opentelemetry.io/docs/specs/semconv/registry/attributes/vcs/).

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

## Laws

| Law | Kind | Inputs | Plant, the wrong rule that turns it red |
|---|---|---|---|
| G1 Open sends one POST with the exact encoded ask and returns GitHub's decoded Draft or Open | test | (o) | swap head/base, drop draft, omit the full head_repo for a same-owner fork, use a bare head for a different-owner fork, or construct the result from the ask |
| G2 Only proven duplicate and missing branches get their specific errors | test | (o) | call any 422 AlreadyOpen, label an empty diff or an ambiguous invalid field missing, probe Contents from the raw open call, match a duplicate for the wrong head, or drop a known missing branch entry |
| G3 Close makes GET then only the writes its state and note need, against the exact requested number | test | (c) | PATCH Closed, POST for Merged, write after 404 or mismatched number, or put the note in PATCH |
| G4 Error tag reflects every visible write so far | test | (p) | map preflight 5xx to WriteMayHaveApplied, ignore mayHaveApplied, return a definite note error after closing, treat a malformed success as definite, or send a note after an unclear PATCH |
| G5 Same commit and exact name updates the same run and returns the host value, across all states including None | test | (k) | stop after page one, probe by branch, compare names ignoring case, select another commit, drop the check id, write a commit status, leave the prior conclusion in the Pending request, or emit GitHub's reserved pending status |
| G6 A failed lookup, ambiguous match or refused PATCH never issues a create. An unclear POST is resolved by lookup before the next mutation | test | (p), (k) | turn a failed list into empty, select an arbitrary distinct run on collision, fall back to POST on PATCH refusal, or replay a POST |
| G7 One writer serializes concurrent calls through the lookup and mutation. Its permit is released on failure | test | (q) | lock only the POST or forget to release on error |
| G8 Granted calls use the corresponding action and the grant's token for every route, including pages and notes | test | (g) | bypass expiry, lowercase the repository, require read/comment for a close note, or use the default token |
| G9 Each public call has one ended Code hosting span. It records safe standard attributes and excludes secret and body text | test | (g) | trace adapter and writer twice or annotate the note or token |
| G10 Both GitHub layers provide the exact core writer services. Reads and old writers keep their types | type | no generated data, compiler checks the contract | leave the grant layer read-only, widen a return to any change request, or introduce a GitHub-specific requirement in a public method |
| G11 Core open/close and check write laws pass against the GitHub layers. Check reads back through the real adapter | shared tests | core runners, each with its own generators | bypass the actual writer/read with the fake, fail Closed-with-note, or insert a second run for the same commit and name |

No new lint shape rule. The existing import boundary still keeps vendor code out of core. For the live GitHub
behaviors the fake cannot establish, see the validation below.

## Files

Paths are under `kalfa/codehost` unless named otherwise. File names in the sketch may follow existing modules
landed by the prerequisite work.

| File | Product lines expected | Change |
|---|---:|---|
| `src/github/Routes.ts` | 45–65 | Define and type-check only the write routes and lookup still needed after 1970 |
| `src/github/Pull.ts` | 55 moved, 0–10 new | Share existing pull conversion with the writes. Keep current GitHub read behavior |
| `src/github/ChangeRequestWrites.ts` | 110–150 | Encode open, classify known refusals, read and close, send note and track which step wrote |
| `src/github/CheckWrite.ts` | 80–120 | Exact run lookup, payload, create or update, verify the returned check |
| `src/github/Client.ts` | 2–12 | Respect the write flag and share definite preflight mapping if both writers need it |
| `src/github/CodeHostGitHub.ts` | 15–35 | Supply the core writers from the default and grant-backed layers and build the check permit |
| `src/github/ChangeRequestWrites.test.ts`, `src/github/CheckWrite.test.ts`, test support if needed | 0 | Wire laws G1–G9 and real GitHub shared-law subjects |
| `src/github/CodeHostGitHub.types.test.ts` | 0 | G10 |
| `README.md` | 6–12 docs | Document the new calls, the partial close result and GitHub check retry behavior |

No new glossary word. Change request, close, comment, check and may have applied already have terms with
_Avoid_ lines. No new dependency or setting. The route limits and status codes describe GitHub. Local serialization
is part of the write rule.

## Size

About 9 files, 250–380 new product lines plus test code, about 5 agent hours with core contracts and real
GitHub reply examples in hand.

1. Adapter-local route laws and wire code. Test encoding, pull decoding, close transitions, check lookup and
   write selection on `@kalfa/github/test`. Build these from wire types and already-existing pull/change
   values. Reuse as private code in the final adapter. No duplicate public services or domain schemas.
2. Once 1963 lands, wire open/close into both GitHub layers and run their shared laws. This slice can be green
   on its own. If the lead splits the ticket to land it early, the open/close PR can merge under its own scope
   and 1972 stays open for the check work. Otherwise the two slices stay in one PR.
3. Once 1964 lands, wire postCheck into both GitHub layers and run its shared laws. Use 1970's check read and
   conversion when available. Finish the combined round-trip before calling 1972 complete.

## Validation

Use `pnpm format`, `pnpm lint`, then run the new GitHub test files by path and
`nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/codehost`. For the finished change use
the affected and whole-repo checks in AGENTS.md. No host process, Electron or signal tests are needed.

The fake proves routes, decoding, error handling and transitions it is told to model. Before relying on
live behavior, capture sanitized 422 duplicate, head missing and base missing responses, and the missing-commit
lookup response on a designated writable GitHub App test repository. In the same environment, verify that PATCH
from completed to queued keeps the run id and reads back Pending. A stand-in cannot establish what GitHub
actually returns or permits. Reuse an authorized test App/repository when one is available. Keep any automated
live case in a CI-only integration test. This plan step made no live writes. If the pending transition fails
on GitHub, report that precise state pair. Creating a second run would break the ticket's stated contract.

## Open questions

- Does the same check key need simultaneous writes from separate workers to guarantee one run? Recommend one
  writer per key for this PR, 85%. GitHub has no atomic create-or-update. Multiple writers need coordination at
  the caller, which is a separate design and adds a dependency.
- Is a writable GitHub App test repository available for the reply and completed-to-queued checks?

## Findings

- The [parent sketch](https://github.com/kamp-us/tea-fabrika/issues/1755) puts writes on `CodeHost`. Main's
  [CodeHost service](../../kalfa/codehost/src/CodeHost.ts) and its writers already separate reads from write
  capabilities. Only the core tickets can settle their new public shape.
- GitHub validates duplicate and missing-branch creates under the same 422 status. Its public REST schema
  specifies general validation fields rather than a stable discriminator for these two cases. Keep narrow
  fixtures and preserve the definite generic refusal for anything the adapter cannot prove.
