# Plan: keep the Gateway membership fold through a confirmed rev

[Ticket #2970](https://github.com/kamp-us/tea-fabrika/issues/2970), `next/` only. Base: `1d416d222d04c4b6c78b85e739165e6792b68c3b` (local `origin/main`).

```text
ClientManager read: committed Ledger pages after kept rev -> fold -> publish -> answer
ClientManager write: read -> existing precheck and append -> read again -> existing receipt
Gateway checked write: one turn { read after kept rev -> fold -> check this key -> append }
                       -> after commit, keep the membership prefix, never the decision
Generic appendAdmitted: same turn, from rev 0 (no kept state)
```

**Keep one fold per reader life, not one answer per key (95%).** Leave the access machine, write policies,
protocol, service contracts, stored data and existing laws unchanged. Make paged ledger read telemetry use
indexed work too (95%): counting fewer rows at the caller would otherwise hide a full scan per page. No owner
call. This is not a setting: dropping a fold changes cost, not answers. No TTL, persisted projection, migration,
background watcher, new package, new glossary word, or host-only law.

## How others do it

- **Elm and OTP:** [Elm Architecture](https://guide.elm-lang.org/architecture/) passes the held model to `update`;
  [OTP `gen_server`](https://www.erlang.org/doc/apps/stdlib/gen_server.html) passes server state to each callback
  and starts a new instance with `init/1`. Keep stepping the existing tea model with `applyCell`, not a second
  access machine. Business state comes from the log, not from the lifetime of the reader.
- **tea and Effect:** Installed tea's `docs/explanation/durability-model.md` folds the tail after its snapshot,
  or all events when no snapshot exists. We need only the in-memory prefix, not a tea journal or stored snapshot.
  The `libfabrika` importer in `pnpm-lock.yaml` pins tea 0.31.0 and Effect 4.1.3, matching their installed
  `AGENTS.md` and sources. Use Effect's `Semaphore.make` and `withPermit` (installed `effect/src/Semaphore.ts`)
  for the effectful paged catch-up; an Effect `Cache` does not belong inside the synchronous ledger turn.
  Keep using Effect Schema for stored rows and the existing typed errors with their causes. No package API changes.
- **Industry:** [Kubernetes resource versions](https://kubernetes.io/docs/reference/using-api/api-concepts/#efficient-detection-of-changes)
  let a client resume after its last observed version. This ledger has no watch to maintain or expired version
  to renew. [SQLite's query planner](https://www.sqlite.org/queryplanner.html) describes seeking in a multi-column
  index and scanning a range in index order. Here `(stream, rev)` serves both the last-row lookup and the suffix.

## What runs today

Paths below are under `next/packages/libfabrika/src/` unless given in full.

- `access/ClientManagerLedger.ts`: layer construction writes nothing. `load` uses `Ledger.read("gateway/access", 0)`,
  collects pages, decodes known tags via `MemberEvent`, and folds with `allows`. It founds only on an empty stream,
  using the fixed `founded` id, and re-reads even on the first-call `id_reused` race. A write checks membership unless
  the **ledger entry id** already exists, sets `seen` to the read's head, appends through the normal referee, then
  reads again to report `applied` or `ignored` and its reason at the returned rev. `rows` also supplies counts for
  `access.read`. A well-formed entry of an unknown tag is skipped, but still counts as a row and can set `seen`.
  A known tag with a malformed body fails as `bad_row`, preserving the decode cause.
- `access/Authorization.ts`: the exported `appendAdmitted` uses one synchronous `LedgerTransaction` turn to read
  `gateway/access` from 0, fold membership, check `admitted`, and append. It does not found. Gateway's `appendChecked`
  supplies its captured transaction service. The check applies on every call, including a resend. The generic
  helper is exported through `coordination/index.ts`; `Authorization.integration.test.ts` pins `after: 0` on
  every successful generic append. Keep that contract and the test. `AccessFold.ts`
  steps the same machine used by ClientManager; `Access.ts` says a refused step changes only the reply, which never
  decides the next step. Keep `foldAccess` and `admitted` as the full-replay reference and the decision rule.
- `cloudflare/runtime.ts` builds `LedgerSql` and `LedgerTransactionSql` over one project `Sql`. The former pages
  through `ledger/internal/ledgerPages.ts`: a short page ends a read; an exact full page needs another probe.
  `ledger/internal/ledgerStore.ts` selects ascending `rev > after`, with `LIMIT PAGE` only for paged reads. `rev`
  comes from the whole ledger and can have gaps within a stream; `pos` counts consecutive entries in that stream.
  Paged `read` also calls `behind`, whose `sum(rev > ?)` walks the whole stream even when the page is empty.
  `LedgerTransactionSql` runs the entire callback in one SQL transaction. `NodeSqlite.ts` uses `BEGIN IMMEDIATE`,
  commit or rollback; `cloudflare/CloudflareSql.ts` uses `transactionSync`. Rings happen after commit.
- `gateway/GatewayStore.ts` is not the membership store. It has its own transaction, schema-ready bit and tables
  for gateway state and bindings. Leave it, the Gateway handlers, the other `gateway/*` streams and the separate
  fallback folds in `Gateway.ts` alone. Only change how Gateway builds its `appendChecked` function. Both hot
  read sites in the ticket use exactly `gateway/access`.
- [#2907 implementation, `9e26a16ae`](https://github.com/kamp-us/tea-fabrika/commit/9e26a16ae): `TasksLedger.ts`
  uses `tasks/internal/kept.ts` to fold from the last rev, only before a turn appends; `turn.get` can then build a
  receipt without putting uncommitted data in the fold. The task cache needs a 512-key LRU and retains decoded
  events for its receipts. Neither applies here: this is one stream, with a different receipt contract and an
  effectful paged reader. Keep the confirmed-prefix rule, not the Tasks helper or its capacity.

The append-only ledger and synchronous step are settled by [0009](../decisions/0009-ledger-is-the-storage.md)
and [0011](../decisions/0011-ledger-step-is-plain-function.md). [0078](../decisions/0078-admissions-join-as-a-list-and-run-on-every-entry.md)
keeps the ledger's own admission checks where they already run. [Durable Objects sleep](../patterns/durable-objects-sleep.md)
explains why a new runtime starts cold. [Services and Layers](../patterns/effect-services-and-layers.md) keeps
implementation out of contract files; [errors keep their cause](../patterns/effect-errors-keep-their-cause.md)
keeps the present error mapping. Searches for kept folds, membership and ledger turns found no rule requiring a
persisted read model. A browser keeps speaking the same Gateway and Ledger protocols; all keeping is on the reader side.

## The shape

Sketch, not code to paste. These are private derived values, not new stored or wire schemas.

```ts
type Confirmed = {
  readonly rev: Rev;
  readonly folded: Folded;
};

type ClientRead = Confirmed & {
  readonly events: number;
  readonly ignored: number;
  readonly knownId: boolean;
  readonly ignoredReason: Reason | undefined;
};

type AuthorizationRead = Confirmed & {
  readonly access: Access;
};

// Internal sibling-module factory; not re-exported from coordination.
const appendChecked = Authorization.makeAppendAdmitted(transaction);
```

- **Fold:** share the existing known-tag test and Schema decode in `AccessFold.ts` (unknown tag gives no event;
  invalid known tag gives the same `LedgerError`); use `allows` to step known events. Keep rev from the last
  successfully processed entry even if the entry was unknown or the machine skipped it. Never infer a rev from
  `pos`, count, an append receipt, a requested read ceiling, or an unrelated stream. No reader ever holds raw
  entries or event bodies between calls.
- **ClientManager:** one prefix, row count, set of ledger ids (including unknown and ignored entries), and ignored
  reasons by rev, allocated inside the existing layer build. Keep the id and reason indexes private; do not scan
  or clone the old history. Acquire one permit for **each catch-up only**, before choosing `after`. Collect and
  decode the complete suffix, then apply and publish it and take any requested id/reason lookup in the same
  synchronous step. Return values, not aliases to mutable indexes. A failed or interrupted catch-up cannot
  advance the fold or add to its indexes. Never hold the permit over founding, precheck or append, or both reads
  of a write. Preserve the first-call race and the post-append read; only change their start rev. Build one fresh
  public `Access` from the returned machine model per `members` call and use that answer for the existing span
  totals. The id index is distinct from the machine's accepted event ids. Retain ignored reasons for old resends.
- **Authorization:** share one transaction/check/append core between the generic `appendAdmitted` (always empty
  prefix, no publication) and `makeAppendAdmitted(transaction)`. Create the latter once in `Gateway.make` over
  its captured project transaction. The factory closure holds one private prefix and derived membership view
  for that Gateway instance. No WeakMap keyed by the generic transaction service, which callers can delegate
  to different stores. Choose the starting prefix _inside_ the callback because a call can wait for its turn.
  Read all entries after its rev, decode and fold before any append. Build the private view only if the model changed; do not
  expose it. Run `admitted` against that view on **every** attempt, inside the same turn as `turn.append`.
  Return the candidate prefix alongside the existing result, publish only when `transact` succeeds and only if
  its rev advances the saved value, then unwrap the existing result. A typed denial can keep a successfully read
  prefix, not the denial. A read error, append failure, interruption before publication or failed commit leaves
  the previous prefix. A delayed completion (for example after a ring) cannot replace a newer prefix. Do not
  read back a row this turn appended as part of the prefix, even when the requested target is `gateway/access`.
- **Invalidation:** another writer's committed suffix is read on the next call, without cross-instance signals or
  shared locks. Rebuilding a layer/service (including restart or replacing the backing ledger) drops its prefix.
  Reopening an unchanged backing ledger under an existing test adapter does not invalidate the confirmed prefix.
  The identity must never be retargeted to a different history. This is the append-only contract, not support for
  in-place truncation, restore or rewrite; storage replacement builds new readers. No clock, notification or memory
  entry may stand in for a fresh read. Read failures still fail the call; do not answer from stale data.
- **Paged SQL:** keep the exact paged range query and span fields. In the same transaction, replace the read's
  `behind` scan with `SELECT rev, pos FROM entries WHERE stream = ? ORDER BY rev DESC LIMIT 1`; use Effect Schema
  for that row. Empty stream has head 0; empty page has lag 0. Otherwise lag is `last.pos - firstReturned.pos + 1`,
  including entries beyond this page. Keep the same `rows`, `visible_ms`, `after` and head. Do not change `wait`,
  the schema, the index or unpaged `turn.read`. This also works for `after` between stream revs or beyond head.

For a warm read the amount fetched and stepped depends on the suffix, with an indexed probe even at zero delta.
This is not a bound on all work: building ClientManager's returned view costs its size, authorization still walks
this key's chain, and accepted tea transitions can copy existing maps/sets. The one retained prefix grows with
its model, ledger ids and ignored reasons, not with event bodies or number of requests. No machine redesign to
remove those costs belongs here.

## One value traced through

A local synthetic `founded` is rev 4. An unrelated entry is rev 5 and a normal grant for a second test client
is rev 6. After its first read, ClientManager keeps rev 6 and both ledger ids. A transaction's first checked
write reads the same prefix, checks its own test client and appends to `notes` at rev 7; its kept membership rev
is still 6. A second manager appends a well-formed non-member entry at rev 8 and an accepted membership change at
rev 9. ClientManager asks for `rev > 6`, reads only 8 and 9, records both ids and reports the updated members.
On its next checked write, Authorization independently asks for `rev > 6` inside the turn and checks against that
turn's new membership. A subsequent write with no membership changes still reads after 9 and checks its own key.
A fresh Gateway factory or ClientManager layer on the same database reads from 0 and gives the same result.

## Laws

Keep existing checks, seeds, run counts, moves and files unchanged. Add laws alongside them. New tests use local
SQLite and in-process services with synthetic events, deterministic scheduler cuts and no credentials from a real
account. Plants below are only about fold boundaries, accounting or storage behavior; do not plant a weakened
access rule or reproduce a bypass. All plants are removed before review.

| Law                                       | Kind        | Holds                                                                                                                                                                                                                                                                                                                                                                                             | Plant that turns it red                                                                                                                                                   |
| ----------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| K1, paged catch-up                        | Test        | (a,b) Cold and warm `members` match full replay; empty warm reads fetch zero bodies, and subsequent reads fetch only the suffix even over page boundaries.                                                                                                                                                                                                                                        | With (a), always start the paged read at 0; with (b), advance only for events the machine accepts.                                                                        |
| K2, ClientManager receipts                | Test        | (b,c) Keep empty-stream founding and first-call race; stable `seen`, replayed id/resend placement and original ignored reason, including when another writer commits between the reads. Check existing span totals at each cut.                                                                                                                                                                   | With (b), index only accepted ids; with (c), drop the post-append refresh or clear old ignored reasons.                                                                   |
| K3, ClientManager concurrency and failure | Test        | (a,d) Overlap same-layer reads with a controlled page pause and an independent writer. Both answers match the complete prefixes they observed, the next read never regresses, and a failed later page or decode cannot publish a partial suffix.                                                                                                                                                  | With (a), pick `after` before acquiring the permit; with (d), publish per page rather than after the complete validated read.                                             |
| K4, transactional catch-up                | Test        | (a,b,e) Cold and warm calls through the Gateway factory preserve receipt and stored contents. The traced turn contains exactly the suffix read then the append on success (including resend); no append on refusal. After a normal change by a second layer only the new suffix is read. Test unmodified positive independent-client admission and the existing `NotGranted`/`bad_row` contracts. | With (a), read every time from 0; with (b), advance only for known events; with (e), omit publication of the new confirmed prefix, detected by the subsequent read count. |
| K5, commit and completion                 | Test        | (d,e) When a turn fails at commit, a subsequent call re-reads its candidate suffix; only committed rows survive. Force successful completions out of order with the in-process bell; later reads still use the highest confirmed rev.                                                                                                                                                             | With (d), publish the candidate before the commit returns; with (e), overwrite it when an older completion arrives.                                                       |
| K6, lifetime and identity                 | Test        | (f) Rebuild on the same persisted store and read from 0, with equivalent members and receipts. Two independent databases at equal revs, using distinct Gateway factories and manager layers, never share a prefix.                                                                                                                                                                                | With (f), key by stream or rev alone, or reuse the prefix across a service rebuild.                                                                                       |
| K7, paged span contract                   | Test        | (a,g) `head`, `lag`, `rows` and visibility still describe the same snapshot for gaps, cold, partial, full and empty pages.                                                                                                                                                                                                                                                                        | With (g), use `head - after` or the page size as lag.                                                                                                                     |
| K8, stable types and layers               | Type + lint | Existing ClientManager type law and package typecheck hold; ledger/access imports stay in their current layers. No new public contract or package export.                                                                                                                                                                                                                                         | Change the `ClientManagerLedger.layer` requirement to `LedgerTransaction`, or import an access implementation into the ledger store.                                      |

## Generators

- **(a)** Fixed seeds with generated synthetic ids and insertion cuts; stream lengths and suffix lengths at
  `0`, `1`, `PAGE - 1`, `PAGE`, `PAGE + 1` and `2 * PAGE + 1`. Interleave other streams to force global rev gaps.
  Assert each boundary appears, not just that random cases happened to pass.
- **(b)** Histories with a founded member, ordinary accepted changes, a well-formed unknown tag, and a known
  event the existing machine ignores. Use ordinary writes with valid outer ledger rows and synthetic ids.
  Cover resend of an applied event and of an ignored event. Compare with a test reference replay from rev 0.
- **(c)** Fixed controlled founding and second-writer cuts, paired with generated distinct ids. Force the
  documented `id_reused` founding result and a normal concurrent membership update before reading the receipt.
- **(d)** Fixed fault points because random scheduling cannot ensure them: later page read fails, later known
  member payload fails decoding after a valid row, or SQLite transaction fails before commit. Delegate to the
  real store through a local test adapter; verify the next read's start rev and persisted rows independently.
- **(e)** Fixed ordering cuts with generated disjoint ids: one normal committed membership change by another
  service; two successful turns with post-commit ring completion paused for the earlier turn. No wall clock sleeps.
- **(f)** Two independently built layers on the same temporary file across reopen, and a different database
  with the same head number but different synthetic membership. Stop the original scope before reopening. Never
  swap two histories under a running service.
- **(g)** Exact `after` positions at 0, between stream revs, at a stream rev and at/past head. A controlled clock
  makes visibility deterministic. Existing `LedgerSpans.integration.test.ts` already covers lag across gaps;
  add a separate check for a full page with more entries past it.

## Measuring before and after

The historical counts in the ticket are **not a receipt** for this branch. They came from the Tasks Gateway suite
at `70e9290`, fast depth on a 4-core box: paged `gateway/*` 36,218 calls / 173,726 rows and unpaged `gateway/access`
2,441 calls / 12,205 rows. Do not divide the new direct fixture counts by these numbers.

A separate **local representative baseline** on this base used a test-only `Sql.exec` wrapper in a detached
worktree, Node 26.13.0 and the same Tasks Gateway file at fast depth. All 11 tests passed. The wrapper counted
36,218 paged calls / 173,726 rows and 2,441 in-turn calls / 12,205 rows, all from 0, plus 36,218 `behind`
aggregate calls on the paged path. The body-read counts match the historical counts, but this baseline is from
a separate execution. Keep that wrapper for a same-command rerun.
Neither count set replaces the direct fixture or establishes an after result.

1. Run the same new direct fixture first on the pinned base and then on the build commit, with a fresh
   local `node:sqlite` store per case, `TestDatabase`, a quiet doorbell and the same Node 26.13.0, pnpm, Vitest and
   seeds. Copy only the test fixture to a detached base worktree, not the implementation. From
   `next/packages/libfabrika`, run `nice -n 15 pnpm exec vitest run src/access/GatewayAccessReads.integration.test.ts`.
   Retain the fixture in the build so a reviewer can repeat the run. Print the counts before asserting the new budget:
   the before run may be red on budget only; output and contract assertions are still required on both versions.
   Run fault and race laws separately if they would interrupt collecting the complete counters.
2. With ClientManager and Authorization measured separately, seed 32 and `2 * PAGE + 1` membership stream rows,
   including `founded` with synthetic membership. Use harmless unknown-tag filler to isolate growth in history from
   growth in the view. In each case use one cold operation, 20 warm operations with no membership change, a normal
   one-row change via a separate writer, one catch-up operation, then one warm operation. For Authorization the
   measured calls start at the existing `appendAdmitted` with the same provided transaction on base, and at
   the Gateway-owned factory on the build. Use the same admitted synthetic client and distinct `notes` entries.
   The test fixture must be identical on both: accept an optional internal factory export via the module namespace
   and otherwise use the generic helper with the same transaction. Assert the factory branch on the build. For
   ClientManager they are `members`; K2 separately counts the existing two-read write path. Seed, writer and
   oracle reads are outside the measured windows. Repeat at fixed `N` with a multi-page suffix in K1. Check the
   views/receipts against the same expected results on both revisions.
3. Wrap `Sql.exec`, call the real delegate, and count actual calls and returned `rows.length`. Match normalized
   range SQL and `params[0] === "gateway/access"`; split paged (`LIMIT`) and turn (no `LIMIT`), and bucket `after = 0`
   vs `after > 0`. Record individual `after` values by phase; count and report metadata probes separately (old
   `behind`, new last-row lookup), including their returned rows. Do not count returned aggregate rows as work
   visited. Include actual `EXPLAIN QUERY PLAN` for the exact range and metadata SQL with the same parameters:
   old `behind` is not constrained by `after` in the index search, new metadata is the indexed last row with
   `LIMIT 1`, and the page/turn range seeks past `after`. Check SQL does not add a second full history fetch.
4. Publish raw counters by size, path, phase and query kind, and the before/after table with commit IDs, exact
   command, versions, fixture seed, exit status, and query plans as the build receipt. The after budget at these
   sizes is: cold returns `N` body rows; 20 warm probes return 0 rows total; one committed suffix row returns
   exactly 1; the following probe returns 0. Warm/catch-up each need one range call, plus the one indexed metadata
   lookup per ClientManager page. Cold ClientManager uses `floor(N / PAGE) + 1` pages; Authorization uses one
   range call. Do not require fewer total calls for one-page histories. Timing is optional, not a pass threshold.
5. Optional secondary receipt: use the same test-only counter around the local SQLite adapter in
   `src/node/gateway/Tasks.integration.test.ts`, same harness, flags and runtime both ways. Keep the original suite
   unchanged. Report `gateway/access` separately from any `gateway/*` totals; include the same call and row buckets.
   This is only representative coverage, not a substitute for direct counts and no-delta and suffix proofs.

For compatibility, run the new file and the existing Access, AccessMachine, ClientManager, AccessSpans,
Authorization, Ledger, LedgerSpans, LedgerTurnReads, GatewayStore, GatewayRevocation and Gateway Tasks laws by
path using the local Node SQLite drivers and synthetic fixtures already in those files. Run package typecheck
and repo lint. Do not run production, network, real signal, `launchctl` or Electron tests; do not substitute an
unrestricted affected or whole-repo test command for the selected files. Do not change the laws to get green.

## Files

| Under `next/packages/libfabrika/src/`                 | Change                                                                                     |       Product lines expected |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------ | ---------------------------: |
| `access/AccessFold.ts`                                | Existing stored-event decode shared by both readers; preserve the machine and full fold.   |                        20–30 |
| `access/ClientManagerLedger.ts`                       | Layer-local prefix and indexes; catch-up and receipt lookup, same public values and spans. |                        55–85 |
| `access/Authorization.ts`                             | Shared turn; Gateway factory with post-commit publication, generic helper still stateless. |                        40–65 |
| `gateway/Gateway.ts`                                  | Build `appendChecked` once from the existing transaction; no handler changes.              |                          2–5 |
| `ledger/internal/ledgerStore.ts`                      | Indexed paged read head and lag calculation, same fields.                                  |                        15–25 |
| `access/GatewayAccessReads.integration.test.ts` (new) | Both real read paths and SQL receipt, K1–K6.                                               | 0 (about 230–330 test lines) |
| `ledger/LedgerReadLag.integration.test.ts` (new)      | Exact paged lag across stream gaps, K7.                                                    |   0 (about 60–90 test lines) |

## Size

1. Pin the local count fixture and baseline; add red laws and preserve old assertions (2 test files, about 290–420
   test lines, 2–3 agent hours). Capture both original read shapes before changing them.
2. Land the paged metadata and ClientManager fold together (3 source files including the shared decoder,
   about 90–140 product lines, 2–3 agent hours). Include K1–K3 and K7 evidence.
3. Keep the Authorization prefix and connect Gateway to it. Check both paths and record the comparable receipt
   (2 additional source files, about 42–70 product lines, 2–3 agent hours). Include K4–K6 and unchanged compatibility evidence.

One PR. No new domain words: `rev`, `fold`, `member`, `turn` and `receipt` already name their parts. No change to
`fabrika.toml`; freshness is an invariant, not a choice.

## Findings

- Paged `wait` uses the same full-stream `behind` aggregate in `ledgerStore.ts`. This ticket removes that cost
  from `read`, not `wait`. The wait path is not in the two read counters and is not a reason to widen the patch.
- A local synthetic receipt will show real calls and rows under a stated fixture. It cannot establish production
  stream lengths, object sleep frequency, memory pressure or end-to-end latency. The direct fixture and the
  paired after measurements remain build work.
