/** One real process: saves, archives, undoes and redoes on one SQLite file, and prints the id of each confirmed step. */
import { writeSync } from "node:fs";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Effect, Layer } from "effect";
import { Process } from "../../../candidates/record/program/index.ts";
import { NotesImpl } from "../../../candidates/record/programs/Notes.ts";
import * as StoreSql from "../../../candidates/record/store-sql/StoreSql.ts";

const [, , file, life] = process.argv;
const main = Effect.gen(function* () {
  const notes = yield* Process.make(NotesImpl, { id: "notes", snapshotEvery: 3, remember: 40 });
  writeSync(1, "open\n");
  for (let n = 0; ; n++) {
    const id = `${life}-${n}`;
    const dice = (Number(life) * 31 + n * 17) % 10;
    if (dice < 5) yield* notes.send("save", { text: id }, { id });
    else if (dice < 6) yield* notes.send("archive", { id: (n * 7) % 40 }, { id });
    else yield* notes.send(dice < 9 ? "undo" : "redo", {}, { id });
    writeSync(1, `${id}\n`);
  }
});
Effect.runPromise(Effect.scoped(Effect.provide(main, StoreSql.layer.pipe(Layer.provide(SqliteClient.layer({ filename: file! }))))));
