/**
 * The patches used together in one program, on this folder's kernel: a step that dies is one refused record
 * (`w-doors`), a person replays it (`w-doors`), the step reads the time of its message (`w-time`), and a view takes
 * an argument (section 8). The pair that nobody had run: which time does a replayed step read?
 */
import { Clock, Effect, Schema } from "effect";
import { afterEach, describe, expect, it } from "vitest";

import * as Base from "../../../../candidates/joined/kalfa/index.ts";
import { closeAll, folder, type Kernel, open, rows, sleep } from "../../w-doors/kit.ts";
import * as JoinedKernel from "./kernel/index.ts";

const Joined = JoinedKernel as unknown as Kernel;
const fault = { on: false };
afterEach(async () => {
  await closeAll();
  fault.on = false;
});

const stamps = ({ Program, State }: Kernel) => {
  const Stamps = Program.make("stamps", {
    inputs: { stamp: {} },
    replies: { stamp: Schema.Finite },
    views: { last: Schema.Finite, plus: Schema.Finite },
  });
  const StampsLive = Stamps.toLayer(
    Effect.gen(function* () {
      const last = yield* State.make("last", { schema: Schema.Finite, defaultValue: () => 0 });
      yield* Stamps.view("last", State.get(last));
      // A view given as a function is a read with an argument. The kernel's types do not say so yet: one cast.
      yield* Stamps.view("plus", ((n: number) =>
        Effect.map(State.get(last), (at) => at + n)) as never);
      return Stamps.of({
        stamp: () =>
          Effect.gen(function* () {
            const now = yield* Clock.currentTimeMillis;
            if (fault.on) return yield* Effect.die(new Error("a step with a bug"));
            yield* State.set(last, now);
            return now;
          }),
      });
    }),
  );
  return { Stamps, StampsLive };
};
const time = (how: unknown) => Number(String(how).replace("ok ", ""));

describe("control: the plain case is the same on both kernels", () => {
  for (const [name, K] of [
    ["the lab's kernel", Base as Kernel],
    ["the joined kernel", Joined],
  ] as const)
    it(`${name}: a step reads a time between the send and its answer, and the same id gives it again`, async () => {
      const { Stamps, StampsLive } = stamps(K);
      const p = await open(K, folder(), Stamps, StampsLive);
      const before = Date.now();
      const first = await p.how("stamp", {}, "a");
      const after = Date.now();
      expect(time(first)).toBeGreaterThanOrEqual(before);
      expect(time(first)).toBeLessThanOrEqual(after);
      await sleep(20);
      expect(await p.how("stamp", {}, "a")).toBe(first);
      expect(await p.view("last")).toBe(first);
    });
});

describe("the patches together, on the joined kernel", () => {
  it("a step that died and is replayed later reads the time its message first came, also after a reopen", async () => {
    const { Stamps, StampsLive } = stamps(Joined);
    const dir = folder();
    let p = await open(Joined, dir, Stamps, StampsLive);
    fault.on = true;
    const before = Date.now();
    expect(await p.how("stamp", {}, "dead")).toBe("refused: died");
    const after = Date.now();
    // The process goes on, and the same id again gives the same refusal.
    expect(await p.stopped()).toBe(false);
    expect(await p.how("stamp", {}, "dead")).toBe("refused: died");
    await p.kill();
    await sleep(60);
    fault.on = false;
    p = await open(Joined, dir, Stamps, StampsLive);
    const place = rows(dir, "steps/p").find(({ type }) => type === "refused")!.body
      .cursor as number;
    const again: any = await p.run(p.p.replay(place));
    expect(again).toMatchObject({ _tag: "step" });
    // The replay ran at least 60 ms after the message came, and still read the time of the message.
    expect(again.reply).toBeGreaterThanOrEqual(before);
    expect(again.reply).toBeLessThanOrEqual(after);
    expect(await p.view("last")).toBe(`ok ${again.reply}`);
    // The view with an argument reads what the replayed step wrote.
    expect(await p.run(p.p.view("plus", 5))).toBe(again.reply + 5);
    // The same replay again runs nothing, and the old id keeps its refusal.
    expect(await p.run(p.p.replay(place))).toEqual(again);
    expect(await p.how("stamp", {}, "dead")).toBe("refused: died");
  });
});
