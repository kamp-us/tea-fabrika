/** Inventory on the rival: counts, reservations that run out by a timer, a rule, and a low-stock library. */
import { Effect, Schema } from "effect";

import * as Machine from "../rival/Machine.ts";
import * as Undo from "../rival/Undo.ts";

const Hold = Schema.Struct({
  id: Schema.Int,
  item: Schema.String,
  count: Schema.Int,
  status: Schema.Literals(["held", "released", "shipped", "expired"]),
});
type Hold = typeof Hold.Type;
export class Short extends Schema.TaggedError<Short>()("Short", { free: Schema.Int }) {}
export class NoHold extends Schema.TaggedError<NoHold>()("NoHold", { id: Schema.Int }) {}
export class BadCount extends Schema.TaggedError<BadCount>()("BadCount", {}) {}
export class Negative extends Schema.TaggedError<Negative>()("Negative", {
  item: Schema.String,
  free: Schema.Int,
}) {}

/** The timer, as a test holds it: a reservation runs out when its entry here is called. */
export const clock: { fire: Map<number, () => void>; runs: Array<number> } = {
  fire: new Map(),
  runs: [],
};
/** A test sets this: `ship` then takes the count twice, as a bug would. */
export const fault = { ships: 1 };

const I = Machine.model({
  items: Schema.Record(Schema.String, Schema.Int),
  holds: Schema.Array(Hold),
  next: Schema.Int,
});
// Typed by hand: the model's type is not given out by `Machine.model`.
type Stock = {
  readonly items: Readonly<Record<string, number>>;
  readonly holds: ReadonlyArray<Hold>;
  readonly next: number;
};
const held = (model: Pick<Stock, "holds">, item: string) =>
  model.holds
    .filter((hold) => hold.item === item && hold.status === "held")
    .reduce((sum, hold) => sum + hold.count, 0);
const free = (model: Pick<Stock, "holds" | "items">, item: string) =>
  (model.items[item] ?? 0) - held(model, item);
/** The rule: no count, and no free count, is ever below zero. A plain function around a handler. */
const neverNegative =
  <P, A, E>(run: (model: Stock, payload: P) => Machine.Next<Stock, A> | Machine.Failed<E>) =>
  (model: Stock, payload: P): Machine.Next<Stock, A> | Machine.Failed<E | Negative> => {
    const next = run(model, payload);
    if (next instanceof Machine.Failed) return next;
    const after = { ...model, ...next.model };
    const bad = Object.keys(after.items).find(
      (item) => (after.items[item] ?? 0) < 0 || free(after, item) < 0,
    );
    return bad === undefined
      ? next
      : Machine.fail(new Negative({ item: bad, free: free(after, bad) }));
  };
const settle = (model: Stock, id: number, status: Hold["status"]) =>
  model.holds.map((hold) => (hold.id === id ? { ...hold, status } : hold));

/** A library of this page: the items whose free count is under `under`, kept by a fold. */
export const lowStock = (key: string, { under }: { readonly under: number }): Machine.Use => ({
  key,
  slice: Schema.Array(Schema.String),
  init: () => [],
  fold: (_, __, after) => {
    const stock = after as unknown as Stock;
    return Object.keys(stock.items)
      .filter((item) => free(stock, item) < under)
      .toSorted();
  },
  outputs: {
    low: {
      schema: Schema.Array(Schema.String),
      read: (model: Machine.Model) => model[key],
    },
  },
});

export const inventory = (over: ReadonlyArray<string> = ["items", "holds"]) =>
  Machine.make("inventory", {
    model: I.fields,
    init: () => ({ items: {}, holds: [], next: 1 }),
    inputs: {
      receive: I.input({
        payload: { item: Schema.String, count: Schema.Int },
        success: Schema.Int,
        error: Schema.Union([BadCount, Negative]),
        run: neverNegative((model, { count, item }: { count: number; item: string }) => {
          if (count <= 0) return Machine.fail(new BadCount());
          const now = (model.items[item] ?? 0) + count;
          return { model: { items: { ...model.items, [item]: now } }, answer: now };
        }),
      }),
      reserve: I.input({
        payload: { item: Schema.String, count: Schema.Int },
        success: Schema.Int,
        error: Schema.Union([Short, BadCount, Negative]),
        run: neverNegative<{ count: number; item: string }, number, Short | BadCount>(
          (model, { count, item }) => {
            if (count <= 0) return Machine.fail(new BadCount());
            if (free(model, item) < count)
              return Machine.fail(new Short({ free: free(model, item) }));
            const id = model.next;
            return {
              model: {
                holds: [...model.holds, { id, item, count, status: "held" as const }],
                next: id + 1,
              },
              answer: id,
              events: [["reserved", { id, item, count }]],
              asks: [["timer", { id }]],
            };
          },
        ),
      }),
      release: I.input({
        payload: { id: Schema.Int },
        success: Schema.Boolean,
        error: Schema.Union([NoHold, Negative]),
        run: neverNegative((model, { id }: { id: number }) =>
          model.holds.some((hold) => hold.id === id && hold.status === "held")
            ? { model: { holds: settle(model, id, "released") }, answer: true }
            : Machine.fail(new NoHold({ id })),
        ),
      }),
      ship: I.input({
        payload: { id: Schema.Int },
        success: Schema.Int,
        error: Schema.Union([NoHold, Negative]),
        run: neverNegative((model, { id }: { id: number }) => {
          const hold = model.holds.find((hold) => hold.id === id && hold.status === "held");
          if (hold === undefined) return Machine.fail(new NoHold({ id }));
          const now = (model.items[hold.item] ?? 0) - hold.count * fault.ships;
          return {
            model: {
              items: { ...model.items, [hold.item]: now },
              holds: settle(model, id, "shipped"),
            },
            answer: now,
            events: [["shipped", { id, item: hold.item, count: hold.count }]],
          };
        }),
      }),
    },
    outputs: {
      stock: I.output(
        Schema.Struct({ count: Schema.Int, held: Schema.Int, free: Schema.Int }),
        (model, item: string) => ({
          count: model.items[item] ?? 0,
          held: held(model, item),
          free: free(model, item),
        }),
      ),
    },
    events: {
      reserved: Schema.Struct({ id: Schema.Int, item: Schema.String, count: Schema.Int }),
      shipped: Schema.Struct({ id: Schema.Int, item: Schema.String, count: Schema.Int }),
      expired: Schema.Struct({ id: Schema.Int }),
    },
    outside: {
      /** The timer: outside work that answers when the time is up. Its answer ends a reservation still held. */
      timer: I.outside({
        payload: { id: Schema.Int },
        success: Schema.Boolean,
        run: ({ id }) =>
          Effect.promise(
            () =>
              new Promise<boolean>((resolve) => {
                clock.runs.push(id);
                clock.fire.set(id, () => resolve(true));
              }),
          ),
        onSuccess: (model, _, { id }) =>
          model.holds.some((hold) => hold.id === id && hold.status === "held")
            ? { model: { holds: settle(model, id, "expired") }, events: [["expired", { id }]] }
            : {},
      }),
    },
    uses: [Undo.use("edits", { over }), lowStock("low", { under: 3 })],
  });
