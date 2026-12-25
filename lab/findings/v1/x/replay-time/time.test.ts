/**
 * What time a replay reads. The control is the `join2` worker's kernel: a replay reads the time of the first try.
 * `./kernel` is that kernel with the other choice: a replay reads the time it was asked at.
 */
import { Clock, Effect, Schema } from "effect";
import { afterEach, describe, expect, it } from "vitest";

import { closeAll, folder, type Kernel, open, sleep, until } from "../../w-doors/kit.ts";
import * as Then from "../join2/room.ts";
import * as Now from "./room.ts";

const fault = { on: false };
afterEach(async () => {
  await closeAll();
  Then.reset();
  Now.reset();
  fault.on = false;
});
type Lab = typeof Then;
const start = (lab: Lab, dir: string) => {
  const made = lab.room();
  return open(lab.Joined2, dir, made.Room, made.RoomLive);
};
type P = Awaited<ReturnType<typeof start>>;
const replay = (p: P, place: number): Promise<any> => p.run(p.p.replay(place));

/** `dead` dies, 150 ms pass, `later` runs, and a person replays `dead`. */
const story = async (lab: Lab) => {
  const p = await start(lab, folder());
  lab.test.bug = true;
  await p.how("add", { text: "a" }, "dead");
  lab.test.bug = false;
  await sleep(150);
  await p.how("add", { text: "b" }, "later");
  const asked = Date.now();
  expect(await replay(p, 1)).toMatchObject({ _tag: "step", reply: "in:dead/0" });
  const [first, later, replayed] = lab.test.seen;
  return { first: first!, later: later!, replayed: replayed!, asked, p };
};

describe("control: a message that runs well reads the time it was taken in at, on both", () => {
  for (const [name, lab] of [
    ["the time of then", Then],
    ["the time of the replay", Now],
  ] as const)
    it(name, async () => {
      const before = Date.now();
      const p = await start(lab, folder());
      await p.how("add", { text: "a" }, "m1");
      expect(lab.test.seen[0]!.time).toBeGreaterThanOrEqual(before);
      expect(lab.test.seen[0]!.time).toBeLessThanOrEqual(Date.now());
    });
});

describe("a message that died, a later one, then a replay", () => {
  it("the time of then: the replay reads the first try's time, which is before the later message's", async () => {
    const { first, later, replayed } = await story(Then);
    expect(replayed.time).toBe(first.time);
    expect(replayed.time).toBeLessThan(later.time);
  });

  it("the time of the replay: it reads the time it was asked at, and no time goes back", async () => {
    const { first, later, replayed, asked } = await story(Now);
    expect(replayed.time).toBeGreaterThanOrEqual(later.time);
    expect(replayed.time).toBeGreaterThanOrEqual(asked);
    // The cost: the first try and its replay no longer read the same time.
    expect(replayed.time).toBeGreaterThan(first.time);
    // The id is still the first message's, so a thing it makes has the id the first try would have given.
    expect(replayed.id).toBe(first.id);
  });

  it("the time of the replay: asked a second time, the replay runs nothing and gives the first replay's record", async () => {
    const { p } = await story(Now);
    const runs = Now.test.seen.length;
    await sleep(30);
    expect(await replay(p, 1)).toMatchObject({ _tag: "step", reply: "in:dead/0" });
    expect(Now.test.seen).toHaveLength(runs);
  });

  it("the time of the replay: a replay that is killed runs again at the open and reads the same replay time", async () => {
    const dir = folder();
    let p = await start(Now, dir);
    Now.test.bug = true;
    await p.how("add", { text: "a" }, "m1");
    Now.test.bug = false;
    await sleep(60);
    Now.test.hook = () => void p.kill();
    void replay(p, 1).catch(() => {});
    await until(() => Now.test.seen.length === 2);
    Now.test.hook = () => {};
    await sleep(60);
    p = await start(Now, dir);
    await until(() => Now.test.seen.length === 3);
    expect(Now.test.seen[2]).toEqual(Now.test.seen[1]);
    expect(Now.test.seen[2]!.time).toBeGreaterThan(Now.test.seen[0]!.time);
  });
});

describe("a budget by time: one spend for each 100 ms", () => {
  const log = ({ Program, State }: Kernel) => {
    const Log = Program.make("log", {
      inputs: { spend: {} },
      replies: { spend: Schema.Boolean },
    });
    const LogLive = Log.toLayer(
      Effect.gen(function* () {
        const next = yield* State.make("next", { schema: Schema.Finite, defaultValue: () => 0 });
        return Log.of({
          spend: () =>
            Effect.gen(function* () {
              const time = yield* fault.on
                ? Effect.die(new Error("a bug"))
                : Clock.currentTimeMillis;
              const free = time >= (yield* State.get(next));
              if (free) yield* State.set(next, time + 100);
              return free;
            }),
        });
      }),
    );
    return { Log, LogLive };
  };
  const spent = async (K: Kernel) => {
    const { Log, LogLive } = log(K);
    const p = await open(K, folder(), Log, LogLive);
    fault.on = true;
    await p.how("spend", {}, "dead");
    fault.on = false;
    await sleep(5);
    expect(await p.how("spend", {}, "later")).toBe("ok true");
    await sleep(150); // the budget is free again by now
    return ((await p.run(p.p.replay(1))) as any).reply;
  };

  it("the time of then says no to a replay however late a person asks, and the time of the replay says yes", async () => {
    expect(await spent(Then.Joined2)).toBe(false);
    expect(await spent(Now.Joined2)).toBe(true);
  });

  it("the time of the replay still says no when the budget is not free yet", async () => {
    const { Log, LogLive } = log(Now.Joined2);
    const p = await open(Now.Joined2, folder(), Log, LogLive);
    fault.on = true;
    await p.how("spend", {}, "dead");
    fault.on = false;
    expect(await p.how("spend", {}, "later")).toBe("ok true");
    expect(((await p.run(p.p.replay(1))) as any).reply).toBe(false);
  });
});
