/**
 * A real process on a real SQLite file. It sends `save` number `from` to `to - 1`, each under its own message id,
 * and prints a line when the store has it. The parent kills it with SIGKILL at a random moment and starts it again.
 */
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Effect, Layer } from "effect";
import { layerSql } from "effect/persistence/KeyValueStore";
import { Cell, Process } from "../../kernel/index.ts";
import { ids, Notes, notes } from "../../programs/Notes.ts";

const [file, mode, from, to] = process.argv.slice(2);
const store = layerSql().pipe(Layer.provide(SqliteClient.layer({ filename: file! })));

const main = Effect.gen(function* () {
  const notesProcess = yield* Process.open(Notes, "n");
  if (mode === "look") {
    const state = yield* notesProcess.transact(Effect.all({ notes: Cell.get(notes), next: Cell.get(ids.cell) }));
    const events = (yield* notesProcess.events).map((event: any) => event.note.text);
    console.log(JSON.stringify({ texts: state.notes.map((note) => note.text), ids: state.notes.map((note) => note.id), next: state.next, events }));
    return;
  }
  for (let i = Number(from); i < Number(to); i++) {
    yield* notesProcess.send("save", { text: `t${i}` }, { id: `m${i}` });
    console.log(`ack ${i}`);
  }
});

Effect.runPromise(Effect.scoped(main).pipe(Effect.provide(store))).catch((error) => {
  console.error(error);
  process.exit(1);
});
