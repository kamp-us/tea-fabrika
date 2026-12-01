# Fabrikalfa makes a commit on a throwaway branch

[Ticket 2670](https://github.com/kamp-us/tea-fabrika/issues/2670)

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

1. Build and test the independent host-commit module first. Use Effect Schema for the input and `CodeHost.CommitWriter` for execution. The HTTP input uses `OnBranch`, so it can only name an existing branch. Limit this first action to `kamp-us/tea-fabrika` and `fabrikalfa/try/*` with a nonempty suffix. That gives us the ticket's throwaway-branch option and keeps main and other PR branches out. The code fixes this scope. Reviewed relationships still control who may push. Confidence 95%.
2. After [2669](https://github.com/kamp-us/tea-fabrika/issues/2669) lands, extend its actual `Ask`, `Grant`, and `Record` code. Reuse its grant proof, key fetch, keep order, scoped revoke, and no-replay write client. Keep the latest upstream as the base and leave the earlier actions' contracts in place. Scope this ask to `["push"]`. Add a strict push mode beside the exact comment and change-request modes. Require HTTP 201, selected scope, the single requested repository, no `single_file`, and raw `contents: write` with optional `metadata: read`. The raw check matters because an added permission may disappear when mapped to Code hosting actions. Keep `wider` false for this operation. Confidence 95%. [Grant scope decision](../decisions/0104-a-grant-records-what-the-host-really-opens.md)
3. Run the write and keep one `CommitWritten` under the ask ID in the shared ledger stream. Keep the old ID the asker named and the new ID on success. A failure has no new ID. Map Code hosting's failures exhaustively to fixed reasons and keep path details and raw causes out. Return 200 for a kept commit, 409 for a kept `ref_moved`, 502 for other kept write failures, and 503 if the result could not be kept. Retry only the same append using the existing write pattern. Keep an uncertain result if interruption occurs during the host write. Confidence 90%. [Comment result pattern](../../fabrikalfa/src/Comment.ts) · [Settings decision](../decisions/0106-fabrikalfa-holds-its-relationships-in-its-settings-file.md)

## One ask

1. A bearer holder sends `CommitOnBranch` to `POST /grants` with `on` tagged `OnBranch`, branch `fabrikalfa/try/t2670-proof`, the commit they saw, a message, and `changes: [["proof.txt", "aGVsbG8="]]`.
2. The route authenticates the asker and validates the body and target. The existing app checks `push` and key fetch, then keeps both decisions and the exact grant before invoking the writer.
3. The writer makes the commit and moves the branch. The Worker keeps a record with the repository, branch, old ID and new ID. The token is revoked and the response contains the records under one ask ID.
4. If the same ask arrives again with the old ID after the branch moved, the writer returns `RefMoved`, the Worker keeps a new failed record and returns 409, and the branch stays at the first commit.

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
| H2 | Test, `HostCommit.test.ts` | (b) Keep one failed `CommitWritten` with `ref_moved`, answer 409, and leave the branch at the held head or absent. Compare the reply to the ledger, and prove that the adapter sends no branch create or update for a stale head it observes. Skipping the lease read, reporting success or 502, dropping the record, or recording a new ID turns it red. |
| H3 | Test, `HostCommit.test.ts` | (c) A bad method gets 405, an unsigned ask gets 401, and malformed or out-of-scope input gets 400. None reach the ledger or GitHub. Accepting the caller's asker, shortening the branch prefix, accepting `NewBranch`, or letting the change ask fall through to a bare grant turns it red. |
| H4 | Test, `HostCommit.test.ts` and existing grant laws | (d) Push and key fetch must pass and their decisions must be kept. Refusal yields 403 with the decisions reached. No request leaves. Substituting read, checking a different repository, or skipping the key's check turns it red. An unavailable key or unkept grant also stops the write. |
| H5 | Test, `HostCommit.test.ts` | (e) Reject and revoke the issued token before any Git Data request and keep the grant failure. Accepting a wider raw grant just because `opened` maps it to push, accepting another repository, or leaking the token turns it red. |
| H6 | Test, `HostCommit.test.ts` | (f) A failed append may retry the same entry but does not try the commit again. Recover one lost append acknowledgement. If both keeps fail, return 503 with the earlier records. On an ambiguous host result or interruption record uncertainty when the ledger is available, and revoke. Returning 200 with no kept record, saving a cause or edit, or attempting another branch move turns it red. |
| W | Test, existing `grant.integration.test.ts` | Use one fixed Workerd case with `@kalfa/github/test`, because each run starts a local runtime. Send a valid signed ask and compare the Worker response and Ledger Durable Object with the Git Data requests and revoke. Drop the route or the write record to turn it red. |

Use the usual repo format, lint, affected tests and typecheck, and final repo check. Use narrow tests first. The in-process tests replace Workerd's Workers bindings, Durable Object calls, and WebCrypto integration. The existing Workerd test covers those in CI or a cloud session. Its file starts a local Worker process and binds a port, so run the ordinary in-process checks on the laptop.

After [2669](https://github.com/kamp-us/tea-fabrika/issues/2669) lands, check how the shared in-process test fixture reads the ledger. Its `records` list is for grant records. Select the grant tags before decoding that list so a new write record can still appear in `entries`. The commit laws read `CommitWritten` through `entries` and compare it with the Worker response.

## Live proof

1. The owner confirms the App installation has Contents read and write and approves who may push on `kamp-us/tea-fabrika`. The production settings currently have no `pusher` row. This build leaves them unchanged. Any needed row goes through the reviewed settings path after the owner approves it. [Settings decision](../decisions/0106-fabrikalfa-holds-its-relationships-in-its-settings-file.md)
2. After review, coordinate the approved cloud deploy and verify the running commit with `GET /health`. The operator creates one throwaway branch in `fabrikalfa/try/*` and captures its starting SHA. The existing bearer holder sends the signed ask. Keep the bearer in their own session and out of logs. [Deploy runbook](../runbooks/deploy-fabrikalfa.md)
3. Verify the branch and commit on GitHub, including the parent and reported author `fabrikalfa[bot]`. Include the commit link and the matching write record in the PR. The operator deletes the proof branch after saving the evidence. If a response is missing or uncertain, read the branch and ledger before a second ask. GitHub and its app attribution are only proven by this live run.

## Files

| File | Change | Product lines expected |
| --- | --- | ---: |
| `fabrikalfa/src/HostCommit.ts` | Decode the ask, perform the typed write, map and keep its result. | 65–105 |
| `fabrikalfa/src/{Ask,Grant,Record}.ts` | Dispatch the signed ask, ask for exact push, and add the record to the shared schema and keep. | 30–60 |
| `kalfa/codehost/src/github/{CodeHostGitHub,Permissions}.ts` | Add exact push to the upstream strict grant behavior. | 15–35 |
| `fabrikalfa/src/HostCommit.test.ts` and commit test support | Draw signed asks, feed a Git Data stand-in, assert requests, records and branch state. | 0, about 280–420 test lines |
| `fabrikalfa/src/grant-world.test-support.ts` | After 2669, restrict `records` decoding to grant tags and keep the full ledger result in `entries`. | 0, about 3–6 test support lines |
| `fabrikalfa/src/{grant.integration.test,grant-worker.test-support}.ts` | Prove the signed write and its record in Workerd, reusing the Git Data stand-in. | 0, about 30–70 test lines |
| `fabrikalfa/GLOSSARY.md` | Name the new record and include the action in the grant route. | 0, about 8 prose lines |

## Size

1. Independent work, about three files and 65–105 product lines. Add the worker-side commit module and laws that can be prepared without changing the shared dispatch. About 2–3 agent hours.
2. One PR after [2669](https://github.com/kamp-us/tea-fabrika/issues/2669) lands. Finish the shared dispatch and strict grant, run the signed laws and Workerd proof, then verify production. About 8–10 files in the full PR and 110–200 product lines. About 2–4 more agent hours, plus the live run.

## Names

- **Commit write record**, in `fabrikalfa/GLOSSARY.md`. A ledger fact for an ask that reached the host commit writer. It names the branch and requested old commit, and records the new commit or the reason the write failed. _Avoid_ author log, audit event.
- Expand **Grant route** to cover the host commit ask. **Host commit** and **Branch** already live in Code hosting and Source control.

## Open questions

- Can the owner approve the reviewed push relation and send the signed proof once the reviewed head is deployed?

## Findings

- The shared route and record wait on [2669](https://github.com/kamp-us/tea-fabrika/issues/2669). Its plan found that the Code hosting change-request writers from [1963](https://github.com/kamp-us/tea-fabrika/issues/1963) and [1972](https://github.com/kamp-us/tea-fabrika/issues/1972) are still absent. The comment route it extends is in [PR 3064](https://github.com/kamp-us/tea-fabrika/pull/3064), whose live proof is pending. Re-read the landed code before wiring the shared files.
- The Git Data adapter reads the ref and then sends a non-forced update. It refuses the stale head it observes, so this plan can prove the branch stays put for that case. A backwards move between the two calls can leave a head the proposed update still fast-forwards. The atomic fix is tracked in [2824](https://github.com/kamp-us/tea-fabrika/issues/2824). The adapter also creates Git objects before it reads the ref for the lease; an observed stale ask leaves the branch unchanged but may leave unreachable objects. [Adapter source](../../kalfa/codehost/src/github/Commit.ts)
- GitHub and Ledger are separate writes. Retrying the same ledger entry handles an uncertain acknowledgement. A permanent ledger failure or Worker crash after the GitHub write can still leave a commit with no result record. [Existing write pattern](../../fabrikalfa/src/Comment.ts)
