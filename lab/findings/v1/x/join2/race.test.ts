/**
 * Two processes in one host. `join/kernel` keeps the step's time in one variable of the module, and this folder's
 * kernel keeps it, with the message id, in the process. Each process gets messages of one fixed time, so a step that
 * reads the other process's time is seen.
 */
import { Clock, Effect, Exit, Schema, SchemaGetter } from "effect";
import { afterEach, expect, it } from "vitest";

import { closeAll, folder, type Kernel, open } from "../../w-doors/kit.ts";
import * as JoinKernel from "../join/kernel/index.ts";
import { Joined2 } from "./room.ts";

afterEach(closeAll);
const fixed = (time: number) =>
  ({
    currentTimeMillisUnsafe: () => time,
    currentTimeMillis: Effect.succeed(time),
    currentTimeNanosUnsafe: () => BigInt(time) * 1000000n,
    currentTimeNanos: Effect.succeed(BigInt(time) * 1000000n),
    monotonicTimeNanosUnsafe: () => BigInt(time) * 1000000n,
    monotonicTimeNanos: Effect.succeed(BigInt(time) * 1000000n),
    sleep: () => Effect.never,
  }) as Clock.Clock;

/** A text whose read lets other work go first, as any read that is not one breath may. */
const Slow = Schema.String.pipe(
  Schema.decodeTo(Schema.String, {
    decode: SchemaGetter.transformEffect((text: string) => Effect.as(Effect.yieldNow, text)),
    encode: SchemaGetter.passthrough(),
  }),
);
const clocks = ({ Program }: Kernel, text: Schema.Codec<any, any>) => {
  const Clocks = Program.make("clocks", {
    inputs: { look: { text } },
    replies: { look: Schema.Finite },
  });
  return {
    Clocks,
    ClocksLive: Clocks.toLayer(Effect.succeed(Clocks.of({ look: () => Clock.currentTimeMillis }))),
  };
};
/** How many of `n` steps in each of two processes read the time of the other process's message. */
const crossed = async (K: Kernel, text: Schema.Codec<any, any>, n: number) => {
  const { Clocks, ClocksLive } = clocks(K, text);
  const [a, b] = [
    await open(K, folder(), Clocks, ClocksLive),
    await open(K, folder(), Clocks, ClocksLive),
  ];
  const one = (p: typeof a, time: number) =>
    p.run(
      Effect.forEach(
        Array.from({ length: n }, (_, i) => i),
        (i) => Effect.exit(p.p.send("look", { text: `t${i}` }, { id: `m${i}` })),
        { concurrency: 20 },
      ).pipe(Effect.provideService(Clock.Clock, fixed(time))),
    ) as Promise<ReadonlyArray<Exit.Exit<number, unknown>>>;
  const [as, bs] = await Promise.all([one(a, 1000), one(b, 2000)]);
  const wrong = (all: typeof as, time: number) =>
    all.filter((exit) => !(Exit.isSuccess(exit) && exit.value === time)).length;
  return wrong(as, 1000) + wrong(bs, 2000);
};
const Join = JoinKernel as unknown as Kernel;
// `suite.sh` puts one kernel in every place, so the difference is seen only here.
const here = it.skipIf(process.env.IDS_CURE === "1");

it("control: one process alone reads its own time on this folder's kernel", async () => {
  const { Clocks, ClocksLive } = clocks(Joined2, Slow);
  const p = await open(Joined2, folder(), Clocks, ClocksLive);
  expect(
    await p.run(p.p.send("look", { text: "a" }).pipe(Effect.provideService(Clock.Clock, fixed(7)))),
  ).toBe(7);
});
here(
  "a payload whose read yields: on `join/kernel` steps read the other process's time, here none",
  async () => {
    const [before, after] = [await crossed(Join, Slow, 50), await crossed(Joined2, Slow, 50)];
    console.log(`payload that yields, 100 steps: join ${before} wrong, join2 ${after} wrong`);
    expect(before).toBeGreaterThan(0);
    expect(after).toBe(0);
  },
);
here(
  "a plain payload, many messages",
  async () => {
    const [before, after] = [
      await crossed(Join, Schema.String, 3000),
      await crossed(Joined2, Schema.String, 3000),
    ];
    console.log(`plain payload, 6000 steps: join ${before} wrong, join2 ${after} wrong`);
    expect(after).toBe(0);
  },
  60_000,
);
