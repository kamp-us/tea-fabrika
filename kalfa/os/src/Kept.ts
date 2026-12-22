/**
 * What this host worked out from the Ledger's streams, held in memory so that the next call reads only the rows saved since. Nothing here is saved.
 *
 * It cannot disagree with the Ledger. A saved row never changes and a stream only grows, so what was worked out up to a row stays right. Only rows that
 * were committed before the transaction are kept, so a step that fails leaves nothing behind. Each call reads the last kept row again and starts over when
 * it is not there, and a call that fails drops what was kept. A step that was not told what is committed reads everything.
 */
import { type Entry, type Prefix, Revision, type Transaction } from "@kalfa/ledger";
import { Equal, Result } from "effect";

import { rows } from "./TreeLedger.ts";

/** Reads each row of these streams once for each state, and in the order of its stream. */
type Take<S> = (state: S, next: (stream: string) => readonly Entry[]) => void;
type Reads = Pick<Transaction, "read" | "head">;
type Held<S> = Map<string, { readonly state: S; readonly last: Map<string, Entry> }>;

export function kept<S>(empty: () => S) {
  const ledgers = new WeakMap<object, Held<S>>();
  return (
    tx: Reads,
    prefix: Prefix | undefined,
    /** Whose state this is, and all that a row's checks depend on. */
    key: string,
    streams: readonly string[],
    take: Take<S>,
  ): S => {
    const known = prefix && streams.map((stream) => ({ stream, ...prefix(stream) }));
    // Rows this very step saved can still be lost, so a call that would meet one keeps nothing.
    const ledger = known?.every((s) => tx.head(s.stream).revision === s.committed)
      ? known[0]?.ledger
      : undefined;
    const states: Held<S> | undefined = ledger && (ledgers.get(ledger) ?? new Map());
    const before = states?.get(key);
    states?.delete(key);
    const held = before && [...before.last].every(([stream, row]) => still(tx, stream, row));
    const now = held ? before : { state: empty(), last: new Map<string, Entry>() };
    take(now.state, (stream) => {
      const next = Result.getOrThrow(rows(tx, stream, undefined, now.last.get(stream)));
      const last = next.at(-1);
      if (last) now.last.set(stream, last);
      return next;
    });
    if (ledger && states) ledgers.set(ledger, states.set(key, now));
    return now.state;
  };
}

const still = (tx: Reads, stream: string, row: Entry) =>
  Equal.equals(tx.read(stream, Revision.make(row.revision - 1), { limit: 1 }).entries[0], row);
