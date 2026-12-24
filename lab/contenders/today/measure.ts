/** Times and sizes on this machine. Run from `lab/`: node contenders/today/measure.ts <plain|undo|stream> <saves> */
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Journal, Program } from "@kalfa/program";
import { Effect, Result, Stream } from "effect";

import * as App from "./host/app.ts";
import * as Disk from "./host/disk.ts";
import * as Plain from "./programs/notes.fab.ts";
import * as WithUndo from "./programs/notes-undo.fab.ts";

if (process.argv[2] === "stream") {
  // The quickest an author can drive a step today: the documented test, a stream over the memory journal.
  const inputs = Array.from({ length: 1000 }, () => ({ _tag: "find", data: { text: "" } }) as const);
  const program = Result.getOrThrow(Program.bind({ declaration: Plain.declaration, implementation: Plain.implementation }));
  const from = performance.now();
  await Effect.runPromise(Stream.fromIterable(inputs).pipe(program(), Stream.runDrain, Effect.provide(Journal.layerMemory)));
  console.log(`1000 steps on a stream with Journal.layerMemory: ${Math.round(performance.now() - from)} ms`);
  process.exit(0);
}
const dir = mkdtempSync(join(tmpdir(), "today-measure-"));
const file = join(dir, "ledger.db");
const open = async (pair: any) => {
  const disk = Disk.open(file);
  const program = App.load(pair);
  const app = await App.open(disk, { programs: [program], start: [{ name: "p", program }] });
  return { app };
};
const ms = (from: number) => Math.round(performance.now() - from);
const mode = process.argv[2];
const pair = mode === "undo" ? WithUndo : Plain;

const t0 = performance.now();
const { app } = await open(pair);
const total = Number(process.argv[3] ?? 500);
console.log(`${mode}, ${total} saves. Open a new ledger and start one process: ${ms(t0)} ms`);
await app.send("p", "warm", { _tag: "find", data: { text: "" } });
await new Promise((resolve) => setTimeout(resolve, 50));
const begun = performance.now();
let last = 0;
for (let i = 0; i < total; i++) {
  const from = performance.now();
  await app.send("p", `s${i}`, { _tag: "save", data: { text: `a note of a usual length, number ${i}` } });
  last = performance.now() - from;
}
console.log(`the saves, one after another: ${ms(begun)} ms, the last one ${last.toFixed(1)} ms, file ${(statSync(file).size / 1e6).toFixed(1)} MB`);
const read = performance.now();
await app.publications("p");
console.log(`read every event with ProcessLedger.publications: ${ms(read)} ms`);
await app.kill();
const again = performance.now();
const next = await open(pair);
console.log(`open again (ProcessLedger.recover): ${ms(again)} ms`);
await next.app.kill();
rmSync(dir, { recursive: true, force: true });
