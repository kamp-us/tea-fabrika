/** `node redteam/service/measure.ts`: what a save costs as history grows, on the memory store and on the file store. */
import { Effect } from "effect";
import * as Fs from "node:fs";

import { Process, Program, Store } from "../../contenders/service/kernel/index.ts";
import { Notes, NotesLive } from "../../contenders/service/programs/notes.ts";
import { Journal, Process as IdealProcess } from "../../contenders/ideal/kalfa/index.ts";
import { Notes as IdealNotes } from "../../contenders/ideal/programs/Notes.ts";
import { life, onFile, temp } from "./kit.ts";

const Plain = Program.implement(Notes, { inputs: NotesLive.inputs }); // the same Notes with no Undo
const bytes = (disk: Store.Disk) => (disk.get("n") ?? []).reduce((sum, line) => sum + line.length + 1, 0);
const row = (name: string, live: typeof NotesLive, saves: number) =>
  Effect.gen(function* () {
    const disk = Store.makeDisk();
    const from = performance.now();
    let lastTen = 0;
    yield* life(disk, Effect.gen(function* () {
      const process = yield* Process.make(live, "n");
      for (let n = 0; n < saves; n++) {
        if (n === saves - 10) lastTen = performance.now();
        yield* process.call("save", { text: `a note of about forty letters, number ${n}` });
      }
    }));
    const ran = performance.now();
    yield* life(disk, Process.make(live, "n"));
    console.log(
      `${name.padEnd(12)} ${String(saves).padStart(5)} saves  log ${(bytes(disk) / 1e6).toFixed(1)} MB  one save now writes ${((disk.get("n")!.at(-1)!.length) / 1e3).toFixed(0)} KB, takes ${((ran - lastTen) / 10).toFixed(1)} ms  all ${((ran - from) / 1e3).toFixed(1)} s  reopen ${(performance.now() - ran).toFixed(0)} ms`,
    );
  });
await Effect.runPromise(
  Effect.gen(function* () {
    for (const saves of [100, 200, 400]) yield* row("with Undo", NotesLive, saves);
    for (const saves of [100, 200, 400, 1000]) yield* row("no Undo", Plain as typeof NotesLive, saves);
    for (const saves of [100, 200, 400]) {
      const kept: Journal.MemoryStore = new Map();
      const from = performance.now();
      yield* Effect.gen(function* () {
        const process = yield* IdealProcess.make(IdealNotes, { id: "n" });
        for (let n = 0; n < saves; n++) yield* process.send.save({ text: `a note of about forty letters, number ${n}` });
      }).pipe(Effect.scoped, Effect.provide(Journal.layerMemory(kept)));
      const size = kept.get("n")!.reduce((sum, line) => sum + line.length + 1, 0);
      console.log(`ideal, with its Undo ${saves} saves  log ${(size / 1e6).toFixed(2)} MB  all ${((performance.now() - from) / 1e3).toFixed(1)} s`);
    }
    const folder = temp();
    const from = performance.now();
    yield* onFile(folder, Effect.gen(function* () {
      const process = yield* Process.make(NotesLive, "n");
      for (let n = 0; n < 100; n++) yield* process.call("save", { text: `a note of about forty letters, number ${n}` });
    }));
    console.log(`file store, with Undo, 100 saves: ${((performance.now() - from) / 1e3).toFixed(1)} s, ${(Fs.statSync(`${folder}/n.jsonl`).size / 1e6).toFixed(1)} MB`);
    Fs.rmSync(folder, { recursive: true });
  }),
);
