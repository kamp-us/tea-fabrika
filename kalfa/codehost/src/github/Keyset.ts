/**
 * The keyset loop GitHub's lists sorted by update time share: the issue list and the repository-wide comment list. Not exported by the
 * package.
 *
 * **Details**
 *
 * A list sorted by update time moves an edited item to its end. Following page numbers would then shift every later item back one place,
 * and the first of the next page would never be seen. So after each GitHub page the loop asks page 1 again from the newest time it has
 * seen, remembering the keys it has of that second. It uses a page number only while one second fills a whole GitHub page. Every row
 * moves the loop on, one this side drops too, so a page of dropped rows is never read as the end.
 */
import { DateTime, Effect, Option } from "effect";

import type { ReadError } from "../Errors.ts";
import * as Keyset from "../internal/keyset.ts";

/** GitHub's largest page ("max 100"): a smaller one only costs more requests. */
export const PAGE = 100;

/** The part of a request the loop decides: `since` one second before its point, and a page number past 1. */
export interface Ask {
  readonly since?: string;
  readonly page?: number;
}

/** Where the next request starts: from a point (none at the very start), and the page number inside its second. */
interface Cursor<K extends number> {
  readonly since: Option.Option<Keyset.From<K>>;
  readonly page: number;
}

/** How one list is read: its request, a row's stamp, a row as an item (none when dropped), and which items the read gives. */
export interface List<Row, A, K extends number, R> {
  readonly request: (ask: Ask) => Effect.Effect<ReadonlyArray<Row>, ReadError, R>;
  /** A row's update time and key, known before it is read: a dropped row moves the loop on too. */
  readonly row: (row: Row) => { readonly at: DateTime.Utc; readonly key: number };
  /** Whether a number is a key of this list: one that is not is never remembered as given. */
  readonly isKey: (key: number) => key is K;
  readonly read: (row: Row) => Effect.Effect<Option.Option<A>, ReadError>;
  readonly stamp: (item: A) => Keyset.Stamp<K>;
  /** The read's own test past the keyset rule, such as a filter. */
  readonly keeps: (item: A) => boolean;
}

/**
 * The cursor after a full GitHub page, dropped rows counted: its newest time and the keys of that second, from page 1. When the time did
 * not move, one second filled the page, so the same point and the next page number, the keys seen joining it.
 */
const after = <Row, K extends number>(
  { since, page }: Cursor<K>,
  rows: ReadonlyArray<Row>,
  stampOf: (row: Row) => { readonly at: DateTime.Utc; readonly key: number },
  isKey: (key: number) => key is K,
): Cursor<K> => {
  const stamps = rows.map(stampOf);
  const newest = stamps.reduce(
    (at, each) => DateTime.max(at, each.at),
    stamps[0]?.at ?? DateTime.makeUnsafe(0),
  );
  const here = stamps
    .filter((each) => DateTime.Equivalence(each.at, newest))
    .map((each) => each.key)
    .filter(isKey);
  const moved = Option.match(since, {
    onNone: () => true,
    onSome: (each) => DateTime.isGreaterThan(newest, each.at),
  });
  const before = moved
    ? []
    : Option.match(since, { onNone: () => [], onSome: (each) => each.given });
  const given = [...new Set([...before, ...here])].toSorted((a, b) => a - b);

  return { since: Option.some({ at: newest, given }), page: moved ? 1 : page + 1 };
};

// One second early: GitHub's description says "after", and the rest of that second is still to be read.
const askOf = <K extends number>({ since, page }: Cursor<K>): Ask => ({
  ...(page > 1 ? { page } : {}),
  ...Option.match(since, {
    onNone: () => ({}),
    onSome: (each) => ({ since: DateTime.formatIso(DateTime.subtract(each.at, { seconds: 1 })) }),
  }),
});

/**
 * The items of a list from `from` the read keeps, oldest update first, at most `most` and one. An item seen twice in one read, because
 * it was edited while the read ran, is kept once, as last seen.
 */
export const scan = <Row, A, K extends number, R>(
  list: List<Row, A, K, R>,
  from: Option.Option<Keyset.From<K>>,
  most: number,
): Effect.Effect<ReadonlyArray<A>, ReadError, R> =>
  Effect.gen(function* () {
    const kept = new Map<K, A>();
    let cursor: Cursor<K> = { since: from, page: 1 };

    while (true) {
      const rows = yield* list.request(askOf(cursor));

      for (const row of rows) {
        const read = yield* list.read(row);
        if (Option.isNone(read)) continue;

        const each = read.value;
        const stamp = list.stamp(each);
        if (
          list.keeps(each) &&
          Option.match(cursor.since, {
            onNone: () => true,
            onSome: (at) => Keyset.admits(at, stamp),
          })
        ) {
          kept.delete(stamp.key);
          kept.set(stamp.key, each);
        }
      }

      if (kept.size > most || rows.length < PAGE) {
        return [...kept.values()]
          .toSorted((a, b) => DateTime.Order(list.stamp(a).at, list.stamp(b).at))
          .slice(0, most + 1);
      }

      cursor = after(cursor, rows, list.row, list.isKey);
    }
  });
