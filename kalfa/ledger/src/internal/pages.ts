/**
 * How many entries a read takes from storage at once: one page, sized by the entry size limit, so a read of big entries holds a few and a read of small ones
 * holds many.
 */
import type { Settings } from "../Settings.ts";

/**
 * The most counted bytes one page may hold, by the limit: two entries at the platform's row limit. A guess, not a measure: each entry lives in memory a few
 * times while it passes (its row's text, its parsed body, the wire's line), and nothing has measured what a page costs on workerd.
 *
 * @category constants
 */
export const PAGE_BYTES = 4_000_000;

/**
 * The most entries one page holds, whatever the limit: today's referee's page.
 *
 * @category constants
 */
export const PAGE_MOST = 256;

/**
 * How many entries one page of a read holds under these settings: as many as fit `PAGE_BYTES` at the limit, at least 1 and at most `PAGE_MOST`.
 *
 * @category constructors
 */
export const pageSize = (settings: Settings): number =>
  Math.min(PAGE_MOST, Math.max(1, Math.floor(PAGE_BYTES / settings.limits.bytes)));
