// A one-off, not part of the test run: `node contenders/eventlog/probe/big.run.ts` from lab/.
// How far does "fold the whole log at every start" go before a snapshot is needed?
import { Effect, Schema } from "effect";
import { disk, layerDisk } from "../journals.ts";
import { program, read, spawn, step } from "../kernel.ts";
import * as Sequence from "../lib/sequence.ts";

const ids = Sequence.make("big");
const Big = program("big", {
  tick: step(Schema.Struct({}), () => Effect.asVoid(ids.next)),
});
const d = disk();
const n = 500_000;
let t = performance.now();
await Effect.runPromise(
  Effect.gen(function* () {
    const p = yield* spawn(Big, "b");
    for (let i = 0; i < n; i++) yield* p.send("tick", {});
  }).pipe(Effect.provide(layerDisk(d))),
);
const write = performance.now() - t;
const bytes = d.lines.get("b")!.reduce((sum, line) => sum + line.length + 1, 0);
t = performance.now();
await Effect.runPromise(
  Effect.gen(function* () {
    const p = yield* spawn(Big, "b");
    const parse = performance.now() - t;
    t = performance.now();
    yield* p.query(read(ids.last));
    console.log(
      `${n} commits, ${(bytes / 1e6).toFixed(0)} MB, written in ${(write / 1000).toFixed(1)} s. restart: parse ${parse.toFixed(0)} ms, first fold ${(performance.now() - t).toFixed(0)} ms, heap ${(process.memoryUsage().heapUsed / 1e6).toFixed(0)} MB`,
    );
  }).pipe(Effect.provide(layerDisk(d))),
);
