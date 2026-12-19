---
summary: Research only. What can a room safely resume after a crash, a missed wake or a code change?
---

# Room recovery trials

**A room can remember work and still fail to finish it safely.** A saved start let a replacement find its next
action. A missing alarm left an inbox unread. Retrying one unconfirmed write produced two comments.
The related Wayfinder question is [How does a person restart Tracker or the listener after its own automatic restarts run out?](https://github.com/kamp-us/tea-fabrika/issues/3751)

## Run the checks

Use a [tea-fabrika checkout at fc4abe6c7](https://github.com/kamp-us/tea-fabrika/tree/fc4abe6c715b3cd23a3b8a1a169ca2aa2389191a)
with Node 26.13.0, pnpm 12.26.0 and Python 3.12. For a fresh checkout, run `pnpm install --frozen-lockfile` at its root.
With this folder in the checkout, run the script from the checkout root.

```sh
bash .kalfa/research/room-recovery/run.sh
```

For a separate copy, run `bash run.sh ../tea-fabrika` inside the unpacked folder. Adjust the checkout path as needed.
The [script](run.sh) runs eight groups of checks. It launches local processes, uses temporary files
and stops on the first unexpected result. The [two optional alarm probes](hosted/README.md) need a local server
on `127.0.0.1`. No live service or credentials are required.

## What happened

| Check | Observed result |
| --- | --- |
| [Graph](graph/README.md) | Two edits completed a loop in four of six orders. Rechecking the graph after a conflict prevented all four. |
| [Storage](storage/README.md) | A split write left a receipt without work to send. One SQLite transaction kept all three rows or none. |
| [Progress](progress/README.md) | Retrying the oldest item stalled unrelated work. Saving the next turn before each attempt let other requests finish while keeping the failed one. |
| [Effects](effects/README.md) | After a lost reply, the same local history fit both zero and one accepted comment. Only the keyed target recognized repeated writes. |
| [Upgrade](upgrade/check.py) | A start lost its code in one of three orders. Rechecking at activation prevented that loss. An interrupted delivery still retried the faulty version. |
| [Edges](edges/README.md) | Using the latest graph selected all three pushes. Recording the source position at registration selected only the third. |
| [Proposals](proposals/README.md) | Accepting an old proposal could request two paid reviews or undo a deliberate removal. Checking the saved change prevented both. |
| [Launches](admission/README.md) | Unchecked writes let cancellation report success after dispatch. Conditional writes gave one winner. Two receipts for the same name led to one start. |
| [Alarms](hosted/README.md) | With notifications suppressed, the control woke. The other runners needed fresh alarms after a deliberate cancellation or six failed retries. |

## What a successful run means

A pass means the examples matched their assertions, **including the failures**. The [nine write outcomes](effects/results.json)
include two comments for one confirmed step. The tests use real Ledger adapters and a fake GitHub service.
The room rules are models. An [inbox receipt](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7861770054)
alone reserves no name. Only [uncommitted starts from different senders](https://github.com/kamp-us/tea-fabrika/issues/3687#issuecomment-7837027205)
compete. The progress model tests [ordered events](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7670136886) separately.

The counts describe selected schedules. They give no failure rates, completion deadline or guarantee that a live
service will act exactly once. See [the recovery rule](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7863302347),
[live connections](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7863418222),
[pending proposals](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7864006157) and
[submitting during recovery](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7864058046) for the design.
