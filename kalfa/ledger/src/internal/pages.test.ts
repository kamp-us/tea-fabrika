// L5, how many entries one page of a read holds: at least 1, at most PAGE_MOST, and as many as fit PAGE_BYTES at the entry size limit. It runs in memory on
// every pull request.
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { draw } from "../Draw.test-support.ts";
import { between, settingsWithLimit } from "../Ledger.test-support.ts";
import { PAGE_BYTES, PAGE_MOST, pageSize } from "./pages.ts";

/** (e) The limits around the page's bounds, each class once: 1, the most that still fills PAGE_MOST and one above it, the default, PAGE_BYTES and one above it, the largest. */
const edges = (): ReadonlyArray<number> => [
  1,
  Math.floor(PAGE_BYTES / PAGE_MOST),
  Math.floor(PAGE_BYTES / PAGE_MOST) + 1,
  2_000_000,
  PAGE_BYTES,
  PAGE_BYTES + 1,
  Number.MAX_SAFE_INTEGER,
];

// L5. Plant: drop the `Math.max(1, ...)` (a limit above PAGE_BYTES gives 0); drop the cap (a limit of 1 gives PAGE_BYTES); always answer 1 (not the most that fits).
it.effect.prop(
  "L5 a page's size: for any limit, a page holds a whole number of entries from 1 to PAGE_MOST, their limits together fit PAGE_BYTES when it holds more than one, and one more would not fit unless it holds PAGE_MOST",
  { drawn: between(1, Number.MAX_SAFE_INTEGER), small: between(1, 20_000) },
  ({ drawn, small }) =>
    Effect.sync(() => {
      for (const bytes of [...edges(), drawn, small]) {
        const size = pageSize(settingsWithLimit(bytes));

        expect(
          Number.isInteger(size) && size >= 1 && size <= PAGE_MOST,
          `${bytes}: from 1 to PAGE_MOST`,
        ).toBe(true);
        expect(
          size === 1 || size * bytes <= PAGE_BYTES,
          `${bytes}: ${size} entries fit PAGE_BYTES`,
        ).toBe(true);
        expect(
          size === PAGE_MOST || (size + 1) * bytes > PAGE_BYTES,
          `${bytes}: one more would not fit`,
        ).toBe(true);
      }
    }),
  draw({ fast: 15, full: 300 }),
);
