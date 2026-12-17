// The resend's letter check, fabrika/ (ticket 2753): an accepted letter sent again under its id is
// checked against the inbox entry at its first placing, and that entry is read once per resend.
import { Effect, Option, Stream } from "effect";

import type { History } from "../../processes/Mailbox.ts";

/** @internal A letter read first past a placing's `rev - 1`, kept with that rev. */
export type Found = { readonly rev: number; readonly letter: History };

/** @internal What a read past `rev - 1` found, kept for the next check at the same placing. */
export const found = (rev: number, letter: Option.Option<History>): Option.Option<Found> =>
  Option.map(letter, (first) => ({ rev, letter: first }));

/**
 * @internal The first letter past `rev - 1`. An entry never changes and revs only grow, so a letter
 * already found at this rev is still the first one there and is not read again. A read that found
 * nothing is read again: a later letter may be there now.
 */
export const firstPast = <E>(
  rev: number,
  known: Option.Option<Found>,
  read: (after: number) => Stream.Stream<History, E>,
): Effect.Effect<Option.Option<History>, E> =>
  Option.match(
    Option.filter(known, (k) => k.rev === rev),
    { onSome: (k) => Effect.succeedSome(k.letter), onNone: () => Stream.runHead(read(rev - 1)) },
  );

/** @internal True for a letter under `id` that a writer other than `by` wrote. */
export const otherWriter =
  (id: string, by: { readonly key: string; readonly for: string }) =>
  (letter: History): boolean =>
    letter.id === id && (letter.by !== by.key || letter.for !== by.for);
