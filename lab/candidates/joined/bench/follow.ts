/**
 * What a listener costs: a shelf that says what changed, with a follower that asked for the whole once. Run from `lab/`:
 *
 *   node candidates/joined/bench/follow.ts <books>
 */
import { mkdtempSync, rmSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { Effect, Layer, Schema } from "effect"
import { Follower, FollowerLayer, Shelf, ShelfLayer, Whole } from "../examples/Shelf.ts"
import { Connection, Process } from "../kalfa/index.ts"
import * as Disk from "../test/disk.ts"

const books = Number(process.argv[2] ?? 200)
const dir = mkdtempSync(join(tmpdir(), "follow-"))
const file = join(dir, "ledger.db")
const disk = Disk.open(file)
await Effect.runPromise(Effect.gen(function*() {
  const shelf = yield* Process.make(Shelf, { id: "shelf" })
  const put = (i: number) => shelf.send("put", { id: String(i), title: `a book with a title of a usual length, number ${i}` })
  for (let i = 0; i < books / 2; i++) yield* put(i)
  const whole = Layer.succeed(Whole, (id: string) => Effect.orDie(shelf.send("all", {}, { id })) as Effect.Effect<any>)
  const follower = yield* Process.make(Follower, { id: "follower" }).pipe(Effect.provide(Layer.provide(FollowerLayer, whole)))
  yield* Connection.make("feed", { from: shelf, event: "now", to: follower, input: "heard" })
  for (let i = books / 2; i < books; i++) yield* put(i)
  while (Object.keys((yield* follower.view("all")) as Schema.JsonObject).length < books) yield* Effect.sleep("5 millis")
}).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(ShelfLayer, disk.layer))) as Effect.Effect<void>)
disk.kill()
const db = new DatabaseSync(file)
db.exec("PRAGMA wal_checkpoint(TRUNCATE)")
const by = db.prepare("SELECT stream, count(*) AS entries, sum(length(body)) AS bytes FROM ledger_entries GROUP BY stream").all()
db.close()
console.log(JSON.stringify({ books, file_mb: statSync(file).size / 1e6, by }))
rmSync(dir, { recursive: true, force: true })
