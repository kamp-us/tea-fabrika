# Plan for opening and closing a change request

```ts
// Sketch of two signed POST /grants bodies, each sent as its own ask.
{
  _tag: "OpenChangeRequest",
  repository: "kamp-us/tea-fabrika",
  source: "umut/fabrikalfa-proof-2669",
  target: "main",
  title: "fabrikalfa draft proof",
  description: "Throwaway proof of a draft open and close."
}
{
  _tag: "CloseChangeRequest",
  on: { repository: "kamp-us/tea-fabrika", number: 42 },
  note: "The fabrikalfa draft proof is complete."
}
```

[Ticket](https://github.com/kamp-us/tea-fabrika/issues/2669) · [Draft PR](https://github.com/kamp-us/tea-fabrika/pull/3065) at `4271beeac` · [Grant route decision](https://github.com/kamp-us/tea-fabrika/issues/2668#issuecomment-7267599073) · [Grant route base](https://github.com/kamp-us/tea-fabrika/pull/3064) at `ad10d994d`

## Status and build order

Build on the reviewed grant-route base now. [#2668's deployment and merge](https://github.com/kamp-us/tea-fabrika/issues/2668#issuecomment-7307349002) do not gate local implementation. P1 and P2 are already red at the missing route handlers. Build the strict schemas, pre-grant dispatch and refusal checks, record schemas and ledger round trips (P1–P3), and prepare request and safe-result mapping against the landed types. Test the parts that end before a host write; do not change the assertions to make the full route green before wiring is real.

[The core landed on main at `cd24ad76e`](https://github.com/kamp-us/tea-fabrika/commit/cd24ad76e) for [#1963](https://github.com/kamp-us/tea-fabrika/issues/1963#issuecomment-7303490852), but is not in this branch's ancestry. It exports `ChangeRequests.OpenAsk`, `CodeHost.OpenWriter`, `CodeHost.CloseWriter`, and `CodeHostTest.changeRequests`. Use the landed contract when it is available in the checkout, not local copies of its types. `openOrFind(repo, ask)` needs `CodeHost` and `OpenWriter` and returns Draft or Open; `close(id, note?)` needs `CloseWriter` and returns Closed. The route still allows an absent description: supply an empty string for that case because core `OpenAsk` requires `description`. Pass supplied text unchanged.

[Adapter PR #3066](https://github.com/kamp-us/tea-fabrika/pull/3066) is draft at `103a5b04e`: private wire calls are present, but the published head does not supply the scoped change request writers. [#1972 reports integration resumed](https://github.com/kamp-us/tea-fabrika/issues/1972#issuecomment-7307389636). Its check writer and reader work are not needed here. Only the real scoped GitHub adapter may enable writes. Do not use memory, a local substitute writer, an unscoped login or a second tool route. P4–P6 write-path proof, including Workerd against `@kalfa/github/test` at the HTTP boundary, needs that real adapter wired into the Worker.

## Sources and existing code

- Elm uses named messages and explicit dispatch. Apply that to the two tagged asks in the existing Worker endpoint. This one-request flow has no long-lived actor state. [Elm Architecture](https://guide.elm-lang.org/architecture/)
- GitHub's REST API lists and creates pull requests, sets `draft` on creation and closes a pull request by updating its state. The issue-comments route accepts Pull requests write for a comment on a pull request. Code hosting owns those calls, including exact branch and repository identity and its already-open recovery. [Pull request endpoints](https://docs.github.com/en/rest/pulls/pulls?apiVersion=2022-11-28) · [Create an issue comment](https://docs.github.com/en/rest/issues/comments#create-an-issue-comment) · [Decision 0101](../decisions/0101-fabrikalfa-exists-so-we-can-leave-github.md)
- GitHub's installation-grant request can select a repository and permissions. Code hosting already maps `open` and `close` to the same Pull requests write permission. The app model already has both relations and both typed checks. [GitHub App installation access token](https://docs.github.com/en/rest/apps/apps#create-an-installation-access-token-for-an-app) · [Host permissions](../../kalfa/codehost/src/github/Permissions.ts) · [App model](../../fabrikalfa/src/Model.ts)
- The signed route, permission proof, key lookup, grant records and revoke already work together. Reuse `Ask.serve`, the private `Passed.guard` and scoped operation branch of `Grant.run`, and `Record.keep`. Fit the new operation in those existing dispatches. The Worker tests already use Alchemy local dev with real Workerd, a real Ledger object and `@kalfa/github/test` for HTTP. This checkout locks Effect 4.1.3, Alchemy 2.0.0-beta.85 and Vitest 5.1.2. [Ask](../../fabrikalfa/src/Ask.ts) · [Grant](../../fabrikalfa/src/Grant.ts) · [Records](../../fabrikalfa/src/Record.ts) · [Workerd fixture](../../fabrikalfa/src/grant.integration.test.ts) · [Lockfile](../../pnpm-lock.yaml) · [Cloudflare local runtime](https://developers.cloudflare.com/workers/testing/miniflare/)

## Shape and flow

Use Effect Schema with strict excess-field handling and the tagged body above. Reuse Code hosting's repository path, its `ChangeRequestId`, the git branch name schema used by `ChangeRequest.SourceBranch` and `Comment.Text` for the close note. The title requires a visible character. Preserve supplied text and branch spelling. The source lives in the selected repository. An open always asks for a draft. Accept an optional description and require the close note. Repository relationships and the existing settings remain the place to say who may ask. Draft, same-repository source and a required note are part of this ask's contract.

Both asks request exactly `["open", "close"]` on the target repository. Before key lookup or a host request, `Passed.guard` checks and records both permissions. Keep the existing App fetch check, grant failure handling, zero wait and no redirects for signed writes, and revoke the scoped access grant when the operation ends. Force widening off for these asks and require the adapter to reject any extra raw GitHub permission, including a mapped permission at an extra level or a permission that grants no complete Code hosting action. The raw response may contain Pull requests write and GitHub's automatic Metadata read. A fresh grant with the right actions and the wrong repository is still refused. The close note uses the same scoped credential through Code hosting's close. No separate `comment` or broad `read` grant is needed.

Use a write record per host operation reached, with the existing asker, ask ID and timestamp fields. The open record stores repository and branch names and returns the resulting change request ID and its Draft or Open state. The close record stores the requested change request ID and a Closed result. Map the landed error unions exhaustively to safe reasons: `openOrFind` has read and write failures plus `NoSuchBranch`, and consumes `AlreadyOpen` itself. `close` has write failures plus `NoSuchChangeRequest` and `ChangeRequestEnded`. Keep `WriteMayHaveApplied` as `write_may_have_applied`. Titles, descriptions, notes, credentials and raw host replies are excluded from records and responses. Add both records to the existing union and the shared stream, under distinct child names. Follow the comment write pattern for interruption, ledger retries with the same entry ID and 503 if the ledger still cannot keep the record. If a host error becomes uncertain, read back the outcome before retrying. Closing can post a second note if a caller repeats it, including when the host already shows Closed.

Close and note are two host writes. If the close took effect and the note fails or its reply disappears, Code hosting returns `WriteMayHaveApplied`; keep that result in the record. A known refusal applies only when neither write changed anything. Already Closed still gets the note; Merged gets no write. The Worker never silently retries either step.

```ts
// Sketch of successful record data, with existing branded schemas in product code.
type OpenResult = { _tag: "FoundOrOpened"; id: ChangeRequestId; state: "Draft" | "Open" }
type CloseResult = { _tag: "Closed" }
// Each result also has a Failed case with a typed, safe reason.
```

1. The existing bearer names the asker. The Worker decodes the open input and records the checks for open, close and the App key.
2. Code hosting asks for the exact grant. The Worker keeps the grant record, calls `openOrFind` with draft set, then records the resulting ID and state. A repeated ask gets a fresh ask ID and returns the same change request. The host sees one create POST for the source branch.
3. The close ask names the returned ID and supplies its note. The Worker checks the same relations and asks for the same scope. Code hosting closes and posts the note. The Worker keeps the close record before returning 200. The response remains `{ records }`.

## Laws

| Law | Kind and inputs | Product change that makes it fail |
| --- | --- | --- |
| P1. A signed valid ask reaches both checks on the given repo. Bad bearer and bad data use existing 401 and 400 behavior and touch neither host nor ledger. | Route test with current `World.send`. Generated (a), (b), (c), (d), (e). Generate valid variants whose relations then refuse, so valid body dispatch is testable independently of a host write. | Drop a tag or allow an extra property, trim a note, decode the wrong ID, sign in from a body field, or carry on after refusal. Test exact body values in the write path when available. |
| P2. Either missing action stops both asks before key access and host traffic. | Route test with current `World.send`, generated (f). Check both decision records and the exact repository object. | Check only the action named by the ask, or check permissions on a different repo. |
| P3. Both record variants round trip through the shared ledger, correlate with their asks, and use distinct child IDs. Prior variants still decode. | Schema and memory-ledger test, generated (g). Use the existing common record generators and include secret-looking input values when the record is built by the operation. | Keep the wrong branch, ask ID or change request ID, share an entry ID, keep raw input or host payload, or drop an existing union member. |
| P4. The signed writes require an exact, unexpired, single-repository grant. They use that grant and revoke it. | Route test with `@kalfa/github/test`, generated (h). Inspect the raw grant request, response-side refusal, credentials and order. | Add `read` or `comment`, accept an extra raw permission seen only in the GitHub response, skip revoke, or use the App JWT to write. |
| P5. Under exactly open + close, open creates one draft, then a repeated open finds the same ID with no second create. If a concurrent open wins, the scoped reread finds its ID. A close posts one note on that ID. Each answer and ledger row records the right outcome. | Route test through the real scoped adapter with `@kalfa/github/test` and one hosted Workerd scenario exercising both operations end to end, (a), (i). Workerd uses a fixed sequence given its startup cost. | Require broad read for either lookup, create twice, accept a different source repository or branch, require the same target branch for a match, drop draft, close the wrong change request, omit the note, or forget a record. |
| P6. Host failure is recorded honestly and a ledger retry cannot cause an extra host write. An uncertain operation is never silently replayed. | Route test with generated cases (j), limited to the failures the upstream writers expose. | Treat an unknown or partial close as a known refusal, rerun the host operation during a ledger retry, acknowledge an unkept result, or replay a close note on an uncertain response. |

## Generators

- (a) Valid open and close bodies with distinct same-repository branch names, slash inside a branch, and exact Unicode Markdown in the close note. Exercise absent and present description.
- (b) Valid bearer with one malformed open field at a time: repository path, source, target, or blank title.
- (c) Valid bearer with one malformed close field at a time: repository path, a nonpositive or nonintegral number, or a blank note.
- (d) Valid bearer and otherwise valid body with an extra field at the top or in the change request ID. Cover extra identity, action, draft and fork controls.
- (e) Valid bodies with missing or unknown bearer.
- (f) Authenticated asks with only the open relation, only the close relation, or both relations on a different repository. Each case reaches both checks.
- (g) Existing and new record variants, with fresh ask IDs, valid branded targets, each success state and each safe failure variant.
- (h) Exact scope and a rejection case for each guard: wrong repository or case, missing permission, expired grant, Pull requests admin, unrelated recognized permission insufficient to grant a whole action, and an unrecognized extra key. Other fields valid in each case.
- (i) New draft, repeated open under a fresh exact grant, an existing Draft or Open on the same source with a different target, a same-named source branch in another repository, a concurrent create between the empty lookup and `AlreadyOpen`, and close with a note. Upstream laws own additional state cases, including already Closed and Merged. The app checks that those outcomes are reported faithfully.
- (j) Definite host refusal, uncertain write, applied close followed by refused or uncertain note, and ledger failure before and after a write. The partial close must never look like a definite refusal. Use scoped ledger failures to check that one retry appends the same result once.

## Files

| File | Work | Product lines expected |
| --- | --- | ---: |
| `fabrikalfa/src/ChangeRequest.test.ts`, `fabrikalfa/src/laws.test-support.ts` | Start with P1 and P2 using the existing route world. Add adapter cases after the dependency lands. | 0 |
| `fabrikalfa/src/ChangeRequest.ts` | Define the two asks, call the delivered writers, keep each result. | 90–130 |
| `fabrikalfa/src/Ask.ts`, `Grant.ts`, `Record.ts`, `Record.test.ts` | Add small dispatch and record cases to existing code. Coordinate shared files with the other lanes. | 45–75 |
| `fabrikalfa/src/grant.integration.test.ts`, `grant-worker.test-support.ts`, `github-answers.test-support.ts` | Reuse existing Workerd boot, signed calls and ledger inspection for P5. | 0 |
| `fabrikalfa/GLOSSARY.md` | Extend Grant route to include these asks. No new domain word. Inherit Change request, Draft and Closed from Code hosting. | 3–6 |

## Size

1. Start with the published P1 and P2 laws. Build the schemas, pre-grant checks and P3 now on the ticket branch. Two route test files, about 75–120 test lines and one agent hour for the initial laws.
2. Finish route and record wiring with the landed core and the real scoped adapter. About five product files total across the first two slices, 140–210 product lines and three to five agent hours including the focused route and record tests. Follow the repo's narrow check rules.
3. Once that wiring is available, prove P4–P6 and run hosted Workerd in CI or a cloud session using its existing test command. Three Workerd test files, about 60–110 test lines and two agent hours. An in-process route test alone cannot verify Workerd's bindings, WebCrypto and Durable Object ledger calls. Live proof is separate.

## Live proof

This proof is outside the current build brief. Do not deploy, make production writes, send live signed asks or request approvals. Leave the stack catalog and remote links alone; do not force-push. Later, after the grant-route predecessor and the scoped adapter are ready for rollout, use a clean reviewed build and separate authorization for production proof. The tracked production settings have reader and commenter rows for the existing bearer holder. The live run needs reviewed opener and closer rows for this repo and a GitHub App installation that grants Pull requests write. The lead verifies authorization and uses the existing bearer holder. Follow the deploy runbook and verify `/health` at the deployed commit. The lead coordinates a single throwaway branch with a real commit difference, then runs open twice and close with a note. Confirm the two opens return a single draft by `fabrikalfa[bot]`, verify the bot closed it with the note, and delete only the proof branch after confirmation. Attach the draft's link, repeat result and safe write records to the implementing pull request. [Deploy runbook](../runbooks/deploy-fabrikalfa.md) · [Production settings](../../fabrikalfa/.fabrikalfa/fabrikalfa.toml) · [Decision 0106](../decisions/0106-fabrikalfa-holds-its-relationships-in-its-settings-file.md)

## Unresolved questions

No owner decision is needed for the safe local slice. Does the delivered adapter pass the exact-grant and repeat-lookup laws, including the duplicate race? That remains adapter evidence, not a reason to widen the grant. Production authorization, the exact production grant, the deployed build and live evidence remain unverified for this ticket.

## Findings

The landed `openOrFind` still calls `Read.changeRequests` with a Draft/Open filter for the exact source repository and branch, independent of target. It creates once only on an empty answer and reads again once after `AlreadyOpen`; a failed lookup is not empty. The published granted adapter checks broad `read` for this list. Before connecting the Worker, prove the adapter admits the exact-source Draft/Open lookup under `open`, including that reread, without opening the general list or adding `read`, Contents read or `comment`. Keep the repeat logic in core. [Landed core](https://github.com/kamp-us/tea-fabrika/blob/cd24ad76e/kalfa/codehost/src/ChangeRequests.ts) · [Lookup requirement](https://github.com/kamp-us/tea-fabrika/issues/1963#issuecomment-7302959987)

The grant action mapping lists complete Code hosting actions. An extra permission that is only part of the aggregate read action can disappear in that mapping. An exact scope check must inspect the raw GitHub permission map inside Code hosting. The existing issue-comment exact check shows where. The current generic comment writer for change requests needs both read and comment and cannot perform the scoped close note. Verify raw scope and close-note handling with the delivered adapter before connecting the Worker. [GitHub permissions](../../kalfa/codehost/src/github/Permissions.ts) · [GitHub writer](../../kalfa/codehost/src/github/CodeHostGitHub.ts)
