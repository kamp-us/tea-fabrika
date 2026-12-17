# Plan: describe the checkpoint write charge as it works today

[Ticket #3026](https://github.com/kamp-us/tea-fabrika/issues/3026) stays open. The future pull request says `Refs #3026`,
not `Closes #3026`. This plan covers `next/` only, on `umut/3026-checkpoint-quota`, based on main at `e8a6583b8`.

Correct only the `Accounting` port comment in [`Quotas.ts`](../../next/packages/libfabrika/src/processes/Quotas.ts).
`change` takes the write charge for the operation, not a universal count of changed rows. This is a statement of
current behavior (99% confidence from the callers and laws below), not a choice of charge policy. No behavior,
limits, settings, signatures, dependencies, or tests change. Keep [#3012](https://github.com/kamp-us/tea-fabrika/issues/3012)
(restart and down reason types) and [#2970](https://github.com/kamp-us/tea-fabrika/issues/2970) (gateway and access
replay reads) separate and untouched.

## What the code does today

[The #2997 plan's Findings](2997-skip-unchanged-checkpoint-PLAN.md#findings) spotted the false row-count claim.
[Merged #3025](https://github.com/kamp-us/tea-fabrika/pull/3025) kept the charge and made the checkpoint save skip
unchanged rows. No Elm, OTP, or Effect design changes here. The relevant upstream behavior is
[SQLite `RETURNING`](https://sqlite.org/lang_returning.html): it yields one result per changed row. Our quota
port gets a charge, not that raw result count.

| Caller in `next/`                                                                                                                                                                             | Current write charge                                                                                                                                                                        |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`ProcessStore.save`, checkpoint rows](../../next/packages/libfabrika/src/runtime/ProcessStore.ts#L396-L427)                                                                                  | `1` if any checkpoint head or part row is inserted, updated, or deleted, even when several rows change; `0` if none changes.                                                                |
| [`ProcessStore.save`, placed letters](../../next/packages/libfabrika/src/runtime/ProcessStore.ts#L429-L451)                                                                                   | `1` more for each newly placed letter, using a separate `change` call with the same `checkpoint` operation. A zero checkpoint portion is not a promise of a zero charge for the whole save. |
| [`RecoveryStore.save`](../../next/packages/libfabrika/src/runtime/RecoveryStore.ts#L311-L360)                                                                                                 | Counts changed receipt rows and the changed journal row. Generation bookkeeping adds no write charge; the initial generation row's bytes are included in growth.                            |
| [`ProcessStore.activity`](../../next/packages/libfabrika/src/runtime/ProcessStore.ts#L291-L347) and [`RepliesSql.remember`](../../next/packages/libfabrika/src/runtime/RepliesSql.ts#L55-L85) | A changed activity marker and a newly stored reply each carry their own one-write charge.                                                                                                   |

[`QuotasSql.change`](../../next/packages/libfabrika/src/processes/QuotasSql.ts#L687-L716) uses the supplied writes and
bytes and ignores a `(0, 0)` charge. It does not count rows itself.

## Comment shape

Proposed wording, in the existing `Accounting` Details block:

```text
A store calls `change` with the operation's write charge and byte difference.
The write charge is not always a row count. Today the checkpoint itself charges
one write if any checkpoint row changes, even if several change, and zero if none
changes. Newly placed letters are charged separately. A journal counts changed
journal and receipt rows, not generation bookkeeping writes. Changed activity
markers and newly stored replies have their own charges.
```

Keep the existing `protect`, rollback, and fault behavior in the comment. Keep the same-transaction description
for SQL writes; the object activity marker's key-value put is charged first, not part of that SQL transaction.
The `change(operation, writes, bytes, at, recovery?)` signature stays as is. No new domain words or setting.

For example, replacing a two-part checkpoint with a whole one updates the head and deletes two parts. `save`
sees three changed rows but passes `writes: 1` for the checkpoint portion. Saving the same whole checkpoint
again changes no checkpoint rows and passes `writes: 0` for that portion; a new letter placed with that save
still adds its own `1`.

## Existing laws and build checks

These laws are evidence for the description, not a decision on what the policy should be. No new law, input
generator, or plant for prose. The build runs the existing tests unchanged and reviews the diff for comment-only scope.

| Check                                                                                                                                                                     | Kind and inputs                                                         | What would fail it                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| [Q5](https://github.com/kamp-us/tea-fabrika/blob/e8a6583b824bb2035121491080dd5105a50781c3/next/packages/libfabrika/src/runtime/QuotaRunnerTest.ts#L138-L171)              | Existing synthetic quota runner test, generated replacement tape        | A replacement whose byte delta is wrong or whose unchanged/changed write delta is not 0/1.          |
| [T2997 L3](https://github.com/kamp-us/tea-fabrika/blob/e8a6583b824bb2035121491080dd5105a50781c3/next/packages/libfabrika/src/runtime/ProcessStore.laws.test.ts#L550-L576) | Existing checkpoint law, generated whole and split saves with a row log | Charging the actual row count for a multi-row save, or charging one for a save that writes no rows. |
| Whole `pnpm lint`                                                                                                                                                         | Existing lint, no generated inputs                                      | Any repository lint finding. Lint does not prove the prose agrees with the callers; review does.    |

```sh
nice -n 15 pnpm exec vitest run next/packages/libfabrika/src/node/QuotaRunner.charges.test.ts next/packages/libfabrika/src/runtime/ProcessStore.laws.test.ts
pnpm lint
```

## Files

| File                                               | Change                              | Product lines expected                                                      |
| -------------------------------------------------- | ----------------------------------- | --------------------------------------------------------------------------- |
| `next/packages/libfabrika/src/processes/Quotas.ts` | Edit only the `Accounting` comment. | About six changed comment lines plus reflow; zero executable or type lines. |
| `.kalfa/quests/3026-checkpoint-quota-doc-PLAN.md`  | This plan.                          | 0                                                                           |

## Size

1. One slice: the plan and one comment block, review the diff, run the two existing test files and whole lint in the
   build step. About 0.25 agent hours of work plus check time. Link Q5 and T2997 L3 as evidence in the PR.

## Findings

No new out-of-scope findings. This plan cannot decide whether to keep the current checkpoint charge or count
actual checkpoint rows. The latter would change quota use and require revisiting laws and limits. That choice
stays in open #3026 and does not block the factual correction.
