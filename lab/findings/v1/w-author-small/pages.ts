/**
 * Three programs by an author who did not build the API, on THE SMALLEST VERSION (`../w-delete/d5-smallest/`):
 * Calendar, Inventory and Room. Each is a contract (two `RpcGroup`s and events) and then its code.
 */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import { Command } from "../../../candidates/joined/kalfa/index.ts";
import * as Sequence from "../../../candidates/joined/lib/Sequence.ts";
import { Program, State } from "../w-delete/d5-smallest/kalfa.ts";
import * as Undo from "../w-delete/d5-smallest/Undo.ts";
import * as UndoContract from "../w-delete/d5-smallest/UndoContract.ts";

// ---- Calendar: the contract ----
const Slot = Schema.Struct({
  id: Schema.Int,
  title: Schema.String,
  day: Schema.Int,
  start: Schema.Int,
  end: Schema.Int,
  weekly: Schema.Boolean,
});
type Slot = typeof Slot.Type;
export class Overlap extends Schema.TaggedError<Overlap>()("Overlap", { with: Schema.Int }) {}
export class NoEvent extends Schema.TaggedError<NoEvent>()("NoEvent", { id: Schema.Int }) {}
export const Calendar = Program.make("calendar", {
  inputs: RpcGroup.make(
    Rpc.make("add", {
      payload: {
        title: Schema.String,
        day: Schema.Int,
        start: Schema.Int,
        end: Schema.Int,
        weekly: Schema.Boolean,
      },
      success: Slot,
      error: Overlap,
    }),
    Rpc.make("move", {
      payload: { id: Schema.Int, day: Schema.Int, start: Schema.Int },
      success: Slot,
      error: Schema.Union([Overlap, NoEvent]),
    }),
    Rpc.make("cancel", { payload: { id: Schema.Int }, success: Slot, error: NoEvent }),
  ).merge(UndoContract.inputs),
  reads: RpcGroup.make(
    Rpc.make("on", { payload: { day: Schema.Int }, success: Schema.Array(Slot) }),
    Rpc.make("all", { success: Schema.Array(Slot) }),
  ).merge(UndoContract.reads),
  events: { moved: Schema.Struct({ id: Schema.Int, day: Schema.Int }) },
});

// ---- Calendar: the code ----
/** Days are whole numbers. A weekly event is on its day and every seventh day after it. */
const isOn = (slot: Slot, day: number) =>
  slot.day === day || (slot.weekly && day > slot.day && (day - slot.day) % 7 === 0);
const meets = (a: Slot, b: Slot) =>
  a.start < b.end &&
  b.start < a.end &&
  (a.weekly && b.weekly ? (a.day - b.day) % 7 === 0 : isOn(a, b.day) || isOn(b, a.day));
export const CalendarLive = Calendar.toLayer(
  Effect.gen(function* () {
    const slots = yield* State.make("slots", {
      schema: Schema.Array(Slot),
      defaultValue: () => [],
    });
    const ids = yield* Sequence.make("slot-ids");
    const edits = (yield* Undo.make("edits")).over([slots]);
    return {
      reads: {
        on: ({ day }) =>
          Effect.map(State.get(slots), (all) =>
            all.filter((slot) => isOn(slot, day)).toSorted((a, b) => a.start - b.start),
          ),
        all: () => State.get(slots),
        ...edits.reads,
      },
      inputs: {
        add: Effect.fnUntraced(function* (wanted) {
          const all = yield* State.get(slots);
          const slot = { id: 0, ...wanted };
          const other = all.find((each) => meets(each, slot));
          if (other !== undefined) return yield* new Overlap({ with: other.id });
          const made = { ...slot, id: yield* ids.next };
          yield* State.update(slots, (all) => [...all, made]);
          return made;
        }),
        move: Effect.fnUntraced(function* ({ day, id, start }) {
          const all = yield* State.get(slots);
          const was = all.find((slot) => slot.id === id);
          if (was === undefined) return yield* new NoEvent({ id });
          const now = { ...was, day, start, end: start + (was.end - was.start) };
          const other = all.find((each) => each.id !== id && meets(each, now));
          if (other !== undefined) return yield* new Overlap({ with: other.id });
          yield* State.update(slots, (all) => all.map((slot) => (slot.id === id ? now : slot)));
          yield* Calendar.emit("moved", { id, day });
          return now;
        }),
        cancel: Effect.fnUntraced(function* ({ id }) {
          const was = (yield* State.get(slots)).find((slot) => slot.id === id);
          if (was === undefined) return yield* new NoEvent({ id });
          yield* State.update(slots, (all) => all.filter((slot) => slot.id !== id));
          return was;
        }),
        ...edits.inputs,
      },
    };
  }),
);

// ---- Inventory: the contract ----
const Count = Schema.Struct({ on: Schema.Int, held: Schema.Int });
const Hold = Schema.Struct({
  id: Schema.Int,
  item: Schema.String,
  qty: Schema.Int,
  status: Schema.Literals(["held", "shipped", "released", "expired"]),
});
export class Short extends Schema.TaggedError<Short>()("Short", { free: Schema.Int }) {}
export class NoHold extends Schema.TaggedError<NoHold>()("NoHold", { id: Schema.Int }) {}
export class Broken extends Schema.TaggedError<Broken>()("Broken", { rule: Schema.String }) {}
export const Inventory = Program.make("inventory", {
  inputs: RpcGroup.make(
    Rpc.make("receive", {
      payload: { item: Schema.String, qty: Schema.Int },
      success: Schema.Int,
    }),
    Rpc.make("reserve", {
      payload: { item: Schema.String, qty: Schema.Int },
      success: Schema.Int,
      error: Short,
    }),
    Rpc.make("release", { payload: { id: Schema.Int }, success: Schema.Int, error: NoHold }),
    Rpc.make("ship", {
      payload: { id: Schema.Int },
      success: Schema.Int,
      error: Schema.Union([NoHold, Broken]),
    }),
  ),
  reads: RpcGroup.make(
    Rpc.make("stock", {
      payload: { item: Schema.String },
      success: Schema.Struct({ on: Schema.Int, held: Schema.Int, free: Schema.Int }),
    }),
    Rpc.make("low", { success: Schema.Array(Schema.String) }),
    Rpc.make("holds", { success: Schema.Array(Hold) }),
  ),
  events: { expired: Schema.Struct({ id: Schema.Int }) },
});

// ---- Inventory: the code ----
/** A test holds the timer here, and sets `oversell` to make `ship` take twice what was held. */
export const timer: { hold: Promise<void> | undefined; oversell: boolean } = {
  hold: undefined,
  oversell: false,
};
const LOW = 3;
export const InventoryLive = Inventory.toLayer(
  Effect.gen(function* () {
    const counts = yield* State.make("counts", {
      schema: Schema.Record(Schema.String, Count),
      defaultValue: () => ({}),
    });
    const holds = yield* State.make("holds", {
      schema: Schema.Array(Hold),
      defaultValue: () => [],
    });
    const ids = yield* Sequence.make("hold-ids");
    /** Ends a hold that is still held, and gives back what it held. */
    const end = (id: number, status: "shipped" | "released" | "expired", take: number) =>
      Effect.gen(function* () {
        const hold = (yield* State.get(holds)).find((each) => each.id === id);
        if (hold === undefined || hold.status !== "held") return undefined;
        yield* State.update(holds, (all) =>
          all.map((each) => (each.id === id ? { ...each, status } : each)),
        );
        yield* State.update(counts, (all) => {
          const was = all[hold.item] ?? { on: 0, held: 0 };
          return {
            ...all,
            [hold.item]: { on: was.on - take * hold.qty, held: was.held - hold.qty },
          };
        });
        return hold;
      });
    const expire = yield* Command.make("expire", {
      payload: { id: Schema.Int },
      success: Schema.Struct({}),
      run: () =>
        Effect.as(
          Effect.promise(() => timer.hold ?? Promise.resolve()),
          {},
        ),
      onSuccess: (_, { id }) =>
        Effect.flatMap(end(id, "expired", 0), (hold) =>
          hold === undefined ? Effect.void : Inventory.emit("expired", { id }),
        ),
    });
    return {
      reads: {
        stock: ({ item }) =>
          Effect.map(State.get(counts), (all) => {
            const { held, on } = all[item] ?? { on: 0, held: 0 };
            return { on, held, free: on - held };
          }),
        low: () =>
          Effect.map(State.get(counts), (all) =>
            Object.entries(all)
              .filter(([, { held, on }]) => on - held < LOW)
              .map(([item]) => item)
              .toSorted(),
          ),
        holds: () => State.get(holds),
      },
      inputs: {
        receive: Effect.fnUntraced(function* ({ item, qty }) {
          const was = (yield* State.get(counts))[item] ?? { on: 0, held: 0 };
          yield* State.update(counts, (all) => ({ ...all, [item]: { ...was, on: was.on + qty } }));
          return was.on + qty;
        }),
        reserve: Effect.fnUntraced(function* ({ item, qty }) {
          const was = (yield* State.get(counts))[item] ?? { on: 0, held: 0 };
          if (was.on - was.held < qty) return yield* new Short({ free: was.on - was.held });
          const id = yield* ids.next;
          yield* State.update(counts, (all) => ({
            ...all,
            [item]: { ...was, held: was.held + qty },
          }));
          yield* State.update(holds, (all) => [...all, { id, item, qty, status: "held" as const }]);
          yield* Command.request(expire, { id });
          return id;
        }),
        release: Effect.fnUntraced(function* ({ id }) {
          const hold = yield* end(id, "released", 0);
          if (hold === undefined) return yield* new NoHold({ id });
          return hold.qty;
        }),
        ship: Effect.fnUntraced(function* ({ id }) {
          const hold = yield* end(id, "shipped", timer.oversell ? 2 : 1);
          if (hold === undefined) return yield* new NoHold({ id });
          // The rule over the step: a failure drops everything the step wrote.
          const now = (yield* State.get(counts))[hold.item]!;
          if (now.on < 0 || now.held < 0)
            return yield* new Broken({ rule: `${hold.item} went below zero: ${now.on}` });
          return now.on;
        }),
      },
    };
  }),
);

// ---- Room: the contract ----
const Message = Schema.Struct({ id: Schema.Int, who: Schema.String, text: Schema.String });
/** The held button for "take back my last message". The Undo library has no sender, so this is by hand. */
const Mine = Schema.Union([
  Schema.TaggedStruct("Empty", {}),
  Schema.TaggedStruct("Ready", { id: Schema.Int }),
]);
export class NotMember extends Schema.TaggedError<NotMember>()("NotMember", {
  who: Schema.String,
}) {}
export const Room = Program.make("room", {
  inputs: RpcGroup.make(
    Rpc.make("join", { payload: { who: Schema.String }, success: Schema.Array(Schema.String) }),
    Rpc.make("leave", {
      payload: { who: Schema.String },
      success: Schema.Array(Schema.String),
      error: NotMember,
    }),
    Rpc.make("say", {
      payload: { who: Schema.String, text: Schema.String },
      success: Message,
      error: NotMember,
    }),
    Rpc.make("unsay", {
      payload: { who: Schema.String, id: Schema.Int },
      success: Schema.Literals(["undone", "changed"]),
      error: NotMember,
    }),
  ),
  reads: RpcGroup.make(
    Rpc.make("last", { payload: { n: Schema.Int }, success: Schema.Array(Message) }),
    Rpc.make("search", { payload: { word: Schema.String }, success: Schema.Array(Schema.Int) }),
    Rpc.make("myLast", { payload: { who: Schema.String }, success: Mine }),
    Rpc.make("members", { success: Schema.Array(Schema.String) }),
  ),
  events: { said: Schema.Struct({ id: Schema.Int, who: Schema.String }) },
});

// ---- Room: the code ----
export const RoomLive = Room.toLayer(
  Effect.gen(function* () {
    const members = yield* State.make("members", {
      schema: Schema.Array(Schema.String),
      defaultValue: () => [],
    });
    const messages = yield* State.make("messages", {
      schema: Schema.Array(Message),
      defaultValue: () => [],
    });
    const ids = yield* Sequence.make("message-ids");
    /** Fails unless `who` is a member. `who` comes from the payload: a handler sees no sender. */
    const member = (who: string) =>
      Effect.flatMap(State.get(members), (all) =>
        all.includes(who) ? Effect.void : Effect.fail(new NotMember({ who })),
      );
    const lastOf = (who: string) =>
      Effect.map(State.get(messages), (all) => all.findLast((each) => each.who === who));
    return {
      reads: {
        last: ({ n }) => Effect.map(State.get(messages), (all) => (n <= 0 ? [] : all.slice(-n))),
        search: ({ word }) =>
          Effect.map(State.get(messages), (all) =>
            all
              .filter((each) => each.text.toLowerCase().split(/\W+/).includes(word.toLowerCase()))
              .map((each) => each.id),
          ),
        myLast: ({ who }) =>
          Effect.map(lastOf(who), (mine) =>
            mine === undefined
              ? { _tag: "Empty" as const }
              : { _tag: "Ready" as const, id: mine.id },
          ),
        members: () => State.get(members),
      },
      inputs: {
        join: Effect.fnUntraced(function* ({ who }) {
          yield* State.update(members, (all) => (all.includes(who) ? all : [...all, who]));
          return yield* State.get(members);
        }),
        leave: Effect.fnUntraced(function* ({ who }) {
          yield* member(who);
          yield* State.update(members, (all) => all.filter((each) => each !== who));
          return yield* State.get(members);
        }),
        say: Effect.fnUntraced(function* ({ text, who }) {
          yield* member(who);
          const message = { id: yield* ids.next, who, text };
          yield* State.update(messages, (all) => [...all, message]);
          yield* Room.emit("said", { id: message.id, who });
          return message;
        }),
        unsay: Effect.fnUntraced(function* ({ id, who }) {
          yield* member(who);
          // The held button: it works only while `id` is still the last message `who` said.
          if ((yield* lastOf(who))?.id !== id) return "changed" as const;
          yield* State.update(messages, (all) => all.filter((each) => each.id !== id));
          return "undone" as const;
        }),
      },
    };
  }),
);
