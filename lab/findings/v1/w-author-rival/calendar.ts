/** Calendar on the rival: entries with a start and an end, a weekly repeat kept as a rule, and Undo. */
import { Schema } from "effect";

import * as Machine from "../rival/Machine.ts";
import * as Undo from "../rival/Undo.ts";

/** Times are whole minutes from a fixed zero. A day is 1,440 of them, a week 10,080. */
export const DAY = 1440;
export const WEEK = 7 * DAY;
export const Entry = Schema.Struct({
  id: Schema.Int,
  title: Schema.String,
  start: Schema.Int,
  end: Schema.Int,
  /** The repeat is kept as a rule: this entry happens again every week from `start`, for good. */
  weekly: Schema.Boolean,
});
type Entry = typeof Entry.Type;
export class Overlap extends Schema.TaggedError<Overlap>()("Overlap", { with: Schema.Int }) {}
export class BadTimes extends Schema.TaggedError<BadTimes>()("BadTimes", {
  reason: Schema.String,
}) {}
export class NoEntry extends Schema.TaggedError<NoEntry>()("NoEntry", { id: Schema.Int }) {}

type Span = Pick<Entry, "start" | "end" | "weekly">;
const meets = (a: Span, b: Span): boolean => {
  if (!a.weekly && !b.weekly) return a.start < b.end && b.start < a.end;
  if (a.weekly && b.weekly) {
    const gap = (((b.start - a.start) % WEEK) + WEEK) % WEEK;
    return gap < a.end - a.start || gap + (b.end - b.start) > WEEK;
  }
  const [rule, once] = a.weekly ? [a, b] : [b, a];
  for (
    let k = Math.max(0, Math.floor((once.start - rule.end) / WEEK));
    rule.start + k * WEEK < once.end;
    k++
  )
    if (once.start < rule.end + k * WEEK) return true;
  return false;
};
const check = (entries: ReadonlyArray<Entry>, span: Span, but?: number) => {
  if (span.end <= span.start)
    return Machine.fail(new BadTimes({ reason: "ends before it starts" }));
  if (span.end - span.start > WEEK)
    return Machine.fail(new BadTimes({ reason: "longer than a week" }));
  const hit = entries.find((entry) => entry.id !== but && meets(entry, span));
  return hit === undefined ? undefined : Machine.fail(new Overlap({ with: hit.id }));
};

const C = Machine.model({ entries: Schema.Array(Entry), next: Schema.Int });
const Seen = Schema.Struct({
  id: Schema.Int,
  title: Schema.String,
  start: Schema.Int,
  end: Schema.Int,
});

export const calendar = Machine.make("calendar", {
  model: C.fields,
  init: () => ({ entries: [], next: 1 }),
  inputs: {
    add: C.input({
      payload: {
        title: Schema.String,
        start: Schema.Int,
        end: Schema.Int,
        weekly: Schema.optionalKey(Schema.Boolean),
      },
      success: Entry,
      error: Schema.Union([Overlap, BadTimes]),
      run: (model, { end, start, title, weekly = false }) => {
        const entry = { id: model.next, title, start, end, weekly };
        const bad = check(model.entries, entry);
        if (bad !== undefined) return bad;
        return {
          model: { entries: [...model.entries, entry], next: model.next + 1 },
          answer: entry,
          events: [["added", { id: entry.id }]],
        };
      },
    }),
    move: C.input({
      payload: { id: Schema.Int, start: Schema.Int, end: Schema.Int },
      success: Entry,
      error: Schema.Union([Overlap, BadTimes, NoEntry]),
      run: (model, { end, id, start }) => {
        const was = model.entries.find((entry) => entry.id === id);
        if (was === undefined) return Machine.fail(new NoEntry({ id }));
        const entry = { ...was, start, end };
        const bad = check(model.entries, entry, id);
        if (bad !== undefined) return bad;
        return {
          model: { entries: model.entries.map((each) => (each.id === id ? entry : each)) },
          answer: entry,
          events: [["moved", { id, from: was.start, to: start }]],
        };
      },
    }),
    cancel: C.input({
      payload: { id: Schema.Int },
      success: Schema.Boolean,
      error: NoEntry,
      run: (model, { id }) =>
        model.entries.some((entry) => entry.id === id)
          ? {
              model: { entries: model.entries.filter((entry) => entry.id !== id) },
              answer: true,
              events: [["cancelled", { id }]],
            }
          : Machine.fail(new NoEntry({ id })),
    }),
  },
  outputs: {
    /** What happens on one day, with the times of that day's happening of a weekly entry. */
    on: C.output(Schema.Array(Seen), (model, day: number) => {
      const [from, to] = [day * DAY, (day + 1) * DAY];
      return model.entries
        .flatMap(({ end, id, start, title, weekly }) => {
          const k = weekly ? Math.max(0, Math.floor((to - 1 - start) / WEEK)) : 0;
          return [k, k - 1]
            .filter((n) => n >= 0 && (weekly || n === 0))
            .map((n) => ({ id, title, start: start + n * WEEK, end: end + n * WEEK }))
            .filter((seen) => seen.start < to && from < seen.end);
        })
        .toSorted((a, b) => a.start - b.start);
    }),
  },
  events: {
    added: Schema.Struct({ id: Schema.Int }),
    moved: Schema.Struct({ id: Schema.Int, from: Schema.Int, to: Schema.Int }),
    cancelled: Schema.Struct({ id: Schema.Int }),
  },
  uses: [Undo.use("edits", { over: ["entries"] })],
});
