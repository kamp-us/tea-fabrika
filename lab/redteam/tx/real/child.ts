/**
 * One real process of Notes. `node child.ts <store> <path> save <prefix> <from> <to>` saves notes one after another and
 * prints `ack <n>` when each step is confirmed. `look` prints what a fresh start finds.
 * `<store>` is `sqlite` or `files`: both are upstream's own `KeyValueStore` layers.
 */
import { NodeServices } from "@effect/platform-node";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Effect, Layer } from "effect";
import { layerFileSystem, layerSql } from "effect/persistence/KeyValueStore";
import { Cell, Process } from "../../../contenders/tx/kernel/index.ts";
import { Notes, notes } from "../../../contenders/tx/programs/Notes.ts";

const [kind, path, mode, prefix, from, to] = process.argv.slice(2);
const store =
  kind === "sqlite"
    ? layerSql().pipe(Layer.provide(SqliteClient.layer({ filename: path! })))
    : layerFileSystem(path!).pipe(Layer.provide(NodeServices.layer));

const main = Effect.gen(function* () {
  const opened = yield* Process.open(Notes, "n");
  if (mode === "look") {
    console.log(JSON.stringify((yield* opened.transact(Cell.get(notes))).map((note) => note.text)));
    return;
  }
  console.log("open");
  for (let i = Number(from); i < Number(to); i++) {
    yield* opened.send("save", { text: `${prefix}${i}` }, { id: `${prefix}${i}` });
    console.log(`ack ${prefix}${i}`);
  }
});

Effect.runPromise(Effect.scoped(main).pipe(Effect.provide(store as Layer.Layer<any>))).catch((error) => {
  console.error(String(error));
  process.exit(1);
});
