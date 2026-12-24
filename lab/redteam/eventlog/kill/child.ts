/**
 * One copy of Notes in a process of its own. It sends save, undo and redo under fixed ids and prints each id once its
 * step is confirmed. A `Stale` copy is thrown away and started again from the log, which is what a host would do.
 * `node child.ts <file> <process> <first> <last> <prefix>`
 */
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Effect, Layer } from "effect";
import { writeSync } from "node:fs";

import { layerSql } from "../../../contenders/eventlog/journals.ts";
import { spawn } from "../../../contenders/eventlog/kernel.ts";
import { Notes } from "../../../contenders/eventlog/programs/notes.ts";

const [file = "", id = "", first = "0", last = "0", prefix = "m"] = process.argv.slice(2);
await Effect.runPromise(
  Effect.gen(function* () {
    let notes = yield* spawn(Notes, id);
    let stale = 0;
    for (let i = Number(first); i < Number(last); ) {
      const inputId = `${prefix}${i}`;
      const send =
        i % 7 === 5 ? notes.send("undo", {}, inputId) : i % 7 === 6 ? notes.send("redo", {}, inputId) : notes.send("save", { text: inputId }, inputId);
      const done = yield* send.pipe(
        Effect.as(true),
        Effect.catchTag("Stale", () => Effect.succeed(false)),
      );
      if (done) {
        writeSync(1, `${inputId}\n`); // synchronous, so an id on the pipe was really confirmed
        i++;
      } else {
        stale++;
        notes = yield* spawn(Notes, id);
      }
      yield* Effect.yieldNow;
    }
    writeSync(1, `stale ${stale}\n`);
  }).pipe(Effect.provide(layerSql.pipe(Layer.provide(SqliteClient.layer({ filename: file }))))),
);
