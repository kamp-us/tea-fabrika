/** What a long life costs to open. From `lab/`: `node --no-warnings redteam/record/real/year.ts 300000`. */
import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Effect, Layer, Schema, Stream } from "effect";
import { SqlClient } from "effect/sql";
import { Connection, Process, Program } from "../../../candidates/record/program/index.ts";
import { State } from "../../../candidates/record/state/index.ts";
import * as StoreSql from "../../../candidates/record/store-sql/StoreSql.ts";

const count = Number(process.argv[2] ?? 100_000);
const file = join(mkdtempSync(join(tmpdir(), "record-year-")), "y.db");
class A extends Schema.TaggedClass<A>()("a", { n: Schema.Int }) {}
class B extends Schema.TaggedClass<B>()("b", { n: Schema.Int }) {}
const n = { n: Schema.Int };
const last = State.make("last", { schema: Schema.Int });
const from = Program.implement(Program.make("from", { inputs: { say: n }, events: [A, B] }), { uses: [last], handlers: { say: ({ n }) => Effect.as(State.set(last, n), new A({ n })) } });
const to = Program.implement(Program.make("to", { inputs: { one: n, two: n } }), { uses: [], handlers: { one: () => Effect.succeed([]), two: () => Effect.succeed([]) } });
const timed = <A, E, R>(what: string, effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const start = performance.now();
    const value = yield* effect;
    console.log(`${what}: ${Math.round(performance.now() - start)} ms`);
    return value;
  });
const open = Process.make(from, { id: "from" });
const main = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* timed(`${count} steps`, Effect.scoped(Effect.flatMap(open, (p) => Effect.forEach(Array.from({ length: count }), (_, n) => p.send("say", { n }, { id: `${n}` }), { discard: true }))));
  console.log(`file: ${(statSync(file).size / 1e6).toFixed(0)} MB`);
  yield* timed("open with the snapshot", Effect.scoped(open));
  yield* timed("a repeat of the first message", Effect.scoped(Effect.flatMap(open, (p) => p.send("say", { n: 0 }, { id: "0" }))));
  yield* timed("a wire with one silent route, made again: read all, deliver one (its receiver heard `a` up to the end)", Effect.scoped(Effect.gen(function* () {
    const p = yield* open, r = yield* Process.make(to, { id: "to" });
    yield* r.deliver("one", { _tag: "a", n: 0 }, { process: "from", born: p.journal.born()!, wires: [["a", "one"]], seq: count, index: 0 });
    const wire = yield* Connection.make(p, r, { a: "one", b: "two" });
    while ((yield* wire.behind) > 0) yield* Effect.sleep(5);
  })));
  yield* timed("read every event", Effect.scoped(Effect.flatMap(open, (p) => Stream.runDrain(p.events()))));
  yield* sql`DELETE FROM kalfa_snapshot`;
  yield* timed("open with no snapshot", Effect.scoped(open));
});
Effect.runPromise(Effect.scoped(Effect.provide(main, StoreSql.layer.pipe(Layer.provideMerge(SqliteClient.layer({ filename: file }))))));
