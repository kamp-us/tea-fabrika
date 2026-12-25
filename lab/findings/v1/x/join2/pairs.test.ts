/**
 * Rules that hold on the kernel with `w-doors` alone and on the kernel with `w-time` alone, and break with both.
 * It answers the claim of `join/` that nothing fails because of two patches together: no old test does, these do.
 */
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { Clock, Effect, Schema } from "effect";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import * as Doors from "../../w-doors/kernel/index.ts";
import { closeAll, folder, type Kernel, open, sleep } from "../../w-doors/kit.ts";
import * as JoinKernel from "../join/kernel/index.ts";
import { Joined2 } from "./room.ts";

const here = dirname(fileURLToPath(import.meta.url));
const one = join(here, ".time-alone");
let Time: Kernel;
/** The kernel with `w-time` alone, built from that worker's own list of edits. It is not committed. */
beforeAll(async () => {
  rmSync(one, { recursive: true, force: true });
  cpSync(join(here, "../../../../candidates/joined/kalfa"), one, { recursive: true });
  const cure = readFileSync(join(here, "../../w-time/cure.mjs"), "utf8");
  const list = cure.slice(cure.indexOf("const edits = "), cure.indexOf("let lines = 0"));
  let source = readFileSync(join(one, "Process.ts"), "utf8");
  for (const [from, to] of new Function(`${list}; return edits`)())
    source = source.replace(from, () => to);
  writeFileSync(join(one, "Process.ts"), source);
  Time = await import(/* @vite-ignore */ join(one, "index.ts"));
});
afterAll(() => rmSync(one, { recursive: true, force: true }));
const fault = { on: false };
afterEach(async () => {
  await closeAll();
  fault.on = false;
});

/** Each good step saves the time it read. A budget lets one `spend` through in each 100 ms, by the saved time. */
const log = ({ Program, State, Step }: Kernel) => {
  const Log = Program.make("log", {
    inputs: { note: {}, spend: {} },
    replies: { note: Schema.Finite, spend: Schema.Boolean },
    views: { times: Schema.Array(Schema.Finite) },
  });
  void Step;
  const LogLive = Log.toLayer(
    Effect.gen(function* () {
      const times = yield* State.make("times", {
        schema: Schema.Array(Schema.Finite),
        defaultValue: () => [],
      });
      const next = yield* State.make("next", { schema: Schema.Finite, defaultValue: () => 0 });
      yield* Log.view("times", State.get(times));
      const now = Effect.suspend(() =>
        fault.on ? Effect.die(new Error("a bug")) : Clock.currentTimeMillis,
      );
      return Log.of({
        note: () => Effect.tap(now, (time) => State.update(times, (all) => [...all, time])),
        spend: () =>
          Effect.gen(function* () {
            const time = yield* now;
            const free = time >= (yield* State.get(next));
            if (free) yield* State.set(next, time + 100);
            return free;
          }),
      });
    }),
  );
  return { Log, LogLive };
};
/**
 * One message dies, the code is mended, and later messages run. Each kernel mends in its own way: with the rule of
 * `w-doors` a person replays the message, and without it the reopen runs the message again.
 */
const mended = async (K: Kernel, tag: "note" | "spend") => {
  const { Log, LogLive } = log(K);
  const dir = folder();
  let p = await open(K, dir, Log, LogLive);
  fault.on = true;
  await p.how(tag, {}, "dead");
  const refused = !(await p.stopped());
  fault.on = false;
  await p.kill();
  await sleep(150);
  p = await open(K, dir, Log, LogLive);
  const later = await p.how(tag, {}, "later");
  const replayed: any = refused ? await p.run(p.p.replay(1)) : undefined;
  return { p, later, replayed, refused };
};
// `suite.sh` puts one kernel in every place, so a kernel with one patch alone is not there.
describe.skipIf(process.env.IDS_CURE === "1")("two patches together", () => {
  const kernels: ReadonlyArray<readonly [string, () => Kernel, boolean]> = [
    ["w-doors alone", () => Doors as unknown as Kernel, true],
    ["w-time alone", () => Time, true],
    ["join/kernel", () => JoinKernel as unknown as Kernel, false],
    ["join2/kernel", () => Joined2, false],
  ];
  for (const [name, K, holds] of kernels) {
    it(`${name}: the times that steps save ${holds ? "never go back" : "GO BACK at a replay"}`, async () => {
      const { p, refused } = await mended(K(), "note");
      expect(refused).toBe(name !== "w-time alone");
      const times = (await p.run(p.p.view("times"))) as ReadonlyArray<number>;
      expect(times).toHaveLength(2);
      expect(times[1]! >= times[0]!).toBe(holds);
    });
  }
  it("a budget by time: a replay spends on `w-doors` alone after its wait, and never on the joined kernel", async () => {
    const spent = async (K: Kernel) => {
      const { Log, LogLive } = log(K);
      const p = await open(K, folder(), Log, LogLive);
      fault.on = true;
      await p.how("spend", {}, "dead");
      fault.on = false;
      await sleep(5);
      expect(await p.how("spend", {}, "later")).toBe("ok true");
      // The budget is free again by now.
      await sleep(150);
      return ((await p.run(p.p.replay(1))) as any).reply;
    };
    expect(await spent(Doors as unknown as Kernel)).toBe(true);
    expect(await spent(Joined2)).toBe(false);
  });
});
