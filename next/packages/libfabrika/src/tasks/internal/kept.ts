// The task folds one service life has read (ticket 2907). Laws-commit stub: the signature only. It
// folds every stream from rev 0 and keeps nothing, as `TasksLedger.ts` does today.
import type { Entry } from "../../ledger/Log.ts";

/** @internal */
export type Fold<A> = { readonly rev: number; readonly value: A };

/** @internal */
export interface Kept<A> {
  readonly committed: (
    read: (stream: string, after: number) => Iterable<Entry>,
    key: string,
    stream: string,
  ) => Fold<A>;
}

/** @internal */
export const make = <A>(_capacity: number, init: A, step: (value: A, entry: Entry) => A): Kept<A> => ({
  committed: (read, _key, stream) => {
    let fold: Fold<A> = { rev: 0, value: init };

    for (const entry of read(stream, 0)) {
      fold = { rev: entry.rev, value: step(fold.value, entry) };
    }

    return fold;
  },
});
