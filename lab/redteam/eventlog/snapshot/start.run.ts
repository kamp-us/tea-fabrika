/**
 * What a snapshot buys at a million commits. `cd lab && node --expose-gc redteam/eventlog/snapshot/start.run.ts churn 1000000`
 * The first life folds the log and stores a snapshot. The second starts from it, in the same Node process.
 */
import { Effect } from "effect";

import { disk, layerDisk } from "../../../contenders/eventlog/journals.ts";
import { active, noteIds, undo } from "../../../contenders/eventlog/programs/notes.ts";
import { read } from "../../../contenders/eventlog/kernel.ts";
import { spawn } from "./spawn.ts";

const shape = process.argv[2] ?? "churn";
const n = Number(process.argv[3] ?? 1_000_000);
const kept = [active, noteIds.last, undo.stack].map((fold) => ({ fold, version: 1 }));
const d = disk();
let given = 0;
const lines: Array<string> = [];
for (let seq = 0; seq < n; seq++) {
  const events =
    shape === "keep" || seq % 2 === 0
      ? [{ name: "sequence/noteIds/took", payload: { n: ++given } }, { name: "notes/saved", payload: { id: `n${given}`, text: `check src/file-${given}.ts` } }]
      : [{ name: "notes/archived", payload: { id: `n${given}` } }];
  lines.push(JSON.stringify({ seq, at: seq, input: `client-7/message-${seq}`, events }));
}
d.lines.set("n", lines);
const views = Effect.all([read(active), read(noteIds.last), read(undo.stack)]);
const life = (stored?: string) =>
  Effect.gen(function* () {
    globalThis.gc?.();
    const heap = process.memoryUsage().heapUsed;
    const t = performance.now();
    const p = yield* spawn("n", kept, stored);
    yield* p.query(views);
    const ms = Math.round(performance.now() - t);
    globalThis.gc?.();
    console.log(`${shape} ${n}: ${stored === undefined ? "from the log" : "from a snapshot"} ${ms} ms, heap ${Math.round((process.memoryUsage().heapUsed - heap) / 1e6)} MB`);
    return yield* p.snapshot;
  }).pipe(Effect.provide(layerDisk(d)));
const stored = await Effect.runPromise(life());
const parts = JSON.parse(stored);
console.log(`snapshot ${(stored.length / 1e6).toFixed(1)} MB, of which spent input ids ${(JSON.stringify(parts.seen).length / 1e6).toFixed(1)} MB and states ${(JSON.stringify(parts.folds).length / 1e6).toFixed(3)} MB`);
await Effect.runPromise(life(stored));
