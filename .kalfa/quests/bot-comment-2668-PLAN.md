# Plan for the first fabrikalfa comment

```ts
// Sketch of the authenticated POST /grants body.
{
  _tag: "CommentOnIssue",
  on: { repository: "kamp-us/tea-fabrika", number: 2411 },
  text: "fabrikalfa can now post issue comments through a scoped GitHub App grant."
}
// The reply gives the ask's records. The write record holds the posted link or a typed failure.
```

[Ticket](https://github.com/kamp-us/tea-fabrika/issues/2668) · [Bearer decision](https://github.com/kamp-us/tea-fabrika/issues/2668#issuecomment-7267599073) · [Live handoff](https://github.com/kamp-us/tea-fabrika/issues/2411#issuecomment-7293599633) · Plan checkout at `d6c823bce`, after [the CI_CONFIG work](https://github.com/kamp-us/tea-fabrika/pull/3061). The build checkout starts at `e64ac9625`, with only unrelated Runner tests added.

A plain issue comment cannot use the current GitHub writer with a comment-only grant. The writer checks for both `read` and `comment`, but `read` opens five GitHub permissions. The smallest fix is for the GitHub writer to require only `comment` on `OnIssue`, while still reading the issue to check its kind. The `OnChangeRequest` path continues to require `read` and `comment` for its pull request lookup. Confidence 98% in the local incompatibility, 95% in the fix pending the real GitHub call. The plan includes this small change in `kalfa/codehost/` because the app alone cannot meet the ticket. [Writer guard](../../kalfa/codehost/src/github/CodeHostGitHub.ts) · [Permission mapping](../../kalfa/codehost/src/github/Permissions.ts)

The owner bearer is already set up according to the handoff. Reviewed settings currently give `owner` only `reader`. Live proof needs a `commenter` row on this repository and a person who holds the existing bearer to send the ask. The Cloudflare deploy credentials cannot substitute for that bearer. [Current settings](../../fabrikalfa/.fabrikalfa/fabrikalfa.toml) · [Settings decision](../decisions/0106-fabrikalfa-holds-its-relationships-in-its-settings-file.md)

## How others do it

- Elm uses typed messages and gives external calls to the runtime. Follow that division here with Effect Schema for the ask and the existing typed writer for the host call. Erlang/OTP `gen_server` handles a typed request and returns its result to the person who asked. The existing Worker is the request handler and needs no new process or state store. [Elm HTTP](https://guide.elm-lang.org/effects/http) · [Erlang/OTP gen_server](https://www.erlang.org/doc/apps/stdlib/gen_server.html)
- GitHub accepts an installation token narrowed by repository and permission. `Issues: write` covers the issue POST and its preceding issue GET, which requires `Issues: read`. Revoke the token at the end of this one ask. [Mint a GitHub installation token](https://docs.github.com/en/rest/apps/apps#create-an-installation-access-token-for-an-app) · [Get an issue](https://docs.github.com/en/rest/issues/issues#get-an-issue) · [Create an issue comment](https://docs.github.com/en/rest/issues/comments#create-an-issue-comment) · [Revoke a token](https://docs.github.com/en/rest/apps/installations#revoke-an-installation-access-token)
- Effect scopes an acquired resource to its use. Reuse the scope and interruptible acquire pattern already in `Grant.ts` for CI_CONFIG. Its release was tested with cancellation during a GitHub lookup. Reuse the same-record keep retry from `RepositoryVariable.ts` for an uncertain ledger response. The Ledger returns the first placement for the same ID, type, and body. [Effect 4.1.3 source](https://github.com/Effect-TS/effect/blob/effect%404.1.3/packages/effect/src/Effect.ts) · [Grant](../../fabrikalfa/src/Grant.ts) · [Repository variable](../../fabrikalfa/src/RepositoryVariable.ts) · [Ledger entry ID](../../kalfa/ledger/GLOSSARY.md)

## Shape

Keep `POST /grants`. It is already a signed POST and accepts tagged writes. Match `CommentOnIssue` after sign-in and before the bare grant decoder. Decode with `onExcessProperty: "error"`, including nested fields. Keep the existing 405, 401 and 400 replies. Form the grant's repository and the writer's repository from the same `IssueId`, and set the action list in code to `["comment"]`. The ask can name any issue on a repository the asker can comment on. Issue 2411 is the live proof target.

```ts
// Sketch. Record fields come from Record.ts.
const CommentOnIssue = Schema.TaggedStruct("CommentOnIssue", {
  on: Issue.IssueId,
  text: Comment.Text,
});

const CommentResult = Schema.Union([
  Schema.TaggedStruct("Posted", { link: Comment.Link }),
  Schema.TaggedStruct("Failed", { why: CommentFailure }),
]);

class CommentWritten extends Schema.TaggedClass<CommentWritten>()("CommentWritten", {
  ...fields,
  for: Issue.IssueId,
  result: CommentResult,
}) {}
```

`CommentFailure` uses fixed reasons `host_unavailable`, `host_unreadable` and `write_may_have_applied`, plus `{ reason: "host_refused", refused }` with Code hosting's existing refusal reasons. Use an exhaustive tag match and keep host error causes in memory. `CommentWritten` names the record of an attempted issue comment, including a failed attempt. Extend the existing `Record` union and shared `fabrikalfa/records` stream. The one write record goes under `comment-written` below the same ask ID as the decisions and grant. Facts from earlier asks still decode. The body of the comment already lives on GitHub on success, where it can be removed. Keep the target and result in the ledger. Neither the response nor the ledger needs the text, bearer, App key, JWT, or installation token.

In `Grant.ts`, extend the existing typed request dispatch for the comment. Share `Passed.guard`, the key fetch permission and Secrets path, and the grant keep. Use `CodeHostGitHub.granted(given, settings)` to provide `CodeHost.CommentWriter`. The writer runs `Write.Write.comment(new Comment.OnIssue({ id: wanted.on }), wanted.text)`. Grant acquisition for this write is scoped, with release registered before keeping the grant. Keep the grant before sending the issue lookup or POST. For this operation, force `wider: false` and opt into a strict raw comment token check in `CodeHostGitHub.grants`. Reuse the existing write client's `longestWait` and `redirects` of zero for this path. That prevents resends on rate limits and redirect responses. Preserve how bare grants and CI_CONFIG asks use the shared path. Keep the existing typed package and import boundaries. [Decisions 0047](../decisions/0047-kalfa-is-small-libraries-usable-alone.md), [0050](../decisions/0050-a-vendor-client-is-its-own-package.md), [0103](../decisions/0103-the-github-app-logs-in-with-octokit-auth-app.md), [0104](../decisions/0104-a-grant-records-what-the-host-really-opens.md)

The raw token check belongs beside `exactVariables`, before `opened` maps permissions to actions. Reuse the same own-key check style. Require `issues: write` and allow `metadata: read` as the only optional permission. GitHub's installation-token response example leaves out `metadata`, and implicit metadata read opens no Code hosting action. Reject `metadata: write` or any other extra permission. [Installation token response example](https://docs.github.com/en/rest/apps/apps#create-an-installation-access-token-for-an-app) A token with `contents: read` added can map to `comment` alone because it lacks the other permissions needed for `read`. Core action equality cannot catch that by itself. Opt in only for the issue comment operation, with an adapter option such as `grants(settings, { exactComment: true })`. The option requires a one-action `comment` ask and the existing core check still requires the one repository. Reject an out-of-scope token as `HostUnreadable` in the part of `give` that has the revoke installed. Reuse the strict grant checks for a 201 reply, selected repository scope and no `single_file` grant. Bare and multi-action grants keep their present contracts.

Use a small comment module for the input, typed write, and result mapping if it keeps `Grant.ts` readable. Keep using `Record.keep` for the append. As with CI_CONFIG, allow interruption during the host call, try to keep `write_may_have_applied` if interrupted there, and finish the append after a known host result even if the asker disconnects. Retry only the same append on `Unreachable`, `BadRow`, or `StorageFailed`, with the same ID, timestamp and body. If the second keep fails, reply 503 with the earlier records so the asker has the ask ID. GitHub can have accepted the write by then. One ask makes at most one comment POST, including an unreadable reply. A new explicit ask can post a second comment, even with identical text. [Code hosting comment behavior](../../kalfa/codehost/README.md)

The allow row is a setting, as required by decision 0106. The method, ask shape, action, response and record rules are part of the API. Existing token settings cover the bearer. No new setting or package is needed. The lockfile pairs patched Effect and `@effect/vitest` 4.1.3 with Vitest 5.1.2, Alchemy and `@alchemy.run/cloudflare` 2.0.0-beta.85, and `@octokit/auth-app` 8.3.1. The existing Worker fixture uses those same APIs. Read the installed Effect `AGENTS.md` from a checkout with the same lockfile version. [Lockfile](../../pnpm-lock.yaml) · [Worker fixture](../../fabrikalfa/src/grant-worker.test-support.ts)

## One ask

1. The Worker checks the bearer, finds `owner`, and reads issue 2411 and the Markdown from the body. It draws an ask ID.
2. The Worker keeps `Decided` for `owner`'s `comment` permission on the repository, then keeps the existing `Decided` for the App's key fetch. An asker refused at step one gets 403 and only the refused decision. GitHub sees nothing.
3. Code hosting gets the GitHub token with `{ repositories: ["tea-fabrika"], permissions: { issues: "write" } }`. GitHub may report its implicit `metadata: read` too. The Worker keeps `Granted` with only the `comment` action on the one repository. A failed grant stops here and keeps `GrantFailed` as before.
4. The issue GET and one POST both use the same installation token. The Worker keeps one `CommentWritten` and revokes the token. A known posted link gives 200. A host write failure or uncertain host answer gives 502 with the write record. A failed key fetch or ledger keep follows the 503 convention. The success reply contains the three action records and the existing key fetch decision. Secrets also keeps its own fetch fact on its own stream.

## Generators

Use `@effect/vitest` and the existing fabrikalfa `Law` helpers. Draw an original issue number, repository, Markdown with padding or Unicode, comment link, and synthetic token marks. For each draw run the listed variants so each gate is reached. The valid body is held fixed when a variant tests sign-in or permission.

- (a) Correct POST, matched bearer, repository with only a `commenter` row and an App fetcher row. Test exact text and target. Accept one token answer with `issues: write` alone and another with `metadata: read` also present. Send the same text twice to exercise separate asks.
- (b) Wrong method, absent, wrong or malformed bearer, and a missing or invalid stored hash. Each uses a valid body. For body checks use a known bearer and send malformed JSON, invalid repository, nonpositive or fractional issue number, empty or Unicode-white-space-only text, and extra top-level or nested fields, including a forged `asker` or `actions`.
- (c) Valid bearer and body. The asker has `reader` only, has `commenter` on another repository or its differently cased spelling, or has `commenter` on this repository but the App lacks `fetcher`.
- (d) A valid allowed ask. Fail the key fetch, the comment decision append, or the `Granted` append separately. Also draw host denial, wrong repository, under-scoped and wider grant answers after the guard, including with the shared setting true. Include `issues: write` plus `metadata: read` plus `contents: read`, which passes the `opened` action test. Include `metadata: write`, extra repositories, an unselected scope, a `single_file` field and a non-201 token reply in the adapter check.
- (e) A scoped grant that reaches the writer. Draw issue missing, pull request at the issue number, moved issue number, unreadable issue, rejected POST, rate limit, 5xx or unreadable 201 on POST, and valid 201. Give failure answers a marker that must stay out of records and replies.
- (f) Apply fault injection after the comment request or its result. Pause the call and interrupt it. Fail the first keep before or after commit. Fail both keeps. Draw a distinct ask alongside a failing ask to exercise independent IDs.
- (g) From the Code hosting grant suite, draw valid repository names and issue numbers. Run with `comment` alone and then with `read` alone. Keep its other-repository, case and expiry variants and its change request checks.

## Laws

| Law | Kind | What must hold | Plant that turns it red |
| --- | --- | --- | --- |
| C1 | Test, `Comment.test.ts` | An allowed asker gets a 200 with two `Decided` records, `Granted`, and one `CommentWritten`, in that order. Persisted entries match the response and share the ask ID. One repository and `issues: write` alone go on the token request. Both allowed forms of the token reply reach the writer. The issue lookup and POST use the token from that grant. The body matches the exact Markdown. The POST precedes one revoke. Two asks post twice, with different ask and record IDs. | (a) Add `read`, post before the grant keep, trim the text, send with App login, require GitHub to return `metadata: read`, save the wrong link or actor, or deduplicate two asks. |
| C2 | Test, `Comment.test.ts` | 405 with `Allow: POST`, 401, and 400 each stop before a ledger write or GitHub call. A body cannot claim an asker, another action, or extra target fields. | (b) Parse before auth, use the request's actor, accept a nonissue number or blank text, or strip excess properties. |
| C3 | Test, `Comment.test.ts` | A refused comment permission keeps only the refused decision and gives 403. Key-fetch refusal keeps both permission facts, gives 403 and never fetches. Neither refusal sends a GitHub request. | (c) Reuse `MayRead` or a relation from a different repository, compare paths case-insensitively, or skip the key guard. |
| C4 | Test, `Comment.test.ts` | A missing key or ledger fault stops before the write. A failed grant records only the facts reached, with the existing grant failure codes, and sends no issue lookup or POST. Revoke a minted token even if the grant record could not be kept. Even an extra raw GitHub permission that maps to no additional action prevents the writer from running. | (d) Skip the grant keep, let a failed keep fall through, revoke only after a successful write, validate `opened` alone and accept `contents: read`, or allow `metadata: write`. |
| C5 | Test, `Comment.test.ts` | Rejected target or host failure keeps one typed failure and gives 502, and finalization revokes. Issue GET failure never produces a POST. An uncertain POST is sent once and keeps `write_may_have_applied`. Text and synthetic secret or failure marks stay out of the reply and the ledger. | (e) Remove the issue-kind check, retry a POST on a rate limit or ambiguous answer, map uncertain to unavailable, keep the host's error message, or put the text or token in the record. |
| C6 | Test, `Comment.test.ts` | A keep failure can repeat only the same write record append. Before- and after-commit single faults lead to one stored write record and one POST. Two failed keeps return 503 with the earlier records. Interruption in the host call keeps an uncertain result when the ledger is available and revokes. Distinct asks keep their own records. | (f) Rebuild the ask or record on retry, retry the POST, report a success with no kept record, or skip finish and revoke on interrupt. |
| Q2 | Test, existing `kalfa/codehost/src/github/Grants.test.ts` | `comment` alone can post on a plain issue. It cannot use the general read APIs or the pull request comment path. `read` alone cannot comment. Repository, case, grant expiry, and target-kind checks still hold. | (g) Require `read` for an issue, omit `comment`, omit the repository or expiry guard, or drop `read` for a change request. |
| W | Test, existing `grant.integration.test.ts` | Use `@kalfa/github/test` under the real Worker, Ledger Durable Object, Secrets Store binding reader, and App signer. Post a plain-issue ask, confirm the four records in the response and the object, compare the issue GET and POST, and confirm the revoke has the same synthetic token. Use the same fixture to confirm a signed refusal sends nothing. | Fixed workerd cases after C1 and C3. Drop the Worker-mounted comment branch, skip the write keep, or sign a request with the wrong login. |

The workerd case reuses the deployed fixture and its one fixed seed. That covers Cloudflare's runtime bindings, Durable Object calls and WebCrypto signing, which the in-process tests replace. CI or a cloud session runs `pnpm --filter @kampus/fabrikalfa run test:integration`. The laptop runs the in-process tests only. Existing type checks enforce the `IssueId`, `Comment.Text`, scoped writer service and exhaustive handlers. Existing layer lint enforces the package import boundary. Use the repo's format, whole-repo lint, affected check and final `pnpm check` in the usual order.

## Live proof

1. Put the `commenter` row for `asker:owner` and `repository:kamp-us/tea-fabrika` through the reviewed settings path. The handoff says the App already has Issues read and write and the key and owner hash are set. The owner can verify that if the Worker refuses the live proof. If the owner chooses a different asker, review that asker's repo-only row and have the token holder provision its SHA-256 as described in the runbook. [Deploy runbook](../runbooks/deploy-fabrikalfa.md) · [Settings decision](../decisions/0106-fabrikalfa-holds-its-relationships-in-its-settings-file.md)
2. After review and local-runtime proof, the lead uses a clean reviewed PR head in the approved cloud deploy session and verifies the running commit at `GET /health`. The ticket needs the link and records in the PR before merge. Use the existing Worker hostname without putting the account name or endpoint in the PR. Coordinate the active deployment with its operator.
3. The person holding the bearer sends the example body once to `POST /grants` from their own session, using their secret store and with command tracing off. If a reply is missing, search the issue for the proof before any repeat. On a 200, verify that the link resolves to a comment by `fabrikalfa[bot]` on [the cloud lead log](https://github.com/kamp-us/tea-fabrika/issues/2411). The three records requested in the ticket are the repository `Decided`, `Granted`, and `CommentWritten` sharing the ask ID. Include those and the link in the PR. The key fetch decision remains in the returned records.
4. If the bearer holder is unavailable, or the cloud session cannot deploy the reviewed head, the lead can finish local and review work but live proof waits on that access. An agent's `gh` login cannot create the proof comment. The local stand-in cannot verify production App installation permissions or Cloudflare access.

## Files

| File | Change | Product lines expected |
| --- | --- | ---: |
| `kalfa/codehost/src/github/CodeHostGitHub.ts` and `kalfa/codehost/README.md` | Issue-only grant guard, strict token option and matching API description | 15–25 |
| `kalfa/codehost/src/github/Permissions.ts` and `Grants.test.ts` | Exact raw issues permission check and tests, plus the Q2 guard cases | 8–15, about 25–45 test lines |
| `fabrikalfa/src/Ask.ts` and `fabrikalfa/src/Grant.ts` | Signed dispatch and the spent grant's use and release | 30–55 |
| `fabrikalfa/src/Record.ts` and `fabrikalfa/src/Comment.ts` | Ask schema, typed writer, result, ledger record and close-out | 65–110 |
| `fabrikalfa/src/Comment.test.ts` and a test support file if needed | In-process tests over the HTTP path and recorded requests and entries | 0, about 150–250 test lines |
| `fabrikalfa/src/{github-answers.test-support,grant-worker.test-support,grant.integration.test}.ts` | Workerd fixture and law | 0, about 55–90 test lines |
| `fabrikalfa/.fabrikalfa/fabrikalfa.toml`, `fabrikalfa/GLOSSARY.md`, and `.kalfa/runbooks/deploy-fabrikalfa.md` | Reviewed allow row, record name and live use | 4 code lines, about 15 prose lines |

## Size

1. One PR. About 12–15 files, 125–210 product lines and 230–385 test lines. About 4–6 agent hours across law, build, and review. The live proof also needs the cloud deploy and signed request.

## Names

- **Comment write record** in `fabrikalfa/GLOSSARY.md`. The fact that an ask reached the issue comment writer. It names the issue and says where the comment landed or why the writer failed. _Avoid_ comment body, audit event.
- Expand the existing **Grant route** glossary entry to cover issue comment asks. The Code hosting words Issue, Comment and Comment writer are already defined.

## Open questions

- Can the existing owner bearer holder send the one live proof request once the reviewed head is deployed?

## Findings

- The GitHub adapter already knows when a write may have applied, but Code hosting has no comment-read operation. The earlier comment plan recorded the gap. Live proof can read GitHub for verification, while the Worker keeps the uncertain result. [Code hosting plan](./kalfa-codehost-2663-PLAN.md) · [Code hosting README](../../kalfa/codehost/README.md)
- A comment and a Ledger append are two writes to separate systems. A repeated append can recover a lost acknowledgement. The plan cannot prove the write record exists after a permanent Ledger outage or a Worker crash at that point. The prior permission and grant records survive if they were already kept.
