/**
 * The keyset rule that issue reads and comment reads share: where a read starts, which items it gives, and how one page says where the
 * next starts. Generic over the key that breaks a tie inside one second: an issue's number, a comment's id.
 *
 * @internal
 */
import { DateTime, Option } from "effect";

/** Where a read starts: a time, and the keys an earlier page already gave at that very time. */
export interface From<K extends number> {
  readonly at: DateTime.Utc;
  readonly given: ReadonlyArray<K>;
}

/** An item's place in the read: when it was last updated, and its key. */
export interface Stamp<K extends number> {
  readonly at: DateTime.Utc;
  readonly key: K;
}

/** Whether a read from `from` gives an item of this stamp: updated after the time, or exactly at it and not given yet. */
export const admits = <K extends number>(from: From<K>, { at, key }: Stamp<K>): boolean =>
  DateTime.isGreaterThan(at, from.at) ||
  (DateTime.Equivalence(at, from.at) && !from.given.includes(key));

/**
 * The first `most` of `sorted`, admitted items in update order, and where to read from next only when one more was there.
 *
 * **Details**
 *
 * The next point is the last taken item's time, with the key of every taken item of that time. When the time did not move from `from`,
 * one second held more than a page, and the keys `from` gave join them.
 */
export const cut = <A, K extends number>(
  from: From<K> | undefined,
  sorted: ReadonlyArray<A>,
  most: number,
  stamp: (each: A) => Stamp<K>,
): { readonly taken: ReadonlyArray<A>; readonly next: Option.Option<From<K>> } => {
  const taken = sorted.slice(0, most);
  const last = taken.at(-1);

  if (sorted.length <= most || last === undefined) {
    return { taken, next: Option.none() };
  }

  const { at } = stamp(last);
  const here = taken
    .map(stamp)
    .flatMap((each) => (DateTime.Equivalence(each.at, at) ? [each.key] : []));
  const before = from !== undefined && DateTime.Equivalence(from.at, at) ? from.given : [];
  const given = [...new Set([...before, ...here])].toSorted((a, b) => a - b);

  return { taken, next: Option.some({ at, given }) };
};
