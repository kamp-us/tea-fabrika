// The task folds one service life has read (ticket 2907): a read model of the ledger, kept in
// memory as an informer's cache is, so a read folds only the entries past the rev it last folded.
// Plain synchronous code, since it runs inside a ledger step (0011). A fold is saved only by
// `committed`, which a turn calls before it appends, so a kept fold holds only committed entries;
// the ledger never changes or drops one (0009), so folding past a kept rev answers what a fold
// from rev 0 answers. `ProcessManager.ts` keeps its process table by the same rule.
import type { Entry } from "../../ledger/Log.ts";

/** @internal */
export type Fold<A> = {
  /** The rev of the last entry folded, or 0 before any. */
  readonly rev: number;
  readonly value: A;
};

/** @internal */
export interface Kept<A> {
  /**
   * The fold of `stream` through every entry it holds now: the fold kept under `key`, with the
   * entries past its rev folded on, or a fold from rev 0 when none is kept. The answer is kept, and
   * becomes the most recently used. Call it only before the turn appends anything.
   */
  readonly committed: (
    read: (stream: string, after: number) => Iterable<Entry>,
    key: string,
    stream: string,
  ) => Fold<A>;
}

/**
 * Keeps at most `capacity` folds, the least recently used dropped first. A stream with no entries
 * is not kept, so ids nobody saved take no slot. A dropped fold only costs a fold from rev 0.
 *
 * @internal
 */
export const make = <A>(
  capacity: number,
  init: A,
  step: (value: A, entry: Entry) => A,
): Kept<A> => {
  // A Map keeps insertion order: a use moves its key to the end, so the first key is the oldest.
  const folds = new Map<string, Fold<A>>();
  const empty: Fold<A> = { rev: 0, value: init };

  return {
    committed: (read, key, stream) => {
      let fold = folds.get(key) ?? empty;

      for (const entry of read(stream, fold.rev)) {
        fold = { rev: entry.rev, value: step(fold.value, entry) };
      }

      if (fold.rev > 0) {
        folds.delete(key);
        folds.set(key, fold);

        for (const oldest of folds.keys()) {
          if (folds.size <= capacity) {
            break;
          }

          folds.delete(oldest);
        }
      }

      return fold;
    },
  };
};
