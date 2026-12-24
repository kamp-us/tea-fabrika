/**
 * Three costs the builder did not measure. `cd lab && node redteam/eventlog/size/more.run.ts`
 * 1. A state per key made inside a step (the builder's T8 way). 2. A connection after a restart, which starts from 0.
 * 3. The same 2,000 steps on the builder's table and on upstream's EventJournal.
 */
import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SqliteClient } from "@effect/sql-sqlite-node";
import { Effect, Layer, Schema } from "effect";

import { disk, layerDisk, layerSql } from "../../../contenders/eventlog/journals.ts";
import { connect, emit, event, program, spawn, step } from "../../../contenders/eventlog/kernel.ts";
import * as Sequence from "../../../contenders/eventlog/lib/sequence.ts";
import { Notes } from "../../../contenders/eventlog/programs/notes.ts";
import { layerEventJournal } from "../upstream/event-journal.ts";

const since = (t: number) => Math.round(performance.now() - t);
const Ping = event("a/ping", Schema.Struct({ n: Schema.Number }));
const Pong = event("b/pong", Schema.Struct({ n: Schema.Number }));

for (const n of [10_000, 100_000]) {
  const d = disk();
  d.lines.set("a", Array.from({ length: n }, (_, seq) => JSON.stringify({ seq, at: seq, events: [{ name: "a/ping", payload: { n: seq } }] })));
  await Effect.runPromise(
    Effect.gen(function* () {
      const a = yield* spawn(program("a", {}), "a");
      let t = performance.now();
      for (let i = 0; i < 20; i++) yield* a.transact(Effect.asVoid(Sequence.make("path:a.md").next));
      const perKey = since(t) / 20;
      const kept = Sequence.make("path:a.md");
      yield* a.transact(Effect.asVoid(kept.next));
      t = performance.now();
      for (let i = 0; i < 20; i++) yield* a.transact(Effect.asVoid(kept.next));
      const perKept = since(t) / 20;
      const wire = Effect.gen(function* () {
        const b = yield* spawn(program("b", { take: step(Ping.schema, (p) => emit(Pong(p))) }), "b");
        const { pump } = connect({ from: "a", event: Ping, to: b, input: "take" });
        const t = performance.now();
        yield* pump;
        return since(t);
      });
      yield* wire;
      console.log(`${n} commits: a step with a state made inside it ${perKey} ms, the same state made outside ${perKept} ms; first pump after a restart, with nothing new to deliver: ${yield* wire} ms`);
    }).pipe(Effect.provide(layerDisk(d))),
  );
}

for (const [name, layer] of [["own table", layerSql], ["EventJournal", layerEventJournal]] as const) {
  const file = join(mkdtempSync(join(tmpdir(), "more-")), "j.sqlite");
  const sql = SqliteClient.layer({ filename: file });
  await Effect.runPromise(
    Effect.gen(function* () {
      const notes = yield* spawn(Notes, "n");
      let t = performance.now();
      for (let i = 0; i < 2_000; i++) yield* notes.send("save", { text: `note ${i}` }, `m${i}`);
      const write = since(t);
      t = performance.now();
      yield* spawn(Notes, "n");
      console.log(`${name}: 2,000 steps ${write} ms, start again ${since(t)} ms, wal+db ${Math.round((statSync(file).size + statSync(`${file}-wal`).size) / 1e3)} kB`);
    }).pipe(Effect.provide(Layer.provide(layer, sql))),
  );
}
