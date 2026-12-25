/**
 * Room reservations on the rival API. One model: the list of holds. Each input is a pure step over that list.
 * To change a rule, change the handler of its input. To add a question, add an output.
 */
import { Schema } from "effect";

import * as Machine from "../../../rival/Machine.ts";

/** The hours a room can be held, both ends included. */
export const FIRST_HOUR = 8;
export const LAST_HOUR = 17;

const Slot = Schema.Struct({ room: Schema.String, hour: Schema.Number });
const Hold = Schema.Struct({ room: Schema.String, hour: Schema.Number, who: Schema.String });
type Hold = typeof Hold.Type;

export class Taken extends Schema.TaggedError<Taken>()("Taken", { by: Schema.String }) {}
export class Closed extends Schema.TaggedError<Closed>()("Closed", { hour: Schema.Number }) {}
export class NotHeld extends Schema.TaggedError<NotHeld>()("NotHeld", {}) {}
export class NotYours extends Schema.TaggedError<NotYours>()("NotYours", { by: Schema.String }) {}

/** A hold as it is saved. `seq` is missing on a hold saved before the change. */
const Saved = Schema.Struct({ ...Hold.fields, seq: Schema.optionalKey(Schema.Number) });
const Oldest = Schema.NullOr(
  Schema.Struct({ hour: Schema.Number, who: Schema.String, seq: Schema.Number }),
);
type Numbered = Hold & { readonly seq: number };

const InRoom = Schema.Struct({ hour: Schema.Number, who: Schema.String, seq: Schema.Number });
const ByRoom = Schema.Record(Schema.String, Schema.Array(InRoom));

/**
 * Three layouts may be saved. The first build: `holds` without `seq`, no `next`. The first change: `holds` with
 * `seq`, and `next`. Now: `byRoom` and `next`. The key `holds` cannot leave the one model, so it is kept, empty.
 */
const R = Machine.model({
  holds: Schema.optionalKey(Schema.Array(Saved)),
  byRoom: Schema.optionalKey(ByRoom),
  next: Schema.optionalKey(Schema.Number),
});
type Model = {
  readonly holds?: ReadonlyArray<typeof Saved.Type>;
  readonly byRoom?: typeof ByRoom.Type;
  readonly next?: number;
};

/** The holds as one list and the next number, whatever layout was saved. Every handler and question starts here. */
const current = (model: Model): { holds: ReadonlyArray<Numbered>; next: number } => {
  const holds =
    model.byRoom === undefined
      ? (model.holds ?? []).map((hold, at) => ({ ...hold, seq: hold.seq ?? at + 1 }))
      : Object.entries(model.byRoom).flatMap(([room, all]) =>
          all.map((hold) => ({ room, ...hold })),
        );
  return { holds, next: model.next ?? holds.length + 1 };
};
/** The model as it is saved now. */
const kept = (holds: ReadonlyArray<Numbered>, next: number) => {
  const byRoom: Record<string, Array<typeof InRoom.Type>> = {};
  for (const { room, hour, who, seq } of holds) (byRoom[room] ??= []).push({ hour, who, seq });
  return { holds: [], byRoom, next };
};

const isOpen = (hour: number) => Number.isInteger(hour) && hour >= FIRST_HOUR && hour <= LAST_HOUR;
const holdOf = (holds: ReadonlyArray<Hold>, room: string, hour: number) =>
  holds.find((hold) => hold.room === room && hold.hour === hour);

export const reservations = Machine.make("reservations", {
  model: R.fields,
  init: () => ({ byRoom: {}, next: 1 }),
  events: { claimed: Hold, freed: Slot },
  inputs: {
    claim: R.input({
      payload: Hold.fields,
      success: Hold,
      error: Schema.Union([Taken, Closed]),
      run: (saved, { room, hour, who }) => {
        const { holds, next } = current(saved);
        if (!isOpen(hour)) return Machine.fail(new Closed({ hour }));
        const held = holdOf(holds, room, hour);
        if (held !== undefined && held.who !== who)
          return Machine.fail(new Taken({ by: held.who }));
        const hold = { room, hour, who };
        // Claiming your own slot again: the same answer, nothing new.
        if (held !== undefined) return { answer: hold };
        return {
          model: kept([...holds, { ...hold, seq: next }], next + 1),
          answer: hold,
          events: [["claimed", hold]],
        };
      },
    }),
    cancel: R.input({
      payload: Hold.fields,
      success: Slot,
      error: Schema.Union([NotHeld, NotYours]),
      run: (saved, { room, hour, who }) => {
        const { holds, next } = current(saved);
        const held = holdOf(holds, room, hour);
        if (held === undefined) return Machine.fail(new NotHeld());
        if (held.who !== who) return Machine.fail(new NotYours({ by: held.who }));
        const slot = { room, hour };
        return {
          model: kept(
            holds.filter((hold) => hold !== held),
            next,
          ),
          answer: slot,
          events: [["freed", slot]],
        };
      },
    }),
  },
  outputs: {
    holder: R.output(
      Schema.NullOr(Schema.String),
      (saved, { room, hour }: typeof Slot.Type) =>
        holdOf(current(saved).holds, room, hour)?.who ?? null,
    ),
    mine: R.output(Schema.Array(Slot), (saved, { who }: { readonly who: string }) =>
      current(saved)
        .holds.filter((hold) => hold.who === who)
        .map(({ room, hour }) => ({ room, hour }))
        .toSorted((a, b) => (a.room === b.room ? a.hour - b.hour : a.room < b.room ? -1 : 1)),
    ),
    oldest: R.output(Oldest, (saved, { room }: { readonly room: string }) => {
      const first = current(saved)
        .holds.filter((hold) => hold.room === room)
        .toSorted((a, b) => a.seq - b.seq)[0];
      return first === undefined ? null : { hour: first.hour, who: first.who, seq: first.seq };
    }),
    free: R.output(Schema.Array(Schema.Number), (saved, { room }: { readonly room: string }) => {
      const { holds } = current(saved);
      const hours: Array<number> = [];
      for (let hour = FIRST_HOUR; hour <= LAST_HOUR; hour++)
        if (holdOf(holds, room, hour) === undefined) hours.push(hour);
      return hours;
    }),
  },
});
