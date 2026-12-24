/** One operating system process of a small world on one SQLite file. A test starts it, and ends it with SIGKILL. */
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Effect, Layer, Schema } from "effect";
import * as Sequence from "../../lib/Sequence.ts";
import { Command, Connection, Process, Program } from "../../program/index.ts";
import { State } from "../../state/index.ts";
import * as StoreSql from "../../store-sql/StoreSql.ts";

export class Ordered extends Schema.TaggedClass<Ordered>()("ordered", { id: Schema.Int, item: Schema.String }) {}
export class Paid extends Schema.TaggedClass<Paid>()("paid", { id: Schema.Int }) {}
const Shop = Program.make("shop", { inputs: { order: { item: Schema.String } }, events: [Ordered, Paid] });
const ids = Sequence.make("orders");
export const orders = State.family("orders", { key: Schema.Int, schema: Schema.Struct({ item: Schema.String, paid: Schema.Int }) });

/** The bank writes down each request it gets. */
const pay = (bank: string) =>
  Command.make("pay", {
    payload: { id: Schema.Int },
    success: Schema.String,
    run: ({ id }, request) => Effect.andThen(Effect.sync(() => appendFileSync(bank, `${id} ${request.id}\n`)), Effect.as(Effect.sleep(1), request.id)),
    onSuccess: Effect.fnUntraced(function* (_, { id }) {
      yield* State.update(orders(id), (order) => order && { ...order, paid: order.paid + 1 });
      return new Paid({ id });
    }),
  });
export const ShopImpl = (bank: string) => {
  const payment = pay(bank);
  return Program.implement(Shop, {
    uses: [ids, orders, payment],
    handlers: {
      order: Effect.fnUntraced(function* ({ item }) {
        const id = yield* Sequence.next(ids);
        yield* State.set(orders(id), { item, paid: 0 });
        yield* Command.request(payment, { id });
        return new Ordered({ id, item });
      }),
    },
  });
};
const Desk = Program.make("desk", { inputs: { ordered: { id: Schema.Int }, paid: { id: Schema.Int } } });
export const heard = State.make("heard", { schema: Schema.Array(Schema.String), defaultValue: () => [] });
export const DeskImpl = Program.implement(Desk, {
  uses: [heard],
  handlers: {
    ordered: ({ id }) => Effect.as(State.update(heard, (all) => [...all, `ordered ${id}`]), []),
    paid: ({ id }) => Effect.as(State.update(heard, (all) => [...all, `paid ${id}`]), []),
  },
});

export const open = (dir: string) =>
  Effect.gen(function* () {
    const settings = { snapshotEvery: 25, remember: 50, poll: "20 millis" } as const;
    const shop = yield* Process.make(ShopImpl(join(dir, "bank.log")), { id: "shop", ...settings });
    const desk = yield* Process.make(DeskImpl, { id: "desk", ...settings });
    const wire = yield* Connection.make(shop, desk, { ordered: "ordered", paid: "paid" });
    return { shop, desk, wire };
  });
export const storage = (dir: string) => StoreSql.layer.pipe(Layer.provide(SqliteClient.layer({ filename: join(dir, "world.db") })));

/** `node world.ts <dir> <from> <to>`: sends the orders one after the other, and prints each one that was answered. */
if (process.argv[1] === import.meta.filename) {
  const [dir, from, to] = [process.argv[2]!, Number(process.argv[3]), Number(process.argv[4])];
  const main = Effect.gen(function* () {
    const { shop } = yield* open(dir);
    for (let n = from; n <= to; n++) {
      yield* shop.send("order", { item: `item ${n}` }, { id: `m${n}` });
      process.stdout.write(`${n}\n`);
    }
    process.stdout.write("done\n");
    yield* Effect.never;
  });
  Effect.runPromise(Effect.scoped(Effect.provide(main, storage(dir)))).catch((error) => {
    process.stderr.write(`${error}\n`);
    process.exit(1);
  });
}
