# Fabrikalfa makes a commit on a throwaway branch

[Ticket 2670](https://github.com/kamp-us/tea-fabrika/issues/2670) · [Draft PR 3068](https://github.com/kamp-us/tea-fabrika/pull/3068), reviewed at `bef4cd1d555d07559ec9ad2dd0a96c0a14312a49`

Resume local work without waiting for [2669](https://github.com/kamp-us/tea-fabrika/issues/2669) to deploy or merge. Its [draft PR 3065](https://github.com/kamp-us/tea-fabrika/pull/3065) at [`4271beeac26f132bd8542f897fddec427c2a80fd`](https://github.com/kamp-us/tea-fabrika/commit/4271beeac26f132bd8542f897fddec427c2a80fd) has the plan and red route laws, not the dispatcher. The [verified dispatcher handoff](https://github.com/kamp-us/tea-fabrika/issues/2669#issuecomment-7308509708) is [`802d9f5fff600f1d90dd8eac63a3b001c97de60f`](https://github.com/kamp-us/tea-fabrika/commit/802d9f5fff600f1d90dd8eac63a3b001c97de60f). Its [1972](https://github.com/kamp-us/tea-fabrika/issues/1972) pin is `03e587beb`, not `d6c50ee54`. The isolated 2670 build merged this exact handoff locally, keeping the draft 3068 ancestry. This is a build and proof pin, not the PR base or a change to the stack, issue order, or release review.

```ts
// Sketch, using the existing Code hosting schemas.
const Wanted = Schema.TaggedStruct("CommitOnBranch", {
  repository: HostCommit.HostCommit.fields.repository,
  on: HostCommit.OnBranch,
  changes: HostCommit.Changes,
  message: HostCommit.Message,
})
// Decode JSON with Schema.toCodecJson. The edit is an array of [path, base64 bytes | "absent"].
// Result record: { _tag: "CommitWritten", asker, ask, at,
//   for: { repository, branch, old }, result: { _tag: "Committed", next } }
// On RefMoved: same record with { _tag: "Failed", why: { reason: "ref_moved" } }, HTTP 409.
```

## Known way

Elm uses typed messages and a command for outside work. OTP dispatches a request to a named handler and returns its result. Here the existing Worker owns the signed request and scoped write. No new program, process, or service is needed. [Elm commands](https://guide.elm-lang.org/effects/) · [Erlang gen_server](https://www.erlang.org/doc/apps/stdlib/gen_server.html)

GitHub's Git Data API can make a commit with the authenticated account as its default author. Source control already supplies the branch, old commit, edit, and commit values. Use Code hosting's existing writer, which builds the Git objects and checks the old head before moving the branch. [GitHub create commit](https://docs.github.com/en/rest/git/commits#create-a-commit) · [Code hosting](../../kalfa/codehost/src/HostCommit.ts) · [GitHub adapter](../../kalfa/codehost/src/github/Commit.ts)

## Build order and calls

1. Reuse the independent [host-commit module](../../fabrikalfa/src/HostCommit.ts), type law, and Git Data stand-in already in draft PR 3068. It uses Effect Schema for input and `CodeHost.CommitWriter` for execution. Keep `OnBranch`, the literal repository `kamp-us/tea-fabrika`, and `fabrikalfa/try/*` with a nonempty suffix. That keeps main and other PR branches out. Reviewed relationships still control who may push. Confidence 95%.
2. Prepare the exact push grant and stand-in checks locally. Use the handed-off dispatcher's explicit tagged branch in `Ask` and the shared operation match in `Grant`. Reuse the grant proof, key fetch, keep order, scoped revoke, and no-replay write client. Leave earlier actions' contracts in place. Scope this ask to `["push"]`. Add exact push beside the strict grant modes in the handed-off code. Require HTTP 201, selected scope, the single requested repository, no `single_file`, and raw `contents: write` with optional `metadata: read`. An added permission may disappear when mapped to Code hosting actions. Keep `wider` false for this operation. Confidence 95%. [Grant scope decision](../decisions/0104-a-grant-records-what-the-host-really-opens.md)
3. Run the write and keep one `CommitWritten` under the ask ID in the shared ledger stream. Keep the old ID the asker named and the new ID on success. A failure has no new ID. Map Code hosting's failures exhaustively to fixed reasons and keep path details and raw causes out. Return 200 for a kept commit, 409 for a kept `ref_moved`, 502 for other kept write failures, and 503 if the result could not be kept. Retry only the same append using the existing write pattern. Keep an uncertain result if interruption occurs during the host write. Confidence 90%. [Comment result pattern](../../fabrikalfa/src/Comment.ts) · [Settings decision](../decisions/0106-fabrikalfa-holds-its-relationships-in-its-settings-file.md)

## One ask

1. A bearer holder sends `CommitOnBranch` to `POST /grants` with `on` tagged `OnBranch`, branch `fabrikalfa/try/t2670-proof`, the commit they saw, a message, and `changes: [["proof.txt", "aGVsbG8="]]`.
2. The route authenticates the asker and validates the body and target. The existing app checks `push` and key fetch, then keeps both decisions and the exact grant before invoking the writer.
3. The writer makes the commit and moves the branch. The Worker keeps a record with the repository, branch, old ID and new ID. The token is revoked and the response contains the records under one ask ID.
4. If the same body arrives again with the old ID and the ref read sees the first commit, the writer returns `RefMoved`. The Worker keeps a failed record under the new ask ID, returns 409, and sends no ref update. This is not an atomic lease; see [2824](https://github.com/kamp-us/tea-fabrika/issues/2824).

## Inputs and results

The route keeps using signed JSON over HTTPS. Decode the entire ask with excess fields refused, including extra fields inside `on`. The request cannot choose its asker, action, author, committer, or date. Reuse the branded Code hosting fields for repository, branch and commit IDs. Reuse the existing map and byte codecs, with the literal `"absent"` to delete a file. Keep the literal repository and branch prefix in the request schema. An invalid target gets 400 before permissions, key access or GitHub. Repository permissions still come from the reviewed relationships.

Construct a `HostCommit.HostCommit` with the decoded fields and call `CodeHost.CommitWriter.use` on `Write.Write.commit`. Use an exhaustive match on the result. Keep `ref_moved`, `no_such_commit`, `not_a_file`, `path_in_the_way`, `no_change`, `ref_in_the_way`, `host_unavailable`, `host_unreadable`, and `write_may_have_applied` as fixed reasons. A host refusal may keep the existing bounded refusal reason. The new record extends the existing union and uses `commit-written` below the ask ID. Keep the old ID, branch, and repository in `for`, and keep `next` only in the successful result. The file paths, edits, message, host error causes, bearer, JWT, key and token stay out of both the notice and the ledger. Existing records continue to decode.

The lockfile pins Effect and `@effect/vitest` to 4.1.3, Vitest to 5.1.2, and Alchemy and `@alchemy.run/cloudflare` to 2.0.0-beta.85. Effect's `Schema.toCodecJson` covers the existing map and byte schemas. Use the installed Effect guide and scope operations already used by the grant route. The branch restriction is part of this action's contract. The reviewed relationships file is the setting that decides who can use it. No package or new setting is needed. [Lockfile](../../pnpm-lock.yaml) · [Effect scope API, v4.1.3](https://github.com/Effect-TS/effect/blob/effect%404.1.3/packages/effect/src/Effect.ts)

## Generators

- (a) A valid signed ask with distinct commit IDs, a branch under the allowed prefix, an exact message with Unicode and whitespace, binary bytes, and a deletion. Vary the authorized asker, token and key in the existing fixtures. Draw both permitted raw token answers.
- (b) The parent exists and the edit is valid, but the branch is already elsewhere or missing. Also cover a branch that moves between two asks. Keep the head a distinct commit so a test can see which one survived.
- (c) Draw each invalid input on its own. Method, missing or wrong bearer, malformed JSON, extra top-level or nested fields, invalid repository, another valid repository, invalid branch, main, a sibling of the prefix, a new branch tag, invalid parent, invalid path, invalid base64, and an empty or NUL-containing message. Use a valid bearer and body up to the field being tested.
- (d) Valid input and bearer. Independently remove push, replace it with read or push on the wrong repository, and remove the App's key-fetch relation. Also fail each ledger keep before the write where it is already covered by the shared grant laws.
- (e) An allowed ask and a token answer with one bad field at a time. Use too little, wider or differently leveled permission, an extra permission that maps to no additional Code hosting action, wrong repository scope, an extra repository, selected scope missing, `single_file`, and non-201. Include a case with the shared wider setting enabled.
- (f) Valid input reaches the writer. Draw a clean host rejection, a wrong or missing parent, bad edit, no effective change, an ambiguous write response, or interruption during the write. Give causes and content recognizable markers. Separately, fail the first append before or after storage, or fail both appends, after a successful write.

## Laws

| Law | Check | Expected behavior and the wrong rule that makes it fail |
| --- | --- | --- |
| H1 | Test, `HostCommit.test.ts` | (a) Send a one-repo, push-only grant, write with that token, and revoke it. The branch moves once, and the response equals the persisted records under one ask ID. The commit has the named parent, exact message and edit. Adding read, trimming the message, dropping deletion or changing bytes, accepting a different old or new ID, writing before keeping the grant, or signing as the App JWT turns it red. |
| H2 | Test, `HostCommit.test.ts` | (b) When the adapter's ref read sees a different or missing tip, keep one failed `CommitWritten` with `ref_moved`, answer 409, and send no ref create or update. Compare the reply to the ledger. Skipping the ref read, reporting success or 502, dropping the record, or recording a new ID turns it red. This law does not cover a ref move between the read and update. |
| H3 | Test, `HostCommit.test.ts` | (c) A bad method gets 405, an unsigned ask gets 401, and malformed or out-of-scope input gets 400. None reach the ledger or GitHub. Accepting the caller's asker, shortening the branch prefix, accepting `NewBranch`, or letting the change ask fall through to a bare grant turns it red. |
| H4 | Test, `HostCommit.test.ts` and existing grant laws | (d) Push and key fetch must pass and their decisions must be kept. Refusal yields 403 with the decisions reached. No request leaves. Substituting read, checking a different repository, or skipping the key's check turns it red. An unavailable key or unkept grant also stops the write. |
| H5 | Test, `HostCommit.test.ts` | (e) Reject and revoke the issued token before any Git Data request and keep the grant failure. Accepting a wider raw grant just because `opened` maps it to push, accepting another repository, or leaking the token turns it red. |
| H6 | Test, `HostCommit.test.ts` | (f) A failed append may retry the same entry but does not try the commit again. Recover one lost append acknowledgement. If both keeps fail, return 503 with the earlier records. On an ambiguous host result or interruption record uncertainty when the ledger is available, and revoke. Returning 200 with no kept record, saving a cause or edit, or attempting another branch move turns it red. |
| W | Test, existing `grant.integration.test.ts` | Use one fixed Workerd case with `@kalfa/github/test`, because each run starts a local runtime. Send a valid signed ask and compare the Worker response and Ledger Durable Object with the Git Data requests and revoke. Drop the route or the write record to turn it red. |

The [independent review](https://github.com/kamp-us/tea-fabrika/pull/3068#issuecomment-7308678554) adds three checks. H1 checks the exact stored grant scope. H1, H2, and H6 check raw and encoded private values in the response, ledger, logs, spans, and interruption cause. H6 checks one ref PATCH on 429 and 307 even when the configured client allows waits and redirects. H1 and the interrupted case of H6 check the order across the ledger and GitHub: a kept `CommitWritten` comes before token revocation.

Use the usual repo format, lint, affected tests and typecheck, and final repo check. Use narrow tests first. The in-process tests replace Workerd's Workers bindings, Durable Object calls, and WebCrypto integration. The existing Workerd test covers those in CI or a cloud session. Its file starts a local Worker process and binds a port, so run the ordinary in-process checks on the laptop.

During the shared-file handoff, verify how the in-process test fixture reads the ledger. Its `records` list is for grant records. Select the grant tags before decoding that list so write records can still appear in `entries`. The commit laws read `CommitWritten` through `entries` and compare it with the Worker response.

## Live proof (separate authorization)

Local work uses fixtures and stand-ins only. It does not authorize a live grant or ask, a throwaway branch on GitHub, any App permission or production settings change, or a deploy. The live proof below remains pending and needs separate owner authorization.

1. The owner confirms the App installation has Contents read and write and approves who may push on `kamp-us/tea-fabrika`. The production settings at the reviewed head have no `pusher` row. This build leaves them unchanged. Any needed row goes through the reviewed settings path after the owner approves it. [Settings decision](../decisions/0106-fabrikalfa-holds-its-relationships-in-its-settings-file.md)
2. After review, coordinate the approved cloud deploy and verify the running commit with `GET /health`. The operator creates one throwaway branch in `fabrikalfa/try/*` and captures its starting SHA. The existing bearer holder sends the signed ask. Keep the bearer in their own session and out of logs. [Deploy runbook](../runbooks/deploy-fabrikalfa.md)
3. Verify the branch and commit on GitHub, including the parent and reported author `fabrikalfa[bot]`. Include the commit link and the matching write record in the PR. The operator deletes the proof branch after saving the evidence. If a response is missing or uncertain, read the branch and ledger before a second ask. GitHub and its app attribution are only proven by this live run.

## Files

| File | Change | Product lines expected |
| --- | --- | ---: |
| `fabrikalfa/src/{HostCommit,CommitWrite}.ts` | Reuse the ask schema, typed writer, and result mapping. Keep the result in a separate module so the record schema can import the commit schemas without a cycle. | 87 already in draft, about 45 more |
| `fabrikalfa/src/{Ask,Grant,Record}.ts` | Dispatch the signed ask, ask for exact push, and add the record to the shared schema and keep. | 30–60 |
| `kalfa/codehost/src/github/{CodeHostGitHub,Permissions}.ts` | Add exact push to the strict grant behavior. | 15–35 |
| `fabrikalfa/src/{HostCommit.test,HostCommit.types.test,commit-answers.test-support}.ts` | Reuse the checked types, signed route laws, and Git Data stand-in already in the draft. | 0, 649 test and support lines already in draft |
| `fabrikalfa/src/grant-world.test-support.ts` | Restrict `records` decoding to grant tags and keep the full ledger result in `entries`. | 0, about 3–6 test support lines |
| `fabrikalfa/src/{grant.integration.test,grant-worker.test-support}.ts` | Prove the signed write and its record in Workerd, reusing the Git Data stand-in. | 0, about 30–70 test lines |
| `fabrikalfa/GLOSSARY.md` | Name the new record and include the action in the grant route. | 0, about 8 prose lines |

## Size

1. Local preparation. Reuse the host-commit module and laws in the published draft. Prepare exact push in the two Code hosting files (15–35 product lines) and check it on the stand-in. About 1–2 agent hours.
2. Coordinated local integration. Connect the delivered dispatcher, keep the result, run the signed laws, and prove the Workerd path in CI or a cloud session without production access. The full PR is about 14 files and 110–200 product lines, including the published draft. About 2–4 more agent hours, excluding coordination and the separately authorized live run.

## Names

- **Commit write record**, in `fabrikalfa/GLOSSARY.md`. A ledger fact for an ask that reached the host commit writer. It names the branch and requested old commit, and records the new commit or the reason the write failed. _Avoid_ author log, audit event.
- Expand **Grant route** to cover the host commit ask. **Host commit** and **Branch** already live in Code hosting and Source control.

## Open questions

- No owner decision is needed for the local build. The owner separately decides whether to enable production push and authorize the live proof.

## Findings

- The published draft has the typed commit writer but no `CommitOnBranch` dispatch in [`Ask.ts`](../../fabrikalfa/src/Ask.ts). Its seven signed route properties were red there. Local proof uses the dispatch added after joining the pinned handoff above.
- The Git Data adapter reads the ref and then sends `PATCH` with `force: false`. It refuses the stale head it observes, but this is not compare-and-swap: a move back to an ancestor after the read can still allow the proposed fast-forward and overwrite that move. The atomic fix is out of scope and tracked in [2824](https://github.com/kamp-us/tea-fabrika/issues/2824). The adapter also creates Git objects before the ref read, so an observed stale ask leaves the branch unchanged but may leave unreachable objects. Neither the stand-in law nor live proof establishes an atomic lease. [Adapter source](../../kalfa/codehost/src/github/Commit.ts)
- GitHub and Ledger are separate writes. Retrying the same ledger entry handles an uncertain acknowledgement. A permanent ledger failure or Worker crash after the GitHub write can still leave a commit with no result record. [Existing write pattern](../../fabrikalfa/src/Comment.ts)
