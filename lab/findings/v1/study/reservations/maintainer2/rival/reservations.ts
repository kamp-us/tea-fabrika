/**
 * Room reservations on the rival API. One model: the list of holds. Each input is a pure step over that list.
 * To change a rule, change the handler of its input. To add a question, add an output.
 */
import { Effect, Schema } from "effect";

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
export class NotYours extends Schema.TaggedError<NotYours>()("NotYours", { by: Schema.String }) {}
export class Free extends Schema.TaggedError<Free>()("Free", {}) {}
export class Yours extends Schema.TaggedError<Yours>()("Yours", {}) {}
const Place = Schema.Struct({ room: Schema.String, hour: Schema.Number, position: Schema.Number });

/** `lines` is the waiting list: one entry for each person in line, oldest first, all slots together. */
const R = Machine.model({
  holds: Schema.Array(Hold),
  // A record saved before the change has no `lines`: it opens with an empty line.
  lines: Schema.Array(Hold).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
});

const isOpen = (hour: number) => Number.isInteger(hour) && hour >= FIRST_HOUR && hour <= LAST_HOUR;
const holdOf = (holds: ReadonlyArray<Hold>, room: string, hour: number) =>
  holds.find((hold) => hold.room === room && hold.hour === hour);
const lineOf = (lines: ReadonlyArray<Hold>, room: string, hour: number) =>
  lines.filter((hold) => hold.room === room && hold.hour === hour);

export const reservations = Machine.make("reservations", {
  model: R.fields,
  init: () => ({ holds: [], lines: [] }),
  events: { claimed: Hold, freed: Slot, promoted: Hold },
  inputs: {
    claim: R.input({
      payload: Hold.fields,
      success: Hold,
      error: Schema.Union([Taken, Closed]),
      run: ({ holds, lines }, { room, hour, who }) => {
        if (!isOpen(hour)) return Machine.fail(new Closed({ hour }));
        const held = holdOf(holds, room, hour);
        if (held !== undefined && held.who !== who)
          return Machine.fail(new Taken({ by: held.who }));
        const hold = { room, hour, who };
        // Claiming your own slot again: the same answer, nothing new.
        if (held !== undefined) return { answer: hold };
        return {
          model: { holds: [...holds, hold], lines },
          answer: hold,
          events: [["claimed", hold]],
        };
      },
    }),
    cancel: R.input({
      payload: Hold.fields,
      success: Slot,
      error: Schema.Union([NotHeld, NotYours]),
      run: ({ holds, lines }, { room, hour, who }) => {
        const held = holdOf(holds, room, hour);
        if (held === undefined) return Machine.fail(new NotHeld());
        if (held.who !== who) return Machine.fail(new NotYours({ by: held.who }));
        const slot = { room, hour };
        const rest = holds.filter((hold) => hold !== held);
        const next = lineOf(lines, room, hour)[0];
        if (next === undefined)
          return { model: { holds: rest, lines }, answer: slot, events: [["freed", slot]] };
        // The first in line gets the slot in the same step: one promotion for each cancel that worked.
        return {
          model: { holds: [...rest, next], lines: lines.filter((one) => one !== next) },
          answer: slot,
          events: [
            ["freed", slot],
            ["promoted", next],
          ],
        };
      },
    }),
    wait: R.input({
      payload: Hold.fields,
      success: Place,
      error: Schema.Union([Free, Yours]),
      run: ({ holds, lines }, { room, hour, who }) => {
        const held = holdOf(holds, room, hour);
        if (held === undefined) return Machine.fail(new Free());
        if (held.who === who) return Machine.fail(new Yours());
        const line = lineOf(lines, room, hour);
        const at = line.findIndex((one) => one.who === who);
        if (at >= 0) return { answer: { room, hour, position: at + 1 } };
        return {
          model: { holds, lines: [...lines, { room, hour, who }] },
          answer: { room, hour, position: line.length + 1 },
        };
      },
    }),
  },
  outputs: {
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
    waiting: R.output(Schema.Array(Schema.String), ({ lines }, { room, hour }: typeof Slot.Type) =>
      lineOf(lines, room, hour).map((one) => one.who),
    ),
  },
});
