// A real process, to be killed by a real signal. It saves big notes until it dies and prints each save that was answered.
// Usage: node torn-child.ts <file|sqlite> <dir> save|count
import { mkdirSync, writeSync } from "node:fs";
import { join } from "node:path";
import { NodeServices } from "@effect/platform-node";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Effect, Layer } from "effect";
import { KeyValueStore } from "effect/persistence";
import * as Kalfa from "../../contenders/atom/kernel.ts";
import { Notes, notes } from "../../contenders/atom/programs/notes.ts";

const [kind, dir, what] = process.argv.slice(2) as [string, string, string];
mkdirSync(dir, { recursive: true });
const store =
  kind === "file"
    ? KeyValueStore.layerFileSystem(dir).pipe(Layer.provide(NodeServices.layer))
    : KeyValueStore.layerSql().pipe(Layer.provide(SqliteClient.layer({ filename: join(dir, "kv.db") })), Layer.orDie);

const main = Effect.gen(function* () {
  const p = yield* Kalfa.open(Notes, "a");
  writeSync(1, `held ${p.get(notes).length}\n`);
  if (what === "count") return;
  const text = "x".repeat(4_000_000);
  while (true) {
    yield* p.send("save", { text });
    writeSync(1, `answered ${p.get(notes).length}\n`);
  }
}).pipe(Effect.scoped, Effect.provide(store));

Effect.runPromise(main as Effect.Effect<void>).then(
  () => process.exit(0),
  (error) => {
    writeSync(1, `died ${String(error).split("\n")[0]}\n`);
    process.exit(1);
  },
);
