# One append, step by step

Every provider keeps this order. `internal/checks.ts` holds steps 1 to 8 (`check`) and steps 9 and 10 (`decide`) as two
pure functions, and `internal/admissions.ts` holds step 11, so no provider writes them again. The first refusal wins, and
a refused append keeps nothing.

1. The stream is non-empty text with no lone surrogate, else `BadEntry` for the `stream`.
2. The id is an `EntryId`, else `BadEntry` for the `id`.
3. The entry is a plain object whose own keys are `type`, `body` and maybe `metadata`, else `BadEntry` for the `entry`.
4. The type is non-empty text with no lone surrogate, else `BadEntry` for the `type`.
5. The body is JSON, and the text kept for it reads back as JSON, else `BadEntry` for the `body`.
6. The metadata is a record of JSON, and the text kept for it reads back as a record, else `BadEntry` for the
   `metadata`. A value that changes as it is read is refused here, never kept as text that would break a later read.
7. `expectedRevision`, when given, is a `Revision`, else `BadEntry` for the `expectedRevision`.
8. The entry counts the stream, id, type, body and metadata as UTF-8 text, and the count is at most `limits.bytes`, else
   `TooBig` with the count and the limit.
9. The stream holds this id. With the same type and an equal body (as parsed JSON, so key order and `-0` do not
   matter), the answer is the first `Placed` and nothing is kept. With another type or body, it is `IdReused`. Metadata
   takes no part. This runs before step 10, so a writer that lost its answer is never refused by its own entry, even
   with a stale `expectedRevision`.
10. `expectedRevision` is given and is not the stream's head revision: `RevisionConflict` with the revision expected and
    the head now. The Ledger never tries again on its own.
11. The admissions run, in the app's order, on the log as it is without this entry. The first refusal is
    `AdmissionRefused` with its key and reason, and keeps nothing, the earlier admissions' charges included. A broken
    admission dies. An empty list skips this step. See [`LedgerAdmission`](./LedgerAdmission.md).
12. Otherwise the entry is kept at the revision after the head and the position after the log's, after the admissions'
    charges, and `arrivedAt` is the Ledger's clock, never lower than the last one.

## Inside a transaction

`tx.append` runs the same steps, with no `expectedRevision`: steps 7 and 10 do not apply. A refusal of steps 1 to 9 is
the `Result`'s failure. A refusal of step 11 throws. See [`Transaction`](./Ledger.md#transaction-a-steps-handle).

## Through the stub

The stub runs steps 1 to 7 before it sends an append, so an entry the Ledger refuses there never crosses. Step 8 and
the rest are the Ledger object's, since only it knows its limit. See [The Ledger on Cloudflare](./cloudflare.md#stub).
