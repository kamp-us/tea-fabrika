// A step's walk of a stream, as the laws read one: `tx.read` from a revision, then again after each page's `next`, until it is none (ticket 2900).
import { Option } from "effect";

import type { Entry, Revision } from "./Entry.ts";
import type { Page, StepReadOptions, Transaction } from "./Ledger.ts";

/** The most pages a law's walk takes: a walk past it has a `next` that never ends, and the law fails on it rather than hang. */
const MOST_PAGES = 10_000;

/**
 * A step's walk of a stream: `tx.read` from `after`, then again after each page's `next`, until a page's `next` is none. It answers every page in order, as
 * the step met them, and calls `between` after each page but the last, so a law may append while the walk is on.
 */
export const pagesOf = (
  tx: Transaction,
  stream: string,
  after: Revision,
  options?: StepReadOptions,
  between: (page: Page) => void = () => undefined,
): ReadonlyArray<Page> => {
  const pages: Array<Page> = [];
  let from: Option.Option<Revision> = Option.some(after);

  while (Option.isSome(from)) {
    if (pages.length >= MOST_PAGES) {
      throw new Error(`a walk of ${stream} took more than ${MOST_PAGES} pages`);
    }

    const page = tx.read(stream, from.value, options);

    pages.push(page);
    from = page.next;

    if (Option.isSome(from)) {
      between(page);
    }
  }

  return pages;
};

/** Every entry a step's walk of a stream gives, oldest first. */
export const walked = (
  tx: Transaction,
  stream: string,
  after: Revision,
  options?: StepReadOptions,
): ReadonlyArray<Entry> => pagesOf(tx, stream, after, options).flatMap((page) => page.entries);
