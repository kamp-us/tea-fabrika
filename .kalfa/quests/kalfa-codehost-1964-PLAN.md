Plancheck-Version: 3

# Plan for ticket 1964. Post a check

```ts
// Sketch. Check.postCheck is new; the reading half is pinned to #1955.
const pending = {
  name: Check.CheckName.make("ci/build"),
  state: "Pending" as const,
};
const posted = yield * Check.postCheck(repository, commit, pending);
const held =
  yield * CodeHost.CodeHost.use((host) => host.get(Read.Read.checks(repository, commit)));
// posted is Check.Check. held.checks contains that check once.
```

One pull request in `kalfa/codehost`: the protected write contract, the memory writer, and the shared laws.
**Build stacked; land in dependency order.** After the lead reads this plan, laws and build may start on
`umut/1964-post-check` for [PR #3070](https://github.com/kamp-us/tea-fabrika/pull/3070), using the
[#1955 contract at `25aae30f`](https://github.com/kamp-us/tea-fabrika/commit/25aae30f252d208f26b1e66f76660019a2a49344)
from [PR #3073](https://github.com/kamp-us/tea-fabrika/pull/3073). The pin is already in the branch via local-only
merge `a890d7bfd`, not on `origin/main` or the published #3070 head. #1955's current fix round is test-only.
#1955 still owns the check values, reader, memory control and storage. Do not copy any of them into #1964.

**Merge gates are unchanged.** Keep #1955 as a native blocker. Before #3070 can land, verify that #3073 has
merged, that #1955's final implementation and test fixes are on `origin/main` (check the landed content, not
only ancestry of the pin, since a squash can change the SHA), and that #1964 has no open native blockers.
Update the stack against that main, verify the diff contains only #1964 work, preserve the upstream tests in
any overlapping files, and rerun checks. Land through the normal independent review, green required CI on
the updated candidate, and merge queue. Neither the local merge nor green stacked CI clears the merge gates.

#1964 must land before the writer portion of [#1972](https://github.com/kamp-us/tea-fabrika/issues/1972) can land.
That is not a gate on starting downstream writer work. Its round trip also needs the GitHub reader from
[#1970](https://github.com/kamp-us/tea-fabrika/issues/1970).
[PR #3066](https://github.com/kamp-us/tea-fabrika/pull/3066) is a consumer, not a file or a branch to change.
No app, CI, grant, review, watch, snapshot, git or live-host work.
[Ticket #1964](https://github.com/kamp-us/tea-fabrika/issues/1964) ·
[Native blockers](https://api.github.com/repos/kamp-us/tea-fabrika/issues/1964/dependencies/blocked_by) ·
[Adapter handoff request](https://github.com/kamp-us/tea-fabrika/issues/1964#issuecomment-7302729335)

## Known way and current code

- Elm sends [commands as values](https://guide.elm-lang.org/effects/) to a runtime. Our `Write<K>` is already a
  value carried out by the writer in the caller's Effect context. OTP's [`gen_server`](https://www.erlang.org/doc/apps/stdlib/gen_server.html)
  runs a call against its current state and returns a reply and the next state in one callback. Use the memory
  host's existing `Ref.modify` step in the same way. There is no tea machine or mailbox to add.
- The [lockfile](../../pnpm-lock.yaml) pins patched Effect 4.1.3, `@effect/vitest` 4.1.3, Vitest 5.1.2 and
  fast-check 4.10.2. The published 4.1.3 sources and packaged agent guide confirm `Schema.Class`/`Struct`/`Literals`,
  `Context.Service`, `Ref.modify`, Effect spans and `it.effect.prop`. The local Effect patch touches Arbitrary
  and TestConsole, not these product APIs. Reuse the existing property and writer helpers; no new package or
  upstream patch. [Effect 4.1.3 source](https://github.com/Effect-TS/effect/tree/effect%404.1.3/packages/effect) ·
  [Vitest integration](https://github.com/Effect-TS/effect/blob/effect%404.1.3/packages/vitest/src/index.ts)
- [RFC 9110 §9.2.2](https://www.rfc-editor.org/rfc/rfc9110.html#section-9.2.2) describes idempotency in terms of
  the intended effect of a repeat. [GitHub Checks](https://docs.github.com/en/rest/checks/runs) creates by
  `head_sha` and updates by provider run ID. The package promises the effect of setting one named check on one
  repository's commit, not that the underlying POST is inherently safe to retry. Keep provider IDs, lookup,
  permissions and translation at the edge (decisions [1715](../decisions/1715-each-adapter-is-an-entry-point.md)
  and [1746](../decisions/1746-a-vendor-client-is-its-own-package.md)). The private code in PR #3066 already
  looks up then creates or updates, under a permit on that writer. Its live behavior is not evidence for this plan.
- The [owner-confirmed protocol](https://github.com/kamp-us/tea-fabrika/issues/1755#issuecomment-7067348440)
  and its [value sketch](https://github.com/kamp-us/tea-fabrika/issues/1755#issuecomment-7067348682) settle the
  four states and the distinction between None and missing. The sketch shows one service, but
  [protected writes](codehost-unforgeable-writes-PLAN.md) and the landed [#1963 contract](https://github.com/kamp-us/tea-fabrika/issues/1963#issuecomment-7303490852)
  put each write kind in its own writer. On main, [CodeHost](../../kalfa/codehost/src/CodeHost.ts) reads,
  [ChangeRequests](../../kalfa/codehost/src/ChangeRequests.ts) forwards public calls to their supplied writers,
  [writerOf](../../kalfa/codehost/src/internal/write.ts) owns delivery and spans, and
  [MemoryHost](../../kalfa/codehost/src/MemoryHost.ts) holds commits per repository. The existing
  [host commit contract](../../kalfa/codehost/src/HostCommit.ts) uses Source control's `NoSuchCommit` for a
  missing commit, including one held only in another repository.

## Contract and handoff

- [Check.ts](../../kalfa/codehost/src/Check.ts) is already exported as the root `Check` namespace. `CheckName`
  brands exact `Schema.String` text, `CheckState` is `Schema.Literals(["Pending", "Passed", "Failed", "None"])`,
  and `new Check.Check({ name, state })` makes the result. Neither the repository nor the commit is a result field.
- [Read.ts](../../kalfa/codehost/src/Read.ts) gives `Read.Read.checks(repository, commit): Read<Check.CheckSet>`.
  It counts candidates against `Settings.Values.most` before `CheckSet.from` keeps the last row per exact name
  and sorts by exact name. The result's `.checks` holds those rows; `.tally(names)` keeps input order and repeats
  within each of `passed`, `failed`, `pending`, `none` and `missing`. On memory, a held commit with no entries has
  an empty set; an unheld commit read fails `HostRefused({ reason: "missing" })`, not `NoSuchCommit`.

```ts
// Sketch of the additions in the existing Check.ts; the value schemas above are #1955's.
export const CheckPost = Schema.Struct({
  name: CheckName,
  state: CheckState,
});
export type CheckPost = typeof CheckPost.Type;

// In Errors.ts.
export type PostCheckError = Errors.WriteError | Repository.NoSuchCommit;

// New kind in internal/write.ts. writerOf("postCheck", adapter) takes this ask in one argument.
interface PostCheckKind {
  readonly ask: {
    readonly repository: RepositoryPath;
    readonly commit: CommitId;
    readonly post: CheckPost;
  };
  readonly answer: Check;
  readonly failure: Repository.NoSuchCommit;
}

declare const postCheck: (
  repository: RepositoryPath,
  commit: CommitId,
  post: CheckPost,
) => Effect.Effect<Check, PostCheckError, CodeHost.PostCheckWriter>;
```

- Extend `src/Check.ts` for `Check.postCheck` and `Check.CheckPost`; no root entry-point change. Use the existing
  name and state schemas, not separate parsers or a second state union. A state is a plain field, not a tagged
  object. Preserve the exact name and do not add provider limits, normalization, clocks, an author, descriptions
  or deletion semantics. `None` is a check held on the commit, not a removal and not an absent name.
- Add `Write.Write.postCheck(repository, commit, post)` and `CodeHost.PostCheckWriter` over
  `Write.Writer<"postCheck">`. Follow `OpenWriter` and `CloseWriter`: copy and validate repository, commit and
  post at construction; freeze the write and metadata; keep the owned ask private and dispatch by the existing
  class brand. Read `CheckPost` from the write constructor, not during `internal/write.ts` module initialization:
  `Check.ts` will itself import `Write` for the helper. A malformed ask throws before the writer can call the
  adapter. The public helper yields only that writer and does not read first, retry, or make a second span.
  Do not add the operation to the reading service or a catch-all writer. Export `Errors.PostCheckError` as the
  existing write union plus `NoSuchCommit` from `@kalfa/git/Repository`, constructed as
  `new NoSuchCommit({ id: commit })`. No new error class or widened read union. A definitive missing commit is
  not an ambiguous write or a generic refusal. The adapter owns the evidence needed to tell a missing commit
  from a hidden repository or a refusal.
- Write one named `codehost.postCheck` span per run using `writerOf`. Record `vcs.ref.head.revision` for the
  requested commit, as in decision [1882](../decisions/1882-spans-made-outside-the-app-reach-the-span-log-two-ways.md),
  and `kalfa.codehost.repository` as on existing writers. On success record the returned state as
  `kalfa.codehost.check.state`; do not call it `vcs.change.state`, which describes a change request. Leave free-form
  check names out of both span and recorded write metadata. No grant secrets or hidden causes in new attributes
  or events. Readback uses the existing `codehost.get` path from #1955, not a new tracing policy.
  [VCS names](https://opentelemetry.io/docs/specs/semconv/registry/attributes/vcs/) ·
  [Decision 1807](../decisions/1807-every-kalfa-package-traces-every-step-and-spans-live-on-their-own-ledger-log.md)
- After implementation, give #1972 these names from `@kalfa/codehost`: `Check.CheckPost` (schema and input
  type), `Check.Check` (the held result), `Check.postCheck`, `CodeHost.PostCheckWriter`, and `Errors.PostCheckError`.
  The definite error is `new NoSuchCommit({ id: commit })` from `@kalfa/git/Repository`. From
  `@kalfa/codehost/test` give it `postChecks`, `PostCheckSubject<R>`, and `POST_CHECK_LAWS` as specified below.
  The GitHub fake supplies the same subject, including raw rows, and needs #1970 for `Read.Read.checks` readback.
  This is the planned handoff, not a claim these exports already exist. No branch or protocol edits to #3066 here.

## Memory rule

Inside the existing `MemoryHost.layer` cell's `Ref.modify`, use `step("postCheck", rule, denied)` and expose the
writer tag from that same layer. In the rule, construct `new Check.Check(post)` and call the pure
`MemoryHost.setCheck(now, repository, commit, check)`. It already checks the exact repository's commit store,
not the branches or another repository, then replaces one exact name in
`Store.checks: HashMap<CommitId, ReadonlyMap<CheckName, Check>>`. Its only failure is `BadHost({ reason: "not held" })`;
translate that to `NoSuchCommit({ id: commit })` at the writer boundary. Leave the setter and its test-control
error unchanged. On success return `[next, check]` to `step`, where `check` is the row just stored, not a later
reread. An equal post is a logical no-op (no second row, not a promise of object identity). Do not append history,
change other keys, or maintain a second index. Overlapping calls on one host take effect in its write order;
callers supply no timestamp or revision. This does not promise a distributed lock across GitHub writers.

Reuse the memory test controls for `HostUnavailable`, `HostRefused`, and `Unclear({ applies })`, as for open and
close. A definite trouble leaves the old state. The legacy injected `HostUnreadable` maps to `HostRefused` with
reason `denied` before the write, preserving any hidden cause, as on open/close. Under `Unclear`, a missing commit
still returns its own definite error. For a valid write, return `WriteMayHaveApplied` either way, keeping the new
state only when it applied. `Read.checks` is the public readback, and the memory controls stay test-only.

## One run

1. The memory host holds commit A in the repository, with no branch needed. The caller posts `ci/build` as Pending.
   The protected write takes its own copy and reaches the supplied `PostCheckWriter` once.
2. The writer sets the check in the cell. The returned value and `get(Read.checks(repository, A))` agree. Posting
   Pending again leaves exactly one stored check for that key.
3. Posting Failed on A replaces Pending. Another check on A, or `ci/build` on B, stays as it was. Posting None
   leaves a check that reads and tallies as None, not missing.
4. If a later post of Passed gives `WriteMayHaveApplied`, read A before deciding to repeat: the state is None if
   the write did not apply, and Passed if it did. A post on unheld C gives `NoSuchCommit({ id: C })` and changes nothing.

## Generators

Use the package's Effect Arbitrary, `it.effect.prop`, fixed seed and full-depth options. Build each class in
an otherwise valid world on every draw, not behind a random filter. Use independent expected plain rows keyed by
repository, commit and exact name, not a call to the product setter or tally as the oracle.

- (a) A held commit with no branch, initially no checks. Post all four valid states and run all sixteen ordered
  transitions in fresh keys or worlds, including repeats and Passed/Failed/None back to Pending. Read after each
  write with `most` large enough and ask `.tally` for a None check and an unwritten name. In a separate case with
  `most = 1`, post a second distinct name successfully and verify the public read fails `TooMany` while both raw
  rows are held. This tests that the writer does not enforce the read limit, not #1955's candidate-fold law again.
- (b) Distinct valid commits in one repository, the same commit held in a second repository, and multiple names
  on the first commit: a case variant and a prefix neighbor of the drawn name. Seed these via the public writer.
  Update only the exact triple. Compare raw rows as an unordered collection; the public reader's exact-name
  ordering is #1955's contract, not a promise about the backing store.
- (c) A valid id held only in the second repository and one held nowhere, both asked in a repository with valid
  commits and a populated check collection. Make the first observable in the second repository before the
  refused write. Run without trouble and under both `Unclear` outcomes.
- (d) A known key with a different old state. Independently inject unavailable, refused, unclear applied and
  unclear not applied. Keep another key beside it. On memory also inject the legacy unreadable trouble with a
  redacted marker. Read before, after, and after clearing trouble and succeeding. Include initial creation under
  both unclear outcomes, so an absent row and a held None differ.
- (e) Valid writable asks with unique free-text markers; mutate the original name/state after construction.
  Generate four malformed inputs separately: invalid repository with a valid commit and post, invalid commit with
  valid repository and post, invalid name type with a valid state, and an out-of-union state with a valid name.
  Use an adapter call log and the repo's freeze/forge fixtures for wrong kind, lookalike and metadata mutation.
- (f) Two fibers released from a barrier to the same writer with the same key, both with the same state, then
  with distinct states on a fresh key. No timing sleeps. Both returns match their own operation; after both
  finish, one row remains with a state consistent with one of the two possible serial orders.

## Laws

The `/test` subject is a fresh layer with `CodeHost.CodeHost | CodeHost.PostCheckWriter | R`. Its seed is the
commit-pair shape of `ReviewCheckSeed["commits"]`, without change requests or reviews. On memory use `hold` with
empty parents and files, as in [MemoryReviewCheck.test.ts](../../kalfa/codehost/src/MemoryReviewCheck.test.ts), and
use the `MemoryHost` service for `R`. No Git command or branch seed. Inspect raw rows via `MemoryHost.get`, then
`Host.repositories` → `Store.checks` for the asked repository and commit; return the map values as rows without
folding. The public reader alone cannot catch physical duplicate rows. Inject or clear only `"postCheck"` trouble
through `MemoryHost.update` with `trouble` or `clear`, using `MemoryHost.Unclear` for the ambiguous cases. Do not
call the `setCheck` control to arrange rows under test: post through the writer. No new memory test control.
Sketch:

```ts
interface PostCheckSubject<R> {
  readonly host: (
    seed: ReadonlyArray<CheckCommitSeed>,
    settings: Settings.Values,
  ) => Layer.Layer<CodeHost.CodeHost | CodeHost.PostCheckWriter | R>;
  readonly stored: (
    repository: RepositoryPath,
    commit: CommitId,
  ) => Effect.Effect<ReadonlyArray<Check>, never, R>;
  readonly trouble: (trouble: Option.Option<PostCheckTrouble>) => Effect.Effect<void, never, R>;
}

declare const postChecks: <R>(
  name: string,
  subject: PostCheckSubject<R>,
  options: SuiteOptions,
) => void;
// CheckCommitSeed = ReviewCheckSeed["commits"][number].
// PostCheckTrouble: HostUnavailable | HostRefused | { readonly _tag: "Unclear"; readonly applies: boolean }.
```

The legacy `HostUnreadable` trouble is memory-only. Assert `lawsRun("memory post checks")` equals
`POST_CHECK_LAWS` (PC1–PC5 and PC7, the shared laws) after the suite. Keep PC6, PC8 and the legacy memory case
outside that tally. Leave `reviewChecks`, `REVIEW_CHECK_LAWS` (RC1–RC6) and the `"memory review and check reads"`
run intact. Add only the import, exports and thin tally wrapper in `CodeHostTest.ts` (988 lines at the pin,
1,000-line limit); keep the new shared law bodies and fixtures in their own files.

| Law                                                                                                                                                                                                                                   | Kind and input                                                                              | Wrong rule to plant                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PC1. Post returns the held check; `Read.checks` sees it immediately within the read limit. All transitions replace; repeats leave one raw row; None still reads as a check distinct from missing. The read limit does not cap writes. | Shared test, (a).                                                                           | Append a new row on repeat, keep the first state, refuse Pending after a terminal state, delete on None, or refuse a post that crosses the read limit.     |
| PC2. Only the exact repository, commit and name change.                                                                                                                                                                               | Shared test, (b).                                                                           | Key by commit and name across repositories, or ignore commit, lowercase the name, match a prefix, or replace all of the commit's checks.                   |
| PC3. Both missing cases fail `NoSuchCommit` with the asked id and leave the held rows unchanged.                                                                                                                                      | Shared test, (c).                                                                           | Search every repository, accept any syntactically valid id, upsert before checking, or mask the domain failure as unclear.                                 |
| PC4. Definite errors keep old state; unclear errors report `WriteMayHaveApplied` and read back old or new as injected. Clear restores successful posting.                                                                             | Shared test, (d); separate memory case for legacy unreadable.                               | Save state before a definite refusal, always commit or always discard on unclear, misclassify unclear, or let legacy unreadable escape the writer union.   |
| PC5. Each run ends one `codehost.postCheck` span. Exact request attributes on success and failure, returned state only on success, no raw marker in attributes or events.                                                             | Shared test, (a), (c), (d), (e), with existing `traced` helper.                             | Add a helper span, put the name on the span, use `vcs.change.state`, or put an answer attribute on a failed write.                                         |
| PC6. A valid call goes once through the supplied writer, uses the owned input, cannot be repointed and cannot pass another kind or a lookalike to the adapter. Malformed inputs never reach it.                                       | Core test, (e); follow the open/close recording, freeze and forged-write tests.             | Retain the caller's post, expose the private ask, skip one field's Schema, replace the nominal dispatch with a structural cast, or call the adapter twice. |
| PC7. Overlapping same-key posts through one writer leave a single stored row and successful per-call answers consistent with a serial write order.                                                                                    | Shared test, (f).                                                                           | Split lookup of the old state from setting it and race two inserts; return a reread of the other fiber's answer.                                           |
| PC8. Exact result, error and writer requirement; reader cannot write, other writers refuse this kind, memory exposes the new tag, and exports leave private readers internal.                                                         | Type tests and existing fixed export-list tests, no draw because these are exact API facts. | Widen the answer, omit `NoSuchCommit`, require the reader on `postCheck`, add a write method to `CodeHost`, or expose the ask-reader.                      |

Keep the current import/layer lint boundaries. They are shape checks, not a new property suite. No new lint
rule or integration test: state and spans are observable on a stand-in, with no process, signal, network, token
or host runner. Per [0096](../decisions/0096-one-agent-writes-the-laws-and-the-build.md), the laws-and-build agent
records each plant red once, removes it, and runs the new tests and package regression tests green. On the stack,
use narrow Vitest files, `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/codehost`, format/lint and
applicable affected/repo checks from `AGENTS.md`. Check the final test diff against main before land; no weakened
#1955 law. Nothing was built or tested in the plan step.

## Files

Paths below are relative to `kalfa/codehost`, except this quest. The reader, check storage representation,
existing review/check law bodies and GitHub adapter stay unchanged.

| File                                                                                                                             | Change                                                                                                                                   | Product lines expected |
| -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------: |
| `src/Check.ts`                                                                                                                   | Post schema and forwarding helper, under the existing root namespace.                                                                    |                  15–35 |
| `src/CodeHost.ts`, `src/Errors.ts`, `src/internal/write.ts`, `src/Write.ts`                                                      | Tag, narrow error alias, protected kind/constructor and metadata.                                                                        |                  45–80 |
| `src/MemoryHost.ts`                                                                                                              | Wrap the existing pure `setCheck` rule and bind the writer to the same cell as reads.                                                    |                  15–30 |
| `src/PostCheckTest.ts`, `src/PostCheck.test-support.ts`, `src/CodeHostTest.ts`, `src/MemoryPostCheck.test.ts`                    | Shared suite, world, runner/tally export, and memory harness. Keep new law bodies out of the nearly full existing suite.                 |                      0 |
| `src/PostCheck.test.ts`, `src/CodeHost.types.test.ts`, `src/Package.test.ts`, `src/MemoryHost.test.ts`, `src/ContextMap.test.ts` | Core protection laws and exact type, entry-point, memory layer and context checks; add only writer-related assertions to existing files. |                      0 |
| `README.md`, `GLOSSARY.md`                                                                                                       | Call, readback, retry meaning and caller terms.                                                                                          |            10–20 prose |

## Size

1. One whole pull request built over the pinned #1955 contract and landed after #1955: the protected write
   contract and memory behavior with reusable laws. About 75–145 product lines, 10–20 prose lines, and 300–440
   test lines across about 15 files. Allow
   three to five agent hours for laws, build and local validation. Keep the reader and adapter in their own
   pull requests; use the existing package size and file limits.

## Words and settings

In [Code hosting's glossary](../../kalfa/codehost/GLOSSARY.md), extend **Write** to include posting a check. Keep
**Check**, **Post a check**, and #1955's names and state meanings. Add two caller terms not in the pinned glossary:

- **Check post**: the name and state supplied to put a check on a commit. _Avoid_: status payload, check run request.
- **Post check writer**: the service that posts checks on one host. _Avoid_: generic writer, status publisher.

No new setting. Identity, replacement and error behavior are protocol rules; the existing list limit applies to
reading, not to whether the write is allowed. The layer still chooses the host and the app chooses the span sink.

## Calls taken

- **Chief of staff implementation call, 98%: build on the local #1955 pin before it lands.** This replaces the
  earlier wait-to-build call, not the dependency or merge gates. The [recorded stacked authorization](https://github.com/kamp-us/tea-fabrika/issues/1964#issuecomment-7307361899)
  and the test-only #1955 fix round let the writer use one verified product contract now. This is sequencing, not
  an owner design answer or a recut. If #1955's product contract changes, stop and bring the difference to the
  lead before continuing; do not fill the gap in #1964.
- **Extend the protected writer pattern and reuse `NoSuchCommit`, 97%.** This matches the landed change request
  writers and host commit. It adds one tag and no new failure class.
- **One cell step, exact key and no local retry, 97%.** #1964 names the write identity; the per-repository commit
  store supplies its scope. `writerOf` already handles the call and its recording. The only latest state is the
  one last applied by the host, not a caller's notion of time.
- **Expose `Check.postCheck` and `postChecks` from `/test`, 97%.** The pinned `Check.ts` is already at the root,
  and `CodeHostTest.ts` already records separate adapter suites. No parallel check module or second tally.

## Open questions

None for the owner. The open dependency is a merge gate, not a product question. The lead can hand this plan and
pin to laws-and-build now. The final upstream test diff and required CI still need verification when #1955 lands.
Provider behavior stays with #1970/#1972.

## Findings

- The dependency graph has a second consumer of #1955: [#1970's native blockers](https://api.github.com/repos/kamp-us/tea-fabrika/issues/1970/dependencies/blocked_by).
  A local check round trip will not unblock the full adapter alone. #3066's [summary](https://github.com/kamp-us/tea-fabrika/pull/3066)
  still says the public check writer/readback and live replies remain to be verified. No provider change is proposed here.
- The older protocol sketch puts writes on `CodeHost`, whereas the landed [service file](../../kalfa/codehost/src/CodeHost.ts)
  splits writers by kind. Follow the implementation and its later protected-write ruling; no protocol rewrite here.
