---
summary: What survives a process exit and which checks block a stale worker in a local Ledger.
---

# What survives when a room saves a start?

On the checked-out `@kalfa/ledger` SQLite adapter, one local transaction kept all three acceptance rows or none.
With the four checks below, the service admitted 0 of 10 stale writes. These are results for a model.

## Reproduce

From the checkout root with dependencies installed, run

```sh
(cd kalfa/ledger && node ../../.kalfa/research/room-recovery/storage/trial.mjs)
```

Tested with Node 26.13.0 and checkout `fc4abe6c715b3cd23a3b8a1a169ca2aa2389191a`. The script resolves the package
exports from that directory, runs the real Ledger with `fromNodeSqlite` and `node:sqlite`, and cleans up its own temporary
files. Every result below is asserted, including the expected failures of the weaker approaches.

## What survived six process exits

The fixture gives one request stable room, flow, run and target process IDs. Acceptance writes the request with the
original sender in metadata, the held name `t7`, and a dispatch intent that carries the sender and IDs. The request's
first `Placed` is the receipt. A retry checks the original sender, resubmits the same request ID and body, and returns
early if the request already exists. The split version commits each row separately. The other version uses one
`Ledger.transaction` across all three streams.

Each child checks whether SQLite has an open transaction, then calls `process.exit(73)` without closing the database.
The parent opens the file afresh and checks the rows, sender, IDs, positions, revisions and receipt.

| Exit point                                       | Rows on reopen | After two exact retries |
| ------------------------------------------------ | -------------: | ----------------------: |
| Split, request committed                         |              1 |                       1 |
| Split, request and hold committed                |              2 |                       2 |
| Split, intent also committed                     |              3 |                       3 |
| One transaction, request inserted                |              0 |                       3 |
| One transaction, all rows inserted before commit |              0 |                       3 |
| One transaction, committed before reply          |              3 |                       3 |

The first two cases returned a receipt with no intent. In the last case a replacement read the saved intent and
appended one inbox entry **before any caller retry**. The test supplied the replacement and an active grant.

## What survived 30 overlapping worker schedules

One service owns the database. Worker A reads the state and suspends. B commits a pause, stop, lease change from
epoch 1 to 2, revocation, or a new binding of `t7` from `proc-1` to `proc-2`. A wakes and tries one new action. Each
case uses a fresh file. Counts measure stale entries actually kept.

| Approach                                  | Advance on the state stream | Dispatch on a separate inbox stream |
| ----------------------------------------- | --------------------------: | ----------------------------------: |
| Plain append                              |                         5/5 |                                 5/5 |
| Destination's expected revision           |                         2/5 |                                 5/5 |
| Check and append in one local transaction |                         0/5 |                                 0/5 |

The state revision caught pause, stop and takeover. Revocation and name reuse changed other streams. All five
changes left the inbox revision alone. The guarded step checked running status, lease epoch, current permission and
the intent's original target against the current name binding in the same transaction as the append. A current worker
sent the same dispatch twice and kept one entry.

## Two details about retries and refusals

- An exact request retry after revocation and name reuse still returned the first receipt. Changing only sender
  metadata also returned that receipt on the raw Ledger, even with stale expected revision 0. The original metadata
  stayed intact. The model checked the sender itself. Changing the run in the body produced `IdReused`.
- With a preexisting conflicting intent ID, returning the failed `tx.append` result committed the first two rows.
  Throwing the same refusal rolled them back.

Source anchors in the checkout are `kalfa/ledger/src/SqliteLedger.ts:5-11,101-123,290-339`,
`kalfa/ledger/src/Ledger.ts:74-91,102-152`, `kalfa/ledger/src/internal/provider.ts:312-326,544-569` and
`kalfa/ledger/src/internal/checks.ts:376-397`.

## Limits

The room, sender, permission, lease, name and worker rules are fixtures. The test uses one local Ledger, one
connection at a time and deterministic interleavings. A dispatch here is an inbox append. No external operation ran.
The exits bracket commit and do not interrupt a SQLite syscall. This does not test power loss, automatic recovery
scheduling, actual authentication, clock-based expiry, concurrent database owners, a remote client transaction,
Cloudflare, or exactly-once delivery outside this database.
