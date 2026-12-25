/**
 * Room reservations on the rival API. One model: the list of holds. Each input is a pure step over that list.
 * To change a rule, change the handler of its input. To add a question, add an output.
 */
import { Schema } from "effect";

import * as Machine from "../../rival-migrate/Machine.ts";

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

/** A hold with the order it was made in. */
const Numbered = Schema.Struct({ ...Hold.fields, seq: Schema.Number });
const Oldest = Schema.NullOr(
  Schema.Struct({ hour: Schema.Number, who: Schema.String, seq: Schema.Number }),
);

type Numbered = typeof Numbered.Type;
const InRoom = Schema.Struct({ hour: Schema.Number, who: Schema.String, seq: Schema.Number });
const ByRoom = Schema.Record(Schema.String, Schema.Array(InRoom));
/** The holds as they are saved now, and back as one list for the handlers. */
const kept = (holds: ReadonlyArray<Numbered>) => {
  const byRoom: Record<string, Array<typeof InRoom.Type>> = {};
  for (const { room, hour, who, seq } of holds) (byRoom[room] ??= []).push({ hour, who, seq });
  return byRoom;
};
const listed = (byRoom: typeof ByRoom.Type): ReadonlyArray<Numbered> =>
  Object.entries(byRoom).flatMap(([room, all]) => all.map((hold) => ({ room, ...hold })));

const R = Machine.model({ byRoom: ByRoom, next: Schema.Number });

const isOpen = (hour: number) => Number.isInteger(hour) && hour >= FIRST_HOUR && hour <= LAST_HOUR;
const holdOf = (holds: ReadonlyArray<Hold>, room: string, hour: number) =>
  holds.find((hold) => hold.room === room && hold.hour === hour);

export const reservations = Machine.make("reservations", {
  model: R.fields,
  init: () => ({ byRoom: {}, next: 1 }),
  migrations: {
    // A hold saved before the change gets its place in the old list as `seq`.
    1: R.migration({ holds: Schema.Array(Hold) }, ({ holds }) => ({
      holds: holds.map((hold, at) => ({ ...hold, seq: at + 1 })),
      next: holds.length + 1,
    })),
    // The second change: holds are saved by room. The key `holds` leaves the model.
    2: R.migration({ holds: Schema.Array(Numbered), next: Schema.Number }, ({ holds, next }) => ({
      byRoom: kept(holds),
      next,
    })),
  },
  events: { claimed: Hold, freed: Slot },
  inputs: {
    claim: R.input({
      payload: Hold.fields,
      success: Hold,
      error: Schema.Union([Taken, Closed]),
      run: ({ byRoom, next }, { room, hour, who }) => {
        const holds = listed(byRoom);
        if (!isOpen(hour)) return Machine.fail(new Closed({ hour }));
        const held = holdOf(holds, room, hour);
        if (held !== undefined && held.who !== who)
          return Machine.fail(new Taken({ by: held.who }));
        const hold = { room, hour, who };
        // Claiming your own slot again: the same answer, nothing new.
        if (held !== undefined) return { answer: hold };
        return {
          model: { byRoom: kept([...holds, { ...hold, seq: next }]), next: next + 1 },
          answer: hold,
          events: [["claimed", hold]],
        };
      },
    }),
    cancel: R.input({
      payload: Hold.fields,
      success: Slot,
      error: Schema.Union([NotHeld, NotYours]),
      run: ({ byRoom }, { room, hour, who }) => {
        const holds = listed(byRoom);
        const held = holdOf(holds, room, hour);
        if (held === undefined) return Machine.fail(new NotHeld());
        if (held.who !== who) return Machine.fail(new NotYours({ by: held.who }));
        const slot = { room, hour };
        return {
          model: { byRoom: kept(holds.filter((hold) => hold !== held)) },
          answer: slot,
          events: [["freed", slot]],
        };
      },
    }),
  },
  outputs: {
    holder: R.output(
      Schema.NullOr(Schema.String),
      ({ byRoom }, { room, hour }: typeof Slot.Type) =>
        holdOf(listed(byRoom), room, hour)?.who ?? null,
    ),
    mine: R.output(Schema.Array(Slot), ({ byRoom }, { who }: { readonly who: string }) =>
      listed(byRoom)
        .filter((hold) => hold.who === who)
        .map(({ room, hour }) => ({ room, hour }))
        .toSorted((a, b) => (a.room === b.room ? a.hour - b.hour : a.room < b.room ? -1 : 1)),
    ),
    oldest: R.output(Oldest, ({ byRoom }, { room }: { readonly room: string }) => {
      const first = listed(byRoom)
        .filter((hold) => hold.room === room)
        .toSorted((a, b) => a.seq - b.seq)[0];
      return first === undefined ? null : { hour: first.hour, who: first.who, seq: first.seq };
    }),
    free: R.output(
      Schema.Array(Schema.Number),
      ({ byRoom }, { room }: { readonly room: string }) => {
        const holds = listed(byRoom);
        const hours: Array<number> = [];
        for (let hour = FIRST_HOUR; hour <= LAST_HOUR; hour++)
          if (holdOf(holds, room, hour) === undefined) hours.push(hour);
        return hours;
      },
    ),
  },
});
