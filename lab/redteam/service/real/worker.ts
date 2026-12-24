/** One real OS process over the prototype's file store. `node worker.ts <mode> <folder> <who> <count>` */
import { writeSync } from "node:fs";

import { Effect } from "effect";

import { Process, Store } from "../../../contenders/service/kernel/index.ts";
import { Notes, NotesLive } from "../../../contenders/service/programs/notes.ts";

const [mode, folder, who, count] = process.argv.slice(2) as [string, string, string, string];
/** Written at once, so a kill right after it cannot take it back. */
const tell = (text: string) => Effect.sync(() => void writeSync(1, `${text}\n`));

const body = Effect.gen(function* () {
  // Both workers begin together: they wait for the same wall-clock second.
  yield* tell("ready");
  yield* Effect.promise(() => new Promise((go) => process.stdin.once("data", go)));
  if (mode === "post") {
    for (let n = 0; n < Number(count); n++) {
      yield* Process.post(Notes, "n", "find", { text: `${who}-${n}` }, { id: `${who}-${n}` });
      yield* tell(`ok ${who}-${n}`);
    }
    return;
  }
  const notes = yield* Process.make(NotesLive, "n");
  if (mode === "listen") {
    yield* tell("open");
    yield* Effect.sleep(Number(count));
    for (const event of yield* notes.events) yield* tell(`event ${event.name}`);
    return;
  }
  for (let n = 0; n < Number(count); n++) {
    const [saved] = yield* notes.call("save", { text: `${who}-${n}` }, { id: `${who}-${n}` });
    yield* tell(`ok ${who}-${n} ${(saved as any).payload.id}`);
  }
});
await Effect.runPromise(Effect.scoped(body).pipe(Effect.provide(Store.layerFile(folder)))).then(
  () => process.exit(0),
  (error) => {
    writeSync(1, `failed ${String(error)} ${String(error?.cause ?? "")}\n`);
    process.exit(1);
  },
);
