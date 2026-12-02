# Plan for opening and closing a change request

```ts
// Sketch of two signed POST /grants bodies, each sent as its own ask.
{
  _tag: "OpenChangeRequest",
  repository: "kamp-us/tea-fabrika",
  source: "umut/fabrikalfa-proof-2669",
  target: "main",
  title: "Disposable fabrikalfa PR proof (do not merge)"
}
{
  _tag: "CloseChangeRequest",
  on: {
    repository: "kamp-us/tea-fabrika",
    number: 42 // Replace with the number returned by both opens.
  },
  note: "Disposable PR proof complete. Not for merge."
}
```

[Ticket](https://github.com/kamp-us/tea-fabrika/issues/2669) · [Draft PR](https://github.com/kamp-us/tea-fabrika/pull/3065) · [Rollout decision](https://github.com/kamp-us/tea-fabrika/issues/2669#issuecomment-7331135372) · [Disposable proof](https://github.com/kamp-us/tea-fabrika/issues/2669#issuecomment-7329336071)

## Status and build order

The draft at `65712478d` already wires the signed grant route to the landed [core](https://github.com/kamp-us/tea-fabrika/pull/3069), [comment route](https://github.com/kamp-us/tea-fabrika/pull/3064) and [scoped GitHub adapter](https://github.com/kamp-us/tea-fabrika/pull/3066). `openOrFind(repo, ask)` needs `CodeHost` and `OpenWriter` and returns Draft or Open; `close(id, note?)` needs `CloseWriter` and returns Closed. The route supplies an empty string for an absent description because core `OpenAsk` requires it. It passes supplied text unchanged. Keep the real scoped adapter; do not use a substitute writer, an unscoped login or a second tool route.

P1–P6 remain the route and record contract. [The independent recheck](https://github.com/kamp-us/tea-fabrika/pull/3065#issuecomment-7329751519) covers the existing draft. [Earlier hosted Workerd evidence](https://github.com/kamp-us/tea-fabrika/issues/2669#issuecomment-7310434314) used synthetic GitHub replies on a different commit. Neither is proof of the exact rollout candidate or the live installation. The lead will bring in current main (`8fa82554` at this writing) before the rollout checks. The remaining work is the settings-only product change and rollout verification below. This plan amendment changes no settings or laws and performs no rollout.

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
| `fabrikalfa/.fabrikalfa/fabrikalfa.toml` | Later rollout: add the two reviewed relationships. | 10 |
| `fabrikalfa/src/ChangeRequest.settings.test.ts` | Later rollout: verify the tracked settings through the authenticated route with synthetic inputs. | 0 |

## Size

The first three slices describe the existing draft. The fourth is the rollout.

1. Start with the published P1 and P2 laws. Build the schemas, pre-grant checks and P3 now on the ticket branch. Two route test files, about 75–120 test lines and one agent hour for the initial laws.
2. Finish route and record wiring with the landed core and the real scoped adapter. About five product files total across the first two slices, 140–210 product lines and three to five agent hours including the focused route and record tests. Follow the repo's narrow check rules.
3. Once that wiring is available, prove P4–P6 and run hosted Workerd in CI or a cloud session using its existing test command. Three Workerd test files, about 60–110 test lines and two agent hours. An in-process route test alone cannot verify Workerd's bindings, WebCrypto and Durable Object ledger calls. Live proof is separate.
4. Land the two settings rows with a focused settings-backed route check, about 50–80 test lines and one to two agent hours for the candidate and checks. Preview, deployment and holder-only proof follow the review gates.

## Authorized rollout

The rollout decision authorizes one reviewed rollout on this PR, including deployment of the exact reviewed Worker if checks pass and existing App permissions suffice. The designated branch limits the live proof, not the permission. No new feature, App permission, installation repository access, asker, secret, or per-branch rule is in scope.

1. **Review the effective settings.** In the later rollout slice, add only two rows to [the tracked settings](../../fabrikalfa/.fabrikalfa/fabrikalfa.toml): `asker:owner` gets `opener` and `closer`, both on `repository:kamp-us/tea-fabrika`. These are repo-wide. Leave the existing `reader`, `commenter`, App key fetch relationship, and all other settings as they are. [Decision 0106](../decisions/0106-fabrikalfa-holds-its-relationships-in-its-settings-file.md) puts these rows in the reviewed file, not in runtime overrides. [Alchemy](../../fabrikalfa/alchemy.run.ts) reads the file as a typed snapshot and binds it to [the Worker](../../fabrikalfa/src/worker.ts), which loads its relationship store from that snapshot.
2. **Verify refusals behind authentication, without production access.** Use the actual tracked TOML of the candidate as the source of effective relationships, not a hand-built copy of its rows. Read it through `Settings.group` and give those settings to the real signed `/grants` handler and `Relationships.layer`, using the [route world](../../fabrikalfa/src/grant-world.test-support.ts) and its in-memory ledger and `@kalfa/github/test` client. Use an in-memory copy of the tracked file to add a synthetic asker with no relationships, since only `owner` is configured; use only synthetic bearer hashes and leave the relationship rows untouched. Send valid open and close bodies. Prove the synthetic asker signs in but receives 403 on the named repository, and the simulated owner receives 403 on a different valid repository. Each 403 must keep both refused decision records on the requested repository, with no App key access, grant or write record, or GitHub traffic. Missing and unknown synthetic bearers must receive 401 with no records or host traffic. As a positive control, the simulated owner on the named repo must pass both checks for both asks and reach the scoped host stand-in. No real credentials, live signed probes or network in these tests. Keep P1–P6 unchanged; this check covers the rows that will actually ship, not just the generated rows in those laws.
3. **Check the existing installation without secrets.** The lead verified via read-only `GET /orgs/kamp-us/installations`, filtered to `fabrikalfa`, that the existing installation is unsuspended, covers all organization repositories (including `kamp-us/tea-fabrika`), and has effective `pull_requests: write`. Reconfirm before deployment that this remains true. App settings or a pending approval alone are not evidence of effective installation permissions. The existing installation-wide selection does not change; it is not the scope of the token the Worker requests. Record only the App name, repository, effective permission and confirmation, never a bearer, key, JWT, hash, token or raw response. Stop if the scope cannot be confirmed without changing permissions or installation access. This checks eligibility, not issuance: the existing adapter must still mint and validate a current grant for that single repo with `pull_requests: write` and only GitHub's automatic `metadata: read` alongside it, use it for the ask, and revoke it. Stop on refusal or extra scope; do not widen or use another credential. [App login decision](../decisions/0103-the-github-app-logs-in-with-octokit-auth-app.md) · [Exact grant](../../kalfa/codehost/src/github/CodeHostGitHub.ts)
4. **Preview and deploy the reviewed commit.** Require exact-commit review, passing required checks including the settings-backed refusal check, and hosted Workerd evidence for the existing signed write scenario. In a single cloud session, follow the [deploy runbook](../runbooks/deploy-fabrikalfa.md) from a clean checkout of that exact commit. Preview stack `fabrikalfa` at stage `prod` with Alchemy's `plan` command from `fabrikalfa/`, setting `FABRIKALFA_COMMIT` to that SHA and using the runbook's cloud environment. Do not use `pnpm run deploy` as a preview: it passes `--yes`. Use neither `--yes` nor `--adopt` for preview and do not approve provisioning or a store upgrade. The plan does not apply the app stack, but Alchemy may use a short-lived state-store authentication preview Worker as described in the runbook; do not treat it as an offline check or a preview deployment of fabrikalfa. Expect only the reviewed Worker update with its settings snapshot and commit binding, or a no-op if already current. Stop before deploy on any other change, including shared state-store bootstrap or upgrade, adoption, drift repair, or a Ledger migration. If the preview and gates pass, use the runbook environment and the same clean SHA for an interactive `pnpm exec alchemy deploy alchemy.run.ts --stage prod`, with `FABRIKALFA_COMMIT` set to that SHA. Omit `--yes` so the operator can reject the actual apply plan if it differs from the preview. Do not accept drift or use automatic repair. If the actual plan cannot be reviewed, stop. If already current, skip the apply. Verify `GET /health` returns 200 and that exact commit before any signed ask. Stop on a mismatch or unexpected deploy result; do not roll forward automatically.
5. **The bearer holder alone runs the proof.** Confirm the designated source `umut/fabrikalfa-proof-2669` is still at [`e070cf0`](https://github.com/kamp-us/tea-fabrika/commit/e070cf01ed577675abb9b6b4060785ed12ce4ddb), that the comparison against `main` is still one commit ahead with only `fabrikalfa-pr-proof.txt` changed, and that no PR exists for that source. The existing holder alone reads and uses the owner bearer, without tracing or sharing it with an agent. Send the exact open body above twice after the health check. Verify one draft by `fabrikalfa[bot]` and the same PR number from both opens. Use that number in the close body above and send it once. Verify the draft is closed by the bot with exactly one approved note. Attach the PR link and safe permission, grant and write records for all three asks to [PR #3065](https://github.com/kamp-us/tea-fabrika/pull/3065), matching by ask ID and PR number. If a result is missing or uncertain, stop and reconcile the GitHub state and ledger before any retry; do not replay a close note blindly. Do not manually open or merge the PR, push any trial-branch commit, or delete the branch. The older ticket checklist calling for branch deletion is not authorization to do it.

The rollout adds two TOML rows and a focused settings-backed check; it does not change the model, routes, adapter or existing laws. The preview, deploy and live proof are later work, not actions taken while amending this plan.

## Unresolved questions

No open design call. The existing settings and grant boundaries fit the decision. Exact-commit review and checks, current installation recheck, expected deployment plan, and holder-only proof remain rollout gates. If any gate requires a broader permission or an unexpected deployment change, stop and return it to the owner rather than extending this rollout.

## Findings

The [deploy runbook](../runbooks/deploy-fabrikalfa.md) records that the shared Alchemy state store was at version 7 while the locked Alchemy expects version 8. This is not evidence of the store's current version. Treat any upgrade required by the production preview as outside this rollout, not as part of the Worker update.
