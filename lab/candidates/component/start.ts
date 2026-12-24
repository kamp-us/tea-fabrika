/** Notes with four libraries, on a SQLite file. Run it twice: `node --no-warnings candidates/component/start.ts notes.db` */
import { SqliteClient } from "@effect/sql-sqlite-node"
import { Effect, Layer } from "effect"
import { Journal, Process } from "./kalfa/index.ts"
import * as Audit from "./lib/Audit.ts"
import * as RateLimit from "./lib/RateLimit.ts"
import * as Undo from "./lib/Undo.ts"
import { Message, Plain } from "./programs/Notes.ts"

const Notes = Audit.of(RateLimit.of(Undo.of(Plain), "save", { max: 3, per: "1 minute" }))

const main = Effect.gen(function*() {
  const notes = yield* Process.make(Notes, { id: "my-notes" })
  console.log(yield* notes.send(Message.save({ text: "buy tea" })))
  console.log(yield* notes.send(Undo.Message.undo()))
  console.log(yield* notes.send(Message.find({ text: "" })))
  console.log((yield* notes.model).ids)
})
const journal = Journal.layerSql.pipe(Layer.provide(SqliteClient.layer({ filename: process.argv[2] ?? ":memory:" })))
await Effect.runPromise(main.pipe(Effect.scoped, Effect.provide(journal)))
