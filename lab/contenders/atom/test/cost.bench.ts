// What a step costs as the process grows. Run: node contenders/atom/test/cost.bench.ts
import { Effect, Schema } from "effect";
import { Atom } from "effect/reactivity";
import * as Process from "../kernel.ts";
import { Notes } from "../programs/notes.ts";
import { life, makeDisk } from "./harness.ts";

const perPath = Atom.family((path: string) => Atom.make(0).pipe(Atom.serializable({ key: `k/${path}`, schema: Schema.Int })));
const many = Process.make("many", {
  events: Schema.TaggedStruct("nothing", {}),
  inputs: { bump: Process.input(Schema.Struct({ path: Schema.String }), ({ path }) => Atom.update(perPath(path), (n) => n + 1)) },
});

const time = async (label: string, effect: Effect.Effect<unknown, unknown>) => {
  const start = performance.now();
  await Effect.runPromise(effect);
  console.log(label, `${(performance.now() - start).toFixed(1)} ms`);
};

for (const size of [100, 1000, 10000]) {
  const disk = makeDisk();
  await time(
    `${size} states, then 200 steps that each change one:`,
    life(
      disk,
      Effect.gen(function* () {
        const process = yield* Process.open(many, "a");
        yield* process.step(Effect.forEach(Array.from({ length: size }, (_, n) => `p${n}`), (path) => Atom.set(perPath(path), 1), { discard: true }));
        const start = performance.now();
        for (let n = 0; n < 200; n++) yield* process.send("bump", { path: `p${n}` });
        console.log(`  per step: ${((performance.now() - start) / 200).toFixed(3)} ms`);
      }),
    ),
  );
  await time("  open again (read every record):", life(disk, Process.open(many, "a")));
}
for (const size of [100, 1000, 5000]) {
  const disk = makeDisk();
  await Effect.runPromise(
    life(
      disk,
      Effect.gen(function* () {
        const process = yield* Process.open(Notes, "a");
        const start = performance.now();
        for (let n = 0; n < size; n++) yield* process.send("save", { text: `note ${n}` });
        const total = performance.now() - start;
        const bytes = [...disk.bytes.values()].reduce((sum, value) => sum + value.length, 0);
        console.log(`${size} saves into ONE list atom: ${(total / size).toFixed(3)} ms per save, ${(bytes / 1e6).toFixed(1)} MB of records`);
      }),
    ),
  );
}
