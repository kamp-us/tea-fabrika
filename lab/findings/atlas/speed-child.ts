// One measurement in its own Node process. Usage: node speed-child.ts <model> <what> <file or -> [count]
//   cold     from the start of Node to the first answer of a new process
//   steps    after one warm-up input: `count` inputs one after another, each with its own id. Also a second process's start.
//   seed     like steps, prints nothing but the time. Leaves the file behind.
//   restart  opens a file with history and answers one input
import { Effect } from "effect";
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { load } from "./uniform/index.ts";
import type { Home } from "./uniform/model.ts";

const [name, what, where, rawCount] = process.argv.slice(2) as [string, string, string, string?];
const count = Number(rawCount ?? 1000);
const fresh = (): Home => (where === "-" ? { kind: "memory", bytes: new Map() } : { kind: "sqlite", file: join(mkdtempSync(join(tmpdir(), "atlas-")), "p.sqlite") });
const loadedAt = performance.now();
const model = await load(name);
const imports = performance.now() - loadedAt;
const inputs = { bump: model.bump };
const run = <A>(effect: Effect.Effect<A, any>) => Effect.runPromise(effect);
const bytes = (home: Home) => {
  if (home.kind === "memory") return [...home.bytes.values()].flat().reduce((sum: number, line: string) => sum + line.length, 0);
  const folder = dirname(home.file);
  return readdirSync(folder).reduce((sum, file) => sum + statSync(join(folder, file)).size, 0);
};
const out: Record<string, number> = {};

if (what === "cold") {
  await run(model.life(fresh(), inputs, (copy) => Effect.tap(copy.send("bump", "m0"), () => Effect.sync(() => (out.cold = performance.now())))));
  out.imports = imports;
  const begin = performance.now();
  await run(model.life(fresh(), inputs, (copy) => Effect.tap(copy.send("bump", "m0"), () => Effect.sync(() => (out.start = performance.now() - begin)))));
} else if (what === "steps" || what === "seed") {
  const home: Home = what === "seed" ? { kind: "sqlite", file: where } : fresh();
  await run(
    model.life(home, inputs, (copy) =>
      Effect.gen(function* () {
        yield* copy.send("bump", "warm");
        const begin = performance.now();
        for (let n = 1; n < count; n++) yield* copy.send("bump", `m${n}`);
        const last = performance.now();
        out.steps = ((last - begin) / (count - 1)) * count;
      }),
    ),
  );
  out.bytes = bytes(home);
} else if (what === "restart") {
  const home: Home = { kind: "sqlite", file: where };
  const before = performance.now();
  let n = 0;
  // Read the counter through a second input, so a wrong restart cannot pass as a fast one.
  const look = Effect.asVoid(Effect.tap(model.total, (value) => Effect.sync(() => (n = value))));
  await run(
    model.life(home, { ...inputs, look }, (copy) =>
      Effect.gen(function* () {
        yield* copy.send("bump", `again${Math.random()}`);
        out.restart = performance.now() - before;
        yield* Effect.ignore(copy.send("look", `look${Math.random()}`));
      }),
    ),
  );
  out.count = n;
  out.bytes = bytes(home);
}
process.stdout.write(`${JSON.stringify(out)}\n`);
process.exit(0);
