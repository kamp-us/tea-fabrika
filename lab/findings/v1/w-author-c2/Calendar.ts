/** Calendar on candidate 2, by an author who did not build it. Times are whole minutes. A day is 1440 of them. */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import * as Sequence from "../../../candidates/joined/lib/Sequence.ts";
import * as Undo from "../../edits/lib/Scoped.ts";
import { Program, State } from "../candidate2/kalfa.ts";
import * as UndoContract from "../candidate2/UndoContract.ts";

// ---- the contract ----
const Entry = Schema.Struct({
  id: Schema.Int,
  title: Schema.String,
  start: Schema.Int,
  end: Schema.Int,
  weekly: Schema.Boolean,
});
export class Overlap extends Schema.TaggedError<Overlap>()("Overlap", { with: Schema.Int }) {}
export class NoEntry extends Schema.TaggedError<NoEntry>()("NoEntry", { id: Schema.Int }) {}
export class BadTime extends Schema.TaggedError<BadTime>()("BadTime", {}) {}
export const Calendar = Program.make("calendar", {
  inputs: RpcGroup.make(
    Rpc.make("add", {
      payload: {
        title: Schema.String,
        start: Schema.Int,
        end: Schema.Int,
        weekly: Schema.optionalKey(Schema.Boolean),
      },
      success: Entry,
      error: Schema.Union([Overlap, BadTime]),
    }),
    Rpc.make("move", {
      payload: { id: Schema.Int, start: Schema.Int, end: Schema.Int },
      success: Entry,
      error: Schema.Union([Overlap, NoEntry, BadTime]),
    }),
    Rpc.make("cancel", { payload: { id: Schema.Int }, success: Schema.Int, error: NoEntry }),
  ).merge(UndoContract.inputs),
  reads: RpcGroup.make(
    Rpc.make("on", {
      payload: { day: Schema.Int },
      success: Schema.Array(
        Schema.Struct({ id: Schema.Int, title: Schema.String, start: Schema.Int, end: Schema.Int }),
      ),
    }),
  ),
  events: {
    added: Schema.Struct({ id: Schema.Int }),
    cancelled: Schema.Struct({ id: Schema.Int }),
  },
  outputs: { count: Schema.Int, ...UndoContract.outputs },
});

// ---- the code ----
const DAY = 1440;
const WEEK = 7 * DAY;
type Entry = typeof Entry.Type;
type Span = Pick<Entry, "start" | "end" | "weekly">;
/** The shifts, in weeks, by which `a` moved forward meets `b`. A repeat of both may shift either way. */
const meets = (a: Span, b: Span) => {
  const low = Math.floor((b.start - a.end) / WEEK);
  const high = Math.ceil((b.end - a.start) / WEEK);
  for (let k = low; k <= high; k++) {
    if (k > 0 && !a.weekly) continue;
    if (k < 0 && !b.weekly) continue;
    if (a.start + k * WEEK < b.end && b.start < a.end + k * WEEK) return true;
  }
  return false;
};
export const CalendarLive = Calendar.toLayer(
  Effect.gen(function* () {
    const entries = yield* State.make("entries", {
      schema: Schema.Array(Entry),
      defaultValue: () => [],
    });
    const ids = yield* Sequence.make("entry-ids");
    const edits = (yield* Undo.make("edits")).over([entries], { restores: [] });
    const clash = (all: ReadonlyArray<Entry>, span: Span, but?: number) =>
      all.find((each) => each.id !== but && meets(each, span));
    return {
      outputs: {
        count: Effect.map(State.get(entries), (all) => all.length),
        ...edits.outputs,
      },
      reads: {
        on: ({ day }) =>
          Effect.map(State.get(entries), (all) =>
            all
              .flatMap((each) => {
                const span = { start: day * DAY, end: (day + 1) * DAY, weekly: false };
                if (!meets(each, span)) return [];
                // The repeat that falls on this day.
                const k = each.weekly
                  ? Math.max(0, Math.floor((span.end - 1 - each.start) / WEEK))
                  : 0;
                return [
                  {
                    id: each.id,
                    title: each.title,
                    start: each.start + k * WEEK,
                    end: each.end + k * WEEK,
                  },
                ];
              })
              .toSorted((a, b) => a.start - b.start),
          ),
      },
      inputs: {
        add: Effect.fnUntraced(function* ({ end, start, title, weekly = false }) {
          if (end <= start || (weekly && end - start > WEEK)) return yield* new BadTime();
          const all = yield* State.get(entries);
          const other = clash(all, { start, end, weekly });
          if (other !== undefined) return yield* new Overlap({ with: other.id });
          const entry = { id: yield* ids.next, title, start, end, weekly };
          yield* State.set(entries, [...all, entry]);
          yield* Calendar.emit("added", { id: entry.id });
          return entry;
        }),
        move: Effect.fnUntraced(function* ({ end, id, start }) {
          if (end <= start) return yield* new BadTime();
          const all = yield* State.get(entries);
          const was = all.find((each) => each.id === id);
          if (was === undefined) return yield* new NoEntry({ id });
          const entry = { ...was, start, end };
          const other = clash(all, entry, id);
          if (other !== undefined) return yield* new Overlap({ with: other.id });
          yield* State.set(
            entries,
            all.map((each) => (each.id === id ? entry : each)),
          );
          return entry;
        }),
        cancel: Effect.fnUntraced(function* ({ id }) {
          const all = yield* State.get(entries);
          if (!all.some((each) => each.id === id)) return yield* new NoEntry({ id });
          yield* State.set(
            entries,
            all.filter((each) => each.id !== id),
          );
          yield* Calendar.emit("cancelled", { id });
          return id;
        }),
        ...edits.inputs,
      },
    };
  }),
);
