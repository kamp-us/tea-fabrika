Plancheck-Version: 3

# Plan for ticket 1963. Open and close a change request

```ts
// Sketch. Product code uses the same calls with either host layer.
import { ChangeRequests } from "@kalfa/codehost";

const ask = new ChangeRequests.OpenAsk({
  source: { repository, name: work },
  target: main,
  title: "Update the state page",
  description: "",
  draft: true,
});

const opened = yield * ChangeRequests.openOrFind(repository, ask);
const closed = yield * ChangeRequests.close(opened.id, note);
```

Add the contract, the memory adapter and the shared tests to today's tooling in `kalfa/codehost`.
The state page and Reconciliation can use `openOrFind`. Delivery uses `close` for its fallback and for a request the
host already shows Closed. The GitHub adapter and the Worker use this contract in their own work.
[Ticket 1963](https://github.com/kamp-us/tea-fabrika/issues/1963) · [GitHub adapter](https://github.com/kamp-us/tea-fabrika/issues/1972) · [Worker consumer](https://github.com/kamp-us/tea-fabrika/pull/3065)

## Sources and existing code

- Elm sends named values to its runtime to perform effects. The code hosting package already sends named write
  values to writers supplied by the host layer. OTP's `gen_server` makes a request and its state change one
  server-side step. The memory host already does this with Effect's `Ref.modify`, so keep the state change there.
  [Elm commands and subscriptions](https://guide.elm-lang.org/effects/) · [OTP gen_server](https://www.erlang.org/doc/apps/stdlib/gen_server.html) · [Memory host](../../kalfa/codehost/src/MemoryHost.ts)
- Effect 4.1.3 provides the Schema classes and tagged errors, typed `Context.Service`, `Effect.fn`, `Effect.withSpan`,
  `Ref.modify` and `Result` used here. Reuse the package's writer and memory step. The lockfile also pins
  `@effect/vitest` to 4.1.3, Vitest to 5.1.2 and fast-check to 4.10.2. No new package is needed.
  [Lockfile](../../pnpm-lock.yaml) · [Effect source](https://github.com/Effect-TS/effect/tree/main/packages/effect) · [Protected writes](../../kalfa/codehost/src/internal/write.ts)
- GitHub has separate operations for finding or creating a pull request, closing it and posting a comment. The
  comment call adds a row each time. The core keeps a single logical close and gives the adapter one result to
  report. Stripe's HTTP guide likewise treats a write that got no clear answer as indeterminate. Our existing
  `WriteMayHaveApplied` tells the caller to read back.
  [GitHub pull requests](https://docs.github.com/en/rest/pulls/pulls) · [GitHub issue comments](https://docs.github.com/en/rest/issues/comments#create-an-issue-comment) · [Stripe error handling](https://docs.stripe.com/error-low-level) · [Host errors](../../kalfa/codehost/src/Errors.ts)
- The original protocol sketch put writes on `CodeHost`. The protected-write work settled one writer service for
  each kind so an app can record its writes and a layer only offers the kinds it can perform. The current
  `CommitWriter`, `CommentWriter` and `writerOf` follow that design. The two new writer tags follow it too, so this
  pull request can land before the GitHub adapter.
  [Protocol](https://github.com/kamp-us/tea-fabrika/issues/1755) · [Protected write plan](codehost-unforgeable-writes-PLAN.md) · [Recording a write](../../kalfa/codehost/README.md#recording-a-write) · [Adapter decision 0048](../decisions/0048-each-adapter-is-an-entry-point.md)
- Delivery moves branches and main through git. A host can mark a change request Merged on its own. Ruling 10 keeps
  `close(ref, note)` as Delivery's only call for the fallback. Decision 0082, step 5, also uses it for an already
  Closed request. The memory host needs a control to stand in for the host marking it Merged.
  [0060](../decisions/0060-delivery-lands-with-git.md) · [0071](../decisions/0071-delivery-moves-a-change-requests-branch-so-the-host-shows-it-merged.md) · [0082](../decisions/0082-deliverys-wait-for-the-host-never-blocks-a-landing.md) · [Ruling 10](https://github.com/kamp-us/tea-fabrika/issues/1820) · [Memory ruling](https://github.com/kamp-us/tea-fabrika/issues/1892)

## Contract

```ts
// Sketch. In ChangeRequest.ts, re-exported as ChangeRequests.OpenAsk.
export class OpenAsk extends Schema.Class<OpenAsk, { readonly brand: unique symbol }>(
  "@kalfa/codehost/OpenAsk",
)({
  source: Schema.Struct({ repository: RepositoryPath, name: Ref.BranchName }),
  target: Ref.BranchName,
  title: Schema.String,
  description: Schema.String,
  draft: Schema.Boolean,
}) {}

// Errors.ts. These are branded Schema.TaggedError classes.
// AlreadyOpen and NoSuchBranch take { cause?: Hidden.Cause }.
// NoSuchChangeRequest and ChangeRequestEnded take { id: ChangeRequestId, cause?: Hidden.Cause }.
export type OpenError = WriteError | AlreadyOpen | NoSuchBranch;
export type CloseError = WriteError | NoSuchChangeRequest | ChangeRequestEnded;

// internal/write.ts, additions to Kinds.
interface ChangeRequestWrites {
  readonly open: {
    readonly ask: { readonly repository: RepositoryPath; readonly ask: OpenAsk };
    readonly answer: Draft | Open;
    readonly failure: AlreadyOpen | NoSuchBranch;
  };
  readonly close: {
    readonly ask: { readonly id: ChangeRequestId; readonly note?: Comment.Text };
    readonly answer: Closed;
    readonly failure: NoSuchChangeRequest | ChangeRequestEnded;
  };
}

// ChangeRequests.ts, exported through the root module.
declare const open: (
  repository: RepositoryPath,
  ask: OpenAsk,
) => Effect.Effect<Draft | Open, OpenError, CodeHost.OpenWriter>;
declare const close: (
  id: ChangeRequestId,
  note?: Comment.Text,
) => Effect.Effect<Closed, CloseError, CodeHost.CloseWriter>;
declare const openOrFind: (
  repository: RepositoryPath,
  ask: OpenAsk,
) => Effect.Effect<
  Draft | Open,
  ReadError | WriteError | NoSuchBranch,
  CodeHost.CodeHost | CodeHost.OpenWriter
>;
```

Add `CodeHost.OpenWriter` and `CodeHost.CloseWriter` over `Write.Writer<"open">` and `Write.Writer<"close">`.
Add `Write.Write.open(repository, ask)` and `Write.Write.close(id, note?)`. Each class owns a Schema-checked copy of
the ask in a private field. Validate the repository, the nested source, the id and any note at construction. Keep
`name`, frozen `attributes` and `answered` as its only own keys. Freeze the value, the class and its prototype as
for the existing writes. The private read and `writerOf` stay internal. The adapter gets one ask per run. There is
no retry within a writer. Keep the existing read and write error unions.

`OpenAsk.source` always has a repository. A read can still report a gone source. The target branch sits in the
repository passed to `open`. Use the host's author and the source branch's current commit. An empty description
is valid. The host owns extra rules about titles or which branches can be proposed. The close note uses the
existing `Comment.Text` schema. Keep its Markdown and whitespace byte for byte. `ChangeRequestId` is the ticket's
`ref`. The glossary already gives it that meaning.

### Open or find

At call creation, validate and copy the ask before building either the filter or the write. Both use that copy.
Read `Read.Read.changeRequests` for the target repository with a filter for `Draft` and `Open` and the exact source
repository and branch name. Use the first match in the core read's existing ascending number order. Draft, target
branch, title and description in the ask are used for a new write only. A matched request is returned as read.

An empty read leads to a single open through `OpenWriter`. If that write says `AlreadyOpen`, read once more with
the same filter. Return a matching live request if present. If the reread is empty, fail `HostUnreadable` and keep
the duplicate response as its hidden cause. If either read fails, pass that read error through. Any other open
failure goes back to the caller unchanged. In particular, `WriteMayHaveApplied` ends the call without an automatic
retry. A new caller run may start with a read. A read beyond the existing list limit still fails `TooMany`.

### Memory host

- Open uses the current branch entries for both repos. Match exact repository paths and branch names. A missing
  source or target gives `NoSuchBranch`. A held Draft or Open with the same target repository and branch and
  the same source repository and branch gives `AlreadyOpen`. Other targets, sources and ended requests leave a
  new open possible. Use the next change request number after the largest held number in that target repository,
  starting at 1. Issues are a separate number list in this adapter. Use `host.access.account` as the author and
  the source branch's commit as `newest`. Keep all the ask's strings and return the held Draft or Open.
- Close looks up the exact id. A missing id gives `NoSuchChangeRequest`. Only a Merged request gives
  `ChangeRequestEnded`. An Open or Draft becomes Closed with the same fields. A Closed request is returned as
  held. If a note is present, post an ordinary comment on that change request using the memory host's existing
  comment rule, as part of the same pure state step. This also posts on an already Closed request. A second
  explicit note request can post again, even when the first answer was unclear. The caller must check before
  repeating a note. A close with no note makes no comment and can be repeated on Closed.
- Both memory writes use the same cell and commit their next state with `Ref.modify`. Reuse `trouble`,
  `clear` and `Unclear({ applies })` with the two new names. Reuse the current step for definite failure and
  `Unclear`, giving it a mapper for the legacy `HostUnreadable` trouble. Keep it as is for commit and comment.
  For the two new writers map it to a definite `HostRefused({ reason: "denied", ... })` before running the rule,
  keeping any hidden cause. A successful rule under `Unclear` returns `WriteMayHaveApplied` in both cases, and
  only the applied case keeps the new state. A rule that refuses before changing state still returns its own
  failure under `Unclear`.
- Add `MemoryHost.markMerged(id, commit)` as an Effect over the existing private controls, implemented with
  `update`. A Draft or Open becomes Merged with `mergedAs` set to the supplied commit and all other fields
  preserved. The control stands for what the host observed externally. It does not consult the commit store.
  Fail missing ids with `BadHost` and reason `"not held"`. Fail Merged and Closed with a new `"ended"` reason.
  Keep this control on `/memory`. The existing lint rule restricts that entry point to tests.

### GitHub adapter handoff

The GitHub adapter implements `writerOf("open", adapter)` and `writerOf("close", adapter)` over the same ask and
error shapes. Closing an active request with a note is one operation at this boundary. If the close PATCH applies
and the comment POST then fails, the outer result is `WriteMayHaveApplied`, even for a definite POST refusal.
The request already changed. If a Closed request only needed its note, a definite refusal of that POST remains
definite. Ambiguous write replies also map to `WriteMayHaveApplied`. A preflight that cannot read the target fails
before a mutation. Publish the shared suite so the adapter can run it when it is ready. The full adapter ticket
also depends on the check contract.
[GitHub adapter](https://github.com/kamp-us/tea-fabrika/issues/1972) · [Check contract](https://github.com/kamp-us/tea-fabrika/issues/1964)

### Spans

`writerOf` gives exactly one named `codehost.open` or `codehost.close` span to each run. `openOrFind` gets its own
`codehost.openOrFind` span over its reads and possible open. A found request makes no open span. Use
`vcs.ref.head.name` and `vcs.ref.base.name` for the asked branches, `vcs.change.id` as a string when known, and
`vcs.change.state` on success (`wip`, `open` or `closed`). Use `kalfa.codehost.repository` for the full path,
as on the current writers. Success adds the resulting id and state. Keep the title, description, note, author,
hidden causes and secrets out of attributes and events on all three calls. The package's imports stay free
of Telemetry.
[VCS attributes](https://opentelemetry.io/docs/specs/semconv/registry/attributes/vcs/) · [0063](../decisions/0063-every-kalfa-package-traces-every-step-and-spans-live-on-their-own-ledger-log.md) · [0079](../decisions/0079-spans-made-outside-the-app-reach-the-span-log-two-ways.md)

## One run

1. A caller asks to open `work/fix` into `main` as a Draft. The core copies the ask, then reads the live requests
   backed by that exact source repository and branch.
2. The first read is empty. The memory writer finds both branches and opens Draft 42 at the current source commit.
3. The caller repeats the request. The read finds Draft 42. The writer is called once across both runs.
4. The host later shows 42 as Closed. Delivery calls `close(42, note)`. The writer holds the same Closed request,
   posts the note under 42 and returns it.
5. With an unclear answer that applied, step 4 instead fails with `WriteMayHaveApplied`. Reading the Closed
   state alone cannot say whether the note was posted. Inspect the host's comments before repeating the call.

## Generators

Reuse the package's Effect Arbitrary and `it.effect.prop` setup. Generate a small world of branded repositories,
branches, ids, commits, account and text. Build these classes in each run so the laws always reach them.

- (a) A Draft and an Open ask with both branches present, same-repository and fork sources, a prefix-matching
  branch with a slash, and distinct commits in source and target. Include empty and Unicode descriptions and
  source branch spelling that has a case variant.
- (b) Only the exact source missing, with a same-name branch in another repository, and only the exact target
  missing, with all earlier checks passing.
- (c) A live Draft and a live Open duplicate for raw open. Also seed a different target branch and every source
  near match as independent non-duplicates. Put a higher issue number, a lower change request number in the
  target, and a higher change request number in a second repository to check id allocation.
- (d) The source lookup lists Draft, Open, Closed and Merged, another branch with the same prefix, a case variant,
  the same branch in another repository, a gone source of the same name, and the same id number in a second
  repository. Include two eligible matches with different targets, and changed title, description and draft asks.
- (e) Reads and writer answers scripted for an empty first read, a racing duplicate and either a newly visible
  match, an empty second read, or a second read error. Exercise each initial read error separately. Also script
  a definite writer refusal and `WriteMayHaveApplied`, each after a successful empty read.
- (f) Close a Draft, Open or Closed with and without a note. Use a note with newlines, spaces and Unicode Markdown.
  Add a Merged request, an id held only as an issue, and a request with the same number in another repository.
- (g) For both writes, compare reads before and after `Unclear` with both values of `applies`. Include
  `HostUnavailable`, `HostRefused`, domain errors and a prior `HostUnreadable` trouble on a new writer.
  Include already Closed with a note, where the comment list is the only changed fact.
- (h) Run `markMerged` on Draft, Open, Merged, Closed and absent. Supply a merge commit distinct from the
  newest commit. Include an equal number in another repository.
- (i) Carry writes through a recorder. Change the original ask, its nested source, or the original id after
  making the write. Try a wrong or forged write, mutable properties, and a new writer made over a second host.
  Give the text and author fields unique marker strings so any leak into traces or recording is visible.

## Laws

Shared examples use `ChangeRequestTest.ts` via `/test`. Give its subject a seeded layer with both writers and
`CodeHost`, a way to read posted comments as a test, and a way to set or clear a write trouble. Use the same subject
for the GitHub client stand-in later. Tests read the changed request through `CodeHost.get`. Keep the existing suite
tally and assert all new shared laws were run.

| Law                                                                                                                                                                                                                                  | Kind and inputs                                                                          | Wrong code that makes it fail                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CR1. Open returns the exact Draft or Open now held and leaves branches and older requests alone. Direct duplicate and missing branch give the right tags and change nothing.                                                         | Shared test, (a), (b), (c). The number-allocation detail is checked on memory.           | Use target commit as newest, lose draft, look up a branch by name without its repository, skip either branch check, block a different target, reopen a duplicate, or allocate from another repo or the issue list.                      |
| CR2. Close returns the same fields held as Closed. A note appears once per call and exactly on that id. Closed without a note is a no-op. Merged and missing fail with their own tags and post nothing.                              | Shared test, (f).                                                                        | Refuse Closed with a note, post on Merged, confuse an issue for the request, match by number alone, trim the note, or post without one.                                                                                                 |
| CR3. A repeat of `openOrFind` returns the same live request without a second open. The first match is the lowest id under the exact source filter. A read error never leads to a write.                                              | Shared repeat test and core call-log test, (a), (d), (e).                                | Filter by branch only, skip Draft, accept Closed or Merged, require asked target or text for reuse, choose the last match, or treat a failed list as empty.                                                                             |
| CR4. The duplicate race rereads exactly once. A match is returned. Empty reread gives `HostUnreadable` and a failed reread gives its actual read error. Every other write error is returned as is.                                   | Core call-log test, (e).                                                                 | Retry open, catch all failures into a read, skip the reread, use a different filter, or swallow its failure.                                                                                                                            |
| CR5. Read back both unclear outcomes. Only an applied one keeps the new request or note. Other errors keep the exact previous state.                                                                                                 | Shared test, (g), with a memory case for its legacy injected trouble.                    | Commit the state on every unclear answer, never commit it, classify a changed state as a definite refusal, leave a note after a domain error, or let a read report write ambiguity.                                                     |
| CR6. The memory control changes exactly an existing live request, preserving its fields and adding the supplied merge commit. It fails on Merged, Closed and missing.                                                                | Memory-only test, (h), followed by the shared refusal path for close.                    | Merge a Closed request, overwrite an existing merge commit, change the wrong repo or set `mergedAs` to the newest source commit.                                                                                                        |
| CR7. Each protected write reaches its own recorded writer and uses the copy it was made with. A wrong-kind or forged value never reaches the adapter. Direct calls and helper keep spans and recorded metadata free of private text. | Shared span and frozen-writer tests plus a core recording/copy test, (a), (e), (f), (i). | Expose or retain the caller's ask, look up one branch then write another, send a write to a writer's caller's host, skip the app recorder, allow a foreign class, add raw text to a span, or return a successful id attribute on error. |
| CR8. Writer tags require their own write types and provide the exact answer and error unions. Read-only stays read-only. Memory controls never appear on a product service.                                                          | Type law and current K2/K3 module checks. Fixed contract, so no generated input.         | Widen a writer to accept any write, give a read `WriteMayHaveApplied`, add a host merge, expose a private reader or omit a promised module or writer.                                                                                   |

Type tests update T4's exact memory layer type without dropping the existing requirements. Add the new
constructors to T10's read-only checks. Package tests extend K2/K3's exact export lists. No new lint rule is
needed. Existing layer and import rules already cover the core, GitHub and the test-only memory entry point.

## Files

| File in `kalfa/codehost`                                                                                    | Change                                                                                                                                                                                         | Product lines expected |
| ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------: |
| `src/ChangeRequest.ts`, `src/ChangeRequests.ts`, `src/index.ts`                                             | Add the Schema ask, once-written helper and root exports.                                                                                                                                      |                 75–115 |
| `src/CodeHost.ts`, `src/Errors.ts`, `src/internal/write.ts`, `src/Write.ts`                                 | Add the two protected kinds, errors and writer tags.                                                                                                                                           |                115–160 |
| `src/MemoryHost.ts`                                                                                         | Add the memory state rules, writer bindings, trouble mapping and merge control.                                                                                                                |                100–145 |
| `src/ChangeRequestTest.ts`, `src/ChangeRequest.test-support.ts`, `src/CodeHostTest.ts`                      | Add shared laws and generators in their own files. Re-export the runner and register its tally through the existing mechanism.                                                                 |                      0 |
| `src/MemoryHost.test.ts`, `src/ChangeRequests.test.ts`, `src/CodeHost.types.test.ts`, `src/Package.test.ts` | Run the shared suite, pin the core call order and check the memory control and public contract. Keep larger memory-only tests in a separate file if required by the existing 1,000-line limit. |                      0 |
| `README.md`, `GLOSSARY.md`                                                                                  | Add calls, retry meaning, writer tags and lookup words.                                                                                                                                        |            20–35 prose |

## Size

1. One pull request with the protected writer contract, both memory writes, the merge control and shared laws.
   About 290–420 product lines in eight source files and 300–450 test lines in separate files. Allow four to six
   agent hours including red checks and package tests. The public contract earns its place with a working memory
   adapter. The GitHub layer can add the two writer tags after this pulls in.

## Words and settings

Update **Close** in the existing [Code hosting glossary](../../kalfa/codehost/GLOSSARY.md) to say a Closed request
can still get a note. Keep **Comment**'s rule that posting the same text again creates another comment.

- **Open or find**. Give the live change request for a source branch in a repository, or open one when none is
  there. _Avoid_: upsert, reopen, create or update.
- **Open writer** and **Close writer**. The services that carry out an open and a close on the host their layers
  provide. _Avoid_: opener, closer, generic writer.

No setting is needed. The open and close decisions come from the operation's data and what the host holds. The
only list limit is the existing setting used by `CodeHost.get`.

## Calls taken

- **One protected writer tag per kind, 95%.** It lets the existing recorder wrap each write and keeps each
  adapter honest about its supported kinds. Two writers add two small wrappers where the app records writes.
- **Read exact source, choose lowest number when several match, 90%.** It follows ticket 1963 and reuses the
  ordered read. Direct open still distinguishes different targets.
- **Bound duplicate recovery to one reread, 90%.** This handles a writer race with one extra read. An empty
  reread leaves the caller with a read failure and the duplicate response as a hidden cause.
- **Use existing memory controls and the existing author account, 95%.** These already stand for host state in
  tests. The merged control accepts the supplied commit because that is the host event it stands for.

## Validation

Write and run the new laws red first. Then run `pnpm format`, `pnpm lint`, narrow Vitest by the test paths above,
`nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/codehost`, the affected test and typecheck, and
`pnpm check` per the repo instructions. All new tests use memory or typed stand-ins. Real GitHub behavior,
including the two HTTP calls that can leave a partial close, belongs to the adapter's tests.

## Open questions

None.

## Findings

- The ticket calls these the package's first writes. Main already has the common write errors, the frozen writer
  and the unclear memory control from host commits and comments. Reuse them. The plan does not verify
  every live GitHub validation reply or the timing of a merge racing a close.
  [Errors](../../kalfa/codehost/src/Errors.ts) · [Writer](../../kalfa/codehost/src/internal/write.ts) · [Memory host](../../kalfa/codehost/src/MemoryHost.ts)
