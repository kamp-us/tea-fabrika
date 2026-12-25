/**
 * Room reservations on candidate 2. The contract (`Reservations`) is first, the code (`ReservationsLive`) after it.
 * All holds live in one state, `holds`. To add a rule, add a failure class, name it in the input's `error`, and
 * fail with it in the handler before any write.
 */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import { Program, State } from "../../../../candidate2/kalfa.ts";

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

const inputs = RpcGroup.make(
  Rpc.make("claim", { payload: Hold, success: Hold, error: Schema.Union([Taken, Closed]) }),
  Rpc.make("cancel", { payload: Hold, success: Slot, error: Schema.Union([NotHeld, NotYours]) }),
  Rpc.make("wait", { payload: Hold, success: Place, error: Schema.Union([Free, Yours]) }),
);
const reads = RpcGroup.make(
  Rpc.make("holder", { payload: Slot, success: Schema.NullOr(Schema.String) }),
  Rpc.make("mine", { payload: { who: Schema.String }, success: Schema.Array(Slot) }),
  Rpc.make("free", { payload: { room: Schema.String }, success: Schema.Array(Schema.Number) }),
  Rpc.make("waiting", { payload: Slot, success: Schema.Array(Schema.String) }),
);

export const Reservations = Program.make("reservations", {
  inputs,
  reads,
  events: { claimed: Hold, freed: Slot, promoted: Hold },
});

const isOpen = (hour: number) => Number.isInteger(hour) && hour >= FIRST_HOUR && hour <= LAST_HOUR;
const same = (room: string, hour: number) => (hold: Hold) =>
  hold.room === room && hold.hour === hour;

export const ReservationsLive = Reservations.toLayer(
  Effect.gen(function* () {
    const holds = yield* State.make("holds", {
      schema: Schema.Array(Hold),
      defaultValue: () => [],
    });
    // The waiting list, oldest first. A new state: a record saved before the change has none, so it starts empty.
    const waits = yield* State.make("waits", {
      schema: Schema.Array(Hold),
      defaultValue: () => [],
    });
    return {
      outputs: {},
      reads: {
        holder: ({ room, hour }) =>
          Effect.map(State.get(holds), (all) => all.find(same(room, hour))?.who ?? null),
        mine: ({ who }) =>
          Effect.map(State.get(holds), (all) =>
            all
              .filter((hold) => hold.who === who)
              .map(({ room, hour }) => ({ room, hour }))
              .sort((a, b) => (a.room < b.room ? -1 : a.room > b.room ? 1 : a.hour - b.hour)),
          ),
        free: ({ room }) =>
          Effect.map(State.get(holds), (all) => {
            const hours: Array<number> = [];
            for (let hour = FIRST_HOUR; hour <= LAST_HOUR; hour++)
              if (!all.some(same(room, hour))) hours.push(hour);
            return hours;
          }),
        waiting: ({ room, hour }) =>
          Effect.map(State.get(waits), (all) =>
            all.filter(same(room, hour)).map((wait) => wait.who),
          ),
      },
      inputs: {
        wait: Effect.fnUntraced(function* ({ room, hour, who }) {
          const held = (yield* State.get(holds)).find(same(room, hour));
          if (held === undefined) return yield* new Free({});
          if (held.who === who) return yield* new Yours({});
          const line = (yield* State.get(waits)).filter(same(room, hour));
          const at = line.findIndex((wait) => wait.who === who);
          // Waiting again: the same place, nothing new.
          if (at >= 0) return { room, hour, position: at + 1 };
          yield* State.update(waits, (all) => [...all, { room, hour, who }]);
          return { room, hour, position: line.length + 1 };
        }),
        claim: Effect.fnUntraced(function* ({ room, hour, who }) {
          if (!isOpen(hour)) return yield* new Closed({ hour });
          const held = (yield* State.get(holds)).find(same(room, hour));
          if (held !== undefined && held.who !== who) return yield* new Taken({ by: held.who });
          if (held === undefined) {
            yield* State.update(holds, (all) => [...all, { room, hour, who }]);
            yield* Reservations.emit("claimed", { room, hour, who });
          }
          return { room, hour, who };
        }),
        cancel: Effect.fnUntraced(function* ({ room, hour, who }) {
          const held = (yield* State.get(holds)).find(same(room, hour));
          if (held === undefined) return yield* new NotHeld({});
          if (held.who !== who) return yield* new NotYours({ by: held.who });
          const next = (yield* State.get(waits)).find(same(room, hour));
          // Someone waits: they get the slot at once, in the same step as the cancel.
          yield* State.update(holds, (all) =>
            all.flatMap((hold) =>
              same(room, hour)(hold) ? (next === undefined ? [] : [next]) : [hold],
            ),
          );
          yield* Reservations.emit("freed", { room, hour });
          if (next !== undefined) {
            yield* State.update(waits, (all) => all.filter((wait) => wait !== next));
            yield* Reservations.emit("promoted", next);
          }
          return { room, hour };
        }),
      },
    };
  }),
);
