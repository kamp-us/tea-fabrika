/** The three programs, connected, on a SQLite file. Run it twice from `lab/`: `node --no-warnings candidates/record/programs/main.ts tea`. */
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Console, Effect, Layer, Stream } from "effect";
import { Connection, Process } from "../program/index.ts";
import * as StoreSql from "../store-sql/StoreSql.ts";
import { BriefImpl } from "./Brief.ts";
import { NotesImpl } from "./Notes.ts";
import { Change, WatchImpl, Worktree } from "./Watch.ts";

const main = Effect.gen(function* () {
  const notes = yield* Process.make(NotesImpl, { id: "notes" });
  const watch = yield* Process.make(WatchImpl({ folder: "src", every: "1 second" }), { id: "watch" });
  const brief = yield* Process.make(BriefImpl, { id: "brief" });
  yield* Connection.make(notes, brief, { found: "heard" });
  yield* Connection.make(watch, brief, { changed: "changed" });

  const [saved] = yield* notes.send("save", { text: process.argv[2] ?? "look at src/a.ts" });
  yield* Console.log(saved);
  yield* Console.log(yield* notes.send("find", { text: "" }));
  yield* Console.log(yield* watch.ask("scan", {}));
  yield* Effect.sleep("100 millis");
  yield* Console.log(yield* Stream.runCollect(brief.events()));
});

const worktree = Layer.succeed(Worktree, Worktree.of({ changes: () => Effect.succeed([new Change({ path: "src/a.ts", change: "modified" })]) }));
const storage = StoreSql.layer.pipe(Layer.provide(SqliteClient.layer({ filename: process.env["KALFA_DB"] ?? "/tmp/kalfa-record.db" })));
Effect.runPromise(Effect.scoped(Effect.provide(main, [worktree, storage])));
