/**
 * Which stretch of time an answer is about. The command's flags and the page's address go through this one parser.
 */
import { DateTime, Option, Result, Schema } from "effect";

/** The last 24 hours or 7 days before GitHub was read, or two set times. */
export type Window =
  | { readonly _tag: "Last"; readonly span: "24h" | "7d" }
  | { readonly _tag: "Between"; readonly from: DateTime.Utc; readonly to: DateTime.Utc };

/** Merges at or after `from` and before `to`. */
export interface Stretch {
  readonly from: DateTime.Utc;
  readonly to: DateTime.Utc;
}

export class BadWindow extends Schema.TaggedError<BadWindow>()("BadWindow", {
  message: Schema.String,
}) {}

/** The words a person or an address gives. A missing one is left out. */
export interface Words {
  readonly window?: string | undefined;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
}

const refuse = (why: string) =>
  Result.fail(
    new BadWindow({
      message: `${why} Good forms: --window 24h, --window 7d, or --from 2026-12-22T08:00:00Z --to 2026-12-23. Times are UTC.`,
    }),
  );

const FORM = /^\d{4}-\d\d-\d\d(?:T\d\d:\d\d:\d\dZ)?$/u;

const time = (word: string): Option.Option<DateTime.Utc> =>
  FORM.test(word) ? Option.map(DateTime.make(word), DateTime.toUtc) : Option.none();

/** Reads the words, or says which forms are good. No word at all is the last 24 hours. */
export const parse = ({ window, from, to }: Words): Result.Result<Window, BadWindow> => {
  if (from === undefined && to === undefined) {
    return window === undefined || window === "24h" || window === "7d"
      ? Result.succeed({ _tag: "Last", span: window ?? "24h" })
      : refuse("That window is not known.");
  }
  if (window !== undefined) {
    return refuse("Give a window or two times, not both.");
  }
  if (from === undefined || to === undefined) {
    return refuse("One of the two times is missing.");
  }
  const start = time(from);
  const end = time(to);
  if (Option.isNone(start) || Option.isNone(end)) {
    return refuse("One of the two times does not read as a time.");
  }
  return DateTime.isLessThan(start.value, end.value)
    ? Result.succeed({ _tag: "Between", from: start.value, to: end.value })
    : refuse("The start has to be before the end.");
};

/** The two times of a window. "24 hours" ends when GitHub was read, not when someone looks. */
export const resolve = (window: Window, readAt: DateTime.Utc): Stretch =>
  window._tag === "Between"
    ? { from: window.from, to: window.to }
    : { from: DateTime.subtract(readAt, { hours: window.span === "7d" ? 168 : 24 }), to: readAt };
