/**
 * One life of a small world, as a real node process over a SQLite file: Notes connected to Brief. It sends the inputs
 * `m0`, `m1`, ... in order from the first one it has no receipt for, writes a receipt after each, and is killed from
 * outside with SIGKILL. `WAIT_FOR=a,b` holds it until both are up. `KERNEL=fixed` runs the patched kernel.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Effect, Layer, Schema } from "effect";

const kalfa = process.env["KERNEL"] === "fixed" ? "../fixed/kalfa" : "../../../contenders/ideal/kalfa";
const { Process, Program, State } = (await import(`${kalfa}/index.ts`)) as typeof import("../../../contenders/ideal/kalfa/index.ts");
const JournalSql = (await import(`${kalfa}/JournalSql.ts`)) as typeof import("../../../contenders/ideal/kalfa/JournalSql.ts");

const [dir = "", total = "0", name = "a"] = process.argv.slice(2);
const receipts = join(dir, `receipts-${name}`);
const done = existsSync(receipts) ? readFileSync(receipts, "utf8").split("\n").length - 1 : 0;

class Saved extends Schema.TaggedClass<Saved>()("saved", { id: Schema.Int, text: Schema.String }) {}
const Text = Schema.Struct({ text: Schema.String });
const notes = State.make("notes", { schema: Schema.Array(Schema.Struct({ id: Schema.Int, text: Schema.String })), initial: [] });
const next = State.make("next", { schema: Schema.Int, initial: 1 });
const heard = State.make("heard", { schema: Schema.Array(Schema.String), initial: [] });
const Notes = Program.make("notes", {
  save: Program.input({ payload: Text, says: [Saved] }, function* ({ text }) {
    const id = yield* State.modify(next, (n) => [n, n + 1] as const);
    yield* State.update(notes, (all) => [...all, { id, text }]);
    return new Saved({ id, text });
  }),
});
const Brief = Program.make("brief", {
  take: Program.input({ payload: Saved, says: [] }, function* ({ text }) {
    yield* State.update(heard, (all) => [...all, text]);
  }),
});

await Effect.runPromise(
  Effect.gen(function* () {
    const sender = yield* Process.make(Notes, { id: "notes" });
    const receiver = yield* Process.make(Brief, { id: "brief" });
    yield* Process.connect(sender, receiver, { saved: "take" });
    console.log("up");
    // Two copies that must run at once wait here for each other.
    const wait = process.env["WAIT_FOR"]?.split(",") ?? [];
    writeFileSync(join(dir, `up-${name}`), "");
    while (!wait.every((other) => existsSync(join(dir, `up-${other}`)))) yield* Effect.sleep("2 millis");
    for (let n = done; n < Number(total); n++) {
      // A sender that gets a storage error sends the same message again, as it should.
      yield* sender.send.save({ text: `${name}${n}` }, { id: `${name}${n}` }).pipe(Effect.retry({ times: 200 }));
      appendFileSync(receipts, `${n}\n`);
    }
    yield* Effect.sleep("600 millis");
    const held = yield* sender.query(State.get(notes));
    const got = yield* receiver.query(State.get(heard));
    console.log(JSON.stringify({ notes: held, heard: got }));
  }).pipe(
    Effect.scoped,
    Effect.provide(JournalSql.layer.pipe(Layer.provide(SqliteClient.layer({ filename: join(dir, "j.db") })))),
  ) as Effect.Effect<void>,
);
