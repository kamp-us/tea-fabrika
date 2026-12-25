/**
 * Room reservations on the rival API. One model: the list of holds. Each input is a pure step over that list.
 * To change a rule, change the handler of its input. To add a question, add an output.
 */
import { Schema } from "effect";

import * as Machine from "../../../../rival/Machine.ts";

/** The hours a room can be held, both ends included. */
export const FIRST_HOUR = 8;
export const LAST_HOUR = 17;

const Slot = Schema.Struct({ room: Schema.String, hour: Schema.Number });
const Hold = Schema.Struct({ room: Schema.String, hour: Schema.Number, who: Schema.String });
type Hold = typeof Hold.Type;

export class Taken extends Schema.TaggedError<Taken>()("Taken", { by: Schema.String }) {}
export class Closed extends Schema.TaggedError<Closed>()("Closed", { hour: Schema.Number }) {}
export class NotHeld extends Schema.TaggedError<NotHeld>()("NotHeld", {}) {}
export class Free extends Schema.TaggedError<Free>()("Free", {}) {}
export class Yours extends Schema.TaggedError<Yours>()("Yours", {}) {}
export class NotYours extends Schema.TaggedError<NotYours>()("NotYours", { by: Schema.String }) {}

const Place = Schema.Struct({ room: Schema.String, hour: Schema.Number, position: Schema.Number });

// `waits` is the waiting list, oldest first. The key may be missing: a record saved before the change has no line.
const R = Machine.model({
  holds: Schema.Array(Hold),
  waits: Schema.optionalKey(Schema.Array(Hold)),
});

const isOpen = (hour: number) => Number.isInteger(hour) && hour >= FIRST_HOUR && hour <= LAST_HOUR;
const holdOf = (holds: ReadonlyArray<Hold>, room: string, hour: number) =>
  holds.find((hold) => hold.room === room && hold.hour === hour);

/** The people in line for one slot, first first. */
const lineOf = (waits: ReadonlyArray<Hold> | undefined, room: string, hour: number) =>
  (waits ?? []).filter((wait) => wait.room === room && wait.hour === hour);

export const reservations = Machine.make("reservations", {
  model: R.fields,
  init: () => ({ holds: [] }),
  events: { claimed: Hold, freed: Slot, promoted: Hold },
  inputs: {
    claim: R.input({
      payload: Hold.fields,
      success: Hold,
      error: Schema.Union([Taken, Closed]),
      run: ({ holds }, { room, hour, who }) => {
        if (!isOpen(hour)) return Machine.fail(new Closed({ hour }));
        const held = holdOf(holds, room, hour);
        if (held !== undefined && held.who !== who)
          return Machine.fail(new Taken({ by: held.who }));
        const hold = { room, hour, who };
        // Claiming your own slot again: the same answer, nothing new.
        if (held !== undefined) return { answer: hold };
        return { model: { holds: [...holds, hold] }, answer: hold, events: [["claimed", hold]] };
      },
    }),
    cancel: R.input({
      payload: Hold.fields,
      success: Slot,
      error: Schema.Union([NotHeld, NotYours]),
      run: ({ holds, waits }, { room, hour, who }) => {
        const held = holdOf(holds, room, hour);
        if (held === undefined) return Machine.fail(new NotHeld());
        if (held.who !== who) return Machine.fail(new NotYours({ by: held.who }));
        const slot = { room, hour };
        const next = lineOf(waits, room, hour)[0];
        // Someone waits: they get the slot at once, in the same step as the cancel.
        if (next !== undefined)
          return {
            model: {
              holds: holds.map((hold) => (hold === held ? next : hold)),
              waits: (waits ?? []).filter((wait) => wait !== next),
            },
            answer: slot,
            events: [
              ["freed", slot],
              ["promoted", next],
            ],
          };
        return {
          model: { holds: holds.filter((hold) => hold !== held) },
          answer: slot,
          events: [["freed", slot]],
        };
      },
    }),
    wait: R.input({
      payload: Hold.fields,
      success: Place,
      error: Schema.Union([Free, Yours]),
      run: ({ holds, waits }, { room, hour, who }) => {
        const held = holdOf(holds, room, hour);
        if (held === undefined) return Machine.fail(new Free());
        if (held.who === who) return Machine.fail(new Yours());
        const line = lineOf(waits, room, hour);
        const at = line.findIndex((wait) => wait.who === who);
        // Waiting again: the same place, nothing new.
        if (at >= 0) return { answer: { room, hour, position: at + 1 } };
        return {
          model: { waits: [...(waits ?? []), { room, hour, who }] },
          answer: { room, hour, position: line.length + 1 },
        };
      },
    }),
  },
  outputs: {
    waiting: R.output(Schema.Array(Schema.String), ({ waits }, { room, hour }: typeof Slot.Type) =>
      lineOf(waits, room, hour).map((wait) => wait.who),
    ),
    holder: R.output(
      Schema.NullOr(Schema.String),
      ({ holds }, { room, hour }: typeof Slot.Type) => holdOf(holds, room, hour)?.who ?? null,
    ),
    mine: R.output(Schema.Array(Slot), ({ holds }, { who }: { readonly who: string }) =>
      holds
        .filter((hold) => hold.who === who)
        .map(({ room, hour }) => ({ room, hour }))
        .toSorted((a, b) => (a.room === b.room ? a.hour - b.hour : a.room < b.room ? -1 : 1)),
    ),
    free: R.output(
      Schema.Array(Schema.Number),
      ({ holds }, { room }: { readonly room: string }) => {
        const hours: Array<number> = [];
        for (let hour = FIRST_HOUR; hour <= LAST_HOUR; hour++)
          if (holdOf(holds, room, hour) === undefined) hours.push(hour);
        return hours;
      },
    ),
  },
});
