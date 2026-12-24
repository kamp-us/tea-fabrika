/**
 * The same long life, folded. `node --no-warnings --expose-gc redteam/ideal/growth/snapshot.ts <steps> <ids 0|1>`,
 * after `bench.ts life <steps>`. The patched kernel, 100 steps kept.
 */
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Schema } from "effect";
import { Journal, Process, Program, State } from "../fixed/kalfa/index.ts";
import * as Undo from "../fixed/lib/Undo.ts";
import { Note } from "../../../contenders/ideal/programs/Notes.ts";

const steps = Number(process.argv[2]);
const ids = process.argv[3] === "1";
const heap = () => ((globalThis as { gc?: () => void }).gc?.(), process.memoryUsage().heapUsed / 1048576);
const MiB = (lines: ReadonlyArray<string>) => Number((lines.reduce((sum, line) => sum + line.length, 0) / 1048576).toFixed(2));
const notes = State.make("notes", { schema: Schema.Array(Note), initial: [] });
const Living = Program.make("living", {
  edit: Program.input({ payload: Schema.Struct({ at: Schema.Int, text: Schema.String }), says: [] }, function* ({ at, text }) {
    yield* State.update(notes, (all) => all.map((note, i) => (i === at ? new Note({ ...note, text }) : note)));
  }),
  ...Undo.inputs(),
});
await Effect.runPromise(
  Effect.gen(function* () {
    let lines: ReadonlyArray<string> = readFileSync(join(tmpdir(), `life-${steps}.jsonl`), "utf8").split("\n");
    if (ids) lines = lines.map((line) => JSON.stringify({ ...JSON.parse(line), id: crypto.randomUUID() }));
    const open = (from: ReadonlyArray<string>) =>
      Effect.gen(function* () {
        const before = heap();
        const t0 = performance.now();
        const process = yield* Process.make(Living, { id: "p" }).pipe(
          Effect.provideService(Journal.Journal, Journal.Journal.of({ read: () => Effect.succeed(from), append: () => Effect.void })),
        );
        const startMs = Number((performance.now() - t0).toFixed(1));
        yield* process.send.edit({ at: 1, text: "still works" });
        return { MiB: MiB(from), startMs, heapMiB: Math.round(heap() - before) };
      });
    const whole = yield* open(lines);
    const t0 = performance.now();
    const folded = yield* Process.compact(lines, 100);
    const foldMs = Math.round(performance.now() - t0);
    console.log(JSON.stringify({ steps, ids, whole, foldMs, folded: yield* open(folded) }));
  }) as Effect.Effect<void>,
);
