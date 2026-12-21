import {
  defaults,
  EntryId,
  Ledger,
  type LedgerAdmission,
  type NewEntry,
  type Transaction,
} from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { STREAM } from "@kalfa/permissions/ledger";
import { Context, Effect, Layer, Result } from "effect";

export const put = (tx: Transaction, entry: NewEntry, stream = STREAM) =>
  Result.getOrThrow(tx.append(stream, EntryId.make(`entry-${tx.head(stream).revision}`), entry));

export class Guard extends Context.Service<Guard, LedgerAdmission.LedgerAdmission>()(
  "permissions/test/Guard",
) {}
export const protectedStream = "library/books";
export const save = { type: "Saved", body: null };

export const guarded = (check: (tx: Transaction) => Result.Result<void, string>) =>
  Ledger.pipe(
    Effect.provide(
      MemoryLedger.layer(defaults, [Guard]).pipe(
        Layer.provide(
          Layer.succeed(Guard, {
            admit: (entry, tx) => (entry.stream === protectedStream ? check(tx) : Result.void),
          }),
        ),
      ),
    ),
  );
