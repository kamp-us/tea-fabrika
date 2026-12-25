/**
 * Room reservations on candidate 2. The contract (`Reservations`) is first, the code (`ReservationsLive`) after it.
 * All holds live in one state, `holds`, with the next number beside them (a copy for `../REPORT.md`). To add a rule, add a failure class, name it in the input's `error`, and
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
/** A hold with the order it was made in, and the book: every hold and the next number, in one state. */
const Numbered = Schema.Struct({ ...Hold.fields, seq: Schema.Number });
const Book = Schema.Struct({ list: Schema.Array(Numbered), next: Schema.Number });
const Oldest = Schema.NullOr(
  Schema.Struct({ hour: Schema.Number, who: Schema.String, seq: Schema.Number }),
);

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
    const book = yield* State.make("holds", {
      schema: Book,
      defaultValue: () => ({ list: [], next: 1 }),
      // A hold saved before the change gets its place in the old list as `seq`, and the next number follows.
      migrations: {
        1: State.migration(Schema.Array(Hold), (old) => ({
          list: old.map((hold, at) => ({ ...hold, seq: at + 1 })),
          next: old.length + 1,
        })),
      },
    });
    const holds = Effect.map(State.get(book), ({ list }) => list);
    return {
      outputs: {},
      reads: {
        holder: ({ room, hour }) =>
          Effect.map(holds, (all) => all.find(same(room, hour))?.who ?? null),
        mine: ({ who }) =>
          Effect.map(holds, (all) =>
            all
              .filter((hold) => hold.who === who)
              .map(({ room, hour }) => ({ room, hour }))
              .sort((a, b) => (a.room < b.room ? -1 : a.room > b.room ? 1 : a.hour - b.hour)),
          ),
        oldest: ({ room }) =>
          Effect.map(holds, (all) => {
            const first = all.filter((hold) => hold.room === room).sort((a, b) => a.seq - b.seq)[0];
            return first === undefined
              ? null
              : { hour: first.hour, who: first.who, seq: first.seq };
          }),
        free: ({ room }) =>
          Effect.map(holds, (all) => {
            const hours: Array<number> = [];
            for (let hour = FIRST_HOUR; hour <= LAST_HOUR; hour++)
              if (!all.some(same(room, hour))) hours.push(hour);
            return hours;
          }),
      },
      inputs: {
        claim: Effect.fnUntraced(function* ({ room, hour, who }) {
          if (!isOpen(hour)) return yield* new Closed({ hour });
          const held = (yield* holds).find(same(room, hour));
          if (held !== undefined && held.who !== who) return yield* new Taken({ by: held.who });
          if (held === undefined) {
            yield* State.update(book, ({ list, next }) => ({
              list: [...list, { room, hour, who, seq: next }],
              next: next + 1,
            }));
            yield* Reservations.emit("claimed", { room, hour, who });
          }
          return { room, hour, who };
        }),
        cancel: Effect.fnUntraced(function* ({ room, hour, who }) {
          const held = (yield* holds).find(same(room, hour));
          if (held === undefined) return yield* new NotHeld({});
          if (held.who !== who) return yield* new NotYours({ by: held.who });
          yield* State.update(book, ({ list, next }) => ({
            list: list.filter((hold) => !same(room, hour)(hold)),
            next,
          }));
          yield* Reservations.emit("freed", { room, hour });
          return { room, hour };
        }),
      },
    };
  }),
);
