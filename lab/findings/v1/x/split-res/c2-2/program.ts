/**
 * Room reservations on candidate 2. The contract (`Reservations`) is first, the code (`ReservationsLive`) after it.
 * All holds live in one state, `holds`. To add a rule, add a failure class, name it in the input's `error`, and
 * fail with it in the handler before any write.
 */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import { Program, State } from "../../../candidate2/kalfa.ts";

export const FIRST_HOUR = 8;
export const LAST_HOUR = 17;

const Slot = Schema.Struct({ room: Schema.String, hour: Schema.Number });
const Hold = Schema.Struct({ room: Schema.String, hour: Schema.Number, who: Schema.String });
type Hold = typeof Hold.Type;

/** A hold as it is saved since the change: `seq` is the order it was made in. */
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

export class Taken extends Schema.TaggedError<Taken>()("Taken", { by: Schema.String }) {}
export class Closed extends Schema.TaggedError<Closed>()("Closed", { hour: Schema.Number }) {}
export class NotHeld extends Schema.TaggedError<NotHeld>()("NotHeld", {}) {}
export class NotYours extends Schema.TaggedError<NotYours>()("NotYours", { by: Schema.String }) {}

const inputs = RpcGroup.make(
  Rpc.make("claim", { payload: Hold, success: Hold, error: Schema.Union([Taken, Closed]) }),
  Rpc.make("cancel", { payload: Hold, success: Slot, error: Schema.Union([NotHeld, NotYours]) }),
);
const reads = RpcGroup.make(
  Rpc.make("holder", { payload: Slot, success: Schema.NullOr(Schema.String) }),
  Rpc.make("mine", { payload: { who: Schema.String }, success: Schema.Array(Slot) }),
  Rpc.make("oldest", { payload: { room: Schema.String }, success: Oldest }),
  Rpc.make("free", { payload: { room: Schema.String }, success: Schema.Array(Schema.Number) }),
);

export const Reservations = Program.make("reservations", {
  inputs,
  reads,
  events: { claimed: Hold, freed: Slot },
});

const isOpen = (hour: number) => Number.isInteger(hour) && hour >= FIRST_HOUR && hour <= LAST_HOUR;
const same = (room: string, hour: number) => (hold: Hold) =>
  hold.room === room && hold.hour === hour;

export const ReservationsLive = Reservations.toLayer(
  Effect.gen(function* () {
    const holds = yield* State.make("holds", {
      schema: ByRoom,
      defaultValue: () => ({}),
      // A hold saved before the change gets its place in the old list as `seq`.
      migrations: {
        1: State.migration(Schema.Array(Hold), (old) =>
          old.map((hold, at) => ({ ...hold, seq: at + 1 })),
        ),
        // The second change: holds are saved by room.
        2: State.migration(Schema.Array(Numbered), kept),
      },
    });
    const load = Effect.map(State.get(holds), listed);
    /** The highest `seq` given so far. A new state cannot see `holds`, so an old folder starts it at 0. */
    const made = yield* State.make("made", { schema: Schema.Number, defaultValue: () => 0 });
    return {
      outputs: {},
      reads: {
        holder: ({ room, hour }) =>
          Effect.map(load, (all) => all.find(same(room, hour))?.who ?? null),
        mine: ({ who }) =>
          Effect.map(load, (all) =>
            all
              .filter((hold) => hold.who === who)
              .map(({ room, hour }) => ({ room, hour }))
              .sort((a, b) => (a.room < b.room ? -1 : a.room > b.room ? 1 : a.hour - b.hour)),
          ),
        oldest: ({ room }) =>
          Effect.map(load, (all) => {
            const first = all.filter((hold) => hold.room === room).sort((a, b) => a.seq - b.seq)[0];
            return first === undefined
              ? null
              : { hour: first.hour, who: first.who, seq: first.seq };
          }),
        free: ({ room }) =>
          Effect.map(load, (all) => {
            const hours: Array<number> = [];
            for (let hour = FIRST_HOUR; hour <= LAST_HOUR; hour++)
              if (!all.some(same(room, hour))) hours.push(hour);
            return hours;
          }),
      },
      inputs: {
        claim: Effect.fnUntraced(function* ({ room, hour, who }) {
          if (!isOpen(hour)) return yield* new Closed({ hour });
          const held = (yield* load).find(same(room, hour));
          if (held !== undefined && held.who !== who) return yield* new Taken({ by: held.who });
          if (held === undefined) {
            const all = yield* load;
            // In a folder from before the change `made` is 0, and the migrated holds carry the numbers.
            const seq = Math.max(yield* State.get(made), ...all.map((hold) => hold.seq)) + 1;
            yield* State.set(made, seq);
            yield* State.set(holds, kept([...all, { room, hour, who, seq }]));
            yield* Reservations.emit("claimed", { room, hour, who });
          }
          return { room, hour, who };
        }),
        cancel: Effect.fnUntraced(function* ({ room, hour, who }) {
          const held = (yield* load).find(same(room, hour));
          if (held === undefined) return yield* new NotHeld({});
          if (held.who !== who) return yield* new NotYours({ by: held.who });
          // Try 2: in an old folder `made` is still 0 here, and the number would leave with the hold.
          const top = Math.max(yield* State.get(made), held.seq);
          yield* State.set(made, top);
          yield* State.update(holds, (by) =>
            kept(listed(by).filter((hold) => !same(room, hour)(hold))),
          );
          yield* Reservations.emit("freed", { room, hour });
          return { room, hour };
        }),
      },
    };
  }),
);
