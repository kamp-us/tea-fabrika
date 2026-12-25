/**
 * The cost of "everything said so far" on a record of many steps. Run from `lab/`:
 *   node findings/v1/x/said/measure.ts [steps]
 * Each step writes one state and says one small event. Times are the median of 15 reads, after 3 that do not count.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { Effect, Exit, Layer, ManagedRuntime, Schema, Scope } from "effect";

import { Program, State } from "../../../../candidates/joined/kalfa/index.ts";
import * as Disk from "../../../../candidates/joined/test/disk.ts";
import { start } from "./c2.ts";
import { Process } from "./kernel/index.ts";
import { said as library } from "./Said.ts";

const steps = Number(process.argv[2] ?? 10_000);
const program = Program.make("talker", {
  inputs: { say: { n: Schema.Number, text: Schema.String } },
  events: { wrote: { n: Schema.Number, text: Schema.String } },
}) as any;
const live = program.toLayer(
  Effect.gen(function* () {
    const last = yield* State.make("last", { schema: Schema.Number, defaultValue: () => 0 });
    return {
      say: (said: any) => Effect.andThen(State.set(last, said.n), program.emit("wrote", said)),
    };
  }),
);
/** The test kit's read (`candidates/joined/test/support.ts`), without its import of vitest. */
const kit = (dir: string) => {
  const db = new DatabaseSync(join(dir, "ledger.db"), { readOnly: true });
  const all = db
    .prepare(
      "SELECT stream, id, type, body FROM ledger_entries WHERE stream LIKE ? ORDER BY position",
    )
    .all("steps/p%") as Array<any>;
  db.close();
  return all.flatMap((row) =>
    (JSON.parse(row.body).events ?? []).map(({ event, tag }: any) => ({ [tag]: event })),
  );
};
const dir = mkdtempSync(join(tmpdir(), "said-"));
const from = performance.now();
// The record is written with SQLite told not to wait for the disk, and then opened again as a host would.
const disk = Disk.open(join(dir, "ledger.db"));
const writing = ManagedRuntime.make(Layer.provideMerge(live, disk.layer));
const scope = Effect.runSync(Scope.make());
await writing.runPromise(
  Effect.gen(function* () {
    const p: any = yield* Scope.provide(Process.make(program, { id: "p" } as never), scope);
    yield* Effect.forEach(
      Array.from({ length: steps }, (_, n) => n),
      (n) => p.send("say", { n, text: `note number ${n}` }),
      { concurrency: 100, discard: true },
    );
  }) as never,
);
await Effect.runPromise(Scope.close(scope, Exit.void));
disk.kill();
const copy = await start(dir, { program }, live);
console.log(`${steps} steps written in ${Math.round(performance.now() - from)} ms`);
const time = async (name: string, read: () => Promise<number> | number) => {
  const times: Array<number> = [];
  let found = 0;
  for (let i = 0; i < 18; i++) {
    const at = performance.now();
    found = await read();
    if (i > 2) times.push(performance.now() - at);
  }
  times.sort((a, b) => a - b);
  const [low, middle, high] = [times[0]!, times[7]!, times[14]!].map((ms) => ms.toFixed(2));
  console.log(`${name}: ${middle} ms (${low} to ${high}), ${found} events`);
};
const ask = (place: number) => () =>
  copy.run(copy.p.said(place)).then(({ events }: any) => events.length);
const end = await copy.run(copy.p.store.place);
await time("the kit, from the first", () => kit(dir).length);
await time("said, from the first", ask(0));
await time("said, the last 10", ask(end - 10));
await time("said, at the end", ask(end));
await time("the library, from the first", () =>
  copy.run(library(copy.p as never)).then(({ events }) => events.length),
);
await time("the library, the last 10", () =>
  copy.run(library(copy.p as never, end - 10)).then(({ events }) => events.length),
);
await time("the store's read alone, no decoding of events", () =>
  copy.run(copy.p.store.soFar(0)).then((all: any) => all.length),
);
await copy.kill();
rmSync(dir, { recursive: true });
