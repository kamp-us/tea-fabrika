/**
 * What each way costs at open, on a record with many saved replies. Run from `lab/`, after `build.sh`:
 *
 *   node findings/v1/x/reply-ways/bench.ts <replies>
 *
 * The record is written once, by the kernel as it is. Each way then opens a copy of it, seven times, in turn.
 */
import { copyFileSync } from "node:fs";
import { join } from "node:path";

import { Effect, Exit, Layer, ManagedRuntime, Schema, Scope } from "effect";

import * as Disk from "../../../../candidates/joined/test/disk.ts";
import { clean, fresh, kernelOf, type Way, ways } from "./kit.ts";

const count = Number(process.argv[2] ?? 10_000);
const Slot = { room: Schema.String, hour: Schema.Number, who: Schema.String };
const start = async (way: Way, dir: string, act: "make" | "look" = "make") => {
  const { Process, Program, State } = await kernelOf(way);
  const Desk = Program.make("desk", {
    inputs: { claim: Slot },
    replies: { claim: Schema.Struct({ ...Slot, held: Schema.Number }) },
  });
  const layer = Desk.toLayer(
    Effect.gen(function* () {
      const held = yield* State.make("held", { schema: Schema.Number, defaultValue: () => 0 });
      return Desk.of({
        claim: (slot) =>
          Effect.map(
            State.updateAndGet(held, (n) => n + 1),
            (now) => ({ ...slot, held: now }),
          ),
      });
    }),
  );
  const disk = Disk.open(join(dir, "ledger.db"));
  const runtime = ManagedRuntime.make(Layer.provideMerge(layer, disk.layer));
  await runtime.runPromise(Effect.void);
  const scope = Effect.runSync(Scope.make());
  const from = performance.now();
  const p: any = await runtime.runPromise(
    act === "look"
      ? (Process.look(Desk, { id: "p" }) as Effect.Effect<unknown, any, any>)
      : (Scope.provide(Process.make(Desk, { id: "p" }), scope) as Effect.Effect<unknown, any, any>),
  );
  const took = performance.now() - from;
  const stop = async () => {
    await Effect.runPromise(Scope.close(scope, Exit.void));
    disk.kill();
  };
  return { p, took, stop, run: runtime.runPromise.bind(runtime) };
};

const made = fresh();
const writer = await start("today", made);
for (let i = 0; i < count; i++)
  await writer.run(
    writer.p.send(
      "claim",
      { room: `room ${i % 40}`, hour: i % 24, who: `person ${i}` },
      { id: `m${i}` },
    ),
  );
await writer.stop();

const times: Record<string, Array<number>> = {};
for (let round = 0; round < 7; round++)
  for (const [name, way, act] of [
    ...ways.map((way) => [way, way, "make"] as const),
    ["look, asked to look", "look", "look"] as const,
    ["today, asked to look", "today", "look"] as const,
  ]) {
    const dir = fresh();
    copyFileSync(join(made, "ledger.db"), join(dir, "ledger.db"));
    const copy = await start(way, dir, act);
    await copy.stop();
    (times[name] ??= []).push(copy.took);
  }
for (const [name, all] of Object.entries(times)) {
  const sorted = all.toSorted((a, b) => a - b);
  console.log(
    `${count} replies, ${name}: median ${sorted[3]!.toFixed(1)} ms (${sorted[0]!.toFixed(1)} to ${sorted[6]!.toFixed(1)})`,
  );
}
clean();
