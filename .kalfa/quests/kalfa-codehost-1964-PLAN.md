Plancheck-Version: 3

# Plan for ticket 1964. Post a check

```ts
// Sketch. The reading half comes from #1955.
const posted = yield* Check.postCheck(repository, commit, pending);
const held = yield* CodeHost.CodeHost.use((host) => host.get(Read.Read.checks(repository, commit)));
// posted is a Check. held contains that check, once, with state Pending.
```

One pull request in `kalfa/codehost`: the protected write contract, the memory writer, and the shared laws.
**Plan ready; build waits for [#1955](https://github.com/kamp-us/tea-fabrika/issues/1955) to land.** It is an open
native blocker and owns the check values, read, and memory control/storage. None is on `origin/main` at
`cd24ad76e`. Do not build them here, even as a temporary reader. Before writing laws or product code, verify
#1955's implementation has landed on `origin/main` and #1964 has no open native blockers. Read the landed check
values, reader and memory seam, then reconcile the sketch below. Then land #1964 before the writer portion of
[#1972](https://github.com/kamp-us/tea-fabrika/issues/1972). Its round trip also needs the GitHub reader from
[#1970](https://github.com/kamp-us/tea-fabrika/issues/1970). [PR #3066](https://github.com/kamp-us/tea-fabrika/pull/3066)
is a consumer, not a file or a branch to change. No app, CI, grant, review, watch, snapshot, git or live-host work.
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
  permissions and translation at the edge (decisions [0048](../decisions/0048-each-adapter-is-an-entry-point.md)
  and [0050](../decisions/0050-a-vendor-client-is-its-own-package.md)). The private code in PR #3066 already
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

```ts
// Sketch, not a second definition of #1955. CheckName, CheckState, Check and CheckSet are its values.
// The protocol sketch uses a branded exact name and Schema.Literals(["Pending", "Passed", "Failed", "None"]).
// Read.Read.checks(repository, commit) returns Read<CheckSet>; its limit and tally belong to #1955.
const CheckPost = Schema.Struct({
  name: CheckName,
  state: CheckState,
});
type CheckPost = typeof CheckPost.Type;

type PostCheckError = Errors.WriteError | Repository.NoSuchCommit;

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

- Extend the landed check module for the public `Check.postCheck` call and `CheckPost` schema/type. If #1955
  separates check values and operations differently, follow its module boundary; confirm the exact import path
  before giving the interface to #1972. Use the landed name and state schemas, not separate parsers or a second
  state union. A state is a plain field, not a tagged object. Preserve the exact name and do not add provider
  limits, normalization, clocks, an author, descriptions or deletion semantics. `None` is a check held on the
  commit, not a removal and not an absent name.
- Add `Write.Write.postCheck(repository, commit, post)` and `CodeHost.PostCheckWriter` over
  `Write.Writer<"postCheck">`. Follow `OpenWriter` and `CloseWriter`: copy and validate repository, commit and
  post at construction; freeze the write and metadata; keep the owned ask private and dispatch by the existing
  class brand. A malformed ask throws before the writer can call the adapter. The public helper yields only
  that writer and does not read first, retry, or make a second span. Do not add the operation to the reading
  service or a catch-all writer. Export `Errors.PostCheckError` as the existing write union plus the exact
  `@kalfa/git/Repository.NoSuchCommit`, constructed as `new NoSuchCommit({ id: commit })`. No new error class
  or widened read union. A definitive missing commit is not an ambiguous write or a generic refusal. The adapter
  owns any provider-specific evidence needed to tell a missing commit from a hidden repository or a refusal.
- Write one named `codehost.postCheck` span per run using `writerOf`. Record `vcs.ref.head.revision` for the
  requested commit, as in decision [0079](../decisions/0079-spans-made-outside-the-app-reach-the-span-log-two-ways.md),
  and `kalfa.codehost.repository` as on existing writers. On success record the returned state as
  `kalfa.codehost.check.state`; do not call it `vcs.change.state`, which describes a change request. Leave free-form
  check names out of both span and recorded write metadata. No grant secrets or hidden causes in new attributes
  or events. Readback uses the existing `codehost.get` path from #1955, not a new tracing policy.
  [VCS names](https://opentelemetry.io/docs/specs/semconv/registry/attributes/vcs/) ·
  [Decision 0063](../decisions/0063-every-kalfa-package-traces-every-step-and-spans-live-on-their-own-ledger-log.md)
- At the build gate, check the actual result module and fields, name/state schemas and constructors, `Read.checks`
  signature, test seed and check collection representation, and whether the pure memory setter already verifies
  commit membership. Reuse that setter or its internal pure state operation. Check #1955's new tests, tally IDs and
  exact export lists before extending any of them. If the landed interface disagrees with a settled semantic rule
  (rather than a spelling in this sketch), send it to the lead; do not fill the gap in the adapter or fork the read.
  After implementation, give #1972 the exact `CheckPost`, `Check`, missing-commit constructor, writer tag and
  `CodeHostTest.postChecks` subject below. No branch or protocol edits to #3066 here.

## Memory rule

Inside the current memory cell's `Ref.modify`, use the normal `step("postCheck", ...)`. With no injected trouble,
find the `CommitId` in the exact `RepositoryPath`'s commit store, not a branch or another repository. A seeded
commit with no branch pointing at it is sufficient. A missing commit returns `NoSuchCommit` and leaves the cell
unchanged. Otherwise set the check for that repository, commit and exact name using #1955's one check collection.
Return the `Check` actually held there. An equal post is a logical no-op; a changed state replaces the previous
one. Do not append history, change other names or commits, or maintain a second index just for reads. Overlapping
calls on one host take effect in its write order; callers do not supply a timestamp or revision. This does not
promise a distributed lock across GitHub writers.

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
  write. Include an unwritten name next to a None check.
- (b) Distinct valid commits in one repository, the same commit held in a second repository, and multiple names
  on the first commit: a case variant and a prefix neighbor of the drawn name. Seed these via the public writer.
  Update only the exact triple. Keep order of unrelated rows out of the assertion unless #1955 promises it.
- (c) A valid id held only in the second repository and one held nowhere, both asked in a repository with valid
  commits and a populated check collection. Make the first observable in the second repository before the
  refused write. Run without trouble and under `Unclear`.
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

The `/test` subject is a fresh `Layer` with `CodeHost.CodeHost | CodeHost.PostCheckWriter | R`, built from a seed of
valid repository/commit pairs and `Settings.Values`. Reuse the compatible portion of the commit fixture if it
already carries these pairs; no git command. The subject can inject/reset post trouble and inspect raw rows for an
asked repository/commit, without the public reader's newest-by-name fold. That last test seam matters: the folded
read alone cannot catch physical duplicate rows. The future GitHub fake supplies the same subject, not a second
law suite or a live host. Sketch:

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

declare const postChecks: <R>(name: string, subject: PostCheckSubject<R>, options: SuiteOptions) => void;
// CheckCommitSeed: { readonly repository: RepositoryPath; readonly commit: CommitId }.
// PostCheckTrouble: HostUnavailable | HostRefused | { readonly _tag: "Unclear"; readonly applies: boolean }.
```

The legacy `HostUnreadable` trouble is memory-only. Assert `lawsRun("memory post checks")` equals
`POST_CHECK_LAWS` (PC1–PC5 and PC7, the shared laws) after the suite. Keep PC6, PC8 and the legacy memory case
outside that tally, and use a separate suite name so the existing memory tally stays intact.

| Law | Kind and input | Wrong rule to plant |
| --- | --- | --- |
| PC1. Post returns the held check; `Read.checks` sees it immediately. All transitions replace; repeats leave one raw row; None still reads as a check distinct from missing. | Shared test, (a). | Append a new row on repeat, keep the first state, refuse Pending after a terminal state, or delete on None. |
| PC2. Only the exact repository, commit and name change. | Shared test, (b). | Key by commit and name across repositories, or ignore commit, lowercase the name, match a prefix, or replace all of the commit's checks. |
| PC3. Both missing cases fail `NoSuchCommit` with the asked id and leave the held rows unchanged. | Shared test, (c). | Search every repository, accept any syntactically valid id, upsert before checking, or mask the domain failure as unclear. |
| PC4. Definite errors keep old state; unclear errors report `WriteMayHaveApplied` and read back old or new as injected. Clear restores successful posting. | Shared test, (d); separate memory case for legacy unreadable. | Save state before a definite refusal, always commit or always discard on unclear, misclassify unclear, or let legacy unreadable escape the writer union. |
| PC5. Each run ends one `codehost.postCheck` span. Exact request attributes on success and failure, returned state only on success, no raw marker in attributes or events. | Shared test, (a), (c), (d), (e), with existing `traced` helper. | Add a helper span, put the name on the span, use `vcs.change.state`, or put an answer attribute on a failed write. |
| PC6. A valid call goes once through the supplied writer, uses the owned input, cannot be repointed and cannot pass another kind or a lookalike to the adapter. Malformed inputs never reach it. | Core test, (e); follow the open/close recording, freeze and forged-write tests. | Retain the caller's post, expose the private ask, skip one field's Schema, replace the nominal dispatch with a structural cast, or call the adapter twice. |
| PC7. Overlapping same-key posts through one writer leave a single stored row and successful per-call answers consistent with a serial write order. | Shared test, (f). | Split lookup of the old state from setting it and race two inserts; return a reread of the other fiber's answer. |
| PC8. Exact result, error and writer requirement; reader cannot write, other writers refuse this kind, memory exposes the new tag, and exports leave private readers internal. | Type tests and existing fixed export-list tests, no draw because these are exact API facts. | Widen the answer, omit `NoSuchCommit`, require the reader on `postCheck`, add a write method to `CodeHost`, or expose the ask-reader. |

Keep the current import/layer lint boundaries. They are shape checks, not a new property suite. No new lint
rule or integration test: state and spans are observable on a stand-in, with no process, signal, network, token
or host runner. Per [0096](../decisions/0096-one-agent-writes-the-laws-and-the-build.md), the laws-and-build agent
records each plant red once, removes it, and runs the new tests and package regression tests green. After the gate,
use narrow Vitest files, `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/codehost`, format/lint and
applicable affected/repo checks from `AGENTS.md`. Nothing was built or tested in the plan step.

## Files

Paths below are relative to `kalfa/codehost`, except this quest. Adjust the check module path after #1955, not its ownership.

| File | Change | Product lines expected |
| --- | --- | ---: |
| `src/Check.ts` (landed #1955 module), `src/index.ts` only if a new public namespace is necessary | Post schema and forwarding helper; reuse landed values. | 15–35 |
| `src/CodeHost.ts`, `src/Errors.ts`, `src/internal/write.ts`, `src/Write.ts` | Tag, narrow error alias, protected kind/constructor and metadata. | 45–80 |
| `src/MemoryHost.ts` and its landed check-state module if split by #1955 | Add the pure rule and bind the writer to the same cell as reads. | 25–50 |
| `src/PostCheckTest.ts`, `src/PostCheck.test-support.ts`, `src/CodeHostTest.ts`, `src/MemoryPostCheck.test.ts` | Shared suite, world, runner/tally export, and memory harness. Keep new law bodies out of the nearly full existing suite. | 0 |
| `src/PostCheck.test.ts`, `src/CodeHost.types.test.ts`, `src/Package.test.ts` | Core protection laws and exact type/entry-point checks. | 0 |
| `README.md`, `GLOSSARY.md` | Call, readback, retry meaning and caller terms. | 10–20 prose |

## Size

1. One whole pull request after #1955: the protected write contract and memory behavior with reusable laws.
   About 85–165 product lines, 10–20 prose lines, and 300–440 test lines across about a dozen files. Allow
   three to five agent hours for laws, build and local validation. Keep the reader and adapter in their own
   pull requests; use the existing package size and file limits.

## Words and settings

In [Code hosting's glossary](../../kalfa/codehost/GLOSSARY.md), extend **Write** to include posting a check. Keep
**Check**, **Post a check**, and the four state meanings. Add only if the landed dependency has not already
coined them:

- **Check post**: the name and state supplied to put a check on a commit. _Avoid_: status payload, check run request.
- **Post check writer**: the service that posts checks on one host. _Avoid_: generic writer, status publisher.

No new setting. Identity, replacement and error behavior are protocol rules; the existing list limit applies to
reading, not to whether the write is allowed. The layer still chooses the host and the app chooses the span sink.

## Calls taken

- **Keep the #1955 gate, 100%.** It is declared by the tracker. The lead confirmed no recut; one shared read and
  representation avoids two implementations and keeps the later adapters on one contract.
- **Extend the protected writer pattern and reuse `NoSuchCommit`, 97%.** This matches the landed change request
  writers and host commit. It adds one tag and no new failure class.
- **One cell step, exact key and no local retry, 97%.** #1964 names the write identity; the per-repository commit
  store supplies its scope. `writerOf` already handles the call and its recording. The only latest state is the
  one last applied by the host, not a caller's notion of time.
- **Expose `Check.postCheck` and `CodeHostTest.postChecks`, 90% pending #1955 spelling.** Follow the landed writer
  and suite conventions. Confirm module spelling at the gate; do not create a parallel module just to match a sketch.

## Open questions

None for the owner in this slice. The open dependency is a build gate, not a product question. The exact landed
module and memory test seam need reconciliation, not a second design choice. Provider behavior is for #1970/#1972.

## Findings

- The dependency graph has a second consumer of #1955: [#1970's native blockers](https://api.github.com/repos/kamp-us/tea-fabrika/issues/1970/dependencies/blocked_by).
  A local check round trip will not unblock the full adapter alone. #3066's [summary](https://github.com/kamp-us/tea-fabrika/pull/3066)
  still says the public check writer/readback and live replies remain to be verified. No provider change is proposed here.
- The older protocol sketch puts writes on `CodeHost`, whereas the landed [service file](../../kalfa/codehost/src/CodeHost.ts)
  splits writers by kind. Follow the implementation and its later protected-write ruling; no protocol rewrite here.
