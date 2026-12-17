# Fabrikalfa makes a commit on a throwaway branch

[Ticket 2670](https://github.com/kamp-us/tea-fabrika/issues/2670) · [Draft PR 3068](https://github.com/kamp-us/tea-fabrika/pull/3068) · [Owner ruling](https://github.com/kamp-us/tea-fabrika/issues/2670#issuecomment-7331189253)

Prepare and review offline now. Do not deploy #2670, create its trial ref, or run its live proof until the approved #3065 live open, repeat-open, and close trial passes. The owner authorized the existing owner-only repository `pusher` row and one bounded trial after that gate, using existing App permissions. Keep the draft unqueued until its evidence is complete.

```ts
// Sketch, using the existing Code hosting schemas.
const Wanted = Schema.TaggedStruct("CommitOnBranch", {
  repository: HostCommit.HostCommit.fields.repository,
  on: HostCommit.OnBranch,
  changes: HostCommit.Changes,
  message: HostCommit.Message,
});
// Decode JSON with Schema.toCodecJson. The edit is an array of [path, base64 bytes | "absent"].
// Result record: { _tag: "CommitWritten", asker, ask, at,
//   for: { repository, branch, old }, result: { _tag: "Committed", next } }
// On RefMoved: same record with { _tag: "Failed", why: { reason: "ref_moved" } }, HTTP 409.
```

## Known way

Elm uses typed messages and a command for outside work. OTP dispatches a request to a named handler and returns its result. Here the existing Worker owns the signed request and scoped write. No new program, process, or service is needed. [Elm commands](https://guide.elm-lang.org/effects/) · [Erlang gen_server](https://www.erlang.org/doc/apps/stdlib/gen_server.html)

GitHub's Git Data API can make a commit with the authenticated account as its default author. Source control already supplies the branch, old commit, edit, and commit values. Use Code hosting's existing writer, which builds the Git objects and checks the old head before moving the branch. [GitHub create commit](https://docs.github.com/en/rest/git/commits#create-a-commit) · [Code hosting](../../kalfa/codehost/src/HostCommit.ts) · [GitHub adapter](../../kalfa/codehost/src/github/Commit.ts)

## Offline build and review

The actual starting point is `1da331dea7d0923258f0dd5416179889e37ea006` on [#3068](https://github.com/kamp-us/tea-fabrika/pull/3068), above [#3065](https://github.com/kamp-us/tea-fabrika/pull/3065) at `65712478d2dbf0ff2d870f8b0c45a3310b6ae698` (`umut/fabrikalfa-2669`). The typed dispatch, exact push grant, record, and route laws are already in the [reviewed 18-path patch](https://github.com/kamp-us/tea-fabrika/compare/65712478d2dbf0ff2d870f8b0c45a3310b6ae698...1da331dea7d0923258f0dd5416179889e37ea006). Reuse them rather than rebuilding or changing the stack.

1. Before enabling the relationship, make `push` available only through the ref-bearing `CommitOnBranch` operation. Reject `push` in the untagged `/grants` body, including mixed action lists, at decode. Keep the existing bare variable exclusion and unrelated grant behavior. Do not change the shared Code hosting action set. Prove H0 below.
2. In the same reviewed rollout candidate, add exactly this row to `fabrikalfa/.fabrikalfa/fabrikalfa.toml`. The role already exists in [Model](../../fabrikalfa/src/Model.ts) and [Settings](../../fabrikalfa/src/Settings.ts). [ADR 2892](../decisions/2892-fabrikalfa-holds-its-relationships-in-its-settings-file.md) makes the repository file and its deploy snapshot the only source of the relationship. Do not change the model, add another asker, add a runtime override, or change GitHub App permissions. The relationship and the installation grant are repository-wide; the typed Worker route, not the row or token, restricts the ref.

   ```toml
   [[relationships]]
   subject = "asker:owner"
   relation = "pusher"
   object = "repository:kamp-us/tea-fabrika"
   ```

3. Keep `OnBranch`, the literal repository `kamp-us/tea-fabrika`, and `fabrikalfa/try/*` with a nonempty valid suffix. Keep the checked push and key-fetch decisions, exact `["push"]` grant with `wider` disabled, keep-before-write order, and scoped revoke. Require HTTP 201, selected scope, the single requested repository, no `single_file`, and raw `contents: write` with optional `metadata: read`. Do not accept extra raw permission just because it maps to no extra action. Keep the no-replay write client and all existing refusal and record laws. [ADR 2731](../decisions/2731-a-grant-records-what-the-host-really-opens.md)

## One ask

1. A bearer holder sends `CommitOnBranch` to `POST /grants` with `on` tagged `OnBranch`, branch `fabrikalfa/try/t2670-proof`, the commit they saw, a message, and `changes: [["proof.txt", "aGVsbG8="]]`.
2. The route authenticates the asker and validates the body and target. The existing app checks `push` and key fetch, then keeps both decisions and the exact grant before invoking the writer.
3. The writer makes the commit and moves the branch. The Worker keeps a record with the repository, branch, old ID and new ID. The token is revoked and the response contains the records under one ask ID.
4. If the same body arrives again with the old ID and the ref read sees the first commit, the writer returns `RefMoved`. The Worker keeps a failed record under the new ask ID, returns 409, and sends no ref update. This is not an atomic lease; see [2824](https://github.com/kamp-us/tea-fabrika/issues/2824).

## Inputs and results

The route keeps using signed JSON over HTTPS. Decode the entire ask with excess fields refused, including extra fields inside `on`. The request cannot choose its asker, action, author, committer, or date. Reuse the branded Code hosting fields for repository, branch and commit IDs. Reuse the existing map and byte codecs, with the literal `"absent"` to delete a file. Keep the literal repository and branch prefix in the request schema. An invalid target gets 400 before permissions, key access or GitHub. Repository permissions still come from the reviewed relationships.

Construct a `HostCommit.HostCommit` with the decoded fields and call `CodeHost.CommitWriter.use` on `Write.Write.commit`. Use an exhaustive match on the result. Keep `ref_moved`, `no_such_commit`, `not_a_file`, `path_in_the_way`, `no_change`, `ref_in_the_way`, `host_unavailable`, `host_unreadable`, and `write_may_have_applied` as fixed reasons. A host refusal may keep the existing bounded refusal reason. The new record extends the existing union and uses `commit-written` below the ask ID. Keep the old ID, branch, and repository in `for`, and keep `next` only in the successful result. The file paths, edits, message, host error causes, bearer, JWT, key and token stay out of both the notice and the ledger. Existing records continue to decode.

The lockfile pins Effect and `@effect/vitest` to 4.1.3, Vitest to 5.1.2, and Alchemy and `@alchemy.run/cloudflare` to 2.0.0-beta.85 (Workerd 1.20261026.1). Effect's `Schema.toCodecJson` covers the existing map and byte schemas. Use the installed Effect guide and scope operations already used by the grant route. The branch restriction is part of this action's contract. The reviewed relationships file is the setting that decides who can use it. No package or new setting is needed. [Lockfile](../../pnpm-lock.yaml) · [Effect scope API, v4.1.3](https://github.com/Effect-TS/effect/blob/effect%404.1.3/packages/effect/src/Effect.ts)

## Generators

- (a) A valid signed ask with distinct commit IDs, a branch under the allowed prefix, an exact message with Unicode and whitespace, binary bytes, and a deletion. Vary the authorized asker, token and key in the existing fixtures. Draw both permitted raw token answers.
- (b) The parent exists and the edit is valid, but the branch is already elsewhere or missing. Also cover a branch that moves between two asks. Keep the head a distinct commit so a test can see which one survived.
- (c) Draw each invalid input on its own. Method, missing or wrong bearer, malformed JSON, extra top-level or nested fields, invalid repository, another valid repository, invalid branch, main, a sibling of the prefix, a new branch tag, invalid parent, invalid path, invalid base64, and an empty or NUL-containing message. Use a valid bearer and body up to the field being tested.
- (d) Valid input and bearer. Independently remove push, replace it with read or push on the wrong repository, and remove the App's key-fetch relation. Also fail each ledger keep before the write where it is already covered by the shared grant laws.
- (e) An allowed ask and a token answer with one bad field at a time. Use too little, wider or differently leveled permission, an extra permission that maps to no additional Code hosting action, wrong repository scope, an extra repository, selected scope missing, `single_file`, and non-201. Include a case with the shared wider setting enabled.
- (f) Valid input reaches the writer. Draw a clean host rejection, a wrong or missing parent, bad edit, no effective change, an ambiguous write response, or interruption during the write. Give causes and content recognizable markers. Separately, fail the first append before or after storage, or fail both appends, after a successful write.
- (g) Valid authenticated untagged grant asks for the allowed repository with push alone or with otherwise allowed actions in different positions. In the stand-in, let the asker hold the matching permissions so a later refusal cannot hide a decoder regression. Use bare variable and unrelated allowed grants as controls.

## Offline laws

| Law | Check                                              | Expected behavior and the wrong rule that makes it fail                                                                                                                                                                                                                                                                                                                                                            |
| --- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| H0  | Test, `Grant.test.ts`                              | (g) Every bare grant action list containing push is rejected with 400, produces no ledger records, does not fetch the key or mint a grant, and generates no GitHub traffic. Removing the push exclusion or filtering out push and granting the rest turns it red. The bare variable exclusion remains, and unrelated supported grants still work.                                                                  |
| S   | Test, `Settings.test.ts`                           | Fixed fixture because the rollout row is a literal: read the candidate repository settings and its Worker snapshot, and assert that the only `pusher` row is the exact owner/repository tuple. Removing, duplicating, or widening that row turns it red. Use H4 to prove refusal for a valid signed asker without the tuple.                                                                                       |
| H1  | Test, `HostCommit.test.ts`                         | (a) Send a one-repo, push-only grant, write with that token, and revoke it. The branch moves once, and the response equals the persisted records under one ask ID. The commit has the named parent, exact message and edit. Adding read, trimming the message, dropping deletion or changing bytes, accepting a different old or new ID, writing before keeping the grant, or signing as the App JWT turns it red. |
| H2  | Test, `HostCommit.test.ts`                         | (b) When the adapter's ref read sees a different or missing tip, keep one failed `CommitWritten` with `ref_moved`, answer 409, and send no ref create or update. Compare the reply to the ledger. Skipping the ref read, reporting success or 502, dropping the record, or recording a new ID turns it red. This law does not cover a ref move between the read and update.                                        |
| H3  | Test, `HostCommit.test.ts`                         | (c) A bad method gets 405, an unsigned ask gets 401, and malformed or out-of-scope input gets 400. None reach the ledger or GitHub. Accepting the caller's asker, changing the repository, allowing an empty suffix or a ref outside the prefix, accepting `NewBranch`, or letting the commit ask fall through to a bare grant turns it red. The separate #2669 proof ref is outside that prefix.                  |
| H4  | Test, `HostCommit.test.ts` and existing grant laws | (d) Push and key fetch must pass and their decisions must be kept. Refusal yields 403 with the decisions reached. No request leaves. Substituting read, checking a different repository, or skipping the key's check turns it red. An unavailable key or unkept grant also stops the write.                                                                                                                        |
| H5  | Test, `HostCommit.test.ts`                         | (e) Reject and revoke the issued token before any Git Data request and keep the grant failure. Accepting a wider raw grant just because `opened` maps it to push, accepting another repository, or leaking the token turns it red.                                                                                                                                                                                 |
| H6  | Test, `HostCommit.test.ts`                         | (f) A failed append may retry the same entry but does not try the commit again. Recover one lost append acknowledgement. If both keeps fail, return 503 with the earlier records. On an ambiguous host result or interruption record uncertainty when the ledger is available, and revoke. Returning 200 with no kept record, saving a cause or edit, or attempting another branch move turns it red.              |
| W   | Test, existing `grant.integration.test.ts`         | Use one fixed Workerd case with `@kalfa/github/test`, because each run starts a local runtime. Send a valid signed ask and compare the Worker response and Ledger Durable Object with the Git Data requests and revoke. Drop the route or the write record to turn it red.                                                                                                                                         |

The [independent review](https://github.com/kamp-us/tea-fabrika/pull/3068#issuecomment-7308678554) adds three checks. H1 checks the exact stored grant scope. H1, H2, and H6 check raw and encoded private values in the response, ledger, logs, spans, and interruption cause. H6 checks one ref PATCH on 429 and 307 even when the configured client allows waits and redirects. H1 and the interrupted case of H6 check the order across the ledger and GitHub: a kept `CommitWritten` comes before token revocation.

On the final candidate, run the narrow settings, grant, commit and exact-push laws first, then the usual format, lint, affected tests and typecheck, and repo check. Run the existing Workerd suite uncached on that exact SHA in supported isolated Linux or CI with synthetic GitHub replies. Unlike the in-process tests, it exercises Worker bindings, calls to the real Ledger Durable Object, and WebCrypto signing under Workerd. It starts a Worker process and binds a port, so do not run it on the laptop. If no supported runtime is available, report the exact-SHA check as not run and keep release gated. A source comparison is not a rerun.

## Recovered evidence

- The early [dispatcher handoff `802d9f5f`](https://github.com/kamp-us/tea-fabrika/issues/2669#issuecomment-7308509708) used adapter `03e587beb`. The later [canonical synthetic build `122ed494`](https://github.com/kamp-us/tea-fabrika/issues/2669#issuecomment-7309230392) used `39388091`; its [hosted Workerd package job](https://github.com/kamp-us/tea-fabrika/issues/2669#issuecomment-7310434314) passed 8 tests, including all 6 grant scenarios, but the scheduled aggregate failed. Those were build/proof refs, not PR bases or live rollout evidence. The scoped adapter has since landed beneath the [actual #3065 draft](https://github.com/kamp-us/tea-fabrika/pull/3065#issuecomment-7329751519).
- For #3068, [proof composition `d2ca2f7c`](https://github.com/kamp-us/tea-fabrika/pull/3068#issuecomment-7309496280) passed 7/7 synthetic Workerd scenarios and independently proved H1/H6 append-before-revoke plants. The [pre-restack actual draft `1b326657`](https://github.com/kamp-us/tea-fabrika/pull/3068#issuecomment-7319701549) also passed 7/7 on isolated Linux, affected tests and typechecks, 48 repo checks, and full lint. Its [hosted checks](https://github.com/kamp-us/tea-fabrika/actions/runs/46706086988) passed separately.
- The [exact-head recheck at `1da331dea`](https://github.com/kamp-us/tea-fabrika/pull/3068#issuecomment-7329928583) found no source or law blockers: the 18-path patch matches the prior reviewed patch, both package typechecks, 31 full-depth focused in-process tests, full lint, and [required CI](https://github.com/kamp-us/tea-fabrika/actions/runs/46773679453/job/143095019257) passed. [Offline comparison](https://github.com/kamp-us/tea-fabrika/pull/3068#issuecomment-7330688657) found identical tracked Workerd suite inputs and runtime pins across that restack. No supported offline runtime was available: **0/7 cases executed on `1da331dea`, no Workerd pass or fail there**. None of these runs proves the new rollout changes, live bot attribution, or cleanup.

## Release and live proof

1. **Wait for #3065 live success.** Require the receipts for the [separately approved lower rollout](https://github.com/kamp-us/tea-fabrika/issues/2669#issuecomment-7331135372) on its [designated PR-proof ref](https://github.com/kamp-us/tea-fabrika/issues/2669#issuecomment-7329336071): bot opens one draft, the identical repeat returns the same PR number without creating a second draft, and close produces one note. Require matching Ledger records for all three asks and the required unauthorized refusal check. An offline pass, green CI, deployment alone, or an uncertain live result does not open this gate. No #2670 deployment, trial ref creation, or live proof before it passes.
2. **Pin and check the candidate.** Freshly review the exact clean release SHA, including the settings diff, H0 and S, and the existing guards. Preserve the separately reviewed lower settings in the composition. Require the exact-SHA checks above and nonsecret evidence that the existing App installation covers `kamp-us/tea-fabrika` with Contents read and write. Use an authorized plan or dry-run path tied to that SHA only if it will not bootstrap, upgrade, or otherwise mutate the state store. Keep a nonsecret preview showing one update to the existing Worker and no other resource changes. Stop on missing evidence, insufficient permissions, SHA drift, or any unexpected change, including state-store changes, adoption, or secret changes. Do not expand App permissions. Only then may the authorized operator deploy the reviewed SHA using the [runbook](../runbooks/deploy-fabrikalfa.md); verify `GET /health` names that exact commit before making any trial ref or ask.
3. **Run one trial.** Get a fresh designated disposable `refs/heads/fabrikalfa/try/*` in `kamp-us/tea-fabrika`, with a nonempty valid suffix. The operator verifies the exact ref is absent before creating it, records its starting SHA, and confirms no other writer will touch it through cleanup. Never reuse an existing ref or the #2669 PR-proof ref, and never write to `main`. Only the existing bearer holder sends the one signed `CommitOnBranch` ask with that starting SHA and one harmless file edit. No agent handles the bearer. Do not publish credentials, bearer hashes, private bindings, or raw secret-bearing output. On a missing, failed, or uncertain result, stop and reconcile the ref and Ledger; do not resend or delete on uncertainty.
4. **Prove before cleanup.** Save the commit link and nonsecret receipt: GitHub shows `fabrikalfa[bot]` attribution, the starting SHA as the sole parent, the intended edit, and the designated ref tip at the new SHA. Match those facts against the kept `CommitWritten` under the same ask ID (`asker`, repository, branch, `old`, and `Committed.next`), and the matching checked and granted records. Keep the commit link and matching nonsecret record in #3068 as release evidence. A 200 or a GitHub tip alone is not proof.
5. **Delete only if safe.** After saving the proof, delete only the exact authorized trial ref, conditional on its head still being the verified new SHA and no other writer having touched it. If policy and transport support the Git receive-pack compare-and-delete, the authorized operator uses the full ref and explicit expected SHA:

   ```sh
   git push --force-with-lease=<full-ref>:<verified-tip> <approved-remote> :<full-ref>
   ```

   The lease rejects a different tip, but cannot see a ref move away and back to the same SHA. Keep the exclusive window from creation through cleanup, or skip deletion. Verify the exact ref is absent and record the cleanup receipt. If conditional deletion is unavailable, rejected, or uncertain, or the ref or writer history changed, skip deletion and report the hold. Never use REST DELETE or an unconditional delete, delete `main`, or clean up the separate #2669 ref. No Worker deletion feature is needed. [Git lease semantics](https://git-scm.com/docs/git-push#Documentation/git-push.txt---force-with-leaseltrefnamegtltexpectgt)

## Files

| File                                                                                                                                    | Change from the reviewed draft                                                                            | Product lines expected |
| --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ---------------------: |
| `fabrikalfa/src/Grant.ts`                                                                                                               | Exclude bare push; keep the existing bare variable exclusion and typed push path.                         |                    1–4 |
| `fabrikalfa/.fabrikalfa/fabrikalfa.toml`                                                                                                | Add the one existing owner/repository `pusher` row.                                                       |                      4 |
| `fabrikalfa/src/{Grant,Settings}.test.ts`                                                                                               | Add H0 and S with existing stand-ins.                                                                     |                      0 |
| `fabrikalfa/src/{HostCommit,HostCommit.types,grant.integration}.test.ts`, `kalfa/codehost/src/github/CodeHostGitHub.exact-push.test.ts` | Re-run the existing type, refusal, exact push, record, and synthetic Workerd laws without loosening them. |                      0 |

## Size

1. Offline rollout candidate: four files, about 5–8 product lines plus the two laws, about 1–2 agent hours before review and checks. Keep the guard and row together for rollout.
2. After #3065 live success: exact-SHA review and release checks, then one live trial and conditional cleanup. No new code, about 1 agent hour of operator work after access, receipts, and an exclusive ref are ready.

## Names

No new domain words. [Commit write record and Grant route](../../fabrikalfa/GLOSSARY.md) already name the behavior.

## Open questions

- No new product or permission decision. For release, the lead still needs the lower live receipts, the freshly reviewed upper SHA and uncached Workerd result, installation evidence and a clean preview, and the operator's designation of the fresh exclusive ref. If an exact conditional delete cannot be verified, cleanup stays on hold rather than falling back to a broader operation.

## Findings

- The Git Data adapter reads the ref and then sends `PATCH` with `force: false`. It refuses the stale head it observes, but this is not compare-and-swap: a move back to an ancestor after the read can still allow the proposed fast-forward and overwrite that move. The atomic fix is out of scope and tracked in [2824](https://github.com/kamp-us/tea-fabrika/issues/2824). The adapter also creates Git objects before the ref read, so an observed stale ask leaves the branch unchanged but may leave unreachable objects. Neither the stand-in law nor live proof establishes an atomic lease. [Adapter source](../../kalfa/codehost/src/github/Commit.ts)
- GitHub and Ledger are separate writes. Retrying the same ledger entry handles an uncertain acknowledgement. A permanent ledger failure or Worker crash after the GitHub write can still leave a commit with no result record. [Existing write pattern](../../fabrikalfa/src/Comment.ts)
